import { createVideoPlayer, VideoPlayer } from "expo-video";
import { Platform } from "react-native";

const playerCache = new Map<string, VideoPlayer>();
const MAX_CACHED = 8;

export function getOrCreateProfileVideoPlayer(url: string | null | undefined): VideoPlayer | null {
  if (!url || Platform.OS === "web") return null;
  const existing = playerCache.get(url);
  if (existing) return existing;

  const p = createVideoPlayer({ uri: url });
  p.loop = true;
  p.muted = true;
  try { p.play(); } catch {}
  playerCache.set(url, p);

  if (playerCache.size > MAX_CACHED) {
    const firstKey = playerCache.keys().next().value;
    if (firstKey && firstKey !== url) {
      const old = playerCache.get(firstKey);
      playerCache.delete(firstKey);
      try { old?.release(); } catch {}
    }
  }
  return p;
}

export function prefetchProfileVideo(url: string | null | undefined) {
  getOrCreateProfileVideoPlayer(url);
}

export function clearAllProfileVideoPlayers() {
  for (const p of playerCache.values()) {
    try { p.release(); } catch {}
  }
  playerCache.clear();
}
