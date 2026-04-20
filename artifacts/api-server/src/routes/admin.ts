import { Router } from "express";
import { db } from "@workspace/db";
import { usersTable, messagesTable, chatsTable, chatMembersTable, reactionsTable, reportsTable } from "@workspace/db/schema";
import { eq, desc, ilike, or, count, and, sql, inArray, gte } from "drizzle-orm";
import { requireAuth, type AuthRequest } from "../middlewares/auth";
import { signToken } from "../lib/jwt";
import { Response } from "express";

async function getRequesterInfo(userId: number) {
  const [user] = await db.select({ isAdmin: usersTable.isAdmin, isSuperAdmin: usersTable.isSuperAdmin })
    .from(usersTable).where(eq(usersTable.id, userId)).limit(1);
  return user ?? null;
}

async function requireAdmin(req: AuthRequest, res: Response, next: any) {
  if (!req.userId) { res.status(401).json({ error: "Требуется авторизация" }); return; }
  const user = await getRequesterInfo(req.userId);
  if (!user?.isAdmin && !user?.isSuperAdmin) { res.status(403).json({ error: "Нет доступа" }); return; }
  next();
}

async function requireSuperAdmin(req: AuthRequest, res: Response, next: any) {
  if (!req.userId) { res.status(401).json({ error: "Требуется авторизация" }); return; }
  const user = await getRequesterInfo(req.userId);
  if (!user?.isSuperAdmin) { res.status(403).json({ error: "Только супер-администратор" }); return; }
  next();
}

const router = Router();

router.get("/admin/stats", requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const [totalRes] = await db.select({ count: count() }).from(usersTable).where(eq(usersTable.isBot, false));
    const [onlineRes] = await db.select({ count: count() }).from(usersTable)
      .where(and(eq(usersTable.isBot, false), eq(usersTable.isOnline, true)));
    const [todayRes] = await db.select({ count: count() }).from(usersTable)
      .where(and(eq(usersTable.isBot, false), sql`created_at >= now() - interval '24 hours'`));
    const [weekRes] = await db.select({ count: count() }).from(usersTable)
      .where(and(eq(usersTable.isBot, false), sql`created_at >= now() - interval '7 days'`));
    const [msgRes] = await db.select({ count: count() }).from(messagesTable).where(eq(messagesTable.isDeleted, false));
    const [adminRes] = await db.select({ count: count() }).from(usersTable).where(eq(usersTable.isAdmin, true));
    const [pendingReportsRes] = await db.select({ count: count() }).from(reportsTable).where(eq(reportsTable.status, "pending"));
    res.json({
      totalUsers: Number(totalRes.count),
      onlineUsers: Number(onlineRes.count),
      todayRegistrations: Number(todayRes.count),
      weekRegistrations: Number(weekRes.count),
      totalMessages: Number(msgRes.count),
      totalAdmins: Number(adminRes.count),
      pendingReports: Number(pendingReportsRes.count),
    });
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.get("/admin/users", requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const q = (req.query.q as string) || "";
    const limit = Math.min(parseInt((req.query.limit as string) || "50"), 100);
    const offset = parseInt((req.query.offset as string) || "0");
    const filterScam = req.query.scam === "true";
    const filterVerified = req.query.verified === "true";
    const filterAdmin = req.query.admin === "true";
    const filterOnline = req.query.online === "true";
    const filterToday = req.query.today === "true";
    const filterWeek = req.query.week === "true";

    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startOfWeek = new Date(now);
    startOfWeek.setDate(now.getDate() - 7);

    let conditions: any[] = [eq(usersTable.isBot, false)];
    if (q) conditions.push(or(ilike(usersTable.username, `%${q}%`), ilike(usersTable.firstName, `%${q}%`), ilike(usersTable.phone, `%${q}%`)));
    if (filterScam) conditions.push(eq(usersTable.isScam, true));
    if (filterVerified) conditions.push(eq(usersTable.isVerified, true));
    if (filterAdmin) conditions.push(eq(usersTable.isAdmin, true));
    if (filterOnline) conditions.push(eq(usersTable.isOnline, true));
    if (filterToday) conditions.push(gte(usersTable.createdAt, startOfToday));
    if (filterWeek) conditions.push(gte(usersTable.createdAt, startOfWeek));

    const users = await db.select({
      id: usersTable.id,
      firstName: usersTable.firstName,
      lastName: usersTable.lastName,
      username: usersTable.username,
      phone: usersTable.phone,
      avatarUrl: usersTable.avatarUrl,
      isVerified: usersTable.isVerified,
      isScam: usersTable.isScam,
      isAdmin: usersTable.isAdmin,
      isSuperAdmin: usersTable.isSuperAdmin,
      isOnline: usersTable.isOnline,
      lastSeen: usersTable.lastSeen,
      createdAt: usersTable.createdAt,
      bio: usersTable.bio,
    }).from(usersTable)
      .where(and(...conditions))
      .orderBy(desc(usersTable.createdAt))
      .limit(limit).offset(offset);

    res.json(users);
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.get("/admin/users/:id", requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const targetId = parseInt(String(req.params.id));
    const [user] = await db.select().from(usersTable).where(eq(usersTable.id, targetId)).limit(1);
    if (!user) return void res.status(404).json({ error: "Пользователь не найден" });

    const messages = await db.select().from(messagesTable)
      .where(eq(messagesTable.senderId, targetId))
      .orderBy(desc(messagesTable.createdAt)).limit(100);

    const [msgCountRes] = await db.select({ count: count() }).from(messagesTable).where(eq(messagesTable.senderId, targetId));
    const [deletedCountRes] = await db.select({ count: count() }).from(messagesTable)
      .where(and(eq(messagesTable.senderId, targetId), eq(messagesTable.isDeleted, true)));

    res.json({
      user: { ...user, passwordHash: undefined },
      messages,
      stats: {
        totalMessages: Number(msgCountRes.count),
        deletedMessages: Number(deletedCountRes.count),
      },
    });
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.put("/admin/users/:id", requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const targetId = parseInt(String(req.params.id));
    const { firstName, lastName, username, bio, phone } = req.body;
    const updates: any = { updatedAt: new Date() };
    if (firstName !== undefined) updates.firstName = firstName;
    if (lastName !== undefined) updates.lastName = lastName;
    if (username !== undefined) updates.username = username || null;
    if (bio !== undefined) updates.bio = bio || null;
    if (phone !== undefined) updates.phone = phone;

    const [updated] = await db.update(usersTable).set(updates)
      .where(eq(usersTable.id, targetId)).returning();
    if (!updated) return void res.status(404).json({ error: "Пользователь не найден" });
    res.json({ ...updated, passwordHash: undefined });
  } catch (e: any) {
    if (e?.code === "23505") return void res.status(400).json({ error: "Имя пользователя или телефон уже заняты" });
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.post("/admin/users/:id/ban", requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const targetId = parseInt(String(req.params.id));
    const { banReason, reportId } = req.body;
    if (!banReason) { res.status(400).json({ error: "Укажите причину блокировки" }); return; }
    const [target] = await db.select({ id: usersTable.id, isSuperAdmin: usersTable.isSuperAdmin }).from(usersTable).where(eq(usersTable.id, targetId)).limit(1);
    if (!target) { res.status(404).json({ error: "Пользователь не найден" }); return; }
    if (target.isSuperAdmin) { res.status(403).json({ error: "Нельзя заблокировать супер-администратора" }); return; }
    const updates: any = { isBanned: true, banReason, updatedAt: new Date() };
    if (reportId) updates.banReportId = reportId;
    const [updated] = await db.update(usersTable).set(updates).where(eq(usersTable.id, targetId)).returning();
    if (reportId) {
      await db.update(reportsTable).set({ status: "reviewed" }).where(eq(reportsTable.id, reportId));
    }
    res.json({ ok: true, user: updated });
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.post("/admin/users/:id/unban", requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const targetId = parseInt(String(req.params.id));
    const [updated] = await db.update(usersTable)
      .set({ isBanned: false, banReason: null, banReportId: null, updatedAt: new Date() })
      .where(eq(usersTable.id, targetId)).returning();
    if (!updated) { res.status(404).json({ error: "Пользователь не найден" }); return; }
    res.json({ ok: true, user: updated });
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.put("/admin/users/:id/badges", requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const targetId = parseInt(String(req.params.id));
    const requester = await getRequesterInfo(req.userId!);
    const isSuperAdmin = requester?.isSuperAdmin ?? false;

    // Fetch target user to check if they're a super admin
    const [target] = await db.select({ isSuperAdmin: usersTable.isSuperAdmin })
      .from(usersTable).where(eq(usersTable.id, targetId)).limit(1);
    if (!target) return void res.status(404).json({ error: "Пользователь не найден" });

    // Only super admin can modify super admin accounts (unless it's themselves)
    if (target.isSuperAdmin && targetId !== req.userId && !isSuperAdmin) {
      return void res.status(403).json({ error: "Нельзя изменить права супер-администратора" });
    }

    const { isVerified, isScam, isAdmin: makeAdmin } = req.body;
    const updates: any = { updatedAt: new Date() };

    // isVerified and isScam: any admin can set on anyone, including themselves
    if (isVerified !== undefined) {
      updates.isVerified = Boolean(isVerified);
    }
    if (isScam !== undefined) {
      updates.isScam = Boolean(isScam);
    }

    // isAdmin: any admin can grant/revoke admin rights, but cannot modify super admin accounts
    if (makeAdmin !== undefined) {
      if (target.isSuperAdmin) return void res.status(400).json({ error: "Нельзя изменить права супер-администратора" });
      updates.isAdmin = Boolean(makeAdmin);
    }

    const [updated] = await db.update(usersTable).set(updates)
      .where(eq(usersTable.id, targetId)).returning();
    if (!updated) return void res.status(404).json({ error: "Пользователь не найден" });
    res.json({ ...updated, passwordHash: undefined });
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

// Super admin only: set own verified/scam badges directly
router.put("/admin/self/badges", requireAuth, requireSuperAdmin, async (req: AuthRequest, res) => {
  try {
    const { isVerified, isScam } = req.body;
    const updates: any = { updatedAt: new Date() };
    if (isVerified !== undefined) updates.isVerified = Boolean(isVerified);
    if (isScam !== undefined) updates.isScam = Boolean(isScam);
    const [updated] = await db.update(usersTable).set(updates)
      .where(eq(usersTable.id, req.userId!)).returning();
    res.json({ ...updated, passwordHash: undefined });
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.post("/admin/impersonate/:id", requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const targetId = parseInt(String(req.params.id));
    const [target] = await db.select({ id: usersTable.id, firstName: usersTable.firstName })
      .from(usersTable).where(eq(usersTable.id, targetId)).limit(1);
    if (!target) return void res.status(404).json({ error: "Пользователь не найден" });

    const token = signToken({ userId: targetId, adminImpersonatedBy: req.userId } as any);
    res.json({ token, userId: targetId, firstName: target.firstName });
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.delete("/admin/users/:id/messages/:msgId", requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const msgId = parseInt(String(req.params.msgId));
    await db.update(messagesTable).set({ isDeleted: true }).where(eq(messagesTable.id, msgId));
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.get("/admin/chats", requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const q = (req.query.q as string) || "";
    const filterVerified = req.query.verified === "true";
    const filterScam = req.query.scam === "true";
    const filterType = req.query.type as string | undefined;

    const conditions: any[] = [];
    if (q) conditions.push(or(ilike(chatsTable.name, `%${q}%`), ilike(chatsTable.username, `%${q}%`)));
    if (filterVerified) conditions.push(eq(chatsTable.isVerified, true));
    if (filterScam) conditions.push(eq(chatsTable.isScam, true));
    if (filterType && ["group", "channel"].includes(filterType)) conditions.push(eq(chatsTable.type, filterType as any));
    else conditions.push(or(eq(chatsTable.type, "group"), eq(chatsTable.type, "channel")));

    const chats = await db.select({
      id: chatsTable.id, name: chatsTable.name, username: chatsTable.username,
      type: chatsTable.type, avatarUrl: chatsTable.avatarUrl, description: chatsTable.description,
      isVerified: chatsTable.isVerified, isScam: chatsTable.isScam,
      createdAt: chatsTable.createdAt,
    }).from(chatsTable)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(chatsTable.createdAt))
      .limit(100);

    const chatsWithCounts = await Promise.all(chats.map(async (chat) => {
      const [memberRes] = await db.select({ count: count() }).from(chatMembersTable).where(eq(chatMembersTable.chatId, chat.id));
      return { ...chat, memberCount: Number(memberRes?.count ?? 0) };
    }));

    res.json(chatsWithCounts);
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.get("/admin/chats/:id", requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const chatId = parseInt(String(req.params.id));
    const [chat] = await db.select().from(chatsTable).where(eq(chatsTable.id, chatId)).limit(1);
    if (!chat) return void res.status(404).json({ error: "Чат не найден" });

    const [memberCountRes] = await db.select({ count: count() }).from(chatMembersTable).where(eq(chatMembersTable.chatId, chatId));
    const [msgCountRes] = await db.select({ count: count() }).from(messagesTable).where(and(eq(messagesTable.chatId, chatId), eq(messagesTable.isDeleted, false)));

    res.json({
      chat,
      stats: {
        memberCount: Number(memberCountRes?.count ?? 0),
        messageCount: Number(msgCountRes?.count ?? 0),
      }
    });
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.put("/admin/chats/:id/badges", requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const chatId = parseInt(String(req.params.id));
    const { isVerified, isScam } = req.body;
    const updates: any = { updatedAt: new Date() };
    if (isVerified !== undefined) updates.isVerified = Boolean(isVerified);
    if (isScam !== undefined) updates.isScam = Boolean(isScam);

    const [updated] = await db.update(chatsTable).set(updates).where(eq(chatsTable.id, chatId)).returning();
    if (!updated) return void res.status(404).json({ error: "Чат не найден" });
    res.json(updated);
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.put("/admin/chats/:id", requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const chatId = parseInt(String(req.params.id));
    const { name, username, description } = req.body;
    const updates: any = { updatedAt: new Date() };
    if (name !== undefined) updates.name = name;
    if (username !== undefined) updates.username = username || null;
    if (description !== undefined) updates.description = description || null;

    const [updated] = await db.update(chatsTable).set(updates).where(eq(chatsTable.id, chatId)).returning();
    if (!updated) return void res.status(404).json({ error: "Чат не найден" });
    res.json(updated);
  } catch (e: any) {
    if (e?.code === "23505") return void res.status(400).json({ error: "Имя уже занято" });
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

// ─── Накрутка ────────────────────────────────────────────────────────────────

const REACTION_POOL = ["👍", "❤️", "🔥", "😍", "🎉", "👏", "🤩", "💯", "😂", "🥰"];
function pick<T>(arr: T[]): T { return arr[Math.floor(Math.random() * arr.length)]; }

// Список каналов для накрутки
router.get("/admin/boost/channels", requireAuth, requireAdmin, async (_req, res) => {
  try {
    const channels = await db.select({
      id: chatsTable.id,
      name: chatsTable.name,
      username: chatsTable.username,
      avatarUrl: chatsTable.avatarUrl,
      subscriberCount: chatsTable.subscriberCount,
    }).from(chatsTable).where(eq(chatsTable.type, "channel")).orderBy(desc(chatsTable.createdAt));
    res.json(channels);
  } catch (e) { res.status(500).json({ error: "Ошибка сервера" }); }
});

// Накрутка подписчиков
router.post("/admin/boost/subscribers", requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const { channelId, amount } = req.body;
    if (!channelId || !amount || amount < 1 || amount > 1_000_000) {
      return void res.status(400).json({ error: "Неверные параметры" });
    }
    const [updated] = await db.update(chatsTable)
      .set({ subscriberCount: sql`COALESCE(${chatsTable.subscriberCount}, 0) + ${amount}` })
      .where(and(eq(chatsTable.id, channelId), eq(chatsTable.type, "channel")))
      .returning({ id: chatsTable.id, subscriberCount: chatsTable.subscriberCount });
    if (!updated) return void res.status(404).json({ error: "Канал не найден" });
    res.json({ ok: true, subscriberCount: updated.subscriberCount });
  } catch (e) { res.status(500).json({ error: "Ошибка сервера" }); }
});

// Накрутка просмотров (на последних N сообщениях канала)
router.post("/admin/boost/views", requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const { channelId, amount, messageCount = 10 } = req.body;
    if (!channelId || !amount || amount < 1 || amount > 10_000_000) {
      return void res.status(400).json({ error: "Неверные параметры" });
    }
    const msgs = await db.select({ id: messagesTable.id })
      .from(messagesTable)
      .where(and(eq(messagesTable.chatId, channelId), eq(messagesTable.isDeleted, false)))
      .orderBy(desc(messagesTable.createdAt))
      .limit(Math.min(messageCount, 100));
    if (!msgs.length) return void res.status(404).json({ error: "Сообщений не найдено" });
    const ids = msgs.map(m => m.id);
    await db.update(messagesTable)
      .set({ viewCount: sql`${messagesTable.viewCount} + ${amount}` })
      .where(inArray(messagesTable.id, ids));
    res.json({ ok: true, updatedMessages: ids.length });
  } catch (e) { res.status(500).json({ error: "Ошибка сервера" }); }
});

// Накрутка реакций
router.post("/admin/boost/reactions", requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const { channelId, amount, messageCount = 10 } = req.body;
    if (!channelId || !amount || amount < 1 || amount > 100_000) {
      return void res.status(400).json({ error: "Неверные параметры" });
    }
    // Берём последние сообщения канала
    const msgs = await db.select({ id: messagesTable.id })
      .from(messagesTable)
      .where(and(eq(messagesTable.chatId, channelId), eq(messagesTable.isDeleted, false)))
      .orderBy(desc(messagesTable.createdAt))
      .limit(Math.min(messageCount, 100));
    if (!msgs.length) return void res.status(404).json({ error: "Сообщений не найдено" });

    // Берём реальных пользователей-участников (не ботов)
    const members = await db.select({ userId: chatMembersTable.userId })
      .from(chatMembersTable)
      .where(eq(chatMembersTable.chatId, channelId))
      .limit(500);

    // Если участников мало — используем всех пользователей системы
    let userIds = members.map(m => m.userId);
    if (userIds.length < 10) {
      const allUsers = await db.select({ id: usersTable.id }).from(usersTable).limit(500);
      userIds = allUsers.map(u => u.id);
    }
    if (!userIds.length) return void res.status(400).json({ error: "Нет пользователей для накрутки" });

    let placed = 0;
    let attempts = 0;
    const maxAttempts = amount * 3;

    while (placed < amount && attempts < maxAttempts) {
      attempts++;
      const msg = pick(msgs);
      const userId = pick(userIds);
      const emoji = pick(REACTION_POOL);
      try {
        await db.insert(reactionsTable).values({ messageId: msg.id, userId, emoji, isBoosted: true })
          .onConflictDoNothing();
        placed++;
      } catch {}
    }
    res.json({ ok: true, placed });
  } catch (e) { res.status(500).json({ error: "Ошибка сервера" }); }
});

router.get("/admin/reports", requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const targetType = (req.query.targetType as string) || "user";
    const status = (req.query.status as string) || "";
    const limit = Math.min(parseInt((req.query.limit as string) || "50"), 200);
    const offset = parseInt((req.query.offset as string) || "0");

    const conditions: any[] = [eq(reportsTable.targetType, targetType)];
    if (status) conditions.push(eq(reportsTable.status, status));

    const reports = await db
      .select({
        id: reportsTable.id,
        reason: reportsTable.reason,
        comment: reportsTable.comment,
        targetType: reportsTable.targetType,
        targetUserId: reportsTable.targetUserId,
        targetChatId: reportsTable.targetChatId,
        status: reportsTable.status,
        createdAt: reportsTable.createdAt,
        reporterUserId: reportsTable.reporterUserId,
        reporterFirstName: sql<string>`reporter.first_name`.as("reporterFirstName"),
        reporterLastName: sql<string>`reporter.last_name`.as("reporterLastName"),
        reporterUsername: sql<string>`reporter.username`.as("reporterUsername"),
        targetFirstName: sql<string>`target_user.first_name`.as("targetFirstName"),
        targetLastName: sql<string>`target_user.last_name`.as("targetLastName"),
        targetUsername: sql<string>`target_user.username`.as("targetUsername"),
        targetAvatarUrl: sql<string>`target_user.avatar_url`.as("targetAvatarUrl"),
        targetIsBanned: sql<boolean>`target_user.is_banned`.as("targetIsBanned"),
        chatTitle: sql<string>`target_chat.name`.as("chatTitle"),
        chatUsername: sql<string>`target_chat.username`.as("chatUsername"),
        chatAvatarUrl: sql<string>`target_chat.avatar_url`.as("chatAvatarUrl"),
      })
      .from(reportsTable)
      .leftJoin(sql`users reporter`, sql`reporter.id = ${reportsTable.reporterUserId}`)
      .leftJoin(sql`users target_user`, sql`target_user.id = ${reportsTable.targetUserId}`)
      .leftJoin(sql`chats target_chat`, sql`target_chat.id = ${reportsTable.targetChatId}`)
      .where(and(...conditions))
      .orderBy(desc(reportsTable.createdAt))
      .limit(limit)
      .offset(offset);

    const [totalRes] = await db.select({ count: count() }).from(reportsTable).where(and(...conditions));
    const [pendingRes] = await db.select({ count: count() }).from(reportsTable).where(eq(reportsTable.status, "pending"));

    res.json({ reports, total: Number(totalRes.count), pendingCount: Number(pendingRes.count) });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.put("/admin/reports/:id", requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const reportId = parseInt(String(req.params.id));
    const { status } = req.body;
    if (!["pending", "reviewed", "dismissed"].includes(status)) {
      res.status(400).json({ error: "Неверный статус" }); return;
    }
    const [updated] = await db.update(reportsTable).set({ status }).where(eq(reportsTable.id, reportId)).returning();
    if (!updated) { res.status(404).json({ error: "Жалоба не найдена" }); return; }
    res.json(updated);
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

export default router;
