import { useState, useEffect } from "react";
import * as FileSystem from "expo-file-system/legacy";
import { Image as ExpoImage } from "expo-image";

const CACHE_DIR = FileSystem.cacheDirectory + "media_cache/";

const resolvedCache = new Map<string, string>();
const inFlight = new Map<string, Promise<string>>();

function isBypassUrl(url: string): boolean {
  return !url || url.startsWith("file://") || url.startsWith("content://") || url.startsWith("data:");
}

function urlToCacheKey(url: string): string {
  const clean = url.split("?")[0];
  const ext = clean.split(".").pop()?.toLowerCase().slice(0, 4) || "bin";
  const id = clean.replace(/[^a-zA-Z0-9]/g, "_").slice(-60);
  return `${id}.${ext}`;
}

async function ensureDir() {
  const info = await FileSystem.getInfoAsync(CACHE_DIR);
  if (!info.exists) {
    await FileSystem.makeDirectoryAsync(CACHE_DIR, { intermediates: true });
  }
}

export async function cacheMediaAsync(url: string): Promise<string> {
  if (isBypassUrl(url)) return url;

  const known = resolvedCache.get(url);
  if (known) return known;

  const flying = inFlight.get(url);
  if (flying) return flying;

  const promise = (async () => {
    try {
      await ensureDir();
      const localPath = CACHE_DIR + urlToCacheKey(url);
      const info = await FileSystem.getInfoAsync(localPath);
      if (info.exists) {
        resolvedCache.set(url, localPath);
        return localPath;
      }
      const result = await FileSystem.downloadAsync(url, localPath);
      resolvedCache.set(url, result.uri);
      return result.uri;
    } catch {
      return url;
    } finally {
      inFlight.delete(url);
    }
  })();

  inFlight.set(url, promise);
  return promise;
}

export function useCachedMedia(remoteUrl: string): string {
  const [localUri, setLocalUri] = useState<string>(() => {
    if (isBypassUrl(remoteUrl)) return remoteUrl;
    return resolvedCache.get(remoteUrl) ?? remoteUrl;
  });

  useEffect(() => {
    if (isBypassUrl(remoteUrl)) {
      setLocalUri(remoteUrl);
      return;
    }
    const cached = resolvedCache.get(remoteUrl);
    if (cached) {
      setLocalUri(cached);
      return;
    }
    let cancelled = false;
    cacheMediaAsync(remoteUrl).then(uri => {
      if (!cancelled) setLocalUri(uri);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [remoteUrl]);

  return localUri;
}

export function prefetchMedia(url: string) {
  if (!url || isBypassUrl(url) || resolvedCache.has(url)) return;
  cacheMediaAsync(url).catch(() => {});
}

// Prefetch images through expo-image so they appear instantly when rendered
const imagePrefetchQueue = new Set<string>();
function prefetchImage(url: string) {
  if (!url || isBypassUrl(url) || imagePrefetchQueue.has(url)) return;
  imagePrefetchQueue.add(url);
  ExpoImage.prefetch(url, "memory-disk").catch(() => {});
}

// Semaphore to cap concurrent audio/video downloads at 4
let concurrentAudio = 0;
const audioQueue: string[] = [];
function drainAudioQueue() {
  while (concurrentAudio < 4 && audioQueue.length > 0) {
    const url = audioQueue.shift()!;
    if (resolvedCache.has(url) || inFlight.has(url)) { drainAudioQueue(); return; }
    concurrentAudio++;
    cacheMediaAsync(url)
      .catch(() => {})
      .finally(() => { concurrentAudio--; drainAudioQueue(); });
  }
}
function queueAudioPrefetch(url: string) {
  if (!url || isBypassUrl(url) || resolvedCache.has(url) || inFlight.has(url)) return;
  audioQueue.push(url);
  drainAudioQueue();
}

type MinMsg = { type?: string | null; mediaUrl?: string | null };

/**
 * Aggressively prefetches all media in a message batch.
 * Images → expo-image prefetch (memory+disk cache).
 * Audio/voice/video/circle → local FS download (4 concurrent).
 */
export function batchPrefetchMessages(messages: MinMsg[], getMediaUrl: (u: string) => string) {
  for (const msg of messages) {
    if (!msg.mediaUrl) continue;
    const resolved = getMediaUrl(msg.mediaUrl);
    if (!resolved) continue;

    const t = msg.type;
    if (t === "image" || t === "sticker") {
      prefetchImage(resolved);
    } else if (t === "audio" || t === "voice" || t === "video" || t === "video_note" || t === "circle") {
      queueAudioPrefetch(resolved);
    } else if (t === "album") {
      // album mediaUrl is a JSON array of URLs
      try {
        const urls: string[] = JSON.parse(msg.mediaUrl);
        for (const u of urls) {
          const r = getMediaUrl(u);
          if (r) prefetchImage(r);
        }
      } catch {}
    }
  }
}
