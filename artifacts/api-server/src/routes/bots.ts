import { Router } from "express";
import { db } from "@workspace/db";
import {
  botsTable, botUpdatesTable, botInvoicesTable,
  usersTable, chatsTable, chatMembersTable, messagesTable,
} from "@workspace/db/schema";
import { eq, and, desc, gt, asc } from "drizzle-orm";
import { formatMessage } from "./messages";
import { getIo } from "../lib/socket";
import { sendPushToUser } from "../lib/push";
import { requireAuth, type AuthRequest } from "../middlewares/auth";
import crypto from "crypto";

const router = Router();

function generateBotToken(userId: number): string {
  const random = crypto.randomBytes(18).toString("base64url");
  return `${userId}:${random}`;
}

async function resolveBot(token: string) {
  const bot = await db.query.botsTable.findFirst({ where: eq(botsTable.token, token) });
  if (!bot || !bot.isActive) return null;
  return bot;
}

async function resolveChatId(chatIdParam: string | number): Promise<number | null> {
  if (typeof chatIdParam === "number") return chatIdParam;
  const n = parseInt(String(chatIdParam));
  if (!isNaN(n)) return n;
  if (typeof chatIdParam === "string" && chatIdParam.startsWith("@")) {
    const chat = await db.query.chatsTable.findFirst({ where: eq(chatsTable.username, chatIdParam.slice(1)) });
    return chat?.id ?? null;
  }
  return null;
}

async function ensureBotInChat(botUserId: number, chatId: number) {
  const existing = await db.query.chatMembersTable.findFirst({
    where: and(eq(chatMembersTable.chatId, chatId), eq(chatMembersTable.userId, botUserId)),
  });
  if (!existing) {
    await db.insert(chatMembersTable).values({ chatId, userId: botUserId, role: "member" });
  }
}

export async function queueUpdate(botId: number, updateType: string, payload: any) {
  await db.insert(botUpdatesTable).values({ botId, updateType, payload });
}

export async function deliverWebhook(bot: any, payload: any) {
  if (!bot.webhookUrl) return;
  try {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (bot.webhookSecret) {
      const hmac = crypto.createHmac("sha256", bot.webhookSecret);
      hmac.update(JSON.stringify(payload));
      headers["X-Telegram-Bot-Api-Secret-Token"] = hmac.digest("hex");
    }
    await fetch(bot.webhookUrl, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10000),
    });
  } catch (e) {
    console.warn(`[BotAPI] webhook delivery failed for bot ${bot.id}:`, e);
  }
}

function formatBotUser(user: any) {
  return {
    id: user.id,
    is_bot: true,
    first_name: user.firstName,
    last_name: user.lastName || undefined,
    username: user.username || undefined,
  };
}

export function formatTgMessage(msg: any, senderUser: any, chat: any) {
  const result: any = {
    message_id: msg.id,
    from: {
      id: senderUser.id,
      is_bot: senderUser.isBot || false,
      first_name: senderUser.firstName,
      last_name: senderUser.lastName || undefined,
      username: senderUser.username || undefined,
    },
    chat: {
      id: chat.id,
      type: chat.type === "direct" ? "private" : chat.type,
      title: chat.name || undefined,
      username: chat.username || undefined,
      first_name: chat.type === "direct" ? senderUser.firstName : undefined,
    },
    date: Math.floor(new Date(msg.createdAt).getTime() / 1000),
    text: msg.content || undefined,
  };
  if (msg.mediaUrl) {
    if (msg.type === "image") result.photo = [{ file_id: msg.mediaUrl, width: 0, height: 0 }];
    else if (msg.type === "video") result.video = { file_id: msg.mediaUrl, duration: 0, width: 0, height: 0 };
  }
  if (msg.replyToId) result.reply_to_message = { message_id: msg.replyToId };
  return result;
}

// ─── getMe ───────────────────────────────────────────────────────────────────
router.all("/bot:token/getMe", async (req, res) => {
  const bot = await resolveBot(req.params.token);
  if (!bot) return res.status(401).json({ ok: false, description: "Unauthorized" });
  const user = await db.query.usersTable.findFirst({ where: eq(usersTable.id, bot.userId) });
  if (!user) return res.status(500).json({ ok: false, description: "Bot user not found" });
  res.json({
    ok: true,
    result: {
      id: user.id,
      is_bot: true,
      first_name: user.firstName,
      username: bot.username,
      can_join_groups: true,
      can_read_all_group_messages: true,
      supports_inline_queries: false,
    },
  });
});

// ─── sendMessage ─────────────────────────────────────────────────────────────
router.all("/bot:token/sendMessage", async (req, res) => {
  const bot = await resolveBot(req.params.token);
  if (!bot) return res.status(401).json({ ok: false, description: "Unauthorized" });

  const body = { ...req.query, ...req.body };
  const chatId = await resolveChatId(body.chat_id);
  if (!chatId) return res.status(400).json({ ok: false, description: "Bad Request: chat_id is required" });

  const text = body.text;
  if (!text) return res.status(400).json({ ok: false, description: "Bad Request: text is required" });

  await ensureBotInChat(bot.userId, chatId);

  let replyToId: number | null = null;
  if (body.reply_to_message_id) replyToId = parseInt(body.reply_to_message_id);
  const replyMarkup = body.reply_markup;
  let inlineKeyboard = null;
  if (replyMarkup) {
    const markup = typeof replyMarkup === "string" ? JSON.parse(replyMarkup) : replyMarkup;
    if (markup.inline_keyboard) inlineKeyboard = markup.inline_keyboard;
  }

  const [msg] = await db.insert(messagesTable).values({
    chatId,
    senderId: bot.userId,
    content: text,
    type: "text",
    replyToId,
    inlineKeyboard,
  }).returning();

  const formatted = await formatMessage(msg);
  const io = getIo();
  io.to(`chat:${chatId}`).emit("new_message", formatted);

  const members = await db.select().from(chatMembersTable).where(eq(chatMembersTable.chatId, chatId));
  for (const m of members) {
    if (m.userId !== bot.userId) {
      io.to(`user:${m.userId}`).emit("new_message", formatted);
      sendPushToUser(m.userId, {
        title: bot.name,
        body: text.slice(0, 200),
        data: { chatId: String(chatId), type: "message" },
      }).catch(() => {});
    }
  }

  const chat = await db.query.chatsTable.findFirst({ where: eq(chatsTable.id, chatId) });
  const botUser = await db.query.usersTable.findFirst({ where: eq(usersTable.id, bot.userId) });
  res.json({ ok: true, result: formatTgMessage(msg, botUser, chat) });
});

// ─── sendPhoto ───────────────────────────────────────────────────────────────
router.all("/bot:token/sendPhoto", async (req, res) => {
  const bot = await resolveBot(req.params.token);
  if (!bot) return res.status(401).json({ ok: false, description: "Unauthorized" });

  const body = { ...req.query, ...req.body };
  const chatId = await resolveChatId(body.chat_id);
  if (!chatId) return res.status(400).json({ ok: false, description: "Bad Request: chat_id is required" });

  await ensureBotInChat(bot.userId, chatId);

  let inlineKeyboard = null;
  if (body.reply_markup) {
    const markup = typeof body.reply_markup === "string" ? JSON.parse(body.reply_markup) : body.reply_markup;
    if (markup.inline_keyboard) inlineKeyboard = markup.inline_keyboard;
  }

  const [msg] = await db.insert(messagesTable).values({
    chatId,
    senderId: bot.userId,
    content: body.caption || null,
    type: "image",
    mediaUrl: body.photo,
    inlineKeyboard,
  }).returning();

  const formatted = await formatMessage(msg);
  const io = getIo();
  io.to(`chat:${chatId}`).emit("new_message", formatted);
  const members = await db.select().from(chatMembersTable).where(eq(chatMembersTable.chatId, chatId));
  for (const m of members) {
    if (m.userId !== bot.userId) io.to(`user:${m.userId}`).emit("new_message", formatted);
  }

  const chat = await db.query.chatsTable.findFirst({ where: eq(chatsTable.id, chatId) });
  const botUser = await db.query.usersTable.findFirst({ where: eq(usersTable.id, bot.userId) });
  res.json({ ok: true, result: formatTgMessage(msg, botUser, chat) });
});

// ─── sendVideo ───────────────────────────────────────────────────────────────
router.all("/bot:token/sendVideo", async (req, res) => {
  const bot = await resolveBot(req.params.token);
  if (!bot) return res.status(401).json({ ok: false, description: "Unauthorized" });

  const body = { ...req.query, ...req.body };
  const chatId = await resolveChatId(body.chat_id);
  if (!chatId) return res.status(400).json({ ok: false, description: "Bad Request: chat_id is required" });

  await ensureBotInChat(bot.userId, chatId);

  let inlineKeyboard = null;
  if (body.reply_markup) {
    const markup = typeof body.reply_markup === "string" ? JSON.parse(body.reply_markup) : body.reply_markup;
    if (markup.inline_keyboard) inlineKeyboard = markup.inline_keyboard;
  }

  const [msg] = await db.insert(messagesTable).values({
    chatId,
    senderId: bot.userId,
    content: body.caption || null,
    type: "video",
    mediaUrl: body.video,
    inlineKeyboard,
  }).returning();

  const formatted = await formatMessage(msg);
  const io = getIo();
  io.to(`chat:${chatId}`).emit("new_message", formatted);
  const members = await db.select().from(chatMembersTable).where(eq(chatMembersTable.chatId, chatId));
  for (const m of members) {
    if (m.userId !== bot.userId) io.to(`user:${m.userId}`).emit("new_message", formatted);
  }

  const chat = await db.query.chatsTable.findFirst({ where: eq(chatsTable.id, chatId) });
  const botUser = await db.query.usersTable.findFirst({ where: eq(usersTable.id, bot.userId) });
  res.json({ ok: true, result: formatTgMessage(msg, botUser, chat) });
});

// ─── sendPoll ────────────────────────────────────────────────────────────────
router.all("/bot:token/sendPoll", async (req, res) => {
  const bot = await resolveBot(req.params.token);
  if (!bot) return res.status(401).json({ ok: false, description: "Unauthorized" });

  const body = { ...req.query, ...req.body };
  const chatId = await resolveChatId(body.chat_id);
  if (!chatId) return res.status(400).json({ ok: false, description: "Bad Request: chat_id is required" });

  await ensureBotInChat(bot.userId, chatId);

  const options = typeof body.options === "string" ? JSON.parse(body.options) : body.options;
  const pollContent = JSON.stringify({ question: body.question, options });

  const [msg] = await db.insert(messagesTable).values({
    chatId, senderId: bot.userId, content: pollContent, type: "text",
  }).returning();

  const formatted = await formatMessage(msg);
  const io = getIo();
  io.to(`chat:${chatId}`).emit("new_message", formatted);

  const chat = await db.query.chatsTable.findFirst({ where: eq(chatsTable.id, chatId) });
  const botUser = await db.query.usersTable.findFirst({ where: eq(usersTable.id, bot.userId) });
  res.json({ ok: true, result: formatTgMessage(msg, botUser, chat) });
});

// ─── editMessageText ─────────────────────────────────────────────────────────
router.all("/bot:token/editMessageText", async (req, res) => {
  const bot = await resolveBot(req.params.token);
  if (!bot) return res.status(401).json({ ok: false, description: "Unauthorized" });

  const body = { ...req.query, ...req.body };
  const messageId = parseInt(body.message_id);
  const chatId = await resolveChatId(body.chat_id);
  if (!chatId || !messageId) return res.status(400).json({ ok: false, description: "Bad Request: chat_id and message_id required" });

  let inlineKeyboard = null;
  if (body.reply_markup) {
    const markup = typeof body.reply_markup === "string" ? JSON.parse(body.reply_markup) : body.reply_markup;
    if (markup.inline_keyboard) inlineKeyboard = markup.inline_keyboard;
  }

  const [updated] = await db.update(messagesTable)
    .set({ content: body.text, isEdited: true, inlineKeyboard, updatedAt: new Date() })
    .where(and(eq(messagesTable.id, messageId), eq(messagesTable.senderId, bot.userId)))
    .returning();

  if (!updated) return res.status(400).json({ ok: false, description: "Message not found or not owned by bot" });

  const formatted = await formatMessage(updated);
  const io = getIo();
  io.to(`chat:${chatId}`).emit("message_updated", formatted);

  const chat = await db.query.chatsTable.findFirst({ where: eq(chatsTable.id, chatId) });
  const botUser = await db.query.usersTable.findFirst({ where: eq(usersTable.id, bot.userId) });
  res.json({ ok: true, result: formatTgMessage(updated, botUser, chat) });
});

// ─── deleteMessage ───────────────────────────────────────────────────────────
router.all("/bot:token/deleteMessage", async (req, res) => {
  const bot = await resolveBot(req.params.token);
  if (!bot) return res.status(401).json({ ok: false, description: "Unauthorized" });

  const body = { ...req.query, ...req.body };
  const messageId = parseInt(body.message_id);
  const chatId = await resolveChatId(body.chat_id);
  if (!chatId || !messageId) return res.status(400).json({ ok: false, description: "Bad Request" });

  await db.update(messagesTable)
    .set({ isDeleted: true })
    .where(and(eq(messagesTable.id, messageId), eq(messagesTable.chatId, chatId)));

  const io = getIo();
  io.to(`chat:${chatId}`).emit("message_deleted", { id: messageId, chatId });

  res.json({ ok: true, result: true });
});

// ─── answerCallbackQuery ─────────────────────────────────────────────────────
router.all("/bot:token/answerCallbackQuery", async (req, res) => {
  const bot = await resolveBot(req.params.token);
  if (!bot) return res.status(401).json({ ok: false, description: "Unauthorized" });

  const body = { ...req.query, ...req.body };
  const callbackQueryId = body.callback_query_id;
  if (!callbackQueryId) return res.status(400).json({ ok: false, description: "callback_query_id required" });

  const io = getIo();
  const [userId, _ts] = String(callbackQueryId).split("_");
  if (userId) {
    io.to(`user:${userId}`).emit("callback_query_answer", {
      callback_query_id: callbackQueryId,
      text: body.text || null,
      show_alert: body.show_alert || false,
      url: body.url || null,
    });
  }

  res.json({ ok: true, result: true });
});

// ─── setWebhook ──────────────────────────────────────────────────────────────
router.all("/bot:token/setWebhook", async (req, res) => {
  const bot = await resolveBot(req.params.token);
  if (!bot) return res.status(401).json({ ok: false, description: "Unauthorized" });

  const body = { ...req.query, ...req.body };
  const url = body.url || "";
  const secret = body.secret_token || null;

  await db.update(botsTable)
    .set({ webhookUrl: url || null, webhookSecret: secret })
    .where(eq(botsTable.id, bot.id));

  res.json({ ok: true, result: true, description: url ? "Webhook was set" : "Webhook was deleted" });
});

// ─── deleteWebhook ───────────────────────────────────────────────────────────
router.all("/bot:token/deleteWebhook", async (req, res) => {
  const bot = await resolveBot(req.params.token);
  if (!bot) return res.status(401).json({ ok: false, description: "Unauthorized" });

  await db.update(botsTable)
    .set({ webhookUrl: null, webhookSecret: null })
    .where(eq(botsTable.id, bot.id));

  res.json({ ok: true, result: true, description: "Webhook was deleted" });
});

// ─── getUpdates (long polling) ───────────────────────────────────────────────
router.all("/bot:token/getUpdates", async (req, res) => {
  const bot = await resolveBot(req.params.token);
  if (!bot) return res.status(401).json({ ok: false, description: "Unauthorized" });

  const body = { ...req.query, ...req.body };
  const offset = parseInt(body.offset) || 0;
  const limit = Math.min(parseInt(body.limit) || 100, 100);
  const timeout = Math.min(parseInt(body.timeout) || 0, 60);

  const fetchUpdates = async () => {
    const updates = await db.select().from(botUpdatesTable)
      .where(and(
        eq(botUpdatesTable.botId, bot.id),
        offset > 0 ? gt(botUpdatesTable.id, offset) : undefined as any,
      ))
      .orderBy(asc(botUpdatesTable.id))
      .limit(limit);
    return updates;
  };

  let updates = await fetchUpdates();

  if (updates.length === 0 && timeout > 0) {
    await new Promise(r => setTimeout(r, Math.min(timeout, 5) * 1000));
    updates = await fetchUpdates();
  }

  if (updates.length > 0) {
    const maxId = Math.max(...updates.map(u => u.id));
    await db.update(botUpdatesTable)
      .set({ isDelivered: true })
      .where(and(eq(botUpdatesTable.botId, bot.id), eq(botUpdatesTable.isDelivered, false)));
  }

  res.json({
    ok: true,
    result: updates.map(u => ({
      update_id: u.id,
      ...(u.payload as any),
    })),
  });
});

// ─── getWebhookInfo ──────────────────────────────────────────────────────────
router.all("/bot:token/getWebhookInfo", async (req, res) => {
  const bot = await resolveBot(req.params.token);
  if (!bot) return res.status(401).json({ ok: false, description: "Unauthorized" });

  res.json({
    ok: true,
    result: {
      url: bot.webhookUrl || "",
      has_custom_certificate: false,
      pending_update_count: 0,
    },
  });
});

// ─── setMyCommands ───────────────────────────────────────────────────────────
router.all("/bot:token/setMyCommands", async (req, res) => {
  const bot = await resolveBot(req.params.token);
  if (!bot) return res.status(401).json({ ok: false, description: "Unauthorized" });

  const body = { ...req.query, ...req.body };
  const commands = typeof body.commands === "string" ? JSON.parse(body.commands) : body.commands;

  await db.update(botsTable).set({ commands }).where(eq(botsTable.id, bot.id));
  res.json({ ok: true, result: true });
});

// ─── getMyCommands ───────────────────────────────────────────────────────────
router.all("/bot:token/getMyCommands", async (req, res) => {
  const bot = await resolveBot(req.params.token);
  if (!bot) return res.status(401).json({ ok: false, description: "Unauthorized" });

  res.json({ ok: true, result: bot.commands || [] });
});

// ─── Channel management ─────────────────────────────────────────────────────
router.all("/bot:token/pinChatMessage", async (req, res) => {
  const bot = await resolveBot(req.params.token);
  if (!bot) return res.status(401).json({ ok: false, description: "Unauthorized" });

  const body = { ...req.query, ...req.body };
  const chatId = await resolveChatId(body.chat_id);
  if (!chatId) return res.status(400).json({ ok: false, description: "chat_id required" });

  await db.update(chatsTable).set({ pinnedMessageId: parseInt(body.message_id) }).where(eq(chatsTable.id, chatId));
  const io = getIo();
  io.to(`chat:${chatId}`).emit("chat_updated", { id: chatId, pinnedMessageId: parseInt(body.message_id) });

  res.json({ ok: true, result: true });
});

router.all("/bot:token/unpinChatMessage", async (req, res) => {
  const bot = await resolveBot(req.params.token);
  if (!bot) return res.status(401).json({ ok: false, description: "Unauthorized" });

  const body = { ...req.query, ...req.body };
  const chatId = await resolveChatId(body.chat_id);
  if (!chatId) return res.status(400).json({ ok: false, description: "chat_id required" });

  await db.update(chatsTable).set({ pinnedMessageId: null }).where(eq(chatsTable.id, chatId));
  res.json({ ok: true, result: true });
});

router.all("/bot:token/banChatMember", async (req, res) => {
  const bot = await resolveBot(req.params.token);
  if (!bot) return res.status(401).json({ ok: false, description: "Unauthorized" });

  const body = { ...req.query, ...req.body };
  const chatId = await resolveChatId(body.chat_id);
  const userId = parseInt(body.user_id);
  if (!chatId || !userId) return res.status(400).json({ ok: false, description: "chat_id and user_id required" });

  await db.delete(chatMembersTable)
    .where(and(eq(chatMembersTable.chatId, chatId), eq(chatMembersTable.userId, userId)));

  const io = getIo();
  io.to(`chat:${chatId}`).emit("member_removed", { chatId, userId });
  io.to(`user:${userId}`).emit("removed_from_chat", { chatId });

  res.json({ ok: true, result: true });
});

router.all("/bot:token/restrictChatMember", async (req, res) => {
  const bot = await resolveBot(req.params.token);
  if (!bot) return res.status(401).json({ ok: false, description: "Unauthorized" });
  res.json({ ok: true, result: true });
});

router.all("/bot:token/promoteChatMember", async (req, res) => {
  const bot = await resolveBot(req.params.token);
  if (!bot) return res.status(401).json({ ok: false, description: "Unauthorized" });

  const body = { ...req.query, ...req.body };
  const chatId = await resolveChatId(body.chat_id);
  const userId = parseInt(body.user_id);
  if (!chatId || !userId) return res.status(400).json({ ok: false, description: "chat_id and user_id required" });

  await db.update(chatMembersTable)
    .set({ role: "admin" })
    .where(and(eq(chatMembersTable.chatId, chatId), eq(chatMembersTable.userId, userId)));

  res.json({ ok: true, result: true });
});

// ─── Payments (Connect Coin / XTR) ──────────────────────────────────────────
router.all("/bot:token/sendInvoice", async (req, res) => {
  const bot = await resolveBot(req.params.token);
  if (!bot) return res.status(401).json({ ok: false, description: "Unauthorized" });

  const body = { ...req.query, ...req.body };
  const chatId = await resolveChatId(body.chat_id);
  if (!chatId) return res.status(400).json({ ok: false, description: "chat_id required" });

  await ensureBotInChat(bot.userId, chatId);

  const prices = typeof body.prices === "string" ? JSON.parse(body.prices) : body.prices || [];
  const totalAmount = prices.reduce((sum: number, p: any) => sum + (p.amount || 0), 0);

  const inlineKeyboard = [[{ text: `💎 Оплатить ${totalAmount} XTR`, callback_data: `__pay__${body.payload || ""}` }]];

  const [msg] = await db.insert(messagesTable).values({
    chatId, senderId: bot.userId,
    content: `💳 ${body.title}\n${body.description || ""}\n\nСтоимость: ${totalAmount} XTR`,
    type: "text", inlineKeyboard,
  }).returning();

  const [invoice] = await db.insert(botInvoicesTable).values({
    botId: bot.id, chatId, messageId: msg.id,
    userId: 0, title: body.title || "Payment",
    description: body.description || "", currency: body.currency || "XTR",
    amount: totalAmount, payload: body.payload,
  }).returning();

  const formatted = await formatMessage(msg);
  const io = getIo();
  io.to(`chat:${chatId}`).emit("new_message", formatted);

  const chat = await db.query.chatsTable.findFirst({ where: eq(chatsTable.id, chatId) });
  const botUser = await db.query.usersTable.findFirst({ where: eq(usersTable.id, bot.userId) });
  res.json({ ok: true, result: formatTgMessage(msg, botUser, chat) });
});

router.all("/bot:token/answerPreCheckoutQuery", async (req, res) => {
  const bot = await resolveBot(req.params.token);
  if (!bot) return res.status(401).json({ ok: false, description: "Unauthorized" });

  const body = { ...req.query, ...req.body };
  const preCheckoutQueryId = body.pre_checkout_query_id;

  res.json({ ok: true, result: true });
});

// ─── Bot Management (authenticated API) ─────────────────────────────────────

router.get("/bots/my", requireAuth, async (req: AuthRequest, res) => {
  const bots = await db.select().from(botsTable).where(eq(botsTable.ownerId, req.userId!));
  res.json(bots);
});

router.post("/bots/create", requireAuth, async (req: AuthRequest, res) => {
  const { name, username } = req.body;
  if (!name || !username) return res.status(400).json({ error: "name and username required" });

  const cleanUsername = username.replace(/^@/, "").toLowerCase();
  if (!cleanUsername.endsWith("bot") && !cleanUsername.endsWith("_bot")) {
    return res.status(400).json({ error: "Bot username must end with 'bot' or '_bot'" });
  }

  const existing = await db.query.usersTable.findFirst({ where: eq(usersTable.username, cleanUsername) });
  if (existing) return res.status(400).json({ error: "Username already taken" });

  const [botUser] = await db.insert(usersTable).values({
    firstName: name,
    username: cleanUsername,
    isBot: true,
    passwordHash: "bot",
  }).returning();

  const token = generateBotToken(botUser.id);

  const [bot] = await db.insert(botsTable).values({
    userId: botUser.id,
    ownerId: req.userId!,
    token,
    username: cleanUsername,
    name,
  }).returning();

  res.json({ bot, token });
});

router.post("/bots/:botId/update", requireAuth, async (req: AuthRequest, res) => {
  const botId = parseInt(req.params.botId);
  const bot = await db.query.botsTable.findFirst({
    where: and(eq(botsTable.id, botId), eq(botsTable.ownerId, req.userId!)),
  });
  if (!bot) return res.status(404).json({ error: "Bot not found" });

  const { name, description, aboutText } = req.body;
  const updates: any = {};
  if (name) updates.name = name;
  if (description !== undefined) updates.description = description;
  if (aboutText !== undefined) updates.aboutText = aboutText;

  if (name) {
    await db.update(usersTable).set({ firstName: name }).where(eq(usersTable.id, bot.userId));
  }

  await db.update(botsTable).set({ ...updates, updatedAt: new Date() }).where(eq(botsTable.id, botId));
  res.json({ ok: true });
});

router.delete("/bots/:botId", requireAuth, async (req: AuthRequest, res) => {
  const botId = parseInt(req.params.botId);
  const bot = await db.query.botsTable.findFirst({
    where: and(eq(botsTable.id, botId), eq(botsTable.ownerId, req.userId!)),
  });
  if (!bot) return res.status(404).json({ error: "Bot not found" });

  await db.update(botsTable).set({ isActive: false }).where(eq(botsTable.id, botId));
  await db.update(usersTable).set({ isBot: false, firstName: `[deleted] ${bot.name}` }).where(eq(usersTable.id, bot.userId));

  res.json({ ok: true });
});

router.post("/bots/:botId/revoke-token", requireAuth, async (req: AuthRequest, res) => {
  const botId = parseInt(req.params.botId);
  const bot = await db.query.botsTable.findFirst({
    where: and(eq(botsTable.id, botId), eq(botsTable.ownerId, req.userId!)),
  });
  if (!bot) return res.status(404).json({ error: "Bot not found" });

  const newToken = generateBotToken(bot.userId);
  await db.update(botsTable).set({ token: newToken }).where(eq(botsTable.id, botId));
  res.json({ token: newToken });
});

// ─── Callback query handler (from mobile app) ───────────────────────────────
router.post("/bots/callback", requireAuth, async (req: AuthRequest, res) => {
  const { messageId, chatId, data } = req.body;
  if (!messageId || !chatId || !data) return res.status(400).json({ error: "Missing fields" });

  const membership = await db.query.chatMembersTable.findFirst({
    where: and(eq(chatMembersTable.chatId, chatId), eq(chatMembersTable.userId, req.userId!)),
  });
  if (!membership) return res.status(403).json({ error: "Not a member of this chat" });

  const msg = await db.query.messagesTable.findFirst({ where: eq(messagesTable.id, messageId) });
  if (!msg) return res.status(404).json({ error: "Message not found" });
  if (msg.chatId !== chatId) return res.status(400).json({ error: "Message does not belong to this chat" });

  const keyboard = msg.inlineKeyboard as any;
  if (keyboard && Array.isArray(keyboard)) {
    const allButtons = keyboard.flat();
    const valid = allButtons.some((b: any) => b?.callback_data === data);
    if (!valid) return res.status(400).json({ error: "Invalid callback data" });
  }

  const senderUser = await db.query.usersTable.findFirst({ where: eq(usersTable.id, msg.senderId) });
  if (!senderUser?.isBot) return res.status(400).json({ error: "Not a bot message" });

  const bot = await db.query.botsTable.findFirst({ where: eq(botsTable.userId, msg.senderId) });
  if (!bot) return res.status(404).json({ error: "Bot not found" });

  const fromUser = await db.query.usersTable.findFirst({ where: eq(usersTable.id, req.userId!) });
  const chat = await db.query.chatsTable.findFirst({ where: eq(chatsTable.id, chatId) });

  const callbackQueryId = `${req.userId}_${Date.now()}`;
  const update = {
    callback_query: {
      id: callbackQueryId,
      from: {
        id: fromUser!.id,
        is_bot: false,
        first_name: fromUser!.firstName,
        last_name: fromUser!.lastName || undefined,
        username: fromUser!.username || undefined,
      },
      message: formatTgMessage(msg, senderUser, chat),
      chat_instance: String(chatId),
      data,
    },
  };

  await queueUpdate(bot.id, "callback_query", update);
  await deliverWebhook(bot, { update_id: Date.now(), ...update });

  res.json({ ok: true, callback_query_id: callbackQueryId });
});

// ─── Mini App web_app_data handler ───────────────────────────────────────────
router.post("/bots/webapp-data", requireAuth, async (req: AuthRequest, res) => {
  const { botUserId, chatId, data } = req.body;
  if (!botUserId || !data) return res.status(400).json({ error: "Missing fields" });

  const membership = chatId
    ? await db.query.chatMembersTable.findFirst({
        where: and(eq(chatMembersTable.chatId, chatId), eq(chatMembersTable.userId, req.userId!)),
      })
    : null;
  if (chatId && !membership) return res.status(403).json({ error: "Not a member" });

  const bot = await db.query.botsTable.findFirst({ where: eq(botsTable.userId, botUserId) });
  if (!bot) return res.status(404).json({ error: "Bot not found" });

  const fromUser = await db.query.usersTable.findFirst({ where: eq(usersTable.id, req.userId!) });
  const update = {
    message: {
      from: {
        id: fromUser!.id,
        is_bot: false,
        first_name: fromUser!.firstName,
        username: fromUser!.username || undefined,
      },
      chat: chatId ? { id: chatId, type: "private" } : { id: req.userId!, type: "private" },
      date: Math.floor(Date.now() / 1000),
      web_app_data: { data, button_text: "" },
    },
  };

  await queueUpdate(bot.id, "web_app_data", update);
  await deliverWebhook(bot, { update_id: Date.now(), ...update });

  res.json({ ok: true });
});

// ─── setChatMenuButton ───────────────────────────────────────────────────────
router.all("/bot:token/setChatMenuButton", async (req, res) => {
  const bot = await resolveBot(req.params.token);
  if (!bot) return res.status(401).json({ ok: false, description: "Unauthorized" });

  const body = { ...req.query, ...req.body };
  const menuButton = typeof body.menu_button === "string" ? JSON.parse(body.menu_button) : body.menu_button;

  if (menuButton?.type === "web_app") {
    await db.update(botsTable).set({
      webAppUrl: menuButton.web_app?.url || null,
      menuButtonText: menuButton.text || "Menu",
    }).where(eq(botsTable.id, bot.id));
  } else {
    await db.update(botsTable).set({ webAppUrl: null, menuButtonText: null }).where(eq(botsTable.id, bot.id));
  }

  res.json({ ok: true, result: true });
});

// ─── getChatMenuButton ──────────────────────────────────────────────────────
router.all("/bot:token/getChatMenuButton", async (req, res) => {
  const bot = await resolveBot(req.params.token);
  if (!bot) return res.status(401).json({ ok: false, description: "Unauthorized" });

  if (bot.webAppUrl) {
    res.json({
      ok: true,
      result: { type: "web_app", text: bot.menuButtonText || "Menu", web_app: { url: bot.webAppUrl } },
    });
  } else {
    res.json({ ok: true, result: { type: "default" } });
  }
});

// ─── setWebApp ──────────────────────────────────────────────────────────────
router.all("/bot:token/setWebApp", async (req, res) => {
  const bot = await resolveBot(req.params.token);
  if (!bot) return res.status(401).json({ ok: false, description: "Unauthorized" });

  const body = { ...req.query, ...req.body };
  if (!body.url) return res.status(400).json({ ok: false, description: "url is required" });

  await db.update(botsTable).set({
    webAppUrl: body.url,
    menuButtonText: body.button_text || "Menu",
  }).where(eq(botsTable.id, bot.id));

  res.json({ ok: true, result: true });
});

// ─── getWebApp ──────────────────────────────────────────────────────────────
router.all("/bot:token/getWebApp", async (req, res) => {
  const bot = await resolveBot(req.params.token);
  if (!bot) return res.status(401).json({ ok: false, description: "Unauthorized" });

  res.json({
    ok: true,
    result: bot.webAppUrl
      ? { url: bot.webAppUrl, button_text: bot.menuButtonText || "Menu" }
      : null,
  });
});

// ─── deleteWebApp ───────────────────────────────────────────────────────────
router.all("/bot:token/deleteWebApp", async (req, res) => {
  const bot = await resolveBot(req.params.token);
  if (!bot) return res.status(401).json({ ok: false, description: "Unauthorized" });

  await db.update(botsTable).set({ webAppUrl: null, menuButtonText: null }).where(eq(botsTable.id, bot.id));
  res.json({ ok: true, result: true });
});

// ─── Bot info endpoint (for mobile to fetch bot commands) ────────────────────
router.get("/bots/info/:userId", async (req, res) => {
  const userId = parseInt(req.params.userId);
  const bot = await db.query.botsTable.findFirst({ where: eq(botsTable.userId, userId) });
  if (!bot) return res.status(404).json({ error: "Bot not found" });

  res.json({
    id: bot.id,
    userId: bot.userId,
    username: bot.username,
    name: bot.name,
    description: bot.description,
    aboutText: bot.aboutText,
    commands: bot.commands || [],
    webAppUrl: bot.webAppUrl || null,
    menuButtonText: bot.menuButtonText || null,
  });
});

export default router;
export { resolveBot, generateBotToken };
