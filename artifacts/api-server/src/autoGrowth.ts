/**
 * autoGrowth.ts
 * Background job: automatically grows view counts and adds reactions
 * for channel messages over time (simulates organic growth).
 *
 * - Views: each channel message posted in the last 24 h gets +N views
 *   every tick, reaching ~120 000 by end of day for fresh posts.
 * - Reactions: ~4 000 reactions/day distributed across recent messages,
 *   added gradually using real user IDs from the channel.
 */

import { db } from "@workspace/db";
import { messagesTable, chatsTable, chatMembersTable, reactionsTable } from "@workspace/db/schema";
import { eq, and, gte, sql, inArray } from "drizzle-orm";
import { getIo } from "./lib/socket";

const TICK_INTERVAL_MS = 8 * 60 * 1000;   // every 8 minutes
const VIEWS_PER_TICK   = 700;             // ~120k / day  (120000 / (24*60/8) ≈ 667)
const REACTIONS_PER_TICK = 23;           // ~4000 / day  (4000 / (24*60/8) ≈ 22)

const REACTION_POOL = ["👍", "❤️", "🔥", "😍", "🎉", "👏", "🤩", "💯", "😂", "🥰"];

function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

async function getChannelIds(): Promise<number[]> {
  const rows = await db
    .select({ id: chatsTable.id })
    .from(chatsTable)
    .where(eq(chatsTable.type, "channel"));
  return rows.map(r => r.id);
}

async function getRecentMessages(channelIds: number[]) {
  if (!channelIds.length) return [];
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  return db
    .select({ id: messagesTable.id, chatId: messagesTable.chatId, viewCount: messagesTable.viewCount })
    .from(messagesTable)
    .where(
      and(
        inArray(messagesTable.chatId, channelIds),
        gte(messagesTable.createdAt, since),
        eq(messagesTable.isDeleted, false),
      )
    );
}

async function getMemberUserIds(chatId: number): Promise<number[]> {
  const rows = await db
    .select({ userId: chatMembersTable.userId })
    .from(chatMembersTable)
    .where(eq(chatMembersTable.chatId, chatId));
  return rows.map(r => r.userId);
}

async function growViews(messages: { id: number; chatId: number; viewCount: number }[]) {
  if (!messages.length) return;
  const io = getIo();
  for (const msg of messages) {
    try {
      const delta = Math.floor(VIEWS_PER_TICK * (0.8 + Math.random() * 0.4));
      const updated = await db
        .update(messagesTable)
        .set({ viewCount: sql`${messagesTable.viewCount} + ${delta}` })
        .where(eq(messagesTable.id, msg.id))
        .returning({ viewCount: messagesTable.viewCount });
      const newCount = updated[0]?.viewCount ?? msg.viewCount + delta;
      io?.to(`chat:${msg.chatId}`).emit("message_view", {
        messageId: msg.id,
        chatId: msg.chatId,
        viewCount: newCount,
      });
    } catch {}
  }
}

async function growReactions(messages: { id: number; chatId: number }[]) {
  if (!messages.length) return;
  const io = getIo();

  const reactionsLeft = REACTIONS_PER_TICK;
  let placed = 0;

  for (const msg of messages) {
    if (placed >= reactionsLeft) break;
    const userIds = await getMemberUserIds(msg.chatId);
    if (!userIds.length) continue;

    const perMsg = Math.min(
      Math.max(1, Math.floor(reactionsLeft / messages.length)),
      3,
    );

    for (let i = 0; i < perMsg && placed < reactionsLeft; i++) {
      const userId = pick(userIds);
      const emoji  = pick(REACTION_POOL);
      try {
        const existing = await db
          .select({ id: reactionsTable.id })
          .from(reactionsTable)
          .where(
            and(
              eq(reactionsTable.messageId, msg.id),
              eq(reactionsTable.userId, userId),
              eq(reactionsTable.emoji, emoji),
            )
          )
          .limit(1);
        if (existing.length === 0) {
          await db.insert(reactionsTable).values({ messageId: msg.id, userId, emoji, isBoosted: true });
          placed++;
          io?.to(`chat:${msg.chatId}`).emit("reaction_update", { messageId: msg.id, chatId: msg.chatId });
        }
      } catch {}
    }
  }
}

async function tick() {
  try {
    const channelIds = await getChannelIds();
    const messages   = await getRecentMessages(channelIds);
    if (!messages.length) return;

    await Promise.all([
      growViews(messages),
      growReactions(messages),
    ]);
  } catch (err) {
    console.error("[AutoGrowth] tick error:", err);
  }
}

export function startAutoGrowth() {
  console.log("[AutoGrowth] started — views & reactions will grow every", TICK_INTERVAL_MS / 60000, "min");
  tick();
  setInterval(tick, TICK_INTERVAL_MS);
}
