import { Image } from "expo-image";
import { api, ApiUser, getMediaUrl } from "./api";
import { notifyUserDisplayChanged } from "./contactOverrides";
import { prefetchProfileVideo } from "./profileVideoCache";

const userCache = new Map<number, ApiUser>();

export interface CachedAvatar { id: number; avatarUrl: string; isMain: boolean }
const avatarCache = new Map<number, CachedAvatar[]>();
const photosCache = new Map<number, string[]>();

export function getCachedUser(userId: number): ApiUser | null {
  return userCache.get(userId) ?? null;
}

export function setCachedUser(user: ApiUser) {
  const prev = userCache.get(user.id);
  userCache.set(user.id, user);
  if (
    !prev ||
    prev.firstName !== user.firstName ||
    prev.lastName !== user.lastName ||
    prev.username !== user.username ||
    prev.avatarUrl !== user.avatarUrl ||
    prev.bio !== user.bio ||
    prev.profileColor !== (user as any).profileColor ||
    prev.profileEmoji !== (user as any).profileEmoji
  ) {
    notifyUserDisplayChanged();
  }
}

export function prefetchUser(userId: number, fetcher: () => Promise<ApiUser>) {
  if (userCache.has(userId)) return;
  fetcher().then(u => setCachedUser(u)).catch(() => {});
}

export function getCachedAvatars(userId: number): CachedAvatar[] | null {
  return avatarCache.get(userId) ?? null;
}

export function setCachedAvatars(userId: number, avatars: CachedAvatar[]) {
  avatarCache.set(userId, avatars);
}

export function getCachedPhotos(userId: number): string[] | null {
  return photosCache.get(userId) ?? null;
}

export function setCachedPhotos(userId: number, photos: string[]) {
  photosCache.set(userId, photos);
}

export function clearUserCaches() {
  userCache.clear();
  avatarCache.clear();
  photosCache.clear();
  inflightProfilePrefetch.clear();
}

// Track in-flight prefetches so opening the same chat twice doesn't
// double-fetch, and tapping the profile while prefetch is mid-flight
// resolves with the same promise.
const inflightProfilePrefetch = new Map<number, Promise<void>>();

/**
 * Warm up the entire profile screen for `userId` in the background.
 * Fetches user info, avatar list, prefetches the first few avatar images
 * into expo-image's cache, and pre-warms the avatar video player so it
 * starts playing instantly when the profile opens.
 *
 * Safe to call multiple times — already-cached/in-flight requests are no-ops.
 * Call this from the chat screen after the entry animation finishes.
 */
export function prefetchProfile(userId: number): Promise<void> {
  if (!userId || Number.isNaN(userId)) return Promise.resolve();
  const existing = inflightProfilePrefetch.get(userId);
  if (existing) return existing;

  const task = (async () => {
    // Run user + avatars in parallel
    const userPromise = userCache.has(userId)
      ? Promise.resolve(userCache.get(userId)!)
      : api.get<ApiUser>(`/users/${userId}`).then(u => { setCachedUser(u); return u; }).catch(() => null);

    const avatarsPromise = avatarCache.has(userId)
      ? Promise.resolve(avatarCache.get(userId)!)
      : api.get<CachedAvatar[]>(`/users/${userId}/avatars`).then(list => {
          if (Array.isArray(list) && list.length > 0) {
            setCachedAvatars(userId, list);
            const photos = list.map(a => getMediaUrl(a.avatarUrl));
            setCachedPhotos(userId, photos);
            // Prefetch first 3 avatar images into expo-image cache.
            // Don't prefetch all — heavy galleries (10+) saturate the
            // network and visibly stall the profile screen on open.
            photos.slice(0, 3).forEach(p => { Image.prefetch(p).catch(() => {}); });
            return list;
          }
          return [] as CachedAvatar[];
        }).catch(() => [] as CachedAvatar[]);

    const [user] = await Promise.all([userPromise, avatarsPromise]);

    // Pre-warm the avatar video player. If the avatar URL is a video
    // (.mp4 etc.), the player allocates and starts buffering now so
    // the profile shows it playing immediately on mount.
    if (user?.avatarUrl) {
      const url = getMediaUrl(user.avatarUrl);
      if (url && /\.(mp4|mov|webm|m4v)$/i.test(url)) {
        prefetchProfileVideo(url);
      } else if (url) {
        Image.prefetch(url).catch(() => {});
      }
    }
  })();

  inflightProfilePrefetch.set(userId, task);
  // Drop from inflight map once done so a future re-prefetch (e.g. after
  // long idle) can pull fresh data.
  task.finally(() => {
    setTimeout(() => inflightProfilePrefetch.delete(userId), 30_000);
  });
  return task;
}
