import { Router, type IRouter } from "express";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import { db } from "@workspace/db";
import { usersTable, chatsTable, chatMembersTable, messagesTable, emailVerificationCodesTable, userSessionsTable, qrLoginSessionsTable } from "@workspace/db/schema";
import { eq, or, and, lt } from "drizzle-orm";
import { signToken } from "../lib/jwt";
import { requireAuth, type AuthRequest } from "../middlewares/auth";
import { sendEmailCode, generateCode } from "../lib/email";
import { getIo } from "../lib/socket";

const router: IRouter = Router();

// ─── Parse device info from request headers ───────────────────────────────────
function parseDeviceInfo(req: any): { deviceName: string; platform: string; osVersion: string | null } {
  const ua        = (req.headers["user-agent"] || "").toLowerCase();
  const xDevice   = req.headers["x-device-name"]  || "";
  const xPlatform = req.headers["x-platform"]      || "";
  const xOs       = req.headers["x-os-version"]    || null;

  // If the mobile app sent explicit headers — use them (decode URI encoding)
  if (xDevice) {
    try {
      return {
        deviceName: decodeURIComponent(xDevice),
        platform: xPlatform ? decodeURIComponent(xPlatform) : "mobile",
        osVersion: xOs ? decodeURIComponent(xOs) : null,
      };
    } catch {
      return { deviceName: xDevice, platform: xPlatform || "mobile", osVersion: xOs };
    }
  }

  // Fallback: parse user-agent
  let deviceName = "Неизвестное устройство";
  let platform = "unknown";
  let osVersion: string | null = null;

  if (ua.includes("iphone")) {
    const m = ua.match(/iphone os ([\d_]+)/);
    osVersion = m ? m[1].replace(/_/g, ".") : null;
    deviceName = "iPhone";
    platform = `iOS${osVersion ? " " + osVersion : ""}`;
  } else if (ua.includes("ipad")) {
    deviceName = "iPad";
    platform = "iPadOS";
  } else if (ua.includes("android")) {
    const m = ua.match(/android ([\d.]+)/);
    osVersion = m ? m[1] : null;
    const model = ua.match(/;\s*([^;)]+)\s+build\//i);
    deviceName = model ? model[1].trim() : "Android";
    platform = `Android${osVersion ? " " + osVersion : ""}`;
  } else if (ua.includes("windows nt")) {
    const m = ua.match(/windows nt ([\d.]+)/);
    const verMap: Record<string, string> = { "10.0": "10/11", "6.3": "8.1", "6.2": "8", "6.1": "7" };
    const v = m ? m[1] : "";
    deviceName = "Windows ПК";
    platform = `Windows ${verMap[v] || v}`;
  } else if (ua.includes("macintosh") || ua.includes("mac os x")) {
    const m = ua.match(/mac os x ([\d_]+)/);
    osVersion = m ? m[1].replace(/_/g, ".") : null;
    deviceName = "Mac";
    platform = `macOS${osVersion ? " " + osVersion : ""}`;
  } else if (ua.includes("linux")) {
    deviceName = "Linux ПК";
    platform = "Linux";
  } else if (ua.includes("expo") || ua.includes("react-native")) {
    deviceName = "Мобильное приложение";
    platform = "Expo";
  }

  return { deviceName, platform, osVersion };
}

export function formatUser(
  user: any,
  viewerId?: number,
  opts?: { viewerIsContact?: boolean },
) {
  const isSelf = viewerId !== undefined && viewerId === user.id;
  const isBot = user.isBot ?? false;
  const viewerIsContact = !!opts?.viewerIsContact;

  // Bots: everything visible. Self: everything visible.
  const bypass = isBot || isSelf;

  const check = (level: string | null | undefined): boolean => {
    if (bypass) return true;
    const lvl = (level as "everyone" | "contacts" | "nobody") || "everyone";
    if (lvl === "everyone") return true;
    if (lvl === "contacts") return viewerIsContact;
    return false;
  };

  const showPhone = check(user.phonePrivacy);
  const showOnline = check(user.onlinePrivacy);
  const showAvatar = check(user.avatarPrivacy);
  const showBio = check(user.bioPrivacy);
  const showVideo = check(user.videoPrivacy) && showAvatar;

  return {
    id: user.id,
    phone: showPhone ? user.phone : undefined,
    email: isSelf ? user.email : undefined,
    firstName: user.firstName,
    lastName: user.lastName,
    username: user.username,
    bio: showBio ? user.bio : undefined,
    avatarUrl: showAvatar ? user.avatarUrl : null,
    avatarBlurhash: showAvatar ? user.avatarBlurhash : null,
    avatarVideoUrl: showVideo ? user.avatarVideoUrl : null,
    isBot,
    isVerified: user.isVerified ?? false,
    isScam: user.isScam ?? false,
    isAdmin: (user.isAdmin ?? false) || (user.isSuperAdmin ?? false),
    isSuperAdmin: user.isSuperAdmin ?? false,
    isOnline: isBot ? true : (showOnline ? user.isOnline : false),
    lastSeen: showOnline ? user.lastSeen : undefined,
    phonePrivacy:   isSelf ? (user.phonePrivacy   || "everyone") : undefined,
    onlinePrivacy:  isSelf ? (user.onlinePrivacy  || "everyone") : undefined,
    avatarPrivacy:  isSelf ? (user.avatarPrivacy  || "everyone") : undefined,
    bioPrivacy:     isSelf ? (user.bioPrivacy     || "everyone") : undefined,
    videoPrivacy:   isSelf ? (user.videoPrivacy   || "everyone") : undefined,
    storiesPrivacy: isSelf ? (user.storiesPrivacy || "everyone") : undefined,
    searchPrivacy:  isSelf ? (user.searchPrivacy  || "everyone") : undefined,
    callPrivacy:    isSelf ? (user.callPrivacy    || "everyone") : undefined,
    voicePrivacy:   isSelf ? (user.voicePrivacy   || "everyone") : undefined,
    isBanned: isSelf ? (user.isBanned ?? false) : undefined,
    banReason: isSelf ? (user.banReason ?? null) : undefined,
    profileColor: user.profileColor ?? null,
    profileEmoji: user.profileEmoji ?? null,
    createdAt: user.createdAt,
  };
}

router.get("/auth/check-phone", async (req, res) => {
  try {
    const phone = (req.query.phone as string || "").trim();
    if (!phone) { res.json({ available: false }); return; }
    const user = await db.query.usersTable.findFirst({ where: eq(usersTable.phone, phone) });
    res.json({ available: !user });
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.get("/auth/check-email", async (req, res) => {
  try {
    const email = (req.query.email as string || "").trim().toLowerCase();
    if (!email) { res.json({ available: false }); return; }
    const user = await db.query.usersTable.findFirst({ where: eq(usersTable.email, email) });
    res.json({ available: !user });
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.get("/auth/check-username", async (req, res) => {
  try {
    const username = (req.query.username as string || "").trim();
    if (!username) { res.json({ available: false }); return; }
    const user = await db.query.usersTable.findFirst({ where: eq(usersTable.username, username) });
    if (user) { res.json({ available: false }); return; }
    const chat = await db.query.chatsTable.findFirst({ where: eq(chatsTable.username, username) });
    res.json({ available: !chat });
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

// Отправить 6-значный код на email
router.post("/auth/send-email-code", async (req, res) => {
  try {
    const email = (req.body.email || "").trim().toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: "Введите корректный email" });
      return;
    }

    // Проверка — не более 3 отправок за 10 минут
    const recentCodes = await db.query.emailVerificationCodesTable.findMany({
      where: and(
        eq(emailVerificationCodesTable.email, email),
        lt(emailVerificationCodesTable.createdAt, new Date(Date.now() + 10 * 60 * 1000))
      ),
    });
    // Считаем только созданные в последние 10 минут
    const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000);
    const recentCount = recentCodes.filter(c => c.createdAt > tenMinutesAgo).length;
    if (recentCount >= 3) {
      res.status(429).json({ error: "Слишком много попыток. Подождите 10 минут." });
      return;
    }

    const code = generateCode();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 минут

    // Инвалидируем старые коды для этого email
    await db.delete(emailVerificationCodesTable)
      .where(eq(emailVerificationCodesTable.email, email));

    await db.insert(emailVerificationCodesTable).values({ email, code, expiresAt });

    await sendEmailCode(email, code);

    res.json({ ok: true });
  } catch (e: any) {
    console.error("Send email code error:", e);
    res.status(500).json({ error: e.message || "Не удалось отправить код" });
  }
});

// Проверить код и вернуть временный токен подтверждения
router.post("/auth/verify-email-code", async (req, res) => {
  try {
    const email = (req.body.email || "").trim().toLowerCase();
    const code = (req.body.code || "").trim();

    if (!email || !code) {
      res.status(400).json({ error: "Введите email и код" });
      return;
    }

    const record = await db.query.emailVerificationCodesTable.findFirst({
      where: and(
        eq(emailVerificationCodesTable.email, email),
        eq(emailVerificationCodesTable.code, code),
        eq(emailVerificationCodesTable.used, false)
      ),
    });

    if (!record) {
      res.status(400).json({ error: "Неверный код подтверждения" });
      return;
    }

    if (record.expiresAt < new Date()) {
      res.status(400).json({ error: "Код истёк. Запросите новый." });
      return;
    }

    // Помечаем код как использованный
    await db.update(emailVerificationCodesTable)
      .set({ used: true })
      .where(eq(emailVerificationCodesTable.id, record.id));

    // Подписываем временный токен подтверждения email (живёт 30 минут)
    const verifiedToken = signToken({ emailVerified: email }, "30m");

    res.json({ ok: true, verifiedToken });
  } catch (e: any) {
    console.error("Verify email code error:", e);
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.post("/auth/register", async (req, res) => {
  try {
    const { phone, username, password, firstName, lastName } = req.body;

    if (!phone || !username || !password || !firstName) {
      res.status(400).json({ error: "Заполните все обязательные поля" });
      return;
    }
    if (password.length < 6) {
      res.status(400).json({ error: "Пароль должен быть не менее 6 символов" });
      return;
    }
    if (!/^[a-zA-Z0-9_]{3,32}$/.test(username)) {
      res.status(400).json({ error: "Юзернейм: только буквы, цифры и _ (3-32 символа)" });
      return;
    }

    const byPhone = await db.query.usersTable.findFirst({ where: eq(usersTable.phone, phone.trim()) });
    if (byPhone) {
      res.status(409).json({ error: "Этот номер телефона уже зарегистрирован" });
      return;
    }
    const byUsername = await db.query.usersTable.findFirst({ where: eq(usersTable.username, username) });
    if (byUsername) {
      res.status(409).json({ error: "Этот юзернейм уже занят" });
      return;
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const [user] = await db.insert(usersTable).values({
      phone: phone.trim(),
      username: username.trim(),
      firstName: firstName.trim(),
      lastName: lastName?.trim() || null,
      passwordHash,
      isOnline: true,
    }).returning();

    // Create DM with Connect bot and send welcome message
    try {
      const connectBot = await db.query.usersTable.findFirst({
        where: and(eq(usersTable.username, "connect"), eq(usersTable.isBot, true)),
      });
      if (connectBot) {
        const [newChat] = await db.insert(chatsTable).values({ type: "direct" }).returning();
        await db.insert(chatMembersTable).values([
          { chatId: newChat.id, userId: connectBot.id, role: "member" },
          { chatId: newChat.id, userId: user.id, role: "member" },
        ]);
        const welcomeText = `👋 Привет, ${user.firstName}! Добро пожаловать в Connect!\n\nМы рады, что ты с нами. Connect — это современный мессенджер, который мы создаём для тебя.\n\n✨ Что тебя ждёт:\n• Обновления выходят каждый день\n• Голосовые и видеозвонки\n• Стикеры, GIF и многое другое\n• Полная конфиденциальность данных\n\nМы только начинаем развивать этот проект и твоё мнение очень важно! Если есть вопросы — просто напиши сюда.\n\nС уважением,\nКоманда Connect 🚀`;
        await db.insert(messagesTable).values({
          chatId: newChat.id, senderId: connectBot.id,
          content: welcomeText, type: "text", status: "sent",
        });
        await db.update(chatsTable).set({ updatedAt: new Date() }).where(eq(chatsTable.id, newChat.id));
        const { getIo } = await import("../lib/socket");
        const io = getIo();
        if (io) io.to(`user:${user.id}`).emit("new_message", { chatId: newChat.id });
      }
    } catch {}

    // Create DM with Support bot
    try {
      const supportBot = await db.query.usersTable.findFirst({
        where: and(eq(usersTable.username, "support"), eq(usersTable.isBot, true)),
      });
      if (supportBot) {
        const [supportChat] = await db.insert(chatsTable).values({ type: "direct" }).returning();
        await db.insert(chatMembersTable).values([
          { chatId: supportChat.id, userId: supportBot.id, role: "member" },
          { chatId: supportChat.id, userId: user.id, role: "member" },
        ]);
        const supportWelcome = `Привет, ${user.firstName}! Это чат поддержки Connect.\n\nЕсли у тебя возникли вопросы, проблемы или пожелания — просто напиши здесь, и мы ответим как можно скорее.\n\nС уважением,\nКоманда Connect`;
        await db.insert(messagesTable).values({
          chatId: supportChat.id, senderId: supportBot.id,
          content: supportWelcome, type: "text", status: "sent",
        });
        await db.update(chatsTable).set({ updatedAt: new Date() }).where(eq(chatsTable.id, supportChat.id));
        const { getIo } = await import("../lib/socket");
        const io = getIo();
        if (io) io.to(`user:${user.id}`).emit("new_message", { chatId: supportChat.id });
      }
    } catch {}

    const token = signToken({ userId: user.id });
    res.status(201).json({ token, user: formatUser(user) });
  } catch (e) {
    console.error("Register error:", e);
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.post("/auth/login", async (req, res) => {
  try {
    const { login, password } = req.body;
    if (!login || !password) {
      res.status(400).json({ error: "Введите логин и пароль" });
      return;
    }

    const loginNorm = login.trim().toLowerCase();

    const user = await db.query.usersTable.findFirst({
      where: or(
        eq(usersTable.email, loginNorm),
        eq(usersTable.username, login.trim()),
        eq(usersTable.phone, login.trim()),
      ),
    });
    if (!user || !user.passwordHash) {
      res.status(401).json({ error: "Неверный логин или пароль" });
      return;
    }

    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) {
      res.status(401).json({ error: "Неверный логин или пароль" });
      return;
    }

    await db.update(usersTable).set({ isOnline: true }).where(eq(usersTable.id, user.id));

    const token = signToken({ userId: user.id });

    // Record device session
    try {
      const { deviceName, platform, osVersion } = parseDeviceInfo(req);
      const rawIp = (req.headers["x-forwarded-for"] as string)?.split(",")[0]?.trim()
                 || req.socket?.remoteAddress
                 || "";
      // Strip IPv6 prefix
      const ip = rawIp.replace(/^::ffff:/, "");
      const appVersion = (req.headers["x-app-version"] as string) || null;

      // Geo-lookup: non-blocking, don't fail login if it errors
      let country: string | null = null;
      let city: string | null = null;
      if (ip && ip !== "127.0.0.1" && !ip.startsWith("192.168") && !ip.startsWith("10.")) {
        try {
          const geoRes = await fetch(`http://ip-api.com/json/${ip}?fields=country,city,status&lang=ru`);
          if (geoRes.ok) {
            const geo = await geoRes.json() as any;
            if (geo.status === "success") {
              country = geo.country || null;
              city    = geo.city    || null;
            }
          }
        } catch {}
      }

      // Mark all previous sessions as not current
      await db.update(userSessionsTable)
        .set({ isCurrent: false })
        .where(eq(userSessionsTable.userId, user.id));

      // Always insert a fresh session (each login = new JWT = new session)
      await db.insert(userSessionsTable).values({
        userId: user.id,
        sessionToken: token,
        deviceName,
        platform,
        osVersion,
        appVersion,
        ip,
        country,
        city,
        isCurrent: true,
      });
    } catch (sessionErr) {
      console.warn("Session save failed (non-critical):", sessionErr);
    }

    res.json({ token, user: formatUser(user) });
  } catch (e) {
    console.error("Login error:", e);
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.get("/auth/me", requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await db.query.usersTable.findFirst({ where: eq(usersTable.id, req.userId!) });
    if (!user) { res.status(404).json({ error: "Не найден" }); return; }
    res.json(formatUser(user, req.userId));
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.post("/auth/logout", requireAuth, async (req: AuthRequest, res) => {
  try {
    await db.update(usersTable).set({ isOnline: false, lastSeen: new Date() }).where(eq(usersTable.id, req.userId!));
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.post("/auth/change-password", requireAuth, async (req: AuthRequest, res) => {
  try {
    const { oldPassword, newPassword } = req.body;
    if (!oldPassword || !newPassword) {
      res.status(400).json({ error: "Введите старый и новый пароль" }); return;
    }
    if (newPassword.length < 6) {
      res.status(400).json({ error: "Новый пароль должен быть не менее 6 символов" }); return;
    }

    const user = await db.query.usersTable.findFirst({ where: eq(usersTable.id, req.userId!) });
    if (!user || !user.passwordHash) {
      res.status(404).json({ error: "Пользователь не найден" }); return;
    }

    const valid = await bcrypt.compare(oldPassword, user.passwordHash);
    if (!valid) {
      res.status(401).json({ error: "Неверный текущий пароль" }); return;
    }

    const newHash = await bcrypt.hash(newPassword, 10);
    await db.update(usersTable).set({ passwordHash: newHash }).where(eq(usersTable.id, req.userId!));

    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

// ─── QR Login ─────────────────────────────────────────────────────────────────

// Generate a new QR login token
router.post("/auth/qr/generate", async (req, res) => {
  try {
    // Clean up expired tokens first
    await db.delete(qrLoginSessionsTable)
      .where(lt(qrLoginSessionsTable.expiresAt, new Date()));

    const token = crypto.randomBytes(24).toString("base64url");
    const expiresAt = new Date(Date.now() + 30 * 1000); // 30 seconds

    await db.insert(qrLoginSessionsTable).values({ token, expiresAt, status: "pending" });

    res.json({ token, expiresAt });
  } catch (e) {
    console.error("QR generate error:", e);
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

// Poll QR login status
router.get("/auth/qr/status/:token", async (req, res) => {
  try {
    const { token } = req.params;
    const rows = await db.select().from(qrLoginSessionsTable)
      .where(eq(qrLoginSessionsTable.token, token))
      .limit(1);

    const session = rows[0];
    if (!session) { res.json({ status: "not_found" }); return; }
    if (session.expiresAt < new Date()) { res.json({ status: "expired" }); return; }

    if (session.status === "confirmed" && session.sessionToken) {
      // Get user info
      const user = session.userId
        ? await db.select().from(usersTable).where(eq(usersTable.id, session.userId)).limit(1).then(r => r[0])
        : null;
      res.json({ status: "confirmed", token: session.sessionToken, user: user ? formatUser(user) : null });
    } else {
      res.json({ status: session.status });
    }
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

// Mobile app confirms QR login (requires auth)
router.post("/auth/qr/confirm/:token", requireAuth, async (req: AuthRequest, res) => {
  try {
    const { token } = req.params;
    const userId = req.userId!;

    const rows = await db.select().from(qrLoginSessionsTable)
      .where(eq(qrLoginSessionsTable.token, token))
      .limit(1);

    const session = rows[0];
    if (!session) { res.status(404).json({ error: "QR-код не найден" }); return; }
    if (session.expiresAt < new Date()) { res.status(410).json({ error: "QR-код истёк" }); return; }
    if (session.status !== "pending") { res.status(409).json({ error: "QR-код уже использован" }); return; }

    // Generate a new token for the web session
    const webToken = signToken({ userId });

    // Save session for the new web device
    try {
      const { deviceName, platform, osVersion } = parseDeviceInfo(req);
      await db.insert(userSessionsTable).values({
        userId,
        sessionToken: webToken,
        deviceName: "Connect Web",
        platform: "web",
        osVersion: null,
        appVersion: null,
        ip: "",
        country: null,
        city: null,
        isCurrent: false,
      });
    } catch {}

    // Update QR session as confirmed
    await db.update(qrLoginSessionsTable)
      .set({ status: "confirmed", userId, sessionToken: webToken })
      .where(eq(qrLoginSessionsTable.token, token));

    // Emit socket event so the web client gets notified immediately
    const io = getIo();
    if (io) {
      const user = await db.select().from(usersTable).where(eq(usersTable.id, userId)).limit(1).then(r => r[0]);
      io.emit(`qr_confirmed:${token}`, { token: webToken, user: user ? formatUser(user) : null });
    }

    res.json({ ok: true });
  } catch (e) {
    console.error("QR confirm error:", e);
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

export default router;
