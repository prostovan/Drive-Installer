import { Router } from "express";
import { eq, and } from "drizzle-orm";
import { db } from "@workspace/db";
import { userSessionsTable } from "@workspace/db/schema";
import { requireAuth, AuthRequest } from "../middlewares/auth";
import { revokeToken } from "../lib/revokedTokens";

const router = Router();

function safeDecode(val: string): string {
  if (!val) return val;
  try { return decodeURIComponent(val); } catch { return val; }
}

function parseDeviceInfo(req: any): { deviceName: string; platform: string; osVersion: string | null } {
  const ua        = (req.headers["user-agent"] || "").toLowerCase();
  const xDevice   = req.headers["x-device-name"]  || "";
  const xPlatform = req.headers["x-platform"]      || "";
  const xOs       = req.headers["x-os-version"]    || null;

  if (xDevice) {
    try {
      return {
        deviceName: decodeURIComponent(xDevice),
        platform:   xPlatform ? decodeURIComponent(xPlatform) : "mobile",
        osVersion:  xOs ? decodeURIComponent(xOs) : null,
      };
    } catch {
      return { deviceName: xDevice, platform: xPlatform || "mobile", osVersion: xOs };
    }
  }

  // Fallback: infer from User-Agent
  if (ua.includes("iphone") || ua.includes("ipad"))      return { deviceName: "iPhone", platform: "iOS", osVersion: null };
  if (ua.includes("android"))                             return { deviceName: "Android", platform: "Android", osVersion: null };
  if (ua.includes("macintosh") || ua.includes("mac os"))  return { deviceName: "Mac", platform: "macOS", osVersion: null };
  if (ua.includes("windows"))                             return { deviceName: "Windows PC", platform: "Windows", osVersion: null };
  return { deviceName: "Браузер", platform: "web", osVersion: null };
}

// GET /sessions — list all sessions for current user
// Auto-creates a session for the current token if one doesn't exist (for old tokens)
router.get("/sessions", requireAuth, async (req: AuthRequest, res) => {
  try {
    const currentToken = req.sessionToken!;

    // Check if current token already has a session
    const existing = await db.query.userSessionsTable.findFirst({
      where: and(
        eq(userSessionsTable.userId, req.userId!),
        eq(userSessionsTable.sessionToken, currentToken),
      ),
    });

    if (!existing) {
      // Auto-register this session (old token, logged in before sessions table existed)
      const { deviceName, platform, osVersion } = parseDeviceInfo(req);
      const rawIp = (req.headers["x-forwarded-for"] as string)?.split(",")[0]?.trim()
                 || req.socket?.remoteAddress || "";
      const ip = rawIp.replace(/^::ffff:/, "");
      const appVersion = (req.headers["x-app-version"] as string) || null;

      // Geo-lookup
      let country: string | null = null;
      let city: string | null = null;
      if (ip && ip !== "127.0.0.1" && !ip.startsWith("192.168") && !ip.startsWith("10.")) {
        try {
          const geoRes = await fetch(`http://ip-api.com/json/${ip}?fields=country,city,status&lang=ru`);
          if (geoRes.ok) {
            const geo = await geoRes.json() as any;
            if (geo.status === "success") { country = geo.country || null; city = geo.city || null; }
          }
        } catch {}
      }

      // Mark all other sessions as not current, then insert this one
      await db.update(userSessionsTable)
        .set({ isCurrent: false })
        .where(eq(userSessionsTable.userId, req.userId!));

      await db.insert(userSessionsTable).values({
        userId: req.userId!, sessionToken: currentToken,
        deviceName, platform, osVersion, appVersion, ip, country, city,
        isCurrent: true,
      });
    } else if (!existing.isCurrent) {
      // Update last seen and mark as current
      await db.update(userSessionsTable)
        .set({ lastSeen: new Date(), isCurrent: true })
        .where(eq(userSessionsTable.id, existing.id));
    } else {
      // Just update last seen
      await db.update(userSessionsTable)
        .set({ lastSeen: new Date() })
        .where(eq(userSessionsTable.id, existing.id));
    }

    const rows = await db
      .select()
      .from(userSessionsTable)
      .where(eq(userSessionsTable.userId, req.userId!))
      .orderBy(userSessionsTable.lastSeen);

    const sessions = rows.map(s => ({
      id:          s.id,
      deviceName:  safeDecode(s.deviceName),
      platform:    safeDecode(s.platform),
      osVersion:   s.osVersion ? safeDecode(s.osVersion) : null,
      appVersion:  s.appVersion,
      ip:          s.ip,
      country:     s.country,
      city:        s.city,
      isCurrent:   s.sessionToken === currentToken,
      lastSeen:    s.lastSeen,
      createdAt:   s.createdAt,
    }));

    // Current session always first
    sessions.sort((a, b) => (b.isCurrent ? 1 : 0) - (a.isCurrent ? 1 : 0));

    res.json(sessions);
  } catch (e) {
    console.error("Sessions error:", e);
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

// DELETE /sessions/:id — terminate a specific session
router.delete("/sessions/:id", requireAuth, async (req: AuthRequest, res) => {
  try {
    const sessionId = parseInt(String(req.params.id));
    if (isNaN(sessionId)) { res.status(400).json({ error: "Неверный ID" }); return; }

    const session = await db.query.userSessionsTable.findFirst({
      where: and(
        eq(userSessionsTable.id, sessionId),
        eq(userSessionsTable.userId, req.userId!),
      ),
    });

    if (!session) { res.status(404).json({ error: "Сеанс не найден" }); return; }

    // Don't allow terminating the currently active session
    const currentToken = req.sessionToken;
    if (currentToken && session.sessionToken === currentToken) {
      res.status(400).json({ error: "Нельзя завершить текущий сеанс" }); return;
    }

    // Revoke the token so the remote device gets logged out immediately
    revokeToken(session.sessionToken);
    await db.delete(userSessionsTable).where(eq(userSessionsTable.id, sessionId));
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

// DELETE /sessions — terminate ALL other sessions (keep current)
router.delete("/sessions", requireAuth, async (req: AuthRequest, res) => {
  try {
    const currentToken = req.sessionToken;
    const rows = await db
      .select({ id: userSessionsTable.id, token: userSessionsTable.sessionToken })
      .from(userSessionsTable)
      .where(eq(userSessionsTable.userId, req.userId!));

    const toDelete = rows.filter(r => !currentToken || r.token !== currentToken);
    for (const row of toDelete) {
      // Revoke each token so remote devices get logged out immediately
      revokeToken(row.token);
      await db.delete(userSessionsTable).where(eq(userSessionsTable.id, row.id));
    }
    res.json({ ok: true, terminated: toDelete.length });
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

export default router;
