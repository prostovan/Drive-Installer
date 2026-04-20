import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import { messagesTable, usersTable, chatMembersTable, chatsTable, reactionsTable, messageViewsTable, botsTable } from "@workspace/db/schema";
import { eq, and, lt, desc, ne, inArray, sql } from "drizzle-orm";
import { formatUser } from "./auth";
import { getTargetsWhereViewerIsContact } from "../lib/privacy";
import { requireAuth, type AuthRequest } from "../middlewares/auth";
import { getIo } from "../lib/socket";
import { sendPushToUser } from "../lib/push";
import { handleBotFatherMessage, ensureBotFather } from "../lib/botfather";
import { queueUpdate, deliverWebhook, formatTgMessage } from "./bots";

const router: IRouter = Router();

const transcribeInFlight = new Map<number, Promise<string>>();

// ─── Helper: get reactions for a single message (SQL GROUP BY, no full scan) ──
async function getReactions(messageId: number): Promise<{ emoji: string; count: number; userIds: number[] }[]> {
  const result = await db.execute(
    sql`SELECT emoji, COUNT(*)::int AS count,
          COALESCE(ARRAY_AGG(user_id) FILTER (WHERE NOT is_boosted), '{}') AS user_ids
        FROM reactions
        WHERE message_id = ${messageId}
        GROUP BY emoji`
  ) as any;
  return (result.rows as { emoji: string; count: number; user_ids: number[] }[])
    .map(r => ({ emoji: r.emoji, count: r.count, userIds: r.user_ids ?? [] }));
}

// ─── Batch format: one DB round-trip per entity type instead of N+1 ───────────
export async function batchFormatMessages(msgs: any[], opts?: { includeCommentCounts?: boolean; viewerId?: number }): Promise<any[]> {
  if (msgs.length === 0) return [];
  const viewerId = opts?.viewerId;

  // 1. All senders in one query
  const senderIds = [...new Set(msgs.map(m => m.senderId).filter(Boolean))];
  const senders = senderIds.length
    ? await db.select().from(usersTable).where(inArray(usersTable.id, senderIds))
    : [];
  const senderMap = new Map(senders.map(u => [u.id, u]));

  // 2. All reply messages in one query
  const replyIds = [...new Set(msgs.map(m => m.replyToId).filter(Boolean))];
  const replyMsgs = replyIds.length
    ? await db.select().from(messagesTable).where(inArray(messagesTable.id, replyIds))
    : [];
  const replyMap = new Map(replyMsgs.map(r => [r.id, r]));

  // 3. All reply senders in one query
  const replySenderIds = [...new Set(replyMsgs.map(r => r.senderId).filter(Boolean))];
  const replySenders = replySenderIds.length
    ? await db.select().from(usersTable).where(inArray(usersTable.id, replySenderIds))
    : [];
  const replySenderMap = new Map(replySenders.map(u => [u.id, u]));

  // 4. All reactions — grouped in SQL to avoid fetching thousands of raw rows.
  //    Returns one row per (message_id, emoji) with count + real user_ids array.
  const msgIds = msgs.map(m => m.id);
  type ReactionRow = { message_id: number; emoji: string; count: number; user_ids: number[] | null };
  const rawReactionRows: ReactionRow[] = msgIds.length
    ? (await db.execute(
        sql`SELECT message_id, emoji, COUNT(*)::int AS count,
              COALESCE(ARRAY_AGG(user_id) FILTER (WHERE NOT is_boosted), '{}') AS user_ids
            FROM reactions
            WHERE message_id = ANY(${sql.raw(`ARRAY[${msgIds.join(",")}]`)})
            GROUP BY message_id, emoji`
      ) as any).rows
    : [];

  // Build a map: messageId → already-grouped reaction list
  const reactionsMap = new Map<number, { emoji: string; count: number; userIds: number[] }[]>();
  for (const r of rawReactionRows) {
    const mid = r.message_id;
    if (!reactionsMap.has(mid)) reactionsMap.set(mid, []);
    reactionsMap.get(mid)!.push({ emoji: r.emoji, count: r.count, userIds: r.user_ids ?? [] });
  }

  // 5. All forwarded users in one query
  const fwdUserIds = [...new Set(msgs.map(m => m.forwardedFromUserId).filter(Boolean))];
  const fwdUsers = fwdUserIds.length
    ? await db.select().from(usersTable).where(inArray(usersTable.id, fwdUserIds))
    : [];
  const fwdUserMap = new Map(fwdUsers.map(u => [u.id, u]));

  // 6. All forwarded chats in one query
  const fwdChatIds = [...new Set(msgs.map(m => m.forwardedFromChatId).filter(Boolean))];
  const fwdChats = fwdChatIds.length
    ? await db.select().from(chatsTable).where(inArray(chatsTable.id, fwdChatIds))
    : [];
  const fwdChatMap = new Map(fwdChats.map(c => [c.id, c]));

  // 7. Comment counts (only for channel posts when requested)
  const commentCountMap = new Map<number, number>();
  if (opts?.includeCommentCounts && msgIds.length) {
    const rows = (await db.execute(
      sql`SELECT reply_to_id, COUNT(*)::int AS cnt
          FROM messages
          WHERE reply_to_id = ANY(${sql.raw(`ARRAY[${msgIds.join(",")}]`)})
            AND is_deleted = false
          GROUP BY reply_to_id`
    ) as any).rows as { reply_to_id: number; cnt: number }[];
    for (const r of rows) commentCountMap.set(r.reply_to_id, r.cnt);
  }

  // Compute contact set for all involved user IDs (sender, reply sender, forward user)
  const allUserIds = [
    ...senderIds,
    ...replySenderIds,
    ...fwdUserIds,
  ].filter((id, i, a) => id !== viewerId && a.indexOf(id) === i);
  const contactSet = await getTargetsWhereViewerIsContact(viewerId, allUserIds);
  const fmt = (u: any) => u ? formatUser(u, viewerId, { viewerIsContact: contactSet.has(u.id) }) : null;

  return msgs.map(msg => {
    const sender = senderMap.get(msg.senderId);

    let replyTo = null;
    if (msg.replyToId) {
      const reply = replyMap.get(msg.replyToId);
      if (reply) {
        const rs = replySenderMap.get(reply.senderId);
        replyTo = { id: reply.id, chatId: reply.chatId, senderId: reply.senderId, sender: rs ? fmt(rs) : null, content: reply.content, type: reply.type, mediaUrl: reply.mediaUrl };
      }
    }

    // reactionsMap уже содержит сгруппированные данные из SQL GROUP BY
    const reactions = reactionsMap.get(msg.id) || [];

    let forwardedFrom = null;
    if (msg.supportSourceChatId && sender) {
      forwardedFrom = fmt(sender);
    } else if (msg.forwardedFromUserId) {
      const fu = fwdUserMap.get(msg.forwardedFromUserId);
      if (fu) forwardedFrom = fmt(fu);
    }

    let forwardedFromChat = null;
    if (msg.forwardedFromChatId) {
      const fc = fwdChatMap.get(msg.forwardedFromChatId);
      if (fc) forwardedFromChat = { id: fc.id, name: fc.name, avatarUrl: fc.avatarUrl, type: fc.type };
    }

    return {
      id: msg.id, chatId: msg.chatId, senderId: msg.senderId,
      sender: sender ? fmt(sender) : null,
      content: msg.content, type: msg.type, mediaUrl: msg.mediaUrl,
      mediaBlurhash: msg.mediaBlurhash ?? null,
      replyToId: msg.replyToId, replyTo,
      forwardedFrom, forwardedFromChat,
      isEdited: msg.isEdited, isDeleted: msg.isDeleted,
      status: msg.status, reactions,
      inlineKeyboard: msg.inlineKeyboard ?? null,
      viewCount: msg.viewCount ?? 0,
      commentCount: commentCountMap.get(msg.id) ?? 0,
      transcription: msg.transcription ?? null,
      createdAt: msg.createdAt, updatedAt: msg.updatedAt,
    };
  });
}

// Kept for single-message use (new message, edit, etc.)
export async function formatMessage(msg: any, viewerId?: number) {
  const [result] = await batchFormatMessages([msg], { viewerId });
  return result;
}

router.get("/chats/:chatId/messages", requireAuth, async (req: AuthRequest, res) => {
  try {
    const chatId = parseInt(String(req.params.chatId));
    const membership = await db.query.chatMembersTable.findFirst({
      where: and(eq(chatMembersTable.chatId, chatId), eq(chatMembersTable.userId, req.userId!)),
    });
    if (!membership) {
      // Каналы можно читать без подписки
      const chatCheck = await db.query.chatsTable.findFirst({ where: eq(chatsTable.id, chatId) });
      if (chatCheck?.type !== "channel") {
        res.status(403).json({ error: "Нет доступа" }); return;
      }
    }

    const limit = parseInt(req.query.limit as string) || 40;
    const before = req.query.before ? parseInt(req.query.before as string) : undefined;
    const replyToFilter = req.query.replyToId ? parseInt(req.query.replyToId as string) : undefined;

    const chatRow = await db.query.chatsTable.findFirst({ where: eq(chatsTable.id, chatId) });
    const discussionEnabled = !!chatRow?.discussionEnabled;
    const isChannel = chatRow?.type === "channel";

    const whereClauses: any[] = [
      eq(messagesTable.chatId, chatId),
      eq(messagesTable.isDeleted, false),
      ...(before ? [lt(messagesTable.id, before)] : []),
    ];
    if (replyToFilter) {
      // Recursive CTE: return ALL messages whose reply-chain terminates at replyToFilter
      const threadRows = (await db.execute(sql`
        WITH RECURSIVE thread AS (
          SELECT * FROM messages
          WHERE chat_id = ${chatId} AND reply_to_id = ${replyToFilter} AND is_deleted = false
          UNION
          SELECT m.* FROM messages m
          INNER JOIN thread t ON m.reply_to_id = t.id
          WHERE m.chat_id = ${chatId} AND m.is_deleted = false
        )
        SELECT * FROM thread ORDER BY created_at ASC LIMIT ${limit}
      `) as any).rows;
      const camel = threadRows.map((r: any) => ({
        id: r.id, chatId: r.chat_id, senderId: r.sender_id,
        content: r.content, type: r.type, mediaUrl: r.media_url, mediaBlurhash: r.media_blurhash,
        replyToId: r.reply_to_id, forwardedFromUserId: r.forwarded_from_user_id, forwardedFromChatId: r.forwarded_from_chat_id,
        supportSourceChatId: r.support_source_chat_id,
        isEdited: r.is_edited, isDeleted: r.is_deleted, status: r.status,
        inlineKeyboard: r.inline_keyboard, viewCount: r.view_count,
        createdAt: r.created_at, updatedAt: r.updated_at,
      }));
      res.json(await batchFormatMessages(camel, { viewerId: req.userId }));
      return;
    }
    if (isChannel && discussionEnabled) {
      // In main channel feed, hide comment replies pointing to another message in same channel
      whereClauses.push(sql`(reply_to_id IS NULL OR reply_to_id NOT IN (SELECT id FROM messages WHERE chat_id = ${chatId}))`);
    }

    const messages = await db.select().from(messagesTable)
      .where(and(...whereClauses))
      .orderBy(desc(messagesTable.createdAt))
      .limit(limit);

    const formatted = await batchFormatMessages(messages.reverse(), {
      includeCommentCounts: isChannel && discussionEnabled && !replyToFilter,
      viewerId: req.userId,
    });
    res.json(formatted);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.post("/chats/:chatId/messages", requireAuth, async (req: AuthRequest, res) => {
  try {
    const chatId = parseInt(String(req.params.chatId));
    const { content, type, mediaUrl, mediaBlurhash, replyToId } = req.body;

    const [membership, chat] = await Promise.all([
      db.query.chatMembersTable.findFirst({
        where: and(eq(chatMembersTable.chatId, chatId), eq(chatMembersTable.userId, req.userId!)),
      }),
      db.query.chatsTable.findFirst({ where: eq(chatsTable.id, chatId) }),
    ]);
    if (!membership) { res.status(403).json({ error: "Нет доступа" }); return; }
    if (chat?.type === "channel" && membership.role !== "owner" && membership.role !== "admin") {
      // Allow non-admin comment only when discussion is enabled and replyToId targets a post in this channel
      let allowed = false;
      if (chat.discussionEnabled && replyToId) {
        const target = await db.query.messagesTable.findFirst({
          where: and(eq(messagesTable.id, Number(replyToId)), eq(messagesTable.chatId, chatId), eq(messagesTable.isDeleted, false)),
        });
        if (target) allowed = true;
      }
      if (!allowed) {
        res.status(403).json({ error: "Только администраторы могут писать в канале" }); return;
      }
    }

    const BOT_USER_ID = parseInt(process.env.CONNECT_BOT_USER_ID || "0") || -1;
    const SUPPORT_BOT_USER_ID = parseInt(process.env.SUPPORT_BOT_USER_ID || "0") || -1;
    const HOMISCR_USER_ID = parseInt(process.env.ADMIN_USER_ID || "2");

    if (chat?.type === "direct") {
      const allMembers = await db.select().from(chatMembersTable).where(eq(chatMembersTable.chatId, chatId));
      const isConnectBotDm = BOT_USER_ID > 0 && allMembers.some(m => m.userId === BOT_USER_ID);
      const isSupportBotDm = SUPPORT_BOT_USER_ID > 0 && allMembers.some(m => m.userId === SUPPORT_BOT_USER_ID);

      // ── Connect bot DM ───────────────────────────────────────────────────────
      if (isConnectBotDm) {
        if (req.userId !== HOMISCR_USER_ID) {
          res.status(201).json({ id: -1, chatId, senderId: req.userId!, content, type: type || "text", status: "sent", createdAt: new Date().toISOString() });
          return;
        }

        const [msg] = await db.insert(messagesTable).values({
          chatId, senderId: req.userId!,
          content: content || null, type: type || "text",
          mediaUrl: mediaUrl || null, mediaBlurhash: mediaBlurhash || null, replyToId: replyToId || null,
          status: "sent",
        }).returning();
        await db.update(chatsTable).set({ updatedAt: new Date() }).where(eq(chatsTable.id, chatId));
        const formatted = await formatMessage(msg);
        const io = getIo();
        if (io) {
          io.to(`chat:${chatId}`).emit("new_message", formatted);
          for (const m of allMembers) {
            io.to(`user:${m.userId}`).emit("new_message", formatted);
          }
        }

        const botDmChats = await db.execute(sql`
          SELECT cm.chat_id, cm.user_id
          FROM chat_members cm
          JOIN chat_members bot_cm ON bot_cm.chat_id = cm.chat_id AND bot_cm.user_id = ${BOT_USER_ID}
          JOIN chats c ON c.id = cm.chat_id AND c.type = 'direct'
          WHERE cm.user_id != ${BOT_USER_ID} AND cm.chat_id != ${chatId}
        `);
        const otherBotChats = (botDmChats as any).rows || botDmChats;

        for (const row of otherBotChats) {
          const bcId = row.chat_id;
          const [bcMsg] = await db.insert(messagesTable).values({
            chatId: bcId, senderId: req.userId!,
            content: content || null, type: type || "text",
            mediaUrl: mediaUrl || null, mediaBlurhash: mediaBlurhash || null, replyToId: null,
            status: "sent",
          }).returning();
          await db.update(chatsTable).set({ updatedAt: new Date() }).where(eq(chatsTable.id, bcId));
          const bcFormatted = await formatMessage(bcMsg);
          if (io) {
            io.to(`chat:${bcId}`).emit("new_message", bcFormatted);
            io.to(`user:${row.user_id}`).emit("new_message", bcFormatted);
            io.to(`user:${HOMISCR_USER_ID}`).emit("new_message", bcFormatted);
          }
        }

        res.status(201).json(formatted);
        return;
      }

      // ── Support bot DM ───────────────────────────────────────────────────────
      if (isSupportBotDm) {
        const io = getIo();

        if (req.userId !== HOMISCR_USER_ID) {
          // Regular user → save in their DM + forward to homiscr's inbox
          const [userMsg] = await db.insert(messagesTable).values({
            chatId, senderId: req.userId!,
            content: content || null, type: type || "text",
            mediaUrl: mediaUrl || null, mediaBlurhash: mediaBlurhash || null, replyToId: replyToId || null,
            status: "sent",
          }).returning();
          await db.update(chatsTable).set({ updatedAt: new Date() }).where(eq(chatsTable.id, chatId));
          const userFormatted = await formatMessage(userMsg);

          if (io) {
            io.to(`chat:${chatId}`).emit("new_message", userFormatted);
            for (const m of allMembers) {
              io.to(`user:${m.userId}`).emit("new_message", userFormatted);
            }
          }

          // Find or create homiscr's DM with support bot
          const homiscrSupportChats = await db.execute(sql`
            SELECT cm.chat_id
            FROM chat_members cm
            JOIN chat_members hm ON hm.chat_id = cm.chat_id AND hm.user_id = ${HOMISCR_USER_ID}
            JOIN chats c ON c.id = cm.chat_id AND c.type = 'direct'
            WHERE cm.user_id = ${SUPPORT_BOT_USER_ID}
            LIMIT 1
          `);
          const homiscrSupportRows = (homiscrSupportChats as any).rows || homiscrSupportChats;

          let homiscrChatId: number;
          if (homiscrSupportRows.length > 0) {
            homiscrChatId = homiscrSupportRows[0].chat_id;
          } else {
            const [hChat] = await db.insert(chatsTable).values({ type: "direct" }).returning();
            await db.insert(chatMembersTable).values([
              { chatId: hChat.id, userId: SUPPORT_BOT_USER_ID, role: "member" },
              { chatId: hChat.id, userId: HOMISCR_USER_ID, role: "member" },
            ]);
            homiscrChatId = hChat.id;
          }

          const [relayMsg] = await db.insert(messagesTable).values({
            chatId: homiscrChatId, senderId: req.userId!,
            content: content || null, type: type || "text",
            mediaUrl: mediaUrl || null, mediaBlurhash: mediaBlurhash || null, replyToId: null,
            supportSourceChatId: chatId,
            status: "sent",
          }).returning();
          await db.update(chatsTable).set({ updatedAt: new Date() }).where(eq(chatsTable.id, homiscrChatId));
          const relayFormatted = await formatMessage(relayMsg);

          if (io) {
            io.to(`chat:${homiscrChatId}`).emit("new_message", relayFormatted);
            io.to(`user:${HOMISCR_USER_ID}`).emit("new_message", relayFormatted);
          }

          // Auto-reply from support bot confirming message received
          setTimeout(async () => {
            try {
              const autoText = "Ваше сообщение направлено Администрации приложения. В скором времени они вам ответят. Заранее спасибо за ожидание!";
              const [autoMsg] = await db.insert(messagesTable).values({
                chatId, senderId: SUPPORT_BOT_USER_ID,
                content: autoText, type: "text", status: "sent",
              }).returning();
              await db.update(chatsTable).set({ updatedAt: new Date() }).where(eq(chatsTable.id, chatId));
              const autoFormatted = await formatMessage(autoMsg);
              const ioNow = getIo();
              if (ioNow) {
                ioNow.to(`chat:${chatId}`).emit("new_message", autoFormatted);
                for (const m of allMembers) {
                  ioNow.to(`user:${m.userId}`).emit("new_message", autoFormatted);
                }
              }
              sendPushToUser(req.userId!, {
                title: "Поддержка Connect",
                body: autoText,
                data: { chatId, messageId: autoMsg.id, type: "new_message" },
                sound: "default",
              });
            } catch {}
          }, 1500);

          res.status(201).json(userFormatted);
          return;
        }

        // homiscr is replying → save in his inbox + if reply targets a relayed message, route to origin user
        const [homiscrMsg] = await db.insert(messagesTable).values({
          chatId, senderId: req.userId!,
          content: content || null, type: type || "text",
          mediaUrl: mediaUrl || null, mediaBlurhash: mediaBlurhash || null, replyToId: replyToId || null,
          status: "sent",
        }).returning();
        await db.update(chatsTable).set({ updatedAt: new Date() }).where(eq(chatsTable.id, chatId));
        const homiscrFormatted = await formatMessage(homiscrMsg);

        if (io) {
          io.to(`chat:${chatId}`).emit("new_message", homiscrFormatted);
          for (const m of allMembers) {
            io.to(`user:${m.userId}`).emit("new_message", homiscrFormatted);
          }
        }

        // If replying to a relayed message, route the reply to the original user's chat
        if (replyToId) {
          const originalMsg = await db.query.messagesTable.findFirst({ where: eq(messagesTable.id, replyToId) });
          if (originalMsg?.supportSourceChatId) {
            const sourceChatId = originalMsg.supportSourceChatId;
            const [replyMsg] = await db.insert(messagesTable).values({
              chatId: sourceChatId, senderId: SUPPORT_BOT_USER_ID,
              content: content || null, type: type || "text",
              mediaUrl: mediaUrl || null, mediaBlurhash: mediaBlurhash || null, replyToId: null,
              status: "sent",
            }).returning();
            await db.update(chatsTable).set({ updatedAt: new Date() }).where(eq(chatsTable.id, sourceChatId));
            const replyFormatted = await formatMessage(replyMsg);

            const sourceMembers = await db.select().from(chatMembersTable).where(eq(chatMembersTable.chatId, sourceChatId));
            if (io) {
              io.to(`chat:${sourceChatId}`).emit("new_message", replyFormatted);
              for (const m of sourceMembers) {
                io.to(`user:${m.userId}`).emit("new_message", replyFormatted);
              }
            }

            const userMember = sourceMembers.find(m => m.userId !== SUPPORT_BOT_USER_ID);
            if (userMember) {
              const senderName = "Поддержка Connect";
              const pushBody = type === "image" ? "Фото" : type === "album" ? "Альбом" : type === "video" ? "Видео" : type === "audio" ? "Голосовое" : (content || "Сообщение");
              sendPushToUser(userMember.userId, {
                title: senderName, body: pushBody,
                data: { chatId: sourceChatId, messageId: replyMsg.id, type: "new_message" },
                sound: "default",
              });
            }
          }
        }

        res.status(201).json(homiscrFormatted);
        return;
      }

      // ── Bot DM — route message to bot update queue + BotFather ────────────
      const botMember = allMembers.find(m => m.userId !== req.userId!);
      if (botMember) {
        const [botUser, senderUser] = await Promise.all([
          db.query.usersTable.findFirst({ where: eq(usersTable.id, botMember.userId) }),
          db.query.usersTable.findFirst({ where: eq(usersTable.id, req.userId!) }),
        ]);
        if (botUser?.isBot) {
          const [userMsg] = await db.insert(messagesTable).values({
            chatId, senderId: req.userId!,
            content: content || null, type: type || "text",
            mediaUrl: mediaUrl || null, mediaBlurhash: mediaBlurhash || null, replyToId: replyToId || null,
            status: "sent",
          }).returning();
          db.update(chatsTable).set({ updatedAt: new Date() }).where(eq(chatsTable.id, chatId)).catch(() => {});

          const userFormatted = {
            id: userMsg.id, chatId: userMsg.chatId, senderId: userMsg.senderId,
            sender: senderUser ? formatUser(senderUser, req.userId) : null,
            content: userMsg.content, type: userMsg.type, mediaUrl: userMsg.mediaUrl,
            mediaBlurhash: userMsg.mediaBlurhash ?? null,
            replyToId: userMsg.replyToId, replyTo: null,
            forwardedFrom: null, forwardedFromChat: null,
            isEdited: false, isDeleted: false, status: userMsg.status, reactions: [],
            inlineKeyboard: null, viewCount: 0,
            createdAt: userMsg.createdAt, updatedAt: userMsg.updatedAt,
          };

          const io = getIo();
          if (io) {
            io.to(`chat:${chatId}`).emit("new_message", userFormatted);
            io.to(`user:${req.userId!}`).emit("new_message", userFormatted);
          }

          res.status(201).json(userFormatted);

          const bfUserId = await ensureBotFather();
          if (botUser.id === bfUserId) {
            handleBotFatherMessage(req.userId!, chatId, content || "").catch(console.error);
          } else {
            const bot = await db.query.botsTable.findFirst({ where: eq(botsTable.userId, botUser.id) });
            if (bot) {
              const update = { message: formatTgMessage(userMsg, senderUser, chat) };
              queueUpdate(bot.id, "message", update).catch(console.error);
              deliverWebhook(bot, { update_id: Date.now(), ...update }).catch(console.error);
            }
          }
          return;
        }
      }
    }

    const [msg] = await db.insert(messagesTable).values({
      chatId, senderId: req.userId!,
      content: content || null, type: type || "text",
      mediaUrl: mediaUrl || null, mediaBlurhash: mediaBlurhash || null, replyToId: replyToId || null,
      status: "sent",
    }).returning();

    await db.update(chatsTable).set({ updatedAt: new Date() }).where(eq(chatsTable.id, chatId));

    const formatted = await formatMessage(msg);

    const io = getIo();

    const otherMembers = await db.select().from(chatMembersTable)
      .where(and(eq(chatMembersTable.chatId, chatId), ne(chatMembersTable.userId, req.userId!)));

    console.log(`[msg] chatId=${chatId} sender=${req.userId} type=${chat?.type} otherMembers=${otherMembers.map(m => m.userId)} io=${!!io}`);

    if (io) {
      let target = io.to(`chat:${chatId}`).to(`user:${req.userId!}`);
      for (const member of otherMembers) {
        const room = io.sockets.adapter.rooms.get(`user:${member.userId}`);
        const socketCount = room?.size ?? 0;
        console.log(`[msg] emitting to user:${member.userId}, sockets in room: ${socketCount}`);
        target = target.to(`user:${member.userId}`);
      }
      target.emit("new_message", formatted);
    }

    const sender = formatted.sender;
    const senderName = sender ? `${sender.firstName}${sender.lastName ? " " + sender.lastName : ""}` : "Неизвестный";
    const pushBody = type === "image" ? "Фото"
      : type === "album" ? "Альбом"
      : type === "video" ? "Видео"
      : type === "audio" ? "Голосовое"
      : type === "video_note" ? "Видеосообщение"
      : type === "document" ? "Файл"
      : type === "sticker" ? (content || "Стикер")
      : (content || "Сообщение");

    const senderAvatarUrl = sender?.avatarUrl || undefined;

    // Always send push to users with registered tokens — mobile OS suppresses if app is in foreground
    for (const member of otherMembers) {
      try {
        const muteRes = await db.execute(sql`SELECT is_muted FROM chat_members WHERE chat_id = ${chatId} AND user_id = ${member.userId} LIMIT 1`);
        const isMuted = ((muteRes as any).rows || muteRes)?.[0]?.is_muted ?? false;
        if (!isMuted) {
          sendPushToUser(member.userId, {
            title: senderName,
            body: pushBody,
            data: { chatId, messageId: msg.id, type: "new_message" },
            sound: "default",
            image: senderAvatarUrl,
          });
        }
      } catch {
        sendPushToUser(member.userId, {
          title: senderName,
          body: pushBody,
          data: { chatId, messageId: msg.id, type: "new_message" },
          sound: "default",
          image: senderAvatarUrl,
        });
      }
    }

    res.status(201).json(formatted);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.post("/chats/:chatId/messages/read", requireAuth, async (req: AuthRequest, res) => {
  try {
    const chatId = parseInt(String(req.params.chatId));

    const updated = await db.update(messagesTable)
      .set({ status: "read", updatedAt: new Date() })
      .where(and(
        eq(messagesTable.chatId, chatId),
        ne(messagesTable.senderId, req.userId!),
      ))
      .returning({ id: messagesTable.id, senderId: messagesTable.senderId });

    const io = getIo();
    if (io && updated.length > 0) {
      io.to(`chat:${chatId}`).emit("messages_read", { chatId, readerId: req.userId });
      const senderIds = [...new Set(updated.map(m => m.senderId))];
      for (const sid of senderIds) {
        io.to(`user:${sid}`).emit("messages_read", { chatId, readerId: req.userId });
      }
    }

    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.put("/chats/:chatId/messages/:messageId", requireAuth, async (req: AuthRequest, res) => {
  try {
    const messageId = parseInt(String(req.params.messageId));
    const { content } = req.body;

    const [msg] = await db.update(messagesTable)
      .set({ content, isEdited: true, updatedAt: new Date() })
      .where(and(eq(messagesTable.id, messageId), eq(messagesTable.senderId, req.userId!)))
      .returning();

    if (!msg) { res.status(404).json({ error: "Не найдено" }); return; }
    const formatted = await formatMessage(msg);
    const io = getIo();
    if (io) {
      io.to(`chat:${msg.chatId}`).emit("message_updated", formatted);
      const members = await db.select().from(chatMembersTable).where(eq(chatMembersTable.chatId, msg.chatId));
      for (const m of members) {
        io.to(`user:${m.userId}`).emit("message_updated", formatted);
      }
    }
    res.json(formatted);
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.delete("/chats/:chatId/messages/:messageId", requireAuth, async (req: AuthRequest, res) => {
  try {
    const messageId = parseInt(String(req.params.messageId));
    const chatId = parseInt(String(req.params.chatId));
    const BOT_USER_ID = 6;
    const HOMISCR_USER_ID = 2;

    const membership = await db.query.chatMembersTable.findFirst({
      where: and(eq(chatMembersTable.chatId, chatId), eq(chatMembersTable.userId, req.userId!)),
    });
    if (!membership) { res.status(403).json({ error: "Нет доступа" }); return; }

    await db.update(messagesTable)
      .set({ isDeleted: true, updatedAt: new Date() })
      .where(and(eq(messagesTable.id, messageId), eq(messagesTable.senderId, req.userId!)));

    const io = getIo();
    if (io) {
      io.to(`chat:${chatId}`).emit("message_deleted", { messageId, chatId });
      const members = await db.select().from(chatMembersTable).where(eq(chatMembersTable.chatId, chatId));
      for (const m of members) {
        io.to(`user:${m.userId}`).emit("message_deleted", { messageId, chatId });
      }
    }

    if (req.userId === HOMISCR_USER_ID) {
      const chatMembers = await db.select().from(chatMembersTable).where(eq(chatMembersTable.chatId, chatId));
      const isBotDm = chatMembers.some(m => m.userId === BOT_USER_ID);

      if (isBotDm) {
        const deletedMsg = await db.query.messagesTable.findFirst({ where: eq(messagesTable.id, messageId) });
        const msgContent = deletedMsg?.content;

        const otherBotChats = await db.execute(sql`
          SELECT cm.chat_id, cm.user_id
          FROM chat_members cm
          JOIN chat_members bot_cm ON bot_cm.chat_id = cm.chat_id AND bot_cm.user_id = ${BOT_USER_ID}
          JOIN chats c ON c.id = cm.chat_id AND c.type = 'direct'
          WHERE cm.user_id != ${BOT_USER_ID} AND cm.chat_id != ${chatId}
        `);
        const rows = (otherBotChats as any).rows || otherBotChats;

        for (const row of rows) {
          const bcId = row.chat_id;
          const twin = await db.query.messagesTable.findFirst({
            where: and(
              eq(messagesTable.chatId, bcId),
              eq(messagesTable.senderId, HOMISCR_USER_ID),
              eq(messagesTable.isDeleted, false),
              ...(msgContent ? [eq(messagesTable.content, msgContent)] : [])
            ),
          });
          if (twin) {
            await db.update(messagesTable)
              .set({ isDeleted: true, updatedAt: new Date() })
              .where(eq(messagesTable.id, twin.id));
            if (io) {
              io.to(`chat:${bcId}`).emit("message_deleted", { messageId: twin.id, chatId: bcId });
              io.to(`user:${row.user_id}`).emit("message_deleted", { messageId: twin.id, chatId: bcId });
              io.to(`user:${HOMISCR_USER_ID}`).emit("message_deleted", { messageId: twin.id, chatId: bcId });
            }
          }
        }
      }
    }

    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.post("/chats/:chatId/messages/:messageId/pin", requireAuth, async (req: AuthRequest, res) => {
  try {
    const chatId = parseInt(String(req.params.chatId));
    const messageId = parseInt(String(req.params.messageId));

    const membership = await db.query.chatMembersTable.findFirst({
      where: and(eq(chatMembersTable.chatId, chatId), eq(chatMembersTable.userId, req.userId!)),
    });
    if (!membership) { res.status(403).json({ error: "Нет доступа" }); return; }

    const msg = await db.query.messagesTable.findFirst({ where: eq(messagesTable.id, messageId) });
    if (!msg || msg.chatId !== chatId) { res.status(404).json({ error: "Сообщение не найдено" }); return; }

    const chat = await db.query.chatsTable.findFirst({ where: eq(chatsTable.id, chatId) });
    const isAlreadyPinned = chat?.pinnedMessageId === messageId;

    await db.update(chatsTable)
      .set({ pinnedMessageId: isAlreadyPinned ? null : messageId, updatedAt: new Date() })
      .where(eq(chatsTable.id, chatId));

    const io = getIo();
    if (io) {
      const payload = { chatId, pinnedMessageId: isAlreadyPinned ? null : messageId, message: isAlreadyPinned ? null : await formatMessage(msg) };
      io.to(`chat:${chatId}`).emit("message_pinned", payload);
      const members = await db.select().from(chatMembersTable).where(eq(chatMembersTable.chatId, chatId));
      for (const m of members) {
        io.to(`user:${m.userId}`).emit("message_pinned", payload);
      }
    }

    res.json({ ok: true, pinned: !isAlreadyPinned });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.post("/chats/:chatId/messages/:messageId/forward", requireAuth, async (req: AuthRequest, res) => {
  try {
    const messageId = parseInt(String(req.params.messageId));
    const { targetChatId, comment } = req.body;
    if (!targetChatId) { res.status(400).json({ error: "targetChatId обязателен" }); return; }

    const tid = parseInt(targetChatId);
    const membership = await db.query.chatMembersTable.findFirst({
      where: and(eq(chatMembersTable.chatId, tid), eq(chatMembersTable.userId, req.userId!)),
    });
    if (!membership) { res.status(403).json({ error: "Нет доступа к чату назначения" }); return; }

    const original = await db.query.messagesTable.findFirst({ where: eq(messagesTable.id, messageId) });
    if (!original) { res.status(404).json({ error: "Сообщение не найдено" }); return; }

    // Определяем откуда переслано: из канала или от пользователя
    const originalChat = await db.query.chatsTable.findFirst({ where: eq(chatsTable.id, original.chatId) });
    const forwardedFromChatId = originalChat?.type === "channel" ? originalChat.id : null;
    const forwardedFromUserId = forwardedFromChatId ? null : original.senderId;

    const [msg] = await db.insert(messagesTable).values({
      chatId: tid,
      senderId: req.userId!,
      content: original.content,
      type: original.type,
      mediaUrl: original.mediaUrl,
      status: "sent",
      forwardedFromUserId,
      forwardedFromChatId,
    }).returning();

    await db.update(chatsTable).set({ updatedAt: new Date() }).where(eq(chatsTable.id, tid));

    const formatted = await formatMessage(msg);
    const io = getIo();

    // Helper: broadcast to room + individual user sockets
    const broadcast = async (message: typeof formatted) => {
      if (!io) return;
      io.to(`chat:${tid}`).emit("new_message", message);
      const members = await db.select().from(chatMembersTable).where(eq(chatMembersTable.chatId, tid));
      for (const m of members) io.to(`user:${m.userId}`).emit("new_message", message);
    };

    await broadcast(formatted);

    // If caller provided a comment, send it as a separate text message right after
    let commentFormatted = null;
    if (comment?.trim()) {
      const [cMsg] = await db.insert(messagesTable).values({
        chatId: tid,
        senderId: req.userId!,
        content: comment.trim(),
        type: "text",
        status: "sent",
      }).returning();
      await db.update(chatsTable).set({ updatedAt: new Date() }).where(eq(chatsTable.id, tid));
      commentFormatted = await formatMessage(cMsg);
      await broadcast(commentFormatted);
    }

    res.status(201).json({ forwarded: formatted, comment: commentFormatted });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.post("/messages/:messageId/react", requireAuth, async (req: AuthRequest, res) => {
  try {
    const messageId = parseInt(String(req.params.messageId));
    const { emoji } = req.body;
    if (!emoji) { res.status(400).json({ error: "Emoji обязателен" }); return; }

    const msg = await db.query.messagesTable.findFirst({ where: eq(messagesTable.id, messageId) });
    if (!msg) { res.status(404).json({ error: "Сообщение не найдено" }); return; }

    // Ищем только реальную реакцию пользователя (не накрученную)
    const existing = await db.query.reactionsTable.findFirst({
      where: and(
        eq(reactionsTable.messageId, messageId),
        eq(reactionsTable.userId, req.userId!),
        eq(reactionsTable.emoji, emoji),
        eq(reactionsTable.isBoosted, false),
      ),
    });

    if (existing) {
      // Удаляем только реальную реакцию пользователя
      await db.delete(reactionsTable).where(eq(reactionsTable.id, existing.id));
    } else {
      // Добавляем реальную реакцию (накрученные строки остаются нетронутыми)
      await db.insert(reactionsTable).values({ messageId, userId: req.userId!, emoji, isBoosted: false });
    }

    const reactions = await getReactions(messageId);
    const io = getIo();
    if (io) {
      io.to(`chat:${msg.chatId}`).emit("message_reaction", { messageId, chatId: msg.chatId, reactions });
      const members = await db.select().from(chatMembersTable).where(eq(chatMembersTable.chatId, msg.chatId));
      for (const m of members) {
        io.to(`user:${m.userId}`).emit("message_reaction", { messageId, chatId: msg.chatId, reactions });
      }
    }

    res.json({ reactions });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.post("/messages/:messageId/view", requireAuth, async (req: AuthRequest, res) => {
  try {
    const messageId = parseInt(String(req.params.messageId));
    const msg = await db.query.messagesTable.findFirst({ where: eq(messagesTable.id, messageId) });
    if (!msg) { res.status(404).json({ error: "Не найдено" }); return; }

    const chat = await db.query.chatsTable.findFirst({ where: eq(chatsTable.id, msg.chatId) });
    if (!chat || chat.type !== "channel") { res.json({ viewCount: msg.viewCount }); return; }

    // Автор не может добавить просмотр своему сообщению
    if (msg.senderId === req.userId) { res.json({ viewCount: msg.viewCount }); return; }

    // Пытаемся вставить запись просмотра; если уже есть — ничего не делаем
    const inserted = await db.insert(messageViewsTable)
      .values({ messageId, userId: req.userId! })
      .onConflictDoNothing()
      .returning({ id: messageViewsTable.id });

    // Если вставка сработала (новый просмотр) — увеличиваем счётчик
    if (inserted.length > 0) {
      await db.update(messagesTable)
        .set({ viewCount: sql`${messagesTable.viewCount} + 1` })
        .where(eq(messagesTable.id, messageId));
    }

    const updated = await db.query.messagesTable.findFirst({ where: eq(messagesTable.id, messageId) });
    const newCount = updated?.viewCount ?? msg.viewCount;

    if (inserted.length > 0) {
      const io = getIo();
      if (io) {
        io.to(`chat:${msg.chatId}`).emit("message_view", { messageId, chatId: msg.chatId, viewCount: newCount });
      }
    }

    res.json({ viewCount: newCount });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.post("/messages/:messageId/transcribe", requireAuth, async (req: AuthRequest, res) => {
  try {
    const messageId = parseInt(String(req.params.messageId));
    const msg = await db.query.messagesTable.findFirst({ where: eq(messagesTable.id, messageId) });
    if (!msg) { res.status(404).json({ error: "Сообщение не найдено" }); return; }
    if (msg.type !== "audio" || !msg.mediaUrl) {
      res.status(400).json({ error: "Только голосовые сообщения" }); return;
    }

    // Verify viewer is in this chat
    const member = await db.query.chatMembersTable.findFirst({
      where: and(eq(chatMembersTable.chatId, msg.chatId), eq(chatMembersTable.userId, req.userId!)),
    });
    if (!member) { res.status(403).json({ error: "Нет доступа" }); return; }

    if (msg.transcription !== null && msg.transcription !== undefined) {
      res.json({ transcription: msg.transcription });
      return;
    }

    if (transcribeInFlight.has(messageId)) {
      try {
        const text = await transcribeInFlight.get(messageId)!;
        res.json({ transcription: text });
      } catch {
        res.status(500).json({ error: "Не удалось расшифровать" });
      }
      return;
    }

    const mediaUrl = msg.mediaUrl;
    const chatIdLocal = msg.chatId;
    const job = (async () => {
      const { getOpenAI } = await import("../lib/openai");
      const { ObjectStorageService } = await import("../lib/objectStorage");
      const objectStorage = new ObjectStorageService();
      const file = await objectStorage.getObjectEntityFile(mediaUrl);
      const [data] = await file.download();
      const ext = (mediaUrl.split(".").pop() || "m4a").toLowerCase();
      const filename = ["m4a", "mp3", "wav", "ogg", "webm", "mp4", "mpeg", "mpga", "flac"].includes(ext)
        ? `audio.${ext}` : "audio.m4a";
      const openai = getOpenAI();
      const audioFile = new File([new Uint8Array(data)], filename, { type: "audio/mp4" });
      const result = await openai.audio.transcriptions.create({
        file: audioFile,
        model: "gpt-4o-mini-transcribe",
        response_format: "json",
        language: "ru",
        prompt: "Расшифровка голосового сообщения на русском языке.",
      });
      const text = (result as any).text || "";
      await db.update(messagesTable).set({ transcription: text }).where(eq(messagesTable.id, messageId));
      const io = getIo();
      if (io) io.to(`chat:${chatIdLocal}`).emit("message_transcribed", { messageId, chatId: chatIdLocal, transcription: text });
      return text;
    })();
    transcribeInFlight.set(messageId, job);
    try {
      const text = await job;
      res.json({ transcription: text });
    } finally {
      transcribeInFlight.delete(messageId);
    }
  } catch (e: any) {
    console.error("transcribe error", e);
    res.status(500).json({ error: "Не удалось расшифровать" });
  }
});

export default router;
