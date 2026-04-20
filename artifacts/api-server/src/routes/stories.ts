import { Router } from "express";
import { db } from "@workspace/db";
import { storiesTable, storyViewsTable, chatMembersTable, hiddenStoryUsersTable, usersTable } from "@workspace/db/schema";
import { and, desc, eq, gt, inArray, sql } from "drizzle-orm";
import { requireAuth, getAuthUserId } from "../middlewares/auth";

const router = Router();

/** Always return a plain objectPath regardless of how mediaUrl was stored. */
function extractObjectPath(raw: string): string {
  if (!raw) return raw;
  // JSON format: {"objectPath":"/objects/...", "url":"..."}
  if (raw.trim().startsWith("{")) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed?.objectPath) return parsed.objectPath as string;
    } catch {}
  }
  // Full URL stored directly: strip the origin and /api/storage prefix
  if (raw.startsWith("http")) {
    try {
      const u = new URL(raw);
      const path = u.pathname.replace(/^\/api\/storage/, "");
      return path || raw;
    } catch {}
  }
  return raw;
}

// GET /stories — get stories from contacts (users with direct chats), excluding hidden users
router.get("/", requireAuth, async (req, res) => {
  const myId = (req as any).userId as number;

  const now = new Date();

  const myChats = await db.query.chatMembersTable.findMany({
    where: eq(chatMembersTable.userId, myId),
    with: { chat: { with: { members: true } } },
  });

  const contactUserIds = new Set<number>();
  for (const mc of myChats) {
    if (mc.chat?.type === "direct") {
      for (const member of mc.chat.members) {
        if (member.userId !== myId) contactUserIds.add(member.userId);
      }
    }
  }
  contactUserIds.add(myId);

  // Get hidden users
  const hiddenRows = await db.select({ hiddenUserId: hiddenStoryUsersTable.hiddenUserId })
    .from(hiddenStoryUsersTable)
    .where(eq(hiddenStoryUsersTable.userId, myId));
  const hiddenSet = new Set(hiddenRows.map(r => r.hiddenUserId));

  const userIds = Array.from(contactUserIds).filter(id => !hiddenSet.has(id));
  if (userIds.length === 0) return void res.json([]);

  const stories = await db.query.storiesTable.findMany({
    where: and(
      inArray(storiesTable.userId, userIds),
      gt(storiesTable.expiresAt, now)
    ),
    with: { user: true },
    orderBy: storiesTable.createdAt,
  });

  const views = await db.select({ storyId: storyViewsTable.storyId })
    .from(storyViewsTable)
    .where(eq(storyViewsTable.userId, myId));
  const viewedIds = new Set(views.map(v => v.storyId));

  const viewCounts = await db.select({
    storyId: storyViewsTable.storyId,
    count: sql<number>`count(*)::int`,
  }).from(storyViewsTable)
    .where(inArray(storyViewsTable.storyId, stories.map(s => s.id)))
    .groupBy(storyViewsTable.storyId);
  const viewCountMap = new Map(viewCounts.map(vc => [vc.storyId, vc.count]));

  const userMap = new Map<number, { userId: number; user: any; stories: any[] }>();
  for (const s of stories) {
    if (!userMap.has(s.userId)) {
      userMap.set(s.userId, {
        userId: s.userId,
        user: {
          id: s.user.id,
          firstName: s.user.firstName,
          lastName: s.user.lastName,
          username: s.user.username,
          avatarUrl: s.user.avatarUrl ?? null,
        },
        stories: [],
      });
    }
    userMap.get(s.userId)!.stories.push({
      id: s.id,
      mediaUrl: extractObjectPath(s.mediaUrl),
      blurhash: s.blurhash ?? null,
      thumbData: s.thumbData ?? null,
      type: s.type,
      caption: s.caption,
      expiresAt: s.expiresAt,
      createdAt: s.createdAt,
      viewed: viewedIds.has(s.id),
      viewCount: viewCountMap.get(s.id) || 0,
    });
  }

  const result = Array.from(userMap.values()).sort((a, b) => {
    if (a.userId === myId) return -1;
    if (b.userId === myId) return 1;
    const aAllViewed = a.stories.every(s => s.viewed);
    const bAllViewed = b.stories.every(s => s.viewed);
    if (!aAllViewed && bAllViewed) return -1;
    if (aAllViewed && !bAllViewed) return 1;
    return 0;
  });

  res.json(result);
});

// GET /stories/mine — own publications (permanent stories pinned to profile).
// Regular 24h stories are excluded: once they expire from the bar they should
// disappear from the profile too, just like in Telegram.
router.get("/mine", requireAuth, async (req, res) => {
  const myId = (req as any).userId as number;

  // "Permanent" publications are stored with expiresAt far in the future
  // (year 2125). Use a generous threshold (now + 1 year) to separate them
  // from ordinary 24h stories.
  const permanentThreshold = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);

  const stories = await db.query.storiesTable.findMany({
    where: and(
      eq(storiesTable.userId, myId),
      gt(storiesTable.expiresAt, permanentThreshold),
    ),
    orderBy: desc(storiesTable.createdAt),
  });

  const storyIds = stories.map(s => s.id);
  const viewCounts = storyIds.length === 0 ? [] : await db.select({
    storyId: storyViewsTable.storyId,
    count: sql<number>`count(*)::int`,
  }).from(storyViewsTable)
    .where(inArray(storyViewsTable.storyId, storyIds))
    .groupBy(storyViewsTable.storyId);
  const viewCountMap = new Map(viewCounts.map(vc => [vc.storyId, vc.count]));

  res.json(stories.map(s => ({
    id: s.id,
    mediaUrl: extractObjectPath(s.mediaUrl),
    blurhash: s.blurhash ?? null,
    thumbData: s.thumbData ?? null,
    type: s.type,
    caption: s.caption,
    expiresAt: s.expiresAt,
    createdAt: s.createdAt,
    viewCount: viewCountMap.get(s.id) || 0,
  })));
});

// POST /stories — create a story / publication
router.post("/", requireAuth, async (req, res) => {
  const myId = (req as any).userId as number;
  const { mediaUrl, blurhash, thumbData, type = "image", caption, permanent } = req.body;
  if (!mediaUrl) return void res.status(400).json({ error: "mediaUrl required" });

  // Publications are permanent (100 years); regular stories expire in 24h
  const expiresAt = permanent
    ? new Date("2125-01-01T00:00:00.000Z")
    : new Date(Date.now() + 24 * 60 * 60 * 1000);

  const [story] = await db.insert(storiesTable).values({
    userId: myId,
    mediaUrl,
    blurhash: blurhash ?? null,
    thumbData: thumbData ?? null,
    type,
    caption,
    expiresAt,
  }).returning();

  res.json(story);
});

// DELETE /stories/:id
router.delete("/:id", requireAuth, async (req, res) => {
  const myId = (req as any).userId as number;
  const storyId = Number(req.params.id);
  const story = await db.query.storiesTable.findFirst({ where: eq(storiesTable.id, storyId) });
  if (!story || story.userId !== myId) return void res.status(403).json({ error: "Forbidden" });
  await db.delete(storiesTable).where(eq(storiesTable.id, storyId));
  res.json({ ok: true });
});

// GET /stories/:id/viewers — list who viewed this story (owner only)
router.get("/:id/viewers", requireAuth, async (req, res) => {
  const myId = (req as any).userId as number;
  const storyId = Number(req.params.id);

  const story = await db.query.storiesTable.findFirst({
    where: eq(storiesTable.id, storyId),
  });

  if (!story) return void res.status(404).json({ error: "Not found" });
  if (story.userId !== myId) return void res.status(403).json({ error: "Forbidden" });

  const rows = await db
    .select({
      id: usersTable.id,
      firstName: usersTable.firstName,
      lastName: usersTable.lastName,
      username: usersTable.username,
      avatarUrl: usersTable.avatarUrl,
      viewedAt: storyViewsTable.createdAt,
    })
    .from(storyViewsTable)
    .innerJoin(usersTable, eq(usersTable.id, storyViewsTable.userId))
    .where(eq(storyViewsTable.storyId, storyId))
    .orderBy(storyViewsTable.createdAt);

  res.json(rows.map(r => ({
    id: r.id,
    firstName: r.firstName,
    lastName: r.lastName,
    username: r.username,
    avatarUrl: r.avatarUrl ?? null,
    viewedAt: r.viewedAt,
  })));
});

// POST /stories/:id/view
router.post("/:id/view", requireAuth, async (req, res) => {
  const myId = (req as any).userId as number;
  const storyId = Number(req.params.id);
  await db.insert(storyViewsTable).values({ storyId, userId: myId }).onConflictDoNothing();
  res.json({ ok: true });
});

// POST /stories/hide/:userId — hide stories from a user
router.post("/hide/:userId", requireAuth, async (req, res) => {
  const myId = (req as any).userId as number;
  const hiddenUserId = Number(req.params.userId);
  if (hiddenUserId === myId) return void res.status(400).json({ error: "Cannot hide own stories" });
  await db.insert(hiddenStoryUsersTable).values({ userId: myId, hiddenUserId }).onConflictDoNothing();
  res.json({ ok: true });
});

// DELETE /stories/hide/:userId — unhide stories from a user
router.delete("/hide/:userId", requireAuth, async (req, res) => {
  const myId = (req as any).userId as number;
  const hiddenUserId = Number(req.params.userId);
  await db.delete(hiddenStoryUsersTable).where(
    and(eq(hiddenStoryUsersTable.userId, myId), eq(hiddenStoryUsersTable.hiddenUserId, hiddenUserId))
  );
  res.json({ ok: true });
});

export default router;
