import { db } from "@workspace/db";
import { usersTable, botsTable, chatsTable, chatMembersTable, messagesTable } from "@workspace/db/schema";
import { eq, and } from "drizzle-orm";
import { getIo } from "./socket";
import { generateBotToken } from "../routes/bots";

let botFatherUserId: number | null = null;
let cachedBfUser: { id: number; firstName: string; lastName: string | null; username: string | null; avatarUrl: string | null } | null = null;

export async function ensureBotFather(): Promise<number> {
  if (botFatherUserId) return botFatherUserId;

  let user = await db.query.usersTable.findFirst({ where: eq(usersTable.username, "botfather") });
  if (!user) {
    [user] = await db.insert(usersTable).values({
      firstName: "BotFather",
      username: "botfather",
      isBot: true,
      isVerified: true,
      passwordHash: "system",
      bio: "Я — BotFather, отец всех ботов. Я помогу вам создавать и управлять ботами.",
    }).returning();
    console.log(`[BotFather] Created system bot user id=${user.id}`);
  }

  botFatherUserId = user.id;
  cachedBfUser = { id: user.id, firstName: user.firstName, lastName: user.lastName, username: user.username, avatarUrl: user.avatarUrl };
  return user.id;
}

const userState = new Map<number, { step: string; data: any }>();

async function sendBotFatherReply(chatId: number, bfId: number, recipientUserId: number, text: string, inlineKeyboard?: any) {
  const [msg] = await db.insert(messagesTable).values({
    chatId,
    senderId: bfId,
    content: text,
    type: "text",
    inlineKeyboard: inlineKeyboard || null,
  }).returning();

  const formatted = {
    id: msg.id,
    chatId: msg.chatId,
    senderId: msg.senderId,
    sender: cachedBfUser,
    content: msg.content,
    type: msg.type,
    mediaUrl: null,
    mediaBlurhash: null,
    replyToId: null,
    replyTo: null,
    forwardedFrom: null,
    forwardedFromChat: null,
    isEdited: false,
    isDeleted: false,
    status: msg.status,
    reactions: [],
    inlineKeyboard: msg.inlineKeyboard ?? null,
    viewCount: 0,
    createdAt: msg.createdAt,
    updatedAt: msg.updatedAt,
  };

  const io = getIo();
  io.to(`chat:${chatId}`).emit("new_message", formatted);
  io.to(`user:${recipientUserId}`).emit("new_message", formatted);
}

export async function handleBotFatherMessage(userId: number, chatId: number, text: string) {
  const bfId = await ensureBotFather();
  const state = userState.get(userId);

  if (text.trim().toLowerCase() === "/cancel") {
    if (state) {
      userState.delete(userId);
      await sendBotFatherReply(chatId, bfId, userId, "✅ Действие отменено. Чем могу помочь?\n\nИспользуйте /help для списка команд.");
    } else {
      await sendBotFatherReply(chatId, bfId, userId, "Нет активного действия для отмены.\n\nИспользуйте /help для списка команд.");
    }
    return;
  }

  if (state?.step === "awaiting_bot_name") {
    userState.set(userId, { step: "awaiting_bot_username", data: { name: text } });
    await sendBotFatherReply(chatId, bfId, userId,
      `Отлично! Имя для вашего бота — «${text}».\n\nТеперь выберите username для бота. Он должен заканчиваться на «bot».\n\nНапример: TetrisBot или tetris_bot`
    );
    return;
  }

  if (state?.step === "awaiting_bot_username") {
    const username = text.replace(/^@/, "").toLowerCase();
    if (!username.endsWith("bot") && !username.endsWith("_bot")) {
      await sendBotFatherReply(chatId, bfId, userId,
        "❌ Username должен заканчиваться на «bot» или «_bot».\nПопробуйте другой."
      );
      return;
    }

    const existing = await db.query.usersTable.findFirst({ where: eq(usersTable.username, username) });
    if (existing) {
      await sendBotFatherReply(chatId, bfId, userId,
        `❌ Username @${username} уже занят. Попробуйте другой.`
      );
      return;
    }

    const name = state.data.name;
    const [botUser] = await db.insert(usersTable).values({
      firstName: name,
      username,
      isBot: true,
      passwordHash: "bot",
    }).returning();

    const token = generateBotToken(botUser.id);

    await db.insert(botsTable).values({
      userId: botUser.id,
      ownerId: userId,
      token,
      username,
      name,
    });

    userState.delete(userId);

    await sendBotFatherReply(chatId, bfId, userId,
      `✅ Готово! Ваш новый бот создан.\n\n` +
      `Имя: ${name}\n` +
      `Username: @${username}\n\n` +
      `Токен для Bot API:\n\`${token}\`\n\n` +
      `Используйте этот токен для отправки запросов к Bot API.\n` +
      `Храните его в безопасности — любой может использовать его для управления вашим ботом.\n\n` +
      `Список доступных команд — /help`
    );
    return;
  }

  if (state?.step === "awaiting_setname_bot") {
    const botUsername = text.replace(/^@/, "").toLowerCase();
    const bot = await db.query.botsTable.findFirst({
      where: and(eq(botsTable.username, botUsername), eq(botsTable.ownerId, userId)),
    });
    if (!bot) {
      await sendBotFatherReply(chatId, bfId, userId, "❌ Бот не найден или не принадлежит вам.");
      userState.delete(userId);
      return;
    }
    userState.set(userId, { step: "awaiting_new_name", data: { botId: bot.id, botUserId: bot.userId } });
    await sendBotFatherReply(chatId, bfId, userId, `Введите новое имя для @${botUsername}:`);
    return;
  }

  if (state?.step === "awaiting_new_name") {
    await db.update(botsTable).set({ name: text }).where(eq(botsTable.id, state.data.botId));
    await db.update(usersTable).set({ firstName: text }).where(eq(usersTable.id, state.data.botUserId));
    userState.delete(userId);
    await sendBotFatherReply(chatId, bfId, userId, `✅ Имя бота обновлено на «${text}».`);
    return;
  }

  if (state?.step === "awaiting_setdescription_bot") {
    const botUsername = text.replace(/^@/, "").toLowerCase();
    const bot = await db.query.botsTable.findFirst({
      where: and(eq(botsTable.username, botUsername), eq(botsTable.ownerId, userId)),
    });
    if (!bot) {
      await sendBotFatherReply(chatId, bfId, userId, "❌ Бот не найден.");
      userState.delete(userId);
      return;
    }
    userState.set(userId, { step: "awaiting_new_description", data: { botId: bot.id } });
    await sendBotFatherReply(chatId, bfId, userId, `Введите новое описание для @${botUsername}:`);
    return;
  }

  if (state?.step === "awaiting_new_description") {
    await db.update(botsTable).set({ description: text }).where(eq(botsTable.id, state.data.botId));
    userState.delete(userId);
    await sendBotFatherReply(chatId, bfId, userId, "✅ Описание обновлено.");
    return;
  }

  if (state?.step === "awaiting_setcommands_bot") {
    const botUsername = text.replace(/^@/, "").toLowerCase();
    const bot = await db.query.botsTable.findFirst({
      where: and(eq(botsTable.username, botUsername), eq(botsTable.ownerId, userId)),
    });
    if (!bot) {
      await sendBotFatherReply(chatId, bfId, userId, "❌ Бот не найден.");
      userState.delete(userId);
      return;
    }
    userState.set(userId, { step: "awaiting_commands_list", data: { botId: bot.id } });
    await sendBotFatherReply(chatId, bfId, userId,
      `Отправьте список команд для @${botUsername} в формате:\n\n` +
      `command1 - Описание первой команды\n` +
      `command2 - Описание второй команды`
    );
    return;
  }

  if (state?.step === "awaiting_commands_list") {
    const lines = text.split("\n").filter(l => l.includes("-"));
    const commands = lines.map(l => {
      const [cmd, ...desc] = l.split("-");
      return { command: cmd.trim().replace(/^\//, ""), description: desc.join("-").trim() };
    }).filter(c => c.command);

    await db.update(botsTable).set({ commands }).where(eq(botsTable.id, state.data.botId));
    userState.delete(userId);
    await sendBotFatherReply(chatId, bfId, userId, `✅ Команды обновлены (${commands.length} шт.).\n\n${commands.map(c => `/${c.command} — ${c.description}`).join("\n")}`);
    return;
  }

  if (state?.step === "awaiting_setapp_bot") {
    const botUsername = text.replace(/^@/, "").toLowerCase();
    const bot = await db.query.botsTable.findFirst({
      where: and(eq(botsTable.username, botUsername), eq(botsTable.ownerId, userId)),
    });
    if (!bot) {
      await sendBotFatherReply(chatId, bfId, userId, "❌ Бот не найден или не принадлежит вам.");
      userState.delete(userId);
      return;
    }
    userState.set(userId, { step: "awaiting_webapp_url", data: { botId: bot.id, botUsername: bot.username } });
    await sendBotFatherReply(chatId, bfId, userId,
      `Введите URL веб-приложения для @${botUsername}.\n\nURL должен начинаться с https://\n\nОтменить — /cancel`
    );
    return;
  }

  if (state?.step === "awaiting_webapp_url") {
    const url = text.trim();
    if (!url.startsWith("https://") && !url.startsWith("http://")) {
      await sendBotFatherReply(chatId, bfId, userId, "❌ URL должен начинаться с https://\nПопробуйте снова:");
      return;
    }
    userState.set(userId, { step: "awaiting_webapp_button_text", data: { ...state.data, webAppUrl: url } });
    await sendBotFatherReply(chatId, bfId, userId,
      `Отлично! Теперь введите текст кнопки меню (например, «Открыть магазин» или «Играть»):\n\nОтменить — /cancel`
    );
    return;
  }

  if (state?.step === "awaiting_webapp_button_text") {
    const buttonText = text.trim().slice(0, 64);
    await db.update(botsTable).set({
      webAppUrl: state.data.webAppUrl,
      menuButtonText: buttonText,
    }).where(eq(botsTable.id, state.data.botId));
    userState.delete(userId);
    await sendBotFatherReply(chatId, bfId, userId,
      `✅ Mini App привязан к @${state.data.botUsername}!\n\n` +
      `URL: ${state.data.webAppUrl}\n` +
      `Кнопка: «${buttonText}»\n\n` +
      `Теперь у бота есть кнопка меню «${buttonText}» для открытия приложения.`
    );
    return;
  }

  if (state?.step === "awaiting_deleteapp_bot") {
    const botUsername = text.replace(/^@/, "").toLowerCase();
    const bot = await db.query.botsTable.findFirst({
      where: and(eq(botsTable.username, botUsername), eq(botsTable.ownerId, userId)),
    });
    if (!bot) {
      await sendBotFatherReply(chatId, bfId, userId, "❌ Бот не найден.");
      userState.delete(userId);
      return;
    }
    if (!bot.webAppUrl) {
      await sendBotFatherReply(chatId, bfId, userId, "У этого бота нет привязанного Mini App.");
      userState.delete(userId);
      return;
    }
    await db.update(botsTable).set({ webAppUrl: null, menuButtonText: null }).where(eq(botsTable.id, bot.id));
    userState.delete(userId);
    await sendBotFatherReply(chatId, bfId, userId, `✅ Mini App удалён у @${botUsername}.`);
    return;
  }

  if (state?.step === "awaiting_deletebot_confirm") {
    const botUsername = text.replace(/^@/, "").toLowerCase();
    const bot = await db.query.botsTable.findFirst({
      where: and(eq(botsTable.username, botUsername), eq(botsTable.ownerId, userId)),
    });
    if (!bot) {
      await sendBotFatherReply(chatId, bfId, userId, "❌ Бот не найден.");
      userState.delete(userId);
      return;
    }
    await db.update(botsTable).set({ isActive: false }).where(eq(botsTable.id, bot.id));
    userState.delete(userId);
    await sendBotFatherReply(chatId, bfId, userId, `✅ Бот @${botUsername} удалён.`);
    return;
  }

  const cmd = text.trim().toLowerCase();
  switch (cmd) {
    case "/start":
    case "/help":
      await sendBotFatherReply(chatId, bfId, userId,
        `Я — BotFather. Я могу помочь вам создать и настроить ботов для Connect Messenger.\n\n` +
        `Доступные команды:\n\n` +
        `/newbot — создать нового бота\n` +
        `/mybots — список ваших ботов\n` +
        `/setname — изменить имя бота\n` +
        `/setdescription — изменить описание\n` +
        `/setcommands — задать список команд\n` +
        `/setapp — привязать Mini App к боту\n` +
        `/myapps — список ваших Mini Apps\n` +
        `/deleteapp — удалить Mini App\n` +
        `/deletebot — удалить бота\n` +
        `/cancel — отменить текущее действие\n\n` +
        `/help — показать эту справку`
      );
      break;

    case "/newbot":
      userState.set(userId, { step: "awaiting_bot_name", data: {} });
      await sendBotFatherReply(chatId, bfId, userId,
        "Отлично! Давайте создадим нового бота.\n\nВведите имя для бота (отображаемое):\n\nОтменить — /cancel"
      );
      break;

    case "/mybots": {
      const bots = await db.select().from(botsTable)
        .where(and(eq(botsTable.ownerId, userId), eq(botsTable.isActive, true)));
      if (bots.length === 0) {
        await sendBotFatherReply(chatId, bfId, userId, "У вас пока нет ботов. Используйте /newbot для создания.");
      } else {
        const list = bots.map(b => `🤖 @${b.username} — ${b.name}`).join("\n");
        const keyboard = bots.map(b => [{ text: `@${b.username}`, callback_data: `mybots_${b.id}` }]);
        await sendBotFatherReply(chatId, bfId, userId, `Ваши боты:\n\n${list}`, keyboard);
      }
      break;
    }

    case "/setname":
      userState.set(userId, { step: "awaiting_setname_bot", data: {} });
      await sendBotFatherReply(chatId, bfId, userId, "Введите username бота, имя которого хотите изменить:");
      break;

    case "/setdescription":
      userState.set(userId, { step: "awaiting_setdescription_bot", data: {} });
      await sendBotFatherReply(chatId, bfId, userId, "Введите username бота:");
      break;

    case "/setcommands":
      userState.set(userId, { step: "awaiting_setcommands_bot", data: {} });
      await sendBotFatherReply(chatId, bfId, userId, "Введите username бота, для которого хотите задать команды:");
      break;

    case "/setapp":
      userState.set(userId, { step: "awaiting_setapp_bot", data: {} });
      await sendBotFatherReply(chatId, bfId, userId,
        "Введите username бота, к которому хотите привязать Mini App:\n\nОтменить — /cancel"
      );
      break;

    case "/myapps": {
      const appsAll = await db.select().from(botsTable)
        .where(and(eq(botsTable.ownerId, userId), eq(botsTable.isActive, true)));
      const withApps = appsAll.filter(b => b.webAppUrl);
      if (withApps.length === 0) {
        await sendBotFatherReply(chatId, bfId, userId,
          "У ваших ботов нет привязанных Mini Apps.\n\nИспользуйте /setapp для привязки."
        );
      } else {
        const list = withApps.map(b =>
          `🤖 @${b.username}\n   📱 ${b.menuButtonText || "Открыть"}\n   🔗 ${b.webAppUrl}`
        ).join("\n\n");
        await sendBotFatherReply(chatId, bfId, userId, `Ваши Mini Apps:\n\n${list}`);
      }
      break;
    }

    case "/deleteapp":
      userState.set(userId, { step: "awaiting_deleteapp_bot", data: {} });
      await sendBotFatherReply(chatId, bfId, userId,
        "Введите username бота, у которого хотите удалить Mini App:"
      );
      break;

    case "/deletebot":
      userState.set(userId, { step: "awaiting_deletebot_confirm", data: {} });
      await sendBotFatherReply(chatId, bfId, userId,
        "⚠️ Введите username бота, которого хотите удалить:"
      );
      break;

    default:
      await sendBotFatherReply(chatId, bfId, userId,
        "Я не понимаю эту команду. Используйте /help для списка доступных команд."
      );
  }
}
