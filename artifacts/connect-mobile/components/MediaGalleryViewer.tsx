"use no memo";
import React, { useState, useRef, useEffect, useCallback } from "react";
import {
  View, Modal, Pressable, Text, Alert, ActivityIndicator,
  Dimensions, FlatList, StyleSheet,
} from "react-native";
import { Image as ExpoImage } from "expo-image";
import { useVideoPlayer, VideoView } from "expo-video";
import { useEvent, useEventListener } from "expo";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import * as MediaLibrary from "expo-media-library";
import * as FileSystem from "expo-file-system";
import Reanimated, {
  useSharedValue, useAnimatedStyle, withTiming, withSpring, runOnJS, interpolate, Extrapolation,
} from "react-native-reanimated";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
// expo-video-thumbnails is a native module — not available in Expo Go; load safely
let VideoThumbnails: { getThumbnailAsync: (uri: string, opts: object) => Promise<{ uri: string }> } | null = null;
try { VideoThumbnails = require("expo-video-thumbnails").default; } catch {}

export type GalleryItem = {
  uri: string;
  type: "image" | "video";
  blurhash?: string | null;
};

// ─── Video thumbnail cache ────────────────────────────────────────────────────
const thumbCache = new Map<string, string>();

function useVideoThumb(uri: string | null) {
  const [thumb, setThumb] = useState<string | null>(
    uri ? (thumbCache.get(uri) ?? null) : null
  );
  useEffect(() => {
    if (!uri) return;
    if (thumbCache.has(uri)) { setThumb(thumbCache.get(uri)!); return; }
    if (!VideoThumbnails) return; // not available in Expo Go
    let cancelled = false;
    VideoThumbnails.getThumbnailAsync(uri, { time: 0, quality: 0.6 })
      .then(({ uri: t }) => {
        if (cancelled) return;
        thumbCache.set(uri, t);
        setThumb(t);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [uri]);
  return thumb;
}

// ─── Download helper ──────────────────────────────────────────────────────────
async function downloadAndSave(uri: string, mimeHint?: string) {
  const ext = mimeHint === "video/mp4" ? "mp4" : "jpg";
  const dest = FileSystem.cacheDirectory + `save_${Date.now()}.${ext}`;
  let localUri = uri;
  if (uri.startsWith("http")) {
    const dl = await FileSystem.downloadAsync(uri, dest);
    localUri = dl.uri;
  }
  await MediaLibrary.createAssetAsync(localUri);
}

// ─── Single video page ────────────────────────────────────────────────────────
function VideoPage({ uri, isActive, blurhash }: { uri: string; isActive: boolean; blurhash?: string | null }) {
  const { width: sw, height: sh } = Dimensions.get("window");
  const thumb = useVideoThumb(uri);
  const player = useVideoPlayer(uri, (p) => { p.loop = false; });
  const [ready, setReady] = useState(false);

  useEventListener(player, "statusChange", ({ status }) => {
    if (status === "readyToPlay") setReady(true);
  });

  useEffect(() => {
    if (isActive) {
      try { player.play(); } catch {}
    } else {
      try { player.pause(); } catch {}
      setReady(false);
    }
  }, [isActive]);

  return (
    <View style={{ width: sw, height: sh, backgroundColor: "#000" }}>
      {/* Instant blurhash placeholder — shows immediately, no loading */}
      {blurhash ? (
        <ExpoImage
          source={{ blurhash }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
        />
      ) : null}
      {/* Real blurred frame once extracted (replaces blurhash seamlessly) */}
      {thumb ? (
        <ExpoImage
          source={{ uri: thumb }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          blurRadius={18}
          cachePolicy="memory"
          transition={180}
        />
      ) : null}
      {/* Soft dark overlay over blur (same feel as Telegram) */}
      <View style={[StyleSheet.absoluteFill, { backgroundColor: "rgba(0,0,0,0.25)" }]} />
      {/* Video — fade in when ready, no black flash */}
      <VideoView
        player={player}
        style={[{ flex: 1 }, !ready && { opacity: 0 }]}
        contentFit="contain"
        nativeControls
      />
    </View>
  );
}

// ─── Single image page ────────────────────────────────────────────────────────
function ImagePage({ uri, onClose, blurhash }: { uri: string; onClose: () => void; blurhash?: string | null }) {
  const { width: sw, height: sh } = Dimensions.get("window");
  return (
    <Pressable
      style={{ width: sw, height: sh, justifyContent: "center", alignItems: "center" }}
      onPress={onClose}
    >
      {/* Instant blurhash backdrop — no black flash while the full image loads */}
      {blurhash ? (
        <ExpoImage
          source={{ blurhash }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
        />
      ) : null}
      <ExpoImage
        source={{ uri }}
        style={{ width: sw, height: sh }}
        contentFit="contain"
        cachePolicy="memory-disk"
        placeholder={blurhash ? { blurhash } : undefined}
        placeholderContentFit="cover"
        transition={180}
      />
    </Pressable>
  );
}

// ─── MediaGalleryViewer ───────────────────────────────────────────────────────
export function MediaGalleryViewer({
  items,
  startIndex,
  visible,
  onClose,
}: {
  items: GalleryItem[];
  startIndex: number;
  visible: boolean;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [idx, setIdx] = useState(startIndex);
  const [saving, setSaving] = useState(false);
  const flatRef = useRef<FlatList<GalleryItem>>(null);
  const { width: sw, height: sh } = Dimensions.get("window");

  // Telegram-style swipe-down-to-dismiss
  const dragY = useSharedValue(0);
  const dragging = useSharedValue(false);

  const mediaStyle = useAnimatedStyle(() => {
    const abs = Math.abs(dragY.value);
    const scale = interpolate(abs, [0, sh], [1, 0.7], Extrapolation.CLAMP);
    return { transform: [{ translateY: dragY.value }, { scale }] };
  });
  const backdropStyle = useAnimatedStyle(() => {
    const abs = Math.abs(dragY.value);
    const opacity = interpolate(abs, [0, sh * 0.5], [1, 0], Extrapolation.CLAMP);
    return { opacity };
  });
  const controlsStyle = useAnimatedStyle(() => {
    const abs = Math.abs(dragY.value);
    const opacity = interpolate(abs, [0, 80], [1, 0], Extrapolation.CLAMP);
    return { opacity };
  });

  const dismissPan = Gesture.Pan()
    .activeOffsetY([-14, 14])
    .failOffsetX([-18, 18])
    .onStart(() => { "worklet"; dragging.value = true; })
    .onUpdate((e) => {
      "worklet";
      dragY.value = e.translationY;
    })
    .onEnd((e) => {
      "worklet";
      dragging.value = false;
      const shouldClose = Math.abs(dragY.value) > 120 || Math.abs(e.velocityY) > 900;
      if (shouldClose) {
        const dir = dragY.value >= 0 ? 1 : -1;
        dragY.value = withTiming(dir * sh, { duration: 220 }, () => {
          runOnJS(onClose)();
        });
      } else {
        dragY.value = withSpring(0, { damping: 20, stiffness: 380, mass: 0.7 });
      }
    });

  // Scroll to the correct item when opening, reset drag
  useEffect(() => {
    if (!visible) return;
    dragY.value = 0;
    setIdx(startIndex);
    if (startIndex > 0) {
      // FlatList needs a tick to mount before scrolling
      setTimeout(() => {
        flatRef.current?.scrollToIndex({ index: startIndex, animated: false });
      }, 30);
    }
  }, [visible, startIndex]);

  const handleSave = async () => {
    if (saving || !items[idx]) return;
    setSaving(true);
    try {
      const { status } = await MediaLibrary.requestPermissionsAsync();
      if (status !== "granted") {
        Alert.alert("Нет доступа", "Разрешите доступ к галерее");
        setSaving(false);
        return;
      }
      const item = items[idx];
      await downloadAndSave(item.uri, item.type === "video" ? "video/mp4" : undefined);
      Alert.alert("Сохранено", item.type === "video" ? "Видео сохранено в галерею" : "Фото сохранено в галерею");
    } catch {
      Alert.alert("Ошибка", "Не удалось сохранить");
    }
    setSaving(false);
  };

  const renderItem = useCallback(({ item, index }: { item: GalleryItem; index: number }) => {
    if (item.type === "video") {
      return <VideoPage uri={item.uri} isActive={index === idx} blurhash={item.blurhash} />;
    }
    return <ImagePage uri={item.uri} onClose={onClose} blurhash={item.blurhash} />;
  }, [idx, onClose]);

  const getItemLayout = useCallback((_: any, index: number) => ({
    length: sw,
    offset: sw * index,
    index,
  }), [sw]);

  const onScrollEnd = useCallback((e: any) => {
    const newIdx = Math.round(e.nativeEvent.contentOffset.x / sw);
    setIdx(newIdx);
  }, [sw]);

  if (!visible) return null;

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={{ flex: 1 }}>
        {/* Animated black backdrop — fades out as you drag */}
        <Reanimated.View style={[StyleSheet.absoluteFill, { backgroundColor: "#000" }, backdropStyle]} pointerEvents="none" />

        {/* Counter */}
        {items.length > 1 && (
          <Reanimated.View style={[{ position: "absolute", top: 56, left: 0, right: 0, alignItems: "center", zIndex: 20 }, controlsStyle]} pointerEvents="none">
            <Text style={[styles.counter, { position: "relative", top: 0 }]}>{idx + 1} / {items.length}</Text>
          </Reanimated.View>
        )}

        {/* Close button */}
        <Reanimated.View style={[styles.btnWrap, { top: insets.top + 10, right: 16 }, controlsStyle]}>
          <Pressable onPress={onClose}>
            <View style={styles.btn}>
              <Ionicons name="close" size={22} color="#fff" />
            </View>
          </Pressable>
        </Reanimated.View>

        {/* Save button */}
        <Reanimated.View style={[styles.btnWrap, { top: insets.top + 10, left: 16 }, controlsStyle]}>
          <Pressable onPress={handleSave}>
            <View style={[styles.btn, { paddingHorizontal: 10, flexDirection: "row", gap: 4 }]}>
              {saving
                ? <ActivityIndicator size="small" color="#fff" />
                : <>
                    <Ionicons name="download-outline" size={18} color="#fff" />
                    <Text style={{ color: "#fff", fontSize: 13 }}>Сохранить</Text>
                  </>
              }
            </View>
          </Pressable>
        </Reanimated.View>

        {/* Swipe-to-dismiss area wrapping media */}
        <GestureDetector gesture={dismissPan}>
          <Reanimated.View style={[{ flex: 1 }, mediaStyle]}>
            <FlatList
              ref={flatRef}
              data={items}
              keyExtractor={(item, i) => item.uri + i}
              renderItem={renderItem}
              horizontal
              pagingEnabled
              showsHorizontalScrollIndicator={false}
              getItemLayout={getItemLayout}
              initialScrollIndex={startIndex}
              onMomentumScrollEnd={onScrollEnd}
              removeClippedSubviews={false}
              windowSize={3}
              maxToRenderPerBatch={2}
              onScrollToIndexFailed={() => {}}
            />
          </Reanimated.View>
        </GestureDetector>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  counter: {
    color: "#fff",
    position: "absolute",
    top: 56,
    alignSelf: "center",
    zIndex: 20,
    fontSize: 15,
    fontWeight: "600",
    textShadowColor: "rgba(0,0,0,0.6)",
    textShadowRadius: 4,
    textShadowOffset: { width: 0, height: 1 },
  },
  btnWrap: {
    position: "absolute",
    zIndex: 20,
    padding: 4,
  },
  btn: {
    backgroundColor: "rgba(0,0,0,0.55)",
    borderRadius: 18,
    paddingVertical: 6,
    paddingHorizontal: 6,
    flexDirection: "row",
    alignItems: "center",
  },
});
