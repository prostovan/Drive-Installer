import { Image } from "expo-image";
import { InteractionManager, Platform } from "react-native";
import { api, ApiChat, ApiMessage, getMediaUrl } from "./api";
import { getCachedMessages, setCachedMessages, setCachedChat } from "./messageCache";
import { cacheMediaAsync } from "./mediaCache";

const lastFetchedAt = new Map<number, number>();
const prefetchedAvatars = new Set<string>();

const REFETCH_INTERVAL = 30_000;

// ─── Аватарки ────────────────────────────────────────────────────────────────

function collectAvatarUrls(chats: ApiChat[], currentUserId: number): string[] {
  const urls: string[] = [];
  for (const chat of chats) {
    if (chat.avatarUrl) {
      const u = getMediaUrl(chat.avatarUrl);
      if (u && !prefetchedAvatars.has(u)) urls.push(u);
    }
    for (const m of chat.members ?? []) {
      if (m.userId !== currentUserId && m.user?.avatarUrl) {
        const u = getMediaUrl(m.user.avatarUrl);
        if (u && !prefetchedAvatars.has(u)) urls.push(u);
      }
    }
  }
  return [...new Set(urls)];
}

async function prefetchImages(urls: string[]): Promise<void> {
  if (Platform.OS === "web") return;
  const filtered = urls.filter(u => u.startsWith("http"));
  if (!filtered.length) return;
  await Promise.allSettled(
    filtered.map(u => {
      prefetchedAvatars.add(u);
      return Image.prefetch(u, "memory-disk");
    })
  );
}

// ─── Медиа из сообщений ───────────────────────────────────────────────────────

function prefetchMessagesMedia(messages: ApiMessage[]): void {
  const recent = messages.slice(-30);
  for (const msg of recent) {
    if (!msg.mediaUrl || msg.id < 0) continue;
    switch (msg.type) {
      case "image": {
        const url = getMediaUrl(msg.mediaUrl);
        if (url) prefetchImages([url]);
        break;
      }
      case "album": {
        try {
          const paths: string[] = JSON.parse(msg.mediaUrl);
          prefetchImages(paths.map(getMediaUrl).filter(Boolean));
        } catch {}
        break;
      }
      case "video":
      case "audio":
      case "video_note": {
        const url = getMediaUrl(msg.mediaUrl);
        if (url) cacheMediaAsync(url).catch(() => {});
        break;
      }
    }
    if (msg.sender?.avatarUrl) {
      const u = getMediaUrl(msg.sender.avatarUrl);
      if (u && !prefetchedAvatars.has(u)) prefetchImages([u]);
    }
  }
}

// ─── Синхронизация одного чата ────────────────────────────────────────────────

async function syncChat(chatId: number, force = false): Promise<void> {
  const lastFetch = lastFetchedAt.get(chatId) ?? 0;
  const isStale = force || Date.now() - lastFetch > REFETCH_INTERVAL;
  if (!isStale) return;

  try {
    const messages = await api.get<ApiMessage[]>(`/chats/${chatId}/messages`);
    setCachedMessages(chatId, messages);
    lastFetchedAt.set(chatId, Date.now());
    prefetchMessagesMedia(messages);
  } catch {}
}

async function syncChatInfo(chatId: number): Promise<void> {
  try {
    const chat = await api.get<ApiChat>(`/chats/${chatId}`);
    setCachedChat(chatId, chat);
  } catch {}
}

// ─── Главная функция ──────────────────────────────────────────────────────────

let syncInProgress = false;

export async function prefetchChatsData(
  chats: ApiChat[],
  currentUserId: number
): Promise<void> {
  if (syncInProgress) return;
  syncInProgress = true;

  try {
    // Аватарки — в фоне, не блокируем
    const avatarUrls = collectAvatarUrls(chats, currentUserId);
    if (avatarUrls.length) prefetchImages(avatarUrls).catch(() => {});

    // Сортируем: сначала непрочитанные и закреплённые
    const sorted = [...chats].sort((a, b) => {
      const aScore = (a.isPinned ? 1000 : 0) + (a.unreadCount || 0) * 10;
      const bScore = (b.isPinned ? 1000 : 0) + (b.unreadCount || 0) * 10;
      return bScore - aScore;
    });

    const highPriority = sorted.slice(0, 5);
    const lowPriority = sorted.slice(5);

    // ── Высокий приоритет: грузим НЕМЕДЛЕННО, не ждём анимаций ──────────────
    for (const chat of highPriority) {
      const needsForce = getCachedMessages(chat.id).length === 0;
      await syncChat(chat.id, needsForce);
      syncChatInfo(chat.id).catch(() => {});
    }

    // ── Низкий приоритет: ждём окончания анимаций, затем грузим с паузами ───
    await new Promise<void>(r => InteractionManager.runAfterInteractions(r));

    for (const chat of lowPriority) {
      await new Promise(r => setTimeout(r, 60));
      const needsForce = getCachedMessages(chat.id).length === 0;
      await syncChat(chat.id, needsForce);
      syncChatInfo(chat.id).catch(() => {});
    }

  } finally {
    syncInProgress = false;
  }
}

// Сбрасывает таймер чата — следующий цикл немедленно его обновит
export function invalidatePrefetchCache(chatId?: number): void {
  if (chatId !== undefined) {
    lastFetchedAt.delete(chatId);
  } else {
    lastFetchedAt.clear();
    prefetchedAvatars.clear();
  }
}
