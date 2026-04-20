import { httpServer } from "./app";
import { runAutoBackup, runPeriodicExport } from "./autoBackup";
import { startAutoGrowth } from "./autoGrowth";
import { ensureBotFather } from "./lib/botfather";
import { db } from "@workspace/db";
import { usersTable, userAvatarsTable } from "@workspace/db/schema";
import { eq, desc, and } from "drizzle-orm";

// On server start every previously-connected socket is dead, so any user
// marked online in the DB is stale. Reset everyone (except bots) to offline —
// real clients will mark themselves online again as their sockets reconnect.
async function resetStaleOnlineFlags() {
  try {
    const res = await db.update(usersTable)
      .set({ isOnline: false, lastSeen: new Date() })
      .where(and(eq(usersTable.isOnline, true), eq(usersTable.isBot, false)))
      .returning({ id: usersTable.id });
    if (res.length > 0) console.log(`[OnlineReset] cleared stale online flag for ${res.length} users`);
  } catch (e) {
    console.error("[OnlineReset] error:", e);
  }
}

const rawPort = process.env["PORT"];
if (!rawPort) throw new Error("PORT environment variable is required but was not provided.");
const port = Number(rawPort);
if (Number.isNaN(port) || port <= 0) throw new Error(`Invalid PORT value: "${rawPort}"`);

async function restoreMissingAvatars() {
  const rows = await db.select().from(userAvatarsTable);
  const byUser = new Map<number, typeof rows>();
  for (const row of rows) {
    const list = byUser.get(row.userId) ?? [];
    list.push(row);
    byUser.set(row.userId, list);
  }

  let updated = 0;
  for (const [userId, avatars] of byUser) {
    const user = await db.query.usersTable.findFirst({ where: eq(usersTable.id, userId) });
    if (!user || user.avatarUrl) continue;
    const main = avatars.find((a) => a.isMain) ?? avatars[0];
    if (!main?.avatarUrl) continue;
    await db.update(usersTable).set({ avatarUrl: main.avatarUrl, updatedAt: new Date() }).where(eq(usersTable.id, userId));
    updated++;
  }

  if (updated > 0) console.log(`[AvatarRestore] restored ${updated} missing avatar urls`);
}

async function restoreMissingAvatarVideos() {
  const rows = await db.select().from(userAvatarsTable);
  const byUser = new Map<number, typeof rows>();
  for (const row of rows) {
    const list = byUser.get(row.userId) ?? [];
    list.push(row);
    byUser.set(row.userId, list);
  }

  let updated = 0;
  for (const [userId, avatars] of byUser) {
    const user = await db.query.usersTable.findFirst({ where: eq(usersTable.id, userId) });
    if (!user || user.avatarVideoUrl) continue;
    const latest = avatars.sort((a, b) => desc(a.createdAt as any, b.createdAt as any) as any)[0];
    const candidate = (latest as any)?.avatarVideoUrl ?? (latest as any)?.videoUrl ?? null;
    if (!candidate) continue;
    await db.update(usersTable).set({ avatarVideoUrl: candidate, updatedAt: new Date() }).where(eq(usersTable.id, userId));
    updated++;
  }

  if (updated > 0) console.log(`[AvatarRestore] restored ${updated} missing avatar videos`);
}

// Авто-бэкап / авто-восстановление при каждом запуске
resetStaleOnlineFlags();
restoreMissingAvatars().catch(err => {
  console.error("[AvatarRestore] error:", err);
});
restoreMissingAvatarVideos().catch(err => {
  console.error("[AvatarVideoRestore] error:", err);
});
runAutoBackup().catch(err => {
  console.error("[AutoBackup] Неожиданная ошибка:", err);
});

httpServer.listen(port, () => {
  console.log(`Server listening on port ${port}`);
  startAutoGrowth();
  ensureBotFather().then(id => console.log(`[BotFather] ready, userId=${id}`)).catch(console.error);

  // Периодический бэкап каждые 30 минут (чтобы новые файлы и сообщения не терялись)
  const BACKUP_INTERVAL_MS = 30 * 60 * 1000;
  setInterval(() => {
    runPeriodicExport().catch(err => {
      console.error("[AutoBackup] Ошибка периодического бэкапа:", err);
    });
  }, BACKUP_INTERVAL_MS);
});
