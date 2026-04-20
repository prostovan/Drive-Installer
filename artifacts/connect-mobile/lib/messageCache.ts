import AsyncStorage from "@react-native-async-storage/async-storage";
import { ApiMessage, ApiChat } from "./api";

const cache = new Map<number, ApiMessage[]>();
const chatCache = new Map<number, ApiChat>();
let chatListCache: ApiChat[] = [];

const CHAT_LIST_KEY = (userId: number) => `chat_list_v2_${userId}`;
const MESSAGES_KEY = (chatId: number) => `msgs_v1_${chatId}`;
// Максимальное число сохраняемых сообщений на чат
const PERSIST_LIMIT = 100;

// ─── Chat info cache ──────────────────────────────────────────────────────────

export function getCachedChat(chatId: number): ApiChat | null {
  return chatCache.get(chatId) ?? null;
}

export function setCachedChat(chatId: number, chat: ApiChat) {
  chatCache.set(chatId, chat);
}

export function cacheChatList(chats: ApiChat[], userId?: number) {
  chatListCache = chats;
  for (const chat of chats) {
    chatCache.set(chat.id, chat);
  }
  if (userId) {
    AsyncStorage.setItem(CHAT_LIST_KEY(userId), JSON.stringify(chats)).catch(() => {});
  }
}

export function getCachedChatList(): ApiChat[] {
  return chatListCache;
}

export async function loadPersistedChatList(userId: number): Promise<ApiChat[]> {
  try {
    const raw = await AsyncStorage.getItem(CHAT_LIST_KEY(userId));
    if (!raw) return [];
    const chats: ApiChat[] = JSON.parse(raw);
    chatListCache = chats;
    for (const chat of chats) {
      chatCache.set(chat.id, chat);
    }
    return chats;
  } catch {
    return [];
  }
}

export function clearChatListCache(userId?: number) {
  chatListCache = [];
  chatCache.clear();
  if (userId) {
    AsyncStorage.removeItem(CHAT_LIST_KEY(userId)).catch(() => {});
  }
}

/** Wipe ALL in-memory message/chat caches. Used on account switch. */
export function clearAllMessageCaches() {
  cache.clear();
  chatCache.clear();
  chatListCache = [];
}

// ─── Message event bus ───────────────────────────────────────────────────────

type MessageAddedHandler = (chatId: number, msg: ApiMessage) => void;
type MessageReplacedHandler = (chatId: number, tempId: number, realMsg: ApiMessage) => void;

const addedListeners = new Set<MessageAddedHandler>();
const replacedListeners = new Set<MessageReplacedHandler>();

export function onMessageAdded(fn: MessageAddedHandler) {
  addedListeners.add(fn);
  return () => { addedListeners.delete(fn); };
}

export function onMessageReplaced(fn: MessageReplacedHandler) {
  replacedListeners.add(fn);
  return () => { replacedListeners.delete(fn); };
}

// ─── Message cache (memory + AsyncStorage) ────────────────────────────────────

export function getCachedMessages(chatId: number): ApiMessage[] {
  return cache.get(chatId) ?? [];
}

export function setCachedMessages(chatId: number, messages: ApiMessage[]) {
  cache.set(chatId, messages);
  // Персистируем последние PERSIST_LIMIT сообщений (без временных < 0)
  const toSave = messages.filter(m => m.id > 0).slice(-PERSIST_LIMIT);
  AsyncStorage.setItem(MESSAGES_KEY(chatId), JSON.stringify(toSave)).catch(() => {});
}

/** Загружает персистированные сообщения для нескольких чатов параллельно. */
export async function loadPersistedMessages(chatIds: number[]): Promise<void> {
  await Promise.allSettled(
    chatIds.map(async chatId => {
      // Если уже в памяти — не перезаписываем
      if (cache.has(chatId)) return;
      try {
        const raw = await AsyncStorage.getItem(MESSAGES_KEY(chatId));
        if (!raw) return;
        const msgs: ApiMessage[] = JSON.parse(raw);
        if (msgs.length > 0 && !cache.has(chatId)) {
          cache.set(chatId, msgs);
        }
      } catch {}
    })
  );
}

export function addCachedMessage(chatId: number, msg: ApiMessage) {
  const prev = cache.get(chatId) ?? [];
  let updated: ApiMessage[];
  if (prev.find(m => m.id === msg.id)) {
    updated = prev.map(m => m.id === msg.id ? msg : m);
  } else {
    updated = [...prev, msg];
  }
  cache.set(chatId, updated);
  // Персистируем при добавлении нового сообщения
  if (msg.id > 0) {
    const toSave = updated.filter(m => m.id > 0).slice(-PERSIST_LIMIT);
    AsyncStorage.setItem(MESSAGES_KEY(chatId), JSON.stringify(toSave)).catch(() => {});
  }
  if (msg.id < 0) addedListeners.forEach(fn => fn(chatId, msg));
}

export function removeCachedMessage(chatId: number, msgId: number) {
  const prev = cache.get(chatId) ?? [];
  cache.set(chatId, prev.filter(m => m.id !== msgId));
}

export function replaceCachedMessage(chatId: number, tempId: number, realMsg: ApiMessage) {
  const prev = cache.get(chatId) ?? [];
  const filtered = prev.filter(m => m.id !== tempId);
  let updated: ApiMessage[];
  if (filtered.find(m => m.id === realMsg.id)) {
    updated = filtered.map(m => m.id === realMsg.id ? realMsg : m);
  } else {
    updated = [...filtered, realMsg];
  }
  cache.set(chatId, updated);
  replacedListeners.forEach(fn => fn(chatId, tempId, realMsg));
}
