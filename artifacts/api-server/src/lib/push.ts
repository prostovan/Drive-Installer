import { db } from "@workspace/db";
import { pushTokensTable } from "@workspace/db/schema";
import { eq, inArray } from "drizzle-orm";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";

// Read Expo Access Token: env var → committed config file (for portability between accounts)
function getExpoAccessToken(): string | undefined {
  if (process.env.EXPO_ACCESS_TOKEN) return process.env.EXPO_ACCESS_TOKEN;
  try {
    const __dirname = path.dirname(fileURLToPath(import.meta.url));
    const configPath = path.resolve(__dirname, "../../../../scripts/data-export/server-config.json");
    if (fs.existsSync(configPath)) {
      const cfg = JSON.parse(fs.readFileSync(configPath, "utf-8"));
      if (cfg.expoAccessToken) return cfg.expoAccessToken;
    }
  } catch {}
  return undefined;
}

export interface PushMessage {
  title: string;
  body: string;
  data?: Record<string, unknown>;
  badge?: number;
  sound?: "default" | null;
  image?: string;
}

export async function sendPushToUser(userId: number, message: PushMessage): Promise<void> {
  try {
    const rows = await db.select().from(pushTokensTable).where(eq(pushTokensTable.userId, userId));
    if (!rows.length) return;

    const tokenRows = rows.filter((r) => r.token.startsWith("ExponentPushToken["));
    if (!tokenRows.length) return;

    const notifications = tokenRows.map((r) => ({
      to: r.token,
      title: message.title,
      body: message.body,
      data: {
        ...(message.data || {}),
        ...(message.image ? { senderAvatarUrl: message.image } : {}),
      },
      sound: message.sound !== undefined ? message.sound : "default",
      badge: message.badge,
      ...(message.image ? { image: message.image } : {}),
      mutableContent: true,
      priority: "high",
      channelId: "default",
    }));

    const chunks: typeof notifications[] = [];
    for (let i = 0; i < notifications.length; i += 100) {
      chunks.push(notifications.slice(i, i + 100));
    }

    const accessToken = getExpoAccessToken();
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json",
      "accept-encoding": "gzip, deflate",
    };
    if (accessToken) {
      headers["Authorization"] = `Bearer ${accessToken}`;
    }

    for (const chunk of chunks) {
      const resp = await fetch(EXPO_PUSH_URL, {
        method: "POST",
        headers,
        body: JSON.stringify(chunk),
      });

      if (!resp.ok) {
        console.error(`[Push] Expo API HTTP ${resp.status}:`, await resp.text());
        continue;
      }

      const json = await resp.json() as { data: { status: string; message?: string; details?: any }[] };
      const results = json.data || [];

      const badTokens: string[] = [];
      for (let i = 0; i < results.length; i++) {
        const result = results[i];
        if (result.status === "error") {
          const token = chunk[i]?.to;
          console.warn(`[Push] Ошибка доставки токену ${token}: ${result.message}`, result.details);
          if (result.details?.error === "DeviceNotRegistered" || result.message?.includes("DeviceNotRegistered")) {
            if (token) badTokens.push(token);
          }
        } else {
          console.log(`[Push] ✅ Отправлено токену ${chunk[i]?.to?.slice(0, 30)}...`);
        }
      }

      if (badTokens.length > 0) {
        await db.delete(pushTokensTable).where(inArray(pushTokensTable.token, badTokens));
        console.log(`[Push] Удалено ${badTokens.length} невалидных токенов`);
      }
    }
  } catch (e) {
    console.error("[Push] Ошибка:", e);
  }
}
