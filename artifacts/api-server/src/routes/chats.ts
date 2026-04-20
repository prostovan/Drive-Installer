import { Router, type IRouter } from "express";
import { randomBytes } from "crypto";
import { db } from "@workspace/db";
import { chatsTable, chatMembersTable, messagesTable, usersTable, channelAdminLogTable, reportsTable, joinRequestsTable } from "@workspace/db/schema";
import { eq, desc, and, ne, sql, gt, count, ilike, or, inArray, gte } from "drizzle-orm";
import { formatUser } from "./auth";
import { getTargetsWhereViewerIsContact } from "../lib/privacy";
import { requireAuth, type AuthRequest } from "../middlewares/auth";
import { formatMessage } from "./messages";

function generateInviteHash(): string {
  return randomBytes(12).toString("base64url");
}

async function logAdminAction(chatId: number, actorId: number, action: string, targetId?: number, details?: string) {
  try {
    await db.insert(channelAdminLogTable).values({ chatId, actorId, action, targetId: targetId ?? null, details: details ?? null });
  } catch {}
}

const router: IRouter = Router();

async function buildChatResponse(chat: any, currentUserId: number) {
  const members = await db.query.chatMembersTable.findMany({
    where: eq(chatMembersTable.chatId, chat.id),
    with: { user: true },
  });
  const memberUserIds = members.map((m: any) => m.userId).filter((id: number) => id !== currentUserId);
  const contactSet = await getTargetsWhereViewerIsContact(currentUserId, memberUserIds);
  const fmt = (u: any) => u ? formatUser(u, currentUserId, { viewerIsContact: contactSet.has(u.id) }) : null;
  const myMembership = members.find((m: any) => m.userId === currentUserId);
  let myMutedStatus = false;
  let myLastReadId = 0;
  try {
    const muteResult = await db.execute(sql`SELECT is_muted, COALESCE(last_read_message_id, 0) as last_read_message_id FROM chat_members WHERE chat_id = ${chat.id} AND user_id = ${currentUserId} LIMIT 1`);
    const rows = (muteResult as any).rows || muteResult;
    if (rows?.[0]) {
      myMutedStatus = rows[0].is_muted ?? false;
      myLastReadId = parseInt(rows[0].last_read_message_id) || 0;
    }
  } catch {}

  let lastMsg: any = null;
  if (chat.type === "channel" && chat.discussionEnabled) {
    // In channels with discussions, exclude comment replies (replies to posts in same channel)
    const r = await db.execute(sql`
      SELECT * FROM messages
      WHERE chat_id = ${chat.id} AND is_deleted = false
        AND (reply_to_id IS NULL OR reply_to_id NOT IN (SELECT id FROM messages WHERE chat_id = ${chat.id}))
      ORDER BY created_at DESC LIMIT 1
    `);
    const row = ((r as any).rows || r)?.[0];
    if (row) {
      lastMsg = {
        id: row.id, chatId: row.chat_id, senderId: row.sender_id,
        content: row.content, type: row.type,
        isEdited: row.is_edited, isDeleted: row.is_deleted, status: row.status,
        createdAt: row.created_at, updatedAt: row.updated_at,
      };
    }
  } else {
    lastMsg = await db.query.messagesTable.findFirst({
      where: and(eq(messagesTable.chatId, chat.id), eq(messagesTable.isDeleted, false)),
      orderBy: [desc(messagesTable.createdAt)],
    });
  }

  let chatName = chat.name;
  let chatAvatarUrl = chat.avatarUrl;
  if (chat.type === "saved") {
    chatName = "Избранное";
    chatAvatarUrl = null;
  } else if (chat.type === "direct") {
    const other = members.find((m: any) => m.userId !== currentUserId);
    if (other) {
      const formattedOther = fmt((other as any).user);
      chatName = `${(other as any).user.firstName} ${(other as any).user.lastName || ""}`.trim();
      chatAvatarUrl = formattedOther?.avatarUrl ?? null;
    }
  }

  let lastMessage = null;
  if (lastMsg) {
    const sender = await db.query.usersTable.findFirst({ where: eq(usersTable.id, lastMsg.senderId) });
    lastMessage = {
      id: lastMsg.id, chatId: lastMsg.chatId, senderId: lastMsg.senderId,
      sender: sender ? fmt(sender) : null,
      content: lastMsg.content, type: lastMsg.type,
      isEdited: lastMsg.isEdited, isDeleted: lastMsg.isDeleted,
      status: lastMsg.status,
      createdAt: lastMsg.createdAt, updatedAt: lastMsg.updatedAt,
    };
  }

  let pinnedMessage = null;
  if (chat.pinnedMessageId) {
    const pinned = await db.query.messagesTable.findFirst({ where: eq(messagesTable.id, chat.pinnedMessageId) });
    if (pinned) {
      const pinnedSender = await db.query.usersTable.findFirst({ where: eq(usersTable.id, pinned.senderId) });
      pinnedMessage = { id: pinned.id, content: pinned.content, type: pinned.type, sender: pinnedSender ? fmt(pinnedSender) : null };
    }
  }

  let myIsPinned = false;
  let myIsArchived = false;
  try {
    const pinResult = await db.execute(sql`SELECT is_pinned, is_archived FROM chat_members WHERE chat_id = ${chat.id} AND user_id = ${currentUserId} LIMIT 1`);
    const pinRows = (pinResult as any).rows || pinResult;
    if (pinRows?.[0]) {
      myIsPinned = pinRows[0].is_pinned ?? false;
      myIsArchived = pinRows[0].is_archived ?? false;
    }
  } catch {}

  const myRole = myMembership?.role;
  const isOwnerOrAdmin = myRole === "owner" || myRole === "admin";

  return {
    id: chat.id, type: chat.type, name: chatName,
    username: chat.username ?? null,
    description: chat.description, avatarUrl: chatAvatarUrl,
    isVerified: chat.isVerified ?? false,
    isScam: chat.isScam ?? false,
    isPinned: myIsPinned, isArchived: myIsArchived,
    isMuted: myMutedStatus,
    isPrivate: chat.isPrivate ?? false,
    discussionEnabled: chat.discussionEnabled ?? false,
    inviteHash: (isOwnerOrAdmin && chat.type === "channel") ? (chat.inviteHash ?? null) : undefined,
    pinnedMessageId: chat.pinnedMessageId || null,
    pinnedMessage,
    unreadCount: await (async () => {
        try {
          const result = await db.execute(sql`SELECT COUNT(*)::int as cnt FROM messages WHERE chat_id = ${chat.id} AND sender_id != ${currentUserId} AND status != 'read' AND is_deleted = false`);
          const rows = (result as any).rows || result;
          return parseInt(rows?.[0]?.cnt) || 0;
        } catch { return 0; }
      })(),
    lastMessage,
    subscriberCount: chat.subscriberCount ?? null,
    members: (() => {
      const isChannelChat = chat.type === "channel";
      const isAdminOrOwner = isOwnerOrAdmin;
      if (isChannelChat && !isAdminOrOwner) {
        return members.map((m: any) => ({ id: m.id, chatId: m.chatId, userId: m.userId, role: m.role, joinedAt: m.joinedAt }));
      }
      return members.map((m: any) => ({
        id: m.id, chatId: m.chatId, userId: m.userId, role: m.role,
        user: fmt(m.user), joinedAt: m.joinedAt,
      }));
    })(),
    createdAt: chat.createdAt, updatedAt: chat.updatedAt,
  };
}

// Saved Messages — get or create the user's self-chat
router.get("/chats/saved", requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.userId!;

    // Find existing saved chat for this user
    const existingMemberships = await db.query.chatMembersTable.findMany({
      where: eq(chatMembersTable.userId, userId),
      with: { chat: true },
    });
    const savedMembership = existingMemberships.find((m: any) => m.chat.type === "saved");

    if (savedMembership) {
      const response = await buildChatResponse((savedMembership as any).chat, userId);
      res.json(response);
      return;
    }

    // Create new saved chat
    const [newChat] = await db.insert(chatsTable).values({
      type: "saved" as any,
      name: "Избранное",
      isVerified: false, isScam: false, isPinned: false, isArchived: false, isPrivate: true,
    }).returning();

    await db.insert(chatMembersTable).values({ chatId: newChat.id, userId, role: "owner" });

    const response = await buildChatResponse(newChat, userId);
    res.json(response);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.get("/chats/search", requireAuth, async (req: AuthRequest, res) => {
  try {
    const q = ((req.query.q as string) || "").trim();
    if (!q) { res.json([]); return; }
    const chats = await db.execute(sql`
      SELECT * FROM chats
      WHERE type IN ('group', 'channel')
      AND (is_private = false OR is_private IS NULL)
      AND (name ILIKE ${'%' + q + '%'} OR username ILIKE ${'%' + q + '%'})
      LIMIT 20
    `);
    const rows = (chats as any).rows || chats;
    const results = await Promise.all(rows.map((c: any) => buildChatResponse(c, req.userId!)));
    const userId = req.userId!;
    let memberChatIds = new Set<number>();
    if (rows.length > 0) {
      const ids = rows.map((r: any) => r.id);
      const membershipRows = await db.execute(sql.raw(
        `SELECT chat_id FROM chat_members WHERE user_id = ${userId} AND chat_id IN (${ids.join(",")})`
      ));
      const memberRows = (membershipRows as any).rows || membershipRows;
      memberChatIds = new Set(memberRows.map((r: any) => Number(r.chat_id)));
    }
    res.json(results.map((r, i) => ({ ...r, isMember: memberChatIds.has(Number(rows[i].id)) })));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.get("/chats", requireAuth, async (req: AuthRequest, res) => {
  try {
    const memberships = await db.query.chatMembersTable.findMany({
      where: eq(chatMembersTable.userId, req.userId!),
      with: { chat: true },
    });

    const results = [];
    for (const m of memberships) {
      results.push(await buildChatResponse((m as any).chat, req.userId!));
    }
    results.sort((a, b) => new Date((b.lastMessage?.createdAt || b.updatedAt)).getTime() - new Date((a.lastMessage?.createdAt || a.updatedAt)).getTime());
    res.json(results);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.post("/chats", requireAuth, async (req: AuthRequest, res) => {
  try {
    const { type, name, memberIds, userId } = req.body;
    const currentUserId = req.userId!;

    if (type === "direct" && userId) {
      // 1. Быстрый поиск: оба пользователя — активные участники
      const myChats = await db.select().from(chatMembersTable).where(eq(chatMembersTable.userId, currentUserId));
      for (const m of myChats) {
        const otherInChat = await db.select().from(chatMembersTable)
          .where(and(eq(chatMembersTable.chatId, m.chatId), eq(chatMembersTable.userId, userId)));
        if (otherInChat.length > 0) {
          const chat = await db.query.chatsTable.findFirst({
            where: and(eq(chatsTable.id, m.chatId), eq(chatsTable.type, "direct")),
          });
          if (chat) {
            res.json(await buildChatResponse(chat, currentUserId));
            return;
          }
        }
      }
    }

    const isPrivate = (type === "channel") ? !!(req.body.isPrivate) : false;
    const rawUsername = (req.body.username || "").toString().toLowerCase().trim();
    const channelUsername = (type === "channel" && !isPrivate && rawUsername) ? rawUsername : null;
    const inviteHash = (type === "channel") ? generateInviteHash() : null;

    const [chat] = await db.insert(chatsTable).values({
      type, name: name || null,
      isPrivate,
      username: channelUsername || null,
      inviteHash,
    }).returning();
    const ids = [currentUserId, ...(memberIds || []), ...(userId ? [userId] : [])].filter((v, i, a) => a.indexOf(v) === i);
    await db.insert(chatMembersTable).values(
      ids.map((uid: number, idx: number) => ({
        chatId: chat.id, userId: uid, role: idx === 0 ? ("owner" as const) : ("member" as const),
      }))
    );

    res.status(201).json(await buildChatResponse(chat, currentUserId));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.get("/chats/by-username/:username", requireAuth, async (req: AuthRequest, res) => {
  try {
    const { username } = req.params;
    const chat = await db.query.chatsTable.findFirst({ where: ilike(chatsTable.username, String(username)) });
    if (!chat) { res.status(404).json({ error: "Не найдено" }); return; }
    const membership = await db.query.chatMembersTable.findFirst({
      where: and(eq(chatMembersTable.chatId, chat.id), eq(chatMembersTable.userId, req.userId!)),
    });
    res.json({ ...(await buildChatResponse(chat, req.userId!)), isMember: !!membership });
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.get("/chats/:chatId", requireAuth, async (req: AuthRequest, res) => {
  try {
    const chatId = parseInt(String(req.params.chatId));
    const chat = await db.query.chatsTable.findFirst({ where: eq(chatsTable.id, chatId) });
    if (!chat) { res.status(404).json({ error: "Чат не найден" }); return; }
    const membership = await db.query.chatMembersTable.findFirst({
      where: and(eq(chatMembersTable.chatId, chatId), eq(chatMembersTable.userId, req.userId!)),
    });
    // Каналы доступны для просмотра всем — для подписки / поиска
    if (!membership && chat.type !== "channel") {
      res.status(403).json({ error: "Нет доступа" }); return;
    }
    res.json({ ...(await buildChatResponse(chat, req.userId!)), isMember: !!membership });
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.post("/chats/:chatId/members", requireAuth, async (req: AuthRequest, res) => {
  try {
    const chatId = parseInt(String(req.params.chatId));
    const { userIds } = req.body as { userIds: number[] };
    const membership = await db.query.chatMembersTable.findFirst({
      where: and(eq(chatMembersTable.chatId, chatId), eq(chatMembersTable.userId, req.userId!)),
    });
    if (!membership || (membership.role !== "owner" && membership.role !== "admin")) {
      res.status(403).json({ error: "Нет прав для добавления участников" }); return;
    }
    if (!Array.isArray(userIds) || userIds.length === 0) {
      res.status(400).json({ error: "userIds обязателен" }); return;
    }
    for (const uid of userIds) {
      const exists = await db.query.chatMembersTable.findFirst({
        where: and(eq(chatMembersTable.chatId, chatId), eq(chatMembersTable.userId, uid)),
      });
      if (!exists) {
        await db.insert(chatMembersTable).values({ chatId, userId: uid, role: "member" });
      }
    }
    const chat = await db.query.chatsTable.findFirst({ where: eq(chatsTable.id, chatId) });
    res.json(await buildChatResponse(chat!, req.userId!));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.put("/chats/:chatId", requireAuth, async (req: AuthRequest, res) => {
  try {
    const chatId = parseInt(String(req.params.chatId));
    const membership = await db.query.chatMembersTable.findFirst({
      where: and(eq(chatMembersTable.chatId, chatId), eq(chatMembersTable.userId, req.userId!)),
    });
    if (!membership || (membership.role !== "owner" && membership.role !== "admin")) {
      res.status(403).json({ error: "Нет прав для редактирования" }); return;
    }
    const { name, description, avatarUrl, username, isPrivate, discussionEnabled } = req.body;
    const updates: any = { updatedAt: new Date() };
    if (name !== undefined) updates.name = name;
    if (description !== undefined) updates.description = description;
    if (avatarUrl !== undefined) updates.avatarUrl = avatarUrl;
    if (discussionEnabled !== undefined) updates.discussionEnabled = !!discussionEnabled;
    if (isPrivate !== undefined) {
      const chat = await db.query.chatsTable.findFirst({ where: eq(chatsTable.id, chatId) });
      if (chat?.type === "channel") {
        updates.isPrivate = !!isPrivate;
        if (isPrivate) {
          updates.username = null;
          if (!chat.inviteHash) updates.inviteHash = generateInviteHash();
        }
      }
    }
    if (username !== undefined) {
      const cleanUsername = username ? username.toLowerCase() : "";
      if (cleanUsername && !/^[a-z0-9_]{3,32}$/.test(cleanUsername)) {
        res.status(400).json({ error: "Юзернейм: только буквы, цифры и _ (3-32 символа)" }); return;
      }
      if (cleanUsername) {
        const existingChat = await db.query.chatsTable.findFirst({ where: ilike(chatsTable.username, cleanUsername) });
        if (existingChat && existingChat.id !== chatId) {
          res.status(409).json({ error: "Этот юзернейм уже занят" }); return;
        }
        const existingUser = await db.query.usersTable.findFirst({ where: ilike(usersTable.username, cleanUsername) });
        if (existingUser) {
          res.status(409).json({ error: "Этот юзернейм уже занят" }); return;
        }
      }
      updates.username = cleanUsername || null;
    }
    const [updated] = await db.update(chatsTable).set(updates).where(eq(chatsTable.id, chatId)).returning();
    if (updated?.type === "channel") {
      await logAdminAction(chatId, req.userId!, "channel_edited", undefined, JSON.stringify({ fields: Object.keys(updates).filter(k => k !== "updatedAt") }));
    }
    res.json(await buildChatResponse(updated, req.userId!));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.post("/chats/:chatId/pin", requireAuth, async (req: AuthRequest, res) => {
  try {
    const chatId = parseInt(String(req.params.chatId));
    const userId = req.userId!;
    const membership = await db.query.chatMembersTable.findFirst({
      where: and(eq(chatMembersTable.chatId, chatId), eq(chatMembersTable.userId, userId)),
    });
    if (!membership) { res.status(403).json({ error: "Нет доступа" }); return; }
    const rows = await db.execute(sql`SELECT is_pinned FROM chat_members WHERE chat_id = ${chatId} AND user_id = ${userId} LIMIT 1`);
    const r = ((rows as any).rows || rows)?.[0];
    const newVal = !(r?.is_pinned ?? false);
    await db.execute(sql`UPDATE chat_members SET is_pinned = ${newVal} WHERE chat_id = ${chatId} AND user_id = ${userId}`);
    res.json({ isPinned: newVal });
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.post("/chats/:chatId/archive", requireAuth, async (req: AuthRequest, res) => {
  try {
    const chatId = parseInt(String(req.params.chatId));
    const userId = req.userId!;
    const membership = await db.query.chatMembersTable.findFirst({
      where: and(eq(chatMembersTable.chatId, chatId), eq(chatMembersTable.userId, userId)),
    });
    if (!membership) { res.status(403).json({ error: "Нет доступа" }); return; }
    const rows = await db.execute(sql`SELECT is_archived FROM chat_members WHERE chat_id = ${chatId} AND user_id = ${userId} LIMIT 1`);
    const r = ((rows as any).rows || rows)?.[0];
    const newVal = !(r?.is_archived ?? false);
    await db.execute(sql`UPDATE chat_members SET is_archived = ${newVal} WHERE chat_id = ${chatId} AND user_id = ${userId}`);
    res.json({ isArchived: newVal });
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.post("/chats/:chatId/join", requireAuth, async (req: AuthRequest, res) => {
  try {
    const chatId = parseInt(String(req.params.chatId));
    const userId = req.userId!;
    const chat = await db.query.chatsTable.findFirst({ where: eq(chatsTable.id, chatId) });
    if (!chat || chat.type === "direct") { res.status(404).json({ error: "Не найдено" }); return; }
    const exists = await db.query.chatMembersTable.findFirst({
      where: and(eq(chatMembersTable.chatId, chatId), eq(chatMembersTable.userId, userId)),
    });
    if (!exists) {
      await db.insert(chatMembersTable).values({ chatId, userId, role: "member" });
    }
    res.json(await buildChatResponse(chat, userId));
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.post("/chats/:chatId/mute", requireAuth, async (req: AuthRequest, res) => {
  try {
    const chatId = parseInt(String(req.params.chatId));
    const userId = req.userId!;
    const membership = await db.query.chatMembersTable.findFirst({
      where: and(eq(chatMembersTable.chatId, chatId), eq(chatMembersTable.userId, userId)),
    });
    if (!membership) { res.status(403).json({ error: "Нет доступа" }); return; }
    const muteResult = await db.execute(sql`SELECT is_muted FROM chat_members WHERE chat_id = ${chatId} AND user_id = ${userId} LIMIT 1`);
    const rows = (muteResult as any).rows || muteResult;
    const currentMuted = rows?.[0]?.is_muted ?? false;
    const newMuted = !currentMuted;
    await db.execute(sql`UPDATE chat_members SET is_muted = ${newMuted} WHERE chat_id = ${chatId} AND user_id = ${userId}`);
    res.json({ isMuted: newMuted });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.post("/chats/:chatId/leave", requireAuth, async (req: AuthRequest, res) => {
  try {
    const chatId = parseInt(String(req.params.chatId));
    const chat = await db.query.chatsTable.findFirst({ where: eq(chatsTable.id, chatId) });
    if (!chat) { res.status(404).json({ error: "Чат не найден" }); return; }
    const membership = await db.query.chatMembersTable.findFirst({
      where: and(eq(chatMembersTable.chatId, chatId), eq(chatMembersTable.userId, req.userId!)),
    });
    if (!membership) { res.status(403).json({ error: "Вы не состоите в этом чате" }); return; }
    if (membership.role === "owner") { res.status(403).json({ error: "Владелец не может покинуть канал" }); return; }
    await db.delete(chatMembersTable).where(
      and(eq(chatMembersTable.chatId, chatId), eq(chatMembersTable.userId, req.userId!))
    );
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.delete("/chats/:chatId", requireAuth, async (req: AuthRequest, res) => {
  try {
    const chatId = parseInt(String(req.params.chatId));
    const chat = await db.query.chatsTable.findFirst({ where: eq(chatsTable.id, chatId) });
    if (!chat) { res.status(404).json({ error: "Чат не найден" }); return; }
    const membership = await db.query.chatMembersTable.findFirst({
      where: and(eq(chatMembersTable.chatId, chatId), eq(chatMembersTable.userId, req.userId!)),
    });
    if (!membership) { res.status(403).json({ error: "Нет доступа" }); return; }
    if (chat.type === "direct") {
      // Для прямого чата: помечаем все сообщения удалёнными и удаляем ОБОИХ участников
      // Это предотвращает появление пустого чата у второго участника или создание нового пустого при повторном открытии
      await db.update(messagesTable).set({ isDeleted: true }).where(eq(messagesTable.chatId, chatId));
      await db.delete(chatMembersTable).where(eq(chatMembersTable.chatId, chatId));
    } else if (chat.type === "channel") {
      // Для канала — только убираем текущего участника, сообщения принадлежат каналу
      await db.delete(chatMembersTable).where(and(eq(chatMembersTable.chatId, chatId), eq(chatMembersTable.userId, req.userId!)));
    } else {
      // Для группы — помечаем сообщения удалёнными и убираем текущего участника
      await db.update(messagesTable).set({ isDeleted: true }).where(eq(messagesTable.chatId, chatId));
      await db.delete(chatMembersTable).where(and(eq(chatMembersTable.chatId, chatId), eq(chatMembersTable.userId, req.userId!)));
    }
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.get("/chats/:chatId/admin-members", requireAuth, async (req: AuthRequest, res) => {
  try {
    const chatId = parseInt(String(req.params.chatId));
    const membership = await db.query.chatMembersTable.findFirst({
      where: and(eq(chatMembersTable.chatId, chatId), eq(chatMembersTable.userId, req.userId!)),
    });
    if (!membership || (membership.role !== "owner" && membership.role !== "admin")) {
      res.status(403).json({ error: "Нет прав" }); return;
    }
    const members = await db.query.chatMembersTable.findMany({
      where: eq(chatMembersTable.chatId, chatId),
      with: { user: true },
    });
    const targetIds = members.map((m: any) => m.userId).filter((id: number) => id !== req.userId);
    const contactSet = await getTargetsWhereViewerIsContact(req.userId, targetIds);
    res.json(members.map((m: any) => ({ id: m.id, userId: m.userId, role: m.role, joinedAt: m.joinedAt, user: m.user ? formatUser(m.user, req.userId, { viewerIsContact: contactSet.has(m.user.id) }) : null })));
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.delete("/chats/:chatId/members/:userId", requireAuth, async (req: AuthRequest, res) => {
  try {
    const chatId = parseInt(String(req.params.chatId));
    const targetUserId = parseInt(String(req.params.userId));
    const actorMembership = await db.query.chatMembersTable.findFirst({
      where: and(eq(chatMembersTable.chatId, chatId), eq(chatMembersTable.userId, req.userId!)),
    });
    if (!actorMembership || (actorMembership.role !== "owner" && actorMembership.role !== "admin")) {
      res.status(403).json({ error: "Нет прав" }); return;
    }
    const targetMembership = await db.query.chatMembersTable.findFirst({
      where: and(eq(chatMembersTable.chatId, chatId), eq(chatMembersTable.userId, targetUserId)),
    });
    if (!targetMembership) { res.status(404).json({ error: "Не найдено" }); return; }
    if (targetMembership.role === "owner") { res.status(403).json({ error: "Нельзя удалить владельца" }); return; }
    const targetUser = await db.query.usersTable.findFirst({ where: eq(usersTable.id, targetUserId) });
    await db.delete(chatMembersTable).where(and(eq(chatMembersTable.chatId, chatId), eq(chatMembersTable.userId, targetUserId)));
    // Если приватный канал — удаляем принятую заявку, чтобы требовать повторной подачи
    const kickedChat = await db.query.chatsTable.findFirst({ where: eq(chatsTable.id, chatId) });
    if (kickedChat?.isPrivate) {
      await db.delete(joinRequestsTable).where(and(eq(joinRequestsTable.chatId, chatId), eq(joinRequestsTable.userId, targetUserId)));
    }
    await logAdminAction(chatId, req.userId!, "kick", targetUserId, targetUser ? JSON.stringify({ name: targetUser.firstName, username: targetUser.username }) : undefined);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.put("/chats/:chatId/members/:userId/role", requireAuth, async (req: AuthRequest, res) => {
  try {
    const chatId = parseInt(String(req.params.chatId));
    const targetUserId = parseInt(String(req.params.userId));
    const { role } = req.body as { role: "admin" | "member" };
    if (!["admin", "member"].includes(role)) { res.status(400).json({ error: "Роль: admin или member" }); return; }
    const actorMembership = await db.query.chatMembersTable.findFirst({
      where: and(eq(chatMembersTable.chatId, chatId), eq(chatMembersTable.userId, req.userId!)),
    });
    if (!actorMembership || actorMembership.role !== "owner") {
      res.status(403).json({ error: "Только владелец может менять роли" }); return;
    }
    const targetMembership = await db.query.chatMembersTable.findFirst({
      where: and(eq(chatMembersTable.chatId, chatId), eq(chatMembersTable.userId, targetUserId)),
    });
    if (!targetMembership) { res.status(404).json({ error: "Не найдено" }); return; }
    if (targetMembership.role === "owner") { res.status(403).json({ error: "Нельзя изменить роль владельца" }); return; }
    const targetUser = await db.query.usersTable.findFirst({ where: eq(usersTable.id, targetUserId) });
    await db.update(chatMembersTable).set({ role }).where(and(eq(chatMembersTable.chatId, chatId), eq(chatMembersTable.userId, targetUserId)));
    const action = role === "admin" ? "promote" : "demote";
    await logAdminAction(chatId, req.userId!, action, targetUserId, targetUser ? JSON.stringify({ name: targetUser.firstName, username: targetUser.username }) : undefined);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.get("/chats/:chatId/admin-log", requireAuth, async (req: AuthRequest, res) => {
  try {
    const chatId = parseInt(String(req.params.chatId));
    const membership = await db.query.chatMembersTable.findFirst({
      where: and(eq(chatMembersTable.chatId, chatId), eq(chatMembersTable.userId, req.userId!)),
    });
    if (!membership || (membership.role !== "owner" && membership.role !== "admin")) {
      res.status(403).json({ error: "Нет прав" }); return;
    }
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const logs = await db.select().from(channelAdminLogTable)
      .where(and(eq(channelAdminLogTable.chatId, chatId), gte(channelAdminLogTable.createdAt, thirtyDaysAgo)))
      .orderBy(desc(channelAdminLogTable.createdAt))
      .limit(200);
    const actorIds = [...new Set(logs.map((l: any) => l.actorId))];
    const targetIds = [...new Set(logs.filter((l: any) => l.targetId).map((l: any) => l.targetId!))];
    const allIds = [...new Set([...actorIds, ...targetIds])];
    const users = allIds.length > 0
      ? await db.select().from(usersTable).where(inArray(usersTable.id, allIds))
      : [];
    const contactSet = await getTargetsWhereViewerIsContact(req.userId, allIds.filter((id: number) => id !== req.userId));
    const userMap: Record<number, any> = {};
    for (const u of users) userMap[u.id] = formatUser(u, req.userId, { viewerIsContact: contactSet.has(u.id) });
    res.json(logs.map((l: any) => ({
      id: l.id, action: l.action, details: l.details, createdAt: l.createdAt,
      actor: userMap[l.actorId] || null,
      target: l.targetId ? (userMap[l.targetId] || null) : null,
    })));
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.post("/chats/:chatId/report", requireAuth, async (req: AuthRequest, res) => {
  try {
    const targetChatId = parseInt(String(req.params.chatId));
    const { reason, comment } = req.body;
    if (!targetChatId || !reason) { res.status(400).json({ error: "Не хватает данных" }); return; }
    const validReasons = ["pornography", "drugs", "violence", "extremism", "fraud", "spam", "illegal_goods", "hate", "copyright", "other"];
    if (!validReasons.includes(reason)) { res.status(400).json({ error: "Неверная причина" }); return; }
    const [chat] = await db.select({ id: chatsTable.id, type: chatsTable.type })
      .from(chatsTable).where(eq(chatsTable.id, targetChatId)).limit(1);
    if (!chat) { res.status(404).json({ error: "Чат не найден" }); return; }
    const targetType = chat.type === "channel" ? "channel" : "chat";
    await db.insert(reportsTable).values({
      reporterUserId: req.userId!,
      targetType,
      targetChatId,
      reason,
      comment: comment?.trim() || null,
    });
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

// ── Invite link endpoints ─────────────────────────────────────────────────────

router.get("/chats/invite/:hash", async (req: any, res) => {
  try {
    const chat = await db.query.chatsTable.findFirst({ where: eq(chatsTable.inviteHash, String(req.params.hash)) });
    if (!chat) { res.status(404).json({ error: "Ссылка недействительна" }); return; }
    // Проверяем опциональную авторизацию — если пользователь уже член канала
    let isMember = false;
    let isPending = false;
    const rawToken = (req.headers["authorization"] as string | undefined)?.replace("Bearer ", "");
    if (rawToken) {
      const { verifyToken } = await import("../lib/jwt");
      const payload = verifyToken(rawToken);
      if (payload && typeof payload.userId === "number") {
        const membership = await db.query.chatMembersTable.findFirst({
          where: and(eq(chatMembersTable.chatId, chat.id), eq(chatMembersTable.userId, payload.userId)),
        });
        isMember = !!membership;
        if (!isMember && chat.isPrivate) {
          const jr = await db.query.joinRequestsTable.findFirst({
            where: and(eq(joinRequestsTable.chatId, chat.id), eq(joinRequestsTable.userId, payload.userId)),
          });
          isPending = jr?.status === "pending";
        }
      }
    }
    res.json({
      id: chat.id, name: chat.name, avatarUrl: chat.avatarUrl,
      description: chat.description, type: chat.type,
      isPrivate: chat.isPrivate, subscriberCount: chat.subscriberCount ?? 0,
      isMember, isPending,
    });
  } catch (e) { res.status(500).json({ error: "Ошибка сервера" }); }
});

router.post("/chats/invite/:hash/request", requireAuth, async (req: AuthRequest, res) => {
  try {
    const chat = await db.query.chatsTable.findFirst({ where: eq(chatsTable.inviteHash, String(req.params.hash)) });
    if (!chat) { res.status(404).json({ error: "Ссылка недействительна" }); return; }
    const userId = req.userId!;
    const existing = await db.query.chatMembersTable.findFirst({
      where: and(eq(chatMembersTable.chatId, chat.id), eq(chatMembersTable.userId, userId)),
    });
    if (existing) { res.json({ ok: true, alreadyMember: true }); return; }
    if (!chat.isPrivate) {
      await db.insert(chatMembersTable).values({ chatId: chat.id, userId, role: "member" });
      res.json({ ok: true, joined: true }); return;
    }
    const existingRequest = await db.query.joinRequestsTable.findFirst({
      where: and(eq(joinRequestsTable.chatId, chat.id), eq(joinRequestsTable.userId, userId)),
    });
    if (existingRequest) {
      if (existingRequest.status === "pending") { res.json({ ok: true, pending: true }); return; }
      if (existingRequest.status === "accepted") {
        await db.insert(chatMembersTable).values({ chatId: chat.id, userId, role: "member" }).onConflictDoNothing();
        res.json({ ok: true, joined: true }); return;
      }
      await db.update(joinRequestsTable).set({ status: "pending", updatedAt: new Date() })
        .where(eq(joinRequestsTable.id, existingRequest.id));
      res.json({ ok: true, pending: true }); return;
    }
    await db.insert(joinRequestsTable).values({ chatId: chat.id, userId });
    res.json({ ok: true, pending: true });
  } catch (e) { console.error(e); res.status(500).json({ error: "Ошибка сервера" }); }
});

// ── Join requests endpoints (owner/admin only) ────────────────────────────────

router.get("/chats/:chatId/join-requests", requireAuth, async (req: AuthRequest, res) => {
  try {
    const chatId = parseInt(String(req.params.chatId));
    const membership = await db.query.chatMembersTable.findFirst({
      where: and(eq(chatMembersTable.chatId, chatId), eq(chatMembersTable.userId, req.userId!)),
    });
    if (!membership || (membership.role !== "owner" && membership.role !== "admin")) {
      res.status(403).json({ error: "Нет прав" }); return;
    }
    const requests = await db.execute(sql`
      SELECT jr.id, jr.user_id, jr.status, jr.created_at,
             u.first_name, u.last_name, u.username, u.avatar_url
      FROM join_requests jr
      JOIN users u ON u.id = jr.user_id
      WHERE jr.chat_id = ${chatId} AND jr.status = 'pending'
      ORDER BY jr.created_at DESC
    `);
    const rows = (requests as any).rows || requests;
    res.json({ requests: rows, count: rows.length });
  } catch (e) { res.status(500).json({ error: "Ошибка сервера" }); }
});

router.post("/chats/:chatId/join-requests/:userId/accept", requireAuth, async (req: AuthRequest, res) => {
  try {
    const chatId = parseInt(String(req.params.chatId));
    const targetUserId = parseInt(String(req.params.userId));
    const membership = await db.query.chatMembersTable.findFirst({
      where: and(eq(chatMembersTable.chatId, chatId), eq(chatMembersTable.userId, req.userId!)),
    });
    if (!membership || (membership.role !== "owner" && membership.role !== "admin")) {
      res.status(403).json({ error: "Нет прав" }); return;
    }
    await db.update(joinRequestsTable).set({ status: "accepted", updatedAt: new Date() })
      .where(and(eq(joinRequestsTable.chatId, chatId), eq(joinRequestsTable.userId, targetUserId)));
    await db.insert(chatMembersTable).values({ chatId, userId: targetUserId, role: "member" }).onConflictDoNothing();
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: "Ошибка сервера" }); }
});

router.post("/chats/:chatId/join-requests/:userId/reject", requireAuth, async (req: AuthRequest, res) => {
  try {
    const chatId = parseInt(String(req.params.chatId));
    const targetUserId = parseInt(String(req.params.userId));
    const membership = await db.query.chatMembersTable.findFirst({
      where: and(eq(chatMembersTable.chatId, chatId), eq(chatMembersTable.userId, req.userId!)),
    });
    if (!membership || (membership.role !== "owner" && membership.role !== "admin")) {
      res.status(403).json({ error: "Нет прав" }); return;
    }
    await db.update(joinRequestsTable).set({ status: "rejected", updatedAt: new Date() })
      .where(and(eq(joinRequestsTable.chatId, chatId), eq(joinRequestsTable.userId, targetUserId)));
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: "Ошибка сервера" }); }
});

router.post("/chats/:chatId/regenerate-invite", requireAuth, async (req: AuthRequest, res) => {
  try {
    const chatId = parseInt(String(req.params.chatId));
    const membership = await db.query.chatMembersTable.findFirst({
      where: and(eq(chatMembersTable.chatId, chatId), eq(chatMembersTable.userId, req.userId!)),
    });
    if (!membership || membership.role !== "owner") { res.status(403).json({ error: "Нет прав" }); return; }
    const [updated] = await db.update(chatsTable)
      .set({ inviteHash: generateInviteHash(), updatedAt: new Date() })
      .where(eq(chatsTable.id, chatId)).returning();
    res.json({ inviteHash: updated.inviteHash });
  } catch (e) { res.status(500).json({ error: "Ошибка сервера" }); }
});

export default router;
