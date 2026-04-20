import React, { useState, useRef, useEffect, useCallback, useMemo, memo } from "react";
import { swipeState } from "@/lib/swipeState";
import { useEvent, useEventListener } from "expo";
import {
  View, Text, StyleSheet, useColorScheme, Image,
  Modal, Linking, ActivityIndicator, Animated, Easing, ScrollView, Dimensions, StatusBar, Alert,
  PanResponder, InteractionManager,
} from "react-native";
import { SwipeAwarePressable as Pressable } from "@/components/SwipeAwarePressable";
import * as FileSystem from "expo-file-system/legacy";
import Svg, { Circle as SvgCircle, Path as SvgPath } from "react-native-svg";
import * as MediaLibrary from "expo-media-library";
import * as Sharing from "expo-sharing";
import { Image as ExpoImage } from "expo-image";
import { getAnimatedEmojiUrl } from "@/constants/animatedEmoji";
import { LinearGradient } from "expo-linear-gradient";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Reanimated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withTiming,
  runOnJS,
  runOnUI,
  interpolate,
  Extrapolation,
  withDelay,
  LinearTransition,
  FadeIn,
  FadeOut,
  type SharedValue,
} from "react-native-reanimated";
import { BlurView } from "expo-blur";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as Haptics from "expo-haptics";
import { Ionicons, Feather } from "@expo/vector-icons";
import { Audio, Video, ResizeMode, AVPlaybackStatus } from "expo-av";
import { useVideoPlayer, VideoView } from "expo-video";
import * as VideoThumbnails from "expo-video-thumbnails";
import { useRouter } from "expo-router";
import Colors from "@/constants/colors";
import { formatTime } from "@/lib/utils";
import { api, getMediaUrl } from "@/lib/api";
import { isStickerUrl, isChpicUrl } from "@/constants/stickerPacks";
import { TgsSticker } from "@/components/TgsSticker";
import { useCachedMedia } from "@/lib/mediaCache";
import { Avatar } from "./Avatar";
import { MentionText } from "./MentionText";
import { useFontSize } from "@/lib/fontSizeContext";
import { useChatBubble } from "@/lib/chatBubbleContext";
import { audioManager } from "@/lib/audioManager";
import InlineKeyboard from "./InlineKeyboard";
import { captureRef } from "react-native-view-shot";

// ─── Video thumbnail cache (module-level, survives re-renders) ────────────────
const videoThumbCache = new Map<string, { uri: string; width: number; height: number }>();

function useVideoThumbnail(url: string | undefined) {
  const [thumb, setThumb] = useState<{ uri: string; width: number; height: number } | null>(
    url ? (videoThumbCache.get(url) ?? null) : null
  );
  useEffect(() => {
    if (!url) return;
    if (videoThumbCache.has(url)) { setThumb(videoThumbCache.get(url)!); return; }
    let cancelled = false;
    VideoThumbnails.getThumbnailAsync(url, { time: 0, quality: 0.7 })
      .then(({ uri, width, height }) => {
        if (cancelled) return;
        const entry = { uri, width, height };
        videoThumbCache.set(url, entry);
        setThumb(entry);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [url]);
  return thumb;
}

// Returns true for video file URLs (by extension)
function isVideoUrl(url: string): boolean {
  const clean = (url || "").split("?")[0].toLowerCase();
  return /\.(mp4|mov|webm|m4v|avi)$/.test(clean);
}

// Compute Telegram-style dimensions for a video given its natural width/height
function telegramVideoDims(natW: number, natH: number, maxW: number): { w: number; h: number } {
  const MAX_W = maxW;
  const MAX_H = Math.round(maxW * 1.35); // portrait cap: ~1.35x width
  const aspect = natW / natH;
  if (Math.abs(aspect - 1) < 0.1) {
    const s = Math.round(maxW * 0.86); // square ≈ 86% of maxW
    return { w: s, h: s };
  }
  if (aspect > 1) {
    // Landscape: fill max width
    const w = MAX_W;
    const h = Math.min(Math.max(Math.round(w / aspect), 80), MAX_H);
    return { w, h };
  }
  // Portrait: limit height, derive width from aspect
  const h = Math.min(MAX_H, Math.round(MAX_W * 1.35));
  const w = Math.max(80, Math.min(Math.round(h * aspect), MAX_W));
  return { w, h };
}

type MsgUser = {
  id: number;
  firstName: string;
  lastName?: string;
  username?: string;
  avatarUrl?: string;
  isOnline?: boolean;
};

type MsgReply = {
  id: number;
  chatId?: number;
  sender?: MsgUser;
  content?: string;
  type?: string;
  mediaUrl?: string;
};

type Message = {
  id: number;
  chatId: number;
  senderId: number;
  sender?: MsgUser;
  content?: string;
  type: string;
  mediaUrl?: string;
  isEdited: boolean;
  isDeleted: boolean;
  status: string;
  replyToId?: number;
  replyTo?: MsgReply;
  forwardedFrom?: MsgUser | null;
  forwardedFromChat?: { id: number; name?: string; avatarUrl?: string; type?: string } | null;
  reactions?: { emoji: string; count: number; userIds: number[] }[];
  viewCount?: number;
  transcription?: string | null;
  createdAt: string;
  updatedAt: string;
};

type MessageBubbleProps = {
  message: Message;
  currentUserId: number;
  showSenderName?: boolean;
  isChannel?: boolean;
  channelName?: string;
  onReplyPress?: (msgId: number) => void;
  onReplySwipeStart?: () => void;
  onReply?: (kbWasVisible: boolean) => void;
  onReact?: (emoji: string) => void;
  onForward?: () => void;
  isDeleting?: boolean;
  onLongPress?: (pageX: number, pageY: number, width: number, height: number, startX: number, startY: number, snapshotUri?: string) => void;
  onLongPressRelease?: () => void;
  fingerX?: SharedValue<number>;
  fingerY?: SharedValue<number>;
  gestureActive?: SharedValue<number>;
  onSenderPress?: (sender: MsgUser) => void;
  onOpenGallery?: (uri: string) => void;
  onCommandPress?: (command: string) => void;
  footer?: React.ReactNode;
  // Telegram-style: when set, paints a soft tinted backdrop sized exactly to the bubble.
  // Pass an Animated.Value (0-1) that you fade in/out from the parent.
  highlightAnim?: Animated.Value;
};

const MEDIA_EXTS = new Set(["jpg","jpeg","png","gif","webp","heic","heif","mp4","mov","m4v","mp3","aac","m4a","wav","flac"]);

async function downloadAndSave(url: string, mimeHint?: string, fileName?: string): Promise<void> {
  const rawExt = mimeHint === "video/mp4" ? "mp4" : url.split("?")[0].split(".").pop()?.toLowerCase() || "bin";
  const ext = rawExt || "bin";

  // ── Web platform: fetch as blob → <a download> (no popup blocker) ──
  if (Platform.OS === "web") {
    const res = await fetch(url);
    if (!res.ok) throw new Error("Ошибка загрузки файла");
    const blob = await res.blob();
    const objectUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = objectUrl;
    a.download = fileName || `file.${ext}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000);
    return;
  }

  // ── Native: download to cache, then save/share ──
  const tmpPath = `${FileSystem.cacheDirectory}save_${Date.now()}.${ext}`;
  const downloadRes = await FileSystem.downloadAsync(url, tmpPath);

  if (MEDIA_EXTS.has(ext)) {
    await MediaLibrary.saveToLibraryAsync(downloadRes.uri);
  } else {
    const canShare = await Sharing.isAvailableAsync();
    if (canShare) {
      await Sharing.shareAsync(downloadRes.uri, {
        mimeType: mimeHint ?? "application/octet-stream",
        dialogTitle: "Сохранить файл",
        UTI: "public.data",
      });
    } else {
      Alert.alert("Ошибка", "Функция сохранения недоступна на этом устройстве");
    }
  }
}

// ─── Telegram-style Video Circle Player ──────────────────────────────────────
const CIRCLE_SIZE = 210;
const EXPANDED_SCALE = 1.5;
const EXPANDED_SIZE = Math.round(CIRCLE_SIZE * EXPANDED_SCALE); // 315
const RING_STROKE = 3;
const RING_GAP = 3;
const RING_RADIUS = CIRCLE_SIZE / 2 + RING_GAP;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
const RING_SVG_EXTRA = RING_STROKE + RING_GAP;
const RING_SVG_SIZE = CIRCLE_SIZE + RING_SVG_EXTRA * 2;
const RING_CX = RING_SVG_SIZE / 2;
const RING_CY = RING_SVG_SIZE / 2;

function formatSec(s: number): string {
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${sec.toString().padStart(2, "0")}`;
}

function VideoCirclePlayer({
  url, isMine, isPending, sender,
}: {
  url: string;
  isMine: boolean;
  isPending?: boolean;
  sender?: MsgUser;
}) {
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? "light"];

  // soundMode: false = silent auto-loop, true = user tapped to hear
  const [soundMode, setSoundMode] = useState(false);
  const soundModeRef = useRef(false);
  const [finished, setFinished] = useState(false);
  // soundStopped: user paused during soundMode (show play overlay)
  const [soundStopped, setSoundStopped] = useState(false);
  const hasAutoplayed = useRef(false);
  const myId = useRef(`vc-${url}`).current;

  // Expand/collapse animation — animates real width/height so neighbors move
  const [isExpanded, setIsExpanded] = useState(false);
  const isExpandedRef = useRef(false);
  // sizeAnim drives the actual container dimensions (layout-affecting, no native driver)
  const sizeAnim = useRef(new Animated.Value(CIRCLE_SIZE)).current;
  // ring scales proportionally to the container size
  const ringScaleAnim = sizeAnim.interpolate({
    inputRange: [CIRCLE_SIZE, EXPANDED_SIZE],
    outputRange: [1, EXPANDED_SCALE],
    extrapolate: "clamp",
  });

  const expandCircle = () => {
    isExpandedRef.current = true;
    setIsExpanded(true);
    Animated.timing(sizeAnim, {
      toValue: EXPANDED_SIZE,
      duration: 300,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false, // layout props require false
    }).start();
  };

  const collapseCircle = (onDone?: () => void) => {
    Animated.timing(sizeAnim, {
      toValue: CIRCLE_SIZE,
      duration: 300,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    }).start(() => {
      isExpandedRef.current = false;
      setIsExpanded(false);
      onDone?.();
    });
  };

  // Spinning upload-ring animation (Telegram-style)
  const spinAnim = useRef(new Animated.Value(0)).current;
  const spinLoopRef = useRef<ReturnType<typeof Animated.loop> | null>(null);
  useEffect(() => {
    if (isPending) {
      spinLoopRef.current = Animated.loop(
        Animated.timing(spinAnim, {
          toValue: 1,
          duration: 1100,
          easing: Easing.linear,
          useNativeDriver: true,
        })
      );
      spinLoopRef.current.start();
    } else {
      spinLoopRef.current?.stop();
      spinAnim.setValue(0);
    }
    return () => { spinLoopRef.current?.stop(); };
  }, [isPending, spinAnim]);

  const cachedUrl = useCachedMedia(url);

  const player = useVideoPlayer(cachedUrl || null, (p) => {
    p.loop = false;
    p.muted = true;
    p.timeUpdateEventInterval = 0.1;
    p.allowsExternalPlayback = false;
    p.audioMixingMode = "mixWithOthers";
  });

  // Auto-play muted as soon as the file is available
  // Allow play even when isPending (local file:// is immediately accessible)
  useEffect(() => {
    if (!cachedUrl || hasAutoplayed.current) return;
    hasAutoplayed.current = true;
    const t = setTimeout(() => {
      try { player.muted = true; player.play(); } catch {}
    }, 100);
    return () => clearTimeout(t);
  }, [cachedUrl, player]);

  const { isPlaying } = useEvent(player, "playingChange", { isPlaying: player.playing });
  const { currentTime } = useEvent(player, "timeUpdate", {
    currentTime: player.currentTime ?? 0,
    bufferedPosition: 0,
    currentLiveTimestamp: null,
    currentOffsetFromLive: null,
  });
  const { duration: loadedDuration } = useEvent(player, "sourceLoad", {
    duration: player.duration ?? 0,
    videoSource: null,
    availableVideoTracks: [],
    availableSubtitleTracks: [],
    availableAudioTracks: [],
  });

  useEventListener(player, "playToEnd", () => {
    if (soundModeRef.current) {
      setSoundStopped(false);
      audioManager.unregister(myId);
      // Auto-collapse and return to silent loop
      collapseCircle(() => {
        setFinished(false);
        setSoundMode(false);
        soundModeRef.current = false;
        try { player.muted = true; player.currentTime = 0; player.play(); } catch {}
      });
    } else {
      // Silent loop restart
      try { player.currentTime = 0; player.play(); } catch {}
    }
  });

  useEffect(() => () => {
    try { player.pause(); } catch {}
    audioManager.unregister(myId);
  }, [player]);

  // Polling fallback — only fires a re-render when something actually changed
  const [pollValues, setPollValues] = useState(() => ({
    playing: player.playing,
    currentTime: player.currentTime ?? 0,
    duration: player.duration ?? 0,
  }));
  const pollRef = useRef(pollValues);
  useEffect(() => {
    const id = setInterval(() => {
      const np = player.playing;
      const nt = player.currentTime ?? 0;
      const nd = player.duration ?? 0;
      const prev = pollRef.current;
      if (np !== prev.playing || Math.abs(nt - prev.currentTime) > 0.08 || nd !== prev.duration) {
        const next = { playing: np, currentTime: nt, duration: nd };
        pollRef.current = next;
        setPollValues(next);
      }
    }, 100);
    return () => clearInterval(id);
  }, [player]);

  const playing = isPlaying || pollValues.playing;
  const currentSec = currentTime > 0 ? currentTime : pollValues.currentTime;
  const durationSec = loadedDuration > 0 ? loadedDuration : pollValues.duration;

  // Progress arc only visible during sound playback
  const soundProgress = soundMode ? (durationSec > 0 ? Math.min(currentSec / durationSec, 1) : (finished ? 1 : 0)) : 0;
  const dashOffset = RING_CIRCUMFERENCE * (1 - soundProgress);

  // audioManager: stop this player when another requests audio
  const stopMe = async () => {
    try { player.pause(); } catch {}
    setSoundMode(false);
    soundModeRef.current = false;
    setSoundStopped(false);
    setFinished(false);
    try { player.muted = true; player.currentTime = 0; player.play(); } catch {}
  };

  const doPlayWithSound = async () => {
    await audioManager.requestPlay(myId, stopMe);
    Audio.setAudioModeAsync({ allowsRecordingIOS: false, playsInSilentModeIOS: true }).catch(() => {});
    try { player.muted = false; player.play(); } catch {}
  };

  const handlePress = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    if (!isExpandedRef.current) {
      // Not expanded → expand + play with sound from start
      expandCircle();
      setFinished(false);
      setSoundStopped(false);
      setSoundMode(true);
      soundModeRef.current = true;
      try { player.currentTime = 0; } catch {}
      doPlayWithSound();
    } else {
      // Already expanded → collapse + return to silent loop
      collapseCircle();
      try { player.pause(); } catch {}
      audioManager.unregister(myId);
      setSoundMode(false);
      soundModeRef.current = false;
      setSoundStopped(false);
      setFinished(false);
      try { player.muted = true; player.currentTime = 0; player.play(); } catch {}
    }
  };

  // Determine what overlay to show inside the circle
  // Telegram: NO overlay during silent loop — video is visible, just plays.
  // Overlay appears only when stopped (soundStopped or finished) or before first tap.
  const showReplayOverlay = !isPending && finished;
  const showPlayOverlay = !isPending && !playing && soundMode && !finished;
  // During silent auto-loop, show a small muted badge in the bottom-right corner
  const showMutedBadge = !soundMode && playing && !isPending;

  // Time label below the circle
  const timeLabel = soundMode && (playing || soundStopped || finished || soundProgress > 0)
    ? `${formatSec(currentSec)} / ${formatSec(durationSec)}`
    : (durationSec > 0 ? formatSec(durationSec) : "");

  return (
    <View style={{ marginVertical: 1 }}>
      {/*
        Outer animated view: animates actual width & height (not transform).
        This pushes sibling messages up/down during expand/collapse.
        overflow:"visible" lets the ring SVG extend slightly beyond bounds.
      */}
      <Animated.View
        style={{
          width: sizeAnim,
          height: sizeAnim,
          alignSelf: "flex-start",
        }}
      >
        {/* Pressable covers the whole animated area */}
        <Pressable onPress={handlePress} style={StyleSheet.absoluteFill}>

          {/* ── Ring layer: centered, scaled with the container ─────────── */}
          <View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              { alignItems: "center", justifyContent: "center" },
            ]}
          >
            <Animated.View style={{ transform: [{ scale: ringScaleAnim }] }}>
              <Svg width={RING_SVG_SIZE} height={RING_SVG_SIZE}>
                {/* Gray background ring */}
                <SvgCircle
                  cx={RING_CX} cy={RING_CY} r={RING_RADIUS}
                  fill="none"
                  stroke={colorScheme === "dark" ? "rgba(255,255,255,0.15)" : "rgba(0,0,0,0.12)"}
                  strokeWidth={RING_STROKE}
                />
                {/* Blue progress arc */}
                {soundMode && soundProgress > 0 && (
                  <SvgCircle
                    cx={RING_CX} cy={RING_CY} r={RING_RADIUS}
                    fill="none"
                    stroke="#2AABEE"
                    strokeWidth={RING_STROKE}
                    strokeDasharray={`${RING_CIRCUMFERENCE}`}
                    strokeDashoffset={dashOffset}
                    strokeLinecap="round"
                    rotation="-90"
                    origin={`${RING_CX}, ${RING_CY}`}
                  />
                )}
              </Svg>

              {/* Spinning upload ring (pending state) */}
              {isPending && (
                <Animated.View
                  style={{
                    position: "absolute",
                    top: 0, left: 0,
                    width: RING_SVG_SIZE,
                    height: RING_SVG_SIZE,
                    transform: [{
                      rotate: spinAnim.interpolate({
                        inputRange: [0, 1],
                        outputRange: ["0deg", "360deg"],
                      }),
                    }],
                  }}
                >
                  <Svg width={RING_SVG_SIZE} height={RING_SVG_SIZE}>
                    <SvgCircle
                      cx={RING_CX} cy={RING_CY} r={RING_RADIUS}
                      fill="none"
                      stroke="rgba(255,255,255,0.90)"
                      strokeWidth={RING_STROKE + 1}
                      strokeDasharray={`${RING_CIRCUMFERENCE * 0.78} ${RING_CIRCUMFERENCE * 0.22}`}
                      strokeDashoffset={0}
                      strokeLinecap="round"
                      rotation="-90"
                      origin={`${RING_CX}, ${RING_CY}`}
                    />
                  </Svg>
                </Animated.View>
              )}
            </Animated.View>
          </View>

          {/* ── Video circle: fills the animated container ──────────────── */}
          {/*
            borderRadius: EXPANDED_SIZE/2 is always >= half the current width,
            so it clips to a perfect circle at every intermediate size.
          */}
          <View
            style={[
              StyleSheet.absoluteFill,
              {
                borderRadius: EXPANDED_SIZE / 2,
                overflow: "hidden",
                backgroundColor: "#1a1a1a",
              },
            ]}
          >
            <VideoView
              player={player}
              style={StyleSheet.absoluteFill}
              nativeControls={false}
              contentFit="cover"
              fullscreenOptions={{ enable: false } as any}
              allowsPictureInPicture={false}
            />

            {/* Replay overlay */}
            {showReplayOverlay && (
              <View style={{ ...StyleSheet.absoluteFillObject, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,0.35)" }}>
                <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: "rgba(0,0,0,0.55)", alignItems: "center", justifyContent: "center" }}>
                  <Ionicons name="refresh" size={26} color="#fff" />
                </View>
              </View>
            )}

            {/* Play overlay */}
            {!showReplayOverlay && showPlayOverlay && (
              <View style={{ ...StyleSheet.absoluteFillObject, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,0.3)" }}>
                <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: "rgba(0,0,0,0.5)", alignItems: "center", justifyContent: "center" }}>
                  <Ionicons name="play" size={26} color="#fff" style={{ marginLeft: 3 }} />
                </View>
              </View>
            )}

            {/* Muted badge (bottom-right) */}
            {showMutedBadge && (
              <View style={{ position: "absolute", bottom: 6, right: 6, width: 26, height: 26, borderRadius: 13, backgroundColor: "rgba(0,0,0,0.5)", alignItems: "center", justifyContent: "center" }}>
                <Ionicons name="volume-mute" size={13} color="#fff" />
              </View>
            )}

            {/* Sender avatar (bottom-left, received messages) */}
            {!isMine && sender && (
              <View style={{ position: "absolute", bottom: 4, left: 4 }}>
                <Avatar user={sender} size={26} />
              </View>
            )}
          </View>

        </Pressable>
      </Animated.View>

      {/* Time label below */}
      {timeLabel !== "" && (
        <Text style={{ color: colors.textSecondary, fontSize: 11, marginTop: 4, paddingHorizontal: 2 }}>
          {timeLabel}
        </Text>
      )}
    </View>
  );
}

// ─── Module-level thumbnail cache for video circles ─────────────────────────
// Prevents re-extracting the first frame every time a video_note re-mounts
// during FlashList virtualisation while scrolling.
const VIDEO_NOTE_THUMB_CACHE = new Map<string, string>();
const VIDEO_NOTE_THUMB_INFLIGHT = new Map<string, Promise<string | null>>();
function getVideoNoteThumb(url: string): Promise<string | null> {
  const cached = VIDEO_NOTE_THUMB_CACHE.get(url);
  if (cached) return Promise.resolve(cached);
  const inflight = VIDEO_NOTE_THUMB_INFLIGHT.get(url);
  if (inflight) return inflight;
  const p = VideoThumbnails.getThumbnailAsync(url, { time: 0, quality: 0.4 })
    .then(({ uri }) => { VIDEO_NOTE_THUMB_CACHE.set(url, uri); return uri; })
    .catch(() => null)
    .finally(() => { VIDEO_NOTE_THUMB_INFLIGHT.delete(url); });
  VIDEO_NOTE_THUMB_INFLIGHT.set(url, p);
  return p;
}

// ─── Lazy wrapper — video decoder only initialises after first tap ────────────
// Initialising useVideoPlayer + 3 useEvent subscriptions + a 100ms polling
// interval per circle was tanking the frame budget when scrolling past several
// video_notes in a row. Now we render a still thumbnail and only spin up the
// real player after the user taps to play.
function LazyVideoCirclePlayer({ url, isMine, isPending, sender }: {
  url: string; isMine: boolean; isPending?: boolean; sender?: MsgUser;
}) {
  const colors = Colors[useColorScheme() ?? "light"];
  const [loaded, setLoaded] = useState(false);
  const [thumbUri, setThumbUri] = useState<string | null>(() => VIDEO_NOTE_THUMB_CACHE.get(url) ?? null);

  useEffect(() => {
    if (loaded) return;
    if (VIDEO_NOTE_THUMB_CACHE.has(url)) {
      setThumbUri(VIDEO_NOTE_THUMB_CACHE.get(url)!);
      return;
    }
    let cancelled = false;
    // Defer thumbnail extraction off the scroll frame
    const task = InteractionManager.runAfterInteractions(() => {
      getVideoNoteThumb(url).then(uri => { if (!cancelled && uri) setThumbUri(uri); });
    });
    return () => { cancelled = true; task.cancel?.(); };
  }, [url, loaded]);

  if (loaded) return <VideoCirclePlayer url={url} isMine={isMine} isPending={isPending} sender={sender} />;

  return (
    <View style={{ marginVertical: 1 }}>
      <Pressable
        onPress={() => { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); setLoaded(true); }}
        style={{
          width: CIRCLE_SIZE, height: CIRCLE_SIZE, borderRadius: CIRCLE_SIZE / 2,
          backgroundColor: colors.cardBackground ?? "#1c1c1e",
          alignItems: "center", justifyContent: "center", overflow: "hidden",
        }}
      >
        {thumbUri ? (
          <ExpoImage
            source={{ uri: thumbUri }}
            style={{ position: "absolute", width: "100%", height: "100%" }}
            contentFit="cover"
            cachePolicy="memory-disk"
          />
        ) : null}
        <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: "rgba(0,0,0,0.45)", alignItems: "center", justifyContent: "center" }}>
          <Ionicons name="play" size={26} color="#fff" style={{ marginLeft: 3 }} />
        </View>
        {!isMine && sender && (
          <View style={{ position: "absolute", bottom: 4, left: 4 }}>
            <Avatar user={sender} size={26} />
          </View>
        )}
      </Pressable>
    </View>
  );
}

const WAVEFORM_BARS = 32;
const WAVEFORM_HEIGHTS = Array.from({ length: WAVEFORM_BARS }, (_, i) => {
  const h = 0.3 + 0.7 * Math.abs(Math.sin(i * 0.7 + 0.3) * Math.cos(i * 0.4 + 1.2));
  return Math.max(0.2, Math.min(1.0, h));
});

function WaveformBar({ height, filled, fillColor, emptyColor, animated }: { height: number; filled: boolean; fillColor: string; emptyColor: string; animated: boolean }) {
  const scaleAnim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (animated && filled) {
      Animated.loop(
        Animated.sequence([
          Animated.timing(scaleAnim, { toValue: 1.4, duration: 300 + Math.random() * 200, useNativeDriver: true }),
          Animated.timing(scaleAnim, { toValue: 0.8, duration: 300 + Math.random() * 200, useNativeDriver: true }),
        ])
      ).start();
    } else {
      scaleAnim.stopAnimation();
      scaleAnim.setValue(1);
    }
  }, [animated, filled]);

  return (
    <Animated.View
      style={{
        flex: 1, minWidth: 2, maxWidth: 3, borderRadius: 2,
        height: 28 * height,
        backgroundColor: filled ? fillColor : emptyColor,
        transform: animated && filled ? [{ scaleY: scaleAnim }] : [],
      }}
    />
  );
}

function AudioPlayer({ url, isMine, durationLabel, messageId, transcription, isPending }: { url: string; isMine: boolean; durationLabel?: string; messageId?: number; transcription?: string | null; isPending?: boolean }) {
  const [transcript, setTranscript] = useState<string | null>(transcription ?? null);
  const [transcribing, setTranscribing] = useState(false);
  const [showTranscript, setShowTranscript] = useState(false);
  useEffect(() => { setTranscript(transcription ?? null); }, [transcription]);
  const handleTranscribe = async () => {
    if (transcribing || !messageId || messageId < 0 || isPending) return;
    if (transcript) { setShowTranscript(s => !s); return; }
    setTranscribing(true);
    try {
      const r = await api.post<{ transcription: string }>(`/messages/${messageId}/transcribe`, {});
      setTranscript(r.transcription || "");
      setShowTranscript(true);
    } catch (e) {
      // silent
    } finally {
      setTranscribing(false);
    }
  };
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? "light"];
  const { bubbleTheme } = useChatBubble();
  const [sound, setSound] = useState<Audio.Sound | null>(null);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [totalMs, setTotalMs] = useState(0);
  const [currentMs, setCurrentMs] = useState(0);
  const cachedUrl = useCachedMedia(url);
  const myId = useRef(`audio-${url}`).current;
  const soundRef = useRef<Audio.Sound | null>(null);
  const mountedRef = useRef(true);
  const totalMsRef = useRef(0);
  const waveformWidthRef = useRef(0);

  const stopMe = async () => {
    if (soundRef.current) {
      await soundRef.current.pauseAsync().catch(() => {});
    }
    if (mountedRef.current) setPlaying(false);
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      audioManager.unregister(myId);
      const s = soundRef.current;
      soundRef.current = null;
      if (s) {
        s.stopAsync().catch(() => {}).finally(() => {
          s.unloadAsync().catch(() => {});
        });
      }
    };
  }, []);

  const toggle = async () => {
    if (loading) return;
    if (loadError) {
      setLoadError(false);
      soundRef.current = null;
      setSound(null);
    }
    if (playing && soundRef.current) {
      await soundRef.current.pauseAsync();
      setPlaying(false);
      audioManager.unregister(myId);
      return;
    }
    if (soundRef.current) {
      await audioManager.requestPlay(myId, stopMe);
      await soundRef.current.playAsync().catch(() => {});
      setPlaying(true);
      return;
    }
    setLoading(true);
    try {
      await audioManager.requestPlay(myId, stopMe);
      await Audio.setAudioModeAsync({
        allowsRecordingIOS: false,
        playsInSilentModeIOS: true,
        staysActiveInBackground: false,
      });
      const { sound: s } = await Audio.Sound.createAsync(
        { uri: cachedUrl },
        { shouldPlay: true, progressUpdateIntervalMillis: 100 },
        (status) => {
          if (!mountedRef.current) return;
          if (status.isLoaded) {
            const dur = status.durationMillis ?? 0;
            const pos = status.positionMillis ?? 0;
            totalMsRef.current = dur;
            setTotalMs(dur);
            setCurrentMs(pos);
            if (status.didJustFinish) {
              setPlaying(false);
              setCurrentMs(0);
              s.unloadAsync().catch(() => {});
              soundRef.current = null;
              setSound(null);
              audioManager.unregister(myId);
            }
          } else if (status.error) {
            setLoadError(true);
            setPlaying(false);
          }
        }
      );
      if (!mountedRef.current) {
        s.unloadAsync().catch(() => {});
        return;
      }
      soundRef.current = s;
      setSound(s);
      setPlaying(true);
    } catch (e) {
      console.warn("Audio load error:", e, "url:", url);
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  };

  const formatMs = (ms: number) => {
    const s = Math.floor(ms / 1000);
    const m = Math.floor(s / 60);
    return `${m}:${(s % 60).toString().padStart(2, "0")}`;
  };

  const iconColor = isMine ? bubbleTheme.mineText : colors.primary;
  const fillColor = isMine ? bubbleTheme.mineText : colors.primary;
  const emptyColor = isMine ? `${bubbleTheme.mineText}44` : (colorScheme === "dark" ? "rgba(255,255,255,0.2)" : "rgba(0,0,0,0.15)");
  const progress = totalMs > 0 ? currentMs / totalMs : 0;

  const handleWaveformSeek = async (evt: any) => {
    const { locationX } = evt.nativeEvent;
    const w = waveformWidthRef.current;
    if (w <= 0 || totalMsRef.current <= 0) {
      // Not loaded yet — start playing first, then seek
      await toggle();
      return;
    }
    const seekRatio = Math.max(0, Math.min(1, locationX / w));
    const seekMs = Math.floor(seekRatio * totalMsRef.current);
    setCurrentMs(seekMs);
    if (soundRef.current) {
      await soundRef.current.setPositionAsync(seekMs).catch(() => {});
    }
  };

  const canTranscribe = !!messageId && messageId > 0 && !isPending;
  const transcribeColor = isMine ? bubbleTheme.mineText : colors.primary;
  return (
    <View>
      <View style={styles.audioRow}>
        <Pressable
          onPress={toggle}
          style={[styles.playBtn, { backgroundColor: isMine ? `${bubbleTheme.mineText}22` : colors.primary + "20" }]}
        >
          {loading
            ? <ActivityIndicator size="small" color={iconColor} />
            : loadError
              ? <Ionicons name="alert-circle" size={18} color={iconColor} />
              : <Ionicons name={playing ? "pause" : "play"} size={18} color={iconColor} />
          }
        </Pressable>
        <View style={styles.audioRight}>
          {loadError ? (
            <Pressable onPress={toggle}>
              <Text style={{ color: iconColor, fontSize: 12, opacity: 0.7 }}>Нажмите для повтора</Text>
            </Pressable>
          ) : (
            <Pressable
              onPress={handleWaveformSeek}
              onLayout={(e) => { waveformWidthRef.current = e.nativeEvent.layout.width; }}
              style={styles.waveformContainer}
            >
              {WAVEFORM_HEIGHTS.map((h, i) => {
                const filled = progress > 0 && i / WAVEFORM_BARS <= progress;
                return (
                  <WaveformBar
                    key={i}
                    height={h}
                    filled={filled}
                    fillColor={fillColor}
                    emptyColor={emptyColor}
                    animated={playing && filled}
                  />
                );
              })}
            </Pressable>
          )}
          <Text style={[styles.audioDuration, { color: isMine ? `${bubbleTheme.mineText}AA` : colors.textSecondary }]}>
            {playing || currentMs > 0 ? formatMs(currentMs) : (durationLabel || (totalMs > 0 ? formatMs(totalMs) : "0:00"))}
          </Text>
        </View>
        {canTranscribe ? (
          <Pressable
            onPress={handleTranscribe}
            hitSlop={8}
            style={{
              width: 28, height: 28, borderRadius: 14,
              alignItems: "center", justifyContent: "center",
              backgroundColor: isMine ? `${bubbleTheme.mineText}1A` : colors.primary + "15",
              marginLeft: 4,
            }}
          >
            {transcribing
              ? <ActivityIndicator size="small" color={transcribeColor} />
              : <Ionicons name="text" size={14} color={transcribeColor} />
            }
          </Pressable>
        ) : null}
      </View>
      {transcript && showTranscript ? (
        <Text
          style={{
            marginTop: 6,
            fontSize: 13,
            lineHeight: 17,
            color: isMine ? bubbleTheme.mineText : (colorScheme === "dark" ? "#fff" : "#000"),
            opacity: 0.92,
            fontFamily: "Inter_400Regular",
          }}
        >
          {transcript}
        </Text>
      ) : null}
    </View>
  );
}

const IV_MENU_ITEMS = [
  { key: "show",   icon: "arrow-redo-outline",   label: "Показать в чате",  danger: false },
  { key: "sticker",icon: "happy-outline",        label: "Создать стикер",   danger: false },
  { key: "save",   icon: "arrow-down-circle-outline", label: "Сохранить фото", danger: false },
  { key: "reply",  icon: "return-down-back-outline", label: "Ответить",     danger: false },
  { key: "delete", icon: "trash-outline",         label: "Удалить",         danger: true  },
] as const;

type ThumbLayout = { x: number; y: number; w: number; h: number };

function ImageViewer({
  uri, visible, onClose, sender, channelName, date, thumbLayout,
}: {
  uri: string;
  visible: boolean;
  onClose: () => void;
  sender?: MsgUser;
  channelName?: string;
  date?: string;
  thumbLayout?: ThumbLayout;
}) {
  const insets = useSafeAreaInsets();
  const { width: screenW, height: screenH } = Dimensions.get("window");

  // Hero animation: 0 = thumbnail, 1 = fullscreen
  const heroProgress = useSharedValue(0);

  // Reanimated for image gestures
  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);
  const offsetX = useSharedValue(0);
  const offsetY = useSharedValue(0);
  const savedOffsetX = useSharedValue(0);
  const savedOffsetY = useSharedValue(0);
  const bgOpacity = useSharedValue(0);

  // Menu / UI state
  const [menuOpen, setMenuOpen] = useState(false);
  const [headerShown, setHeaderShown] = useState(true);
  const [saving, setSaving] = useState(false);
  const [toastVisible, setToastVisible] = useState(false);
  const menuAnim   = useRef(new Animated.Value(0)).current;
  const headerAnim = useRef(new Animated.Value(1)).current;
  const toastAnim  = useRef(new Animated.Value(0)).current;
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (visible) {
      // Animate open: hero expands from thumbnail, background fades in
      bgOpacity.value = withTiming(1, { duration: 220 });
      heroProgress.value = withSpring(1, { damping: 20, stiffness: 260, mass: 0.9 });
    } else {
      scale.value = 1; savedScale.value = 1;
      offsetX.value = 0; offsetY.value = 0;
      savedOffsetX.value = 0; savedOffsetY.value = 0;
      bgOpacity.value = 0;
      heroProgress.value = 0;
      setMenuOpen(false);
      setHeaderShown(true);
      menuAnim.setValue(0);
      headerAnim.setValue(1);
    }
  }, [visible]);

  const openMenu = () => {
    // Show header first if hidden, then open menu
    if (!headerShown) {
      setHeaderShown(true);
      Animated.timing(headerAnim, { toValue: 1, duration: 200, useNativeDriver: true }).start();
    }
    setMenuOpen(true);
    Animated.spring(menuAnim, { toValue: 1, useNativeDriver: true, damping: 20, stiffness: 260 }).start();
  };
  const closeMenu = () => {
    Animated.timing(menuAnim, { toValue: 0, duration: 60, useNativeDriver: true }).start(() => setMenuOpen(false));
  };
  const toggleMenu = () => { menuOpen ? closeMenu() : openMenu(); };

  const toggleHeader = () => {
    if (menuOpen) { closeMenu(); return; }
    if (headerShown) {
      Animated.timing(headerAnim, { toValue: 0, duration: 160, useNativeDriver: true }).start(() => setHeaderShown(false));
    } else {
      setHeaderShown(true);
      Animated.timing(headerAnim, { toValue: 1, duration: 140, useNativeDriver: true }).start();
    }
  };

  const showSaveToast = () => {
    setToastVisible(true);
    Animated.sequence([
      Animated.timing(toastAnim, { toValue: 1, duration: 200, useNativeDriver: true }),
    ]).start();
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => {
      Animated.timing(toastAnim, { toValue: 0, duration: 200, useNativeDriver: true }).start(() => setToastVisible(false));
    }, 1000);
  };

  const handleSave = async () => {
    closeMenu();
    setSaving(true);
    try {
      const { status } = await MediaLibrary.requestPermissionsAsync();
      if (status !== "granted") { Alert.alert("Нет доступа к галерее"); setSaving(false); return; }
      await downloadAndSave(uri);
      showSaveToast();
    } catch { Alert.alert("Ошибка", "Не удалось сохранить"); }
    setSaving(false);
  };

  const handleMenuAction = (key: string) => {
    if (key === "save") { handleSave(); return; }
    closeMenu();
  };

  // Gestures
  const pinch = Gesture.Pinch()
    .onUpdate(e => { scale.value = Math.max(1, Math.min(5, savedScale.value * e.scale)); })
    .onEnd(() => { savedScale.value = scale.value; });

  // worklet: animate back to thumbnail and close
  const animateClose = () => {
    "worklet";
    bgOpacity.value = withTiming(0, { duration: 200 });
    heroProgress.value = withSpring(0, { damping: 22, stiffness: 280, mass: 0.85 }, (done) => {
      if (done) runOnJS(onClose)();
    });
  };

  const pan = Gesture.Pan()
    .onUpdate(e => {
      if (scale.value > 1) {
        offsetX.value = savedOffsetX.value + e.translationX;
        offsetY.value = savedOffsetY.value + e.translationY;
        return;
      }
      const dy = e.translationY;
      const dx = e.translationX;
      const isDown = dy > 0 && dy > Math.abs(dx);
      if (isDown) {
        offsetY.value = dy;
        const dismissRatio = Math.max(0, 1 - dy / 300);
        bgOpacity.value = dismissRatio;
        heroProgress.value = Math.max(0, dismissRatio);
      }
    })
    .onEnd(e => {
      if (scale.value > 1) { savedOffsetX.value = offsetX.value; savedOffsetY.value = offsetY.value; return; }
      const shouldDismiss = e.translationY > 90 || (e.translationY > 30 && e.velocityY > 500);
      if (shouldDismiss) {
        offsetY.value = withTiming(0, { duration: 0 });
        animateClose();
      } else {
        offsetY.value = withSpring(0, { damping: 22, stiffness: 260 });
        bgOpacity.value = withTiming(1, { duration: 180 });
        heroProgress.value = withSpring(1, { damping: 22, stiffness: 260 });
      }
    });

  const doubleTap = Gesture.Tap().numberOfTaps(2).onEnd(() => {
    if (scale.value > 1) {
      scale.value = withSpring(1); savedScale.value = 1;
      offsetX.value = withSpring(0); offsetY.value = withSpring(0);
      savedOffsetX.value = 0; savedOffsetY.value = 0;
    } else {
      scale.value = withSpring(2.5); savedScale.value = 2.5;
    }
  });

  const singleTap = Gesture.Tap().numberOfTaps(1).maxDuration(250).onEnd(() => {
    runOnJS(toggleHeader)();
  });

  const composed = Gesture.Simultaneous(pinch, pan, Gesture.Exclusive(doubleTap, singleTap));

  // Hero container: animates from thumbnail rect → fullscreen
  const tl = thumbLayout;
  const heroContainerStyle = useAnimatedStyle(() => {
    if (!tl) {
      return { position: "absolute" as const, left: 0, top: 0, width: screenW, height: screenH };
    }
    return {
      position: "absolute" as const,
      left: interpolate(heroProgress.value, [0, 1], [tl.x, 0], Extrapolation.CLAMP),
      top: interpolate(heroProgress.value, [0, 1], [tl.y, 0], Extrapolation.CLAMP),
      width: interpolate(heroProgress.value, [0, 1], [tl.w, screenW], Extrapolation.CLAMP),
      height: interpolate(heroProgress.value, [0, 1], [tl.h, screenH], Extrapolation.CLAMP),
      borderRadius: interpolate(heroProgress.value, [0, 1], [12, 0], Extrapolation.CLAMP),
      overflow: "hidden" as const,
    };
  });

  const animStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: offsetX.value },
      { translateY: offsetY.value },
      { scale: scale.value },
    ],
  }));
  const bgStyle = useAnimatedStyle(() => ({
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "#000",
    opacity: bgOpacity.value,
  }));
  const uiStyle = useAnimatedStyle(() => ({
    opacity: bgOpacity.value,
  }));

  const handleClose = useCallback(() => {
    runOnUI(() => {
      "worklet";
      bgOpacity.value = withTiming(0, { duration: 200 });
      heroProgress.value = withSpring(0, { damping: 22, stiffness: 280, mass: 0.85 }, (done) => {
        if (done) runOnJS(onClose)();
      });
    })();
  }, [onClose]);

  // Menu animated style: fade + scale from top-right
  const menuStyle = {
    opacity: menuAnim,
    transform: [
      { scale: menuAnim.interpolate({ inputRange: [0, 1], outputRange: [0.85, 1] }) },
      { translateY: menuAnim.interpolate({ inputRange: [0, 1], outputRange: [-12, 0] }) },
    ],
  };
  const toastStyle = {
    opacity: toastAnim,
    transform: [{ translateY: toastAnim.interpolate({ inputRange: [0, 1], outputRange: [20, 0] }) }],
  };

  const senderName = sender
    ? `${sender.firstName}${sender.lastName ? " " + sender.lastName : ""}`
    : (channelName || "");

  const dateLabel = (() => {
    if (!date) return "";
    const d = new Date(date);
    if (isNaN(d.getTime())) return "";
    const dd = String(d.getDate()).padStart(2, "0");
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const yy = String(d.getFullYear()).slice(2);
    return `${dd}.${mm}.${yy}`;
  })();

  if (!visible) return null;

  return (
    <Modal visible={visible} transparent animationType="none" onRequestClose={handleClose} statusBarTranslucent>
      {/* Black background — fades in on open, out on close */}
      <Reanimated.View style={bgStyle} />

      {/* Hero image container: zooms from thumbnail position to fullscreen */}
      <Reanimated.View style={heroContainerStyle}>
        <GestureDetector gesture={composed}>
          <Reanimated.View style={[{ flex: 1, justifyContent: "center", alignItems: "center" }, animStyle]}>
            <ExpoImage
              source={{ uri }}
              style={{ width: screenW, height: screenH }}
              contentFit="contain"
              cachePolicy="memory-disk"
            />
          </Reanimated.View>
        </GestureDetector>
      </Reanimated.View>

      {/* UI overlay (fades with background) */}
      <Reanimated.View style={[StyleSheet.absoluteFill, uiStyle]} pointerEvents="box-none">
        {/* ── Three separate floating glass controls ── */}
        <Animated.View style={[ivStyles.floatingRow, { top: insets.top + 10, opacity: headerAnim }]} pointerEvents={headerShown ? "box-none" : "none"}>

          {/* Back circle */}
          <Pressable onPress={handleClose} style={ivStyles.glassCircle} hitSlop={10}>
            <BlurView intensity={18} tint="light" style={StyleSheet.absoluteFillObject} />
            <Ionicons name="chevron-back" size={22} color="#fff" />
          </Pressable>

          {/* Center pill: name + date — centered, wraps content */}
          <View style={ivStyles.pillWrapper} pointerEvents="none">
            <View style={ivStyles.glassPill}>
              <BlurView intensity={18} tint="light" style={StyleSheet.absoluteFillObject} />
              {!!senderName && <Text style={ivStyles.senderName} numberOfLines={1}>{senderName}</Text>}
              {!!dateLabel && <Text style={ivStyles.dateLabel}>{dateLabel}</Text>}
            </View>
          </View>

          {/* Dots circle */}
          <Pressable onPress={toggleMenu} style={ivStyles.glassCircle} hitSlop={10}>
            <BlurView intensity={18} tint="light" style={StyleSheet.absoluteFillObject} />
            <Ionicons name="ellipsis-horizontal" size={18} color="#fff" />
          </Pressable>

        </Animated.View>

        {/* ── Floating menu ── */}
        {menuOpen && (
          <Animated.View style={[ivStyles.menu, { top: insets.top + 66, right: 12 }, menuStyle, { opacity: Animated.multiply(menuAnim, headerAnim) as any }]} pointerEvents={headerShown ? "box-none" : "none"}>
            <BlurView intensity={80} tint="dark" style={[StyleSheet.absoluteFillObject, { borderRadius: 16 }]} />
            {IV_MENU_ITEMS.map((item, i) => (
              <Pressable
                key={item.key}
                style={[ivStyles.menuItem, i < IV_MENU_ITEMS.length - 1 && ivStyles.menuItemBorder]}
                onPress={() => handleMenuAction(item.key)}
              >
                <Text style={[ivStyles.menuLabel, item.danger && { color: "#FF453A" }]}>{item.label}</Text>
                <Ionicons name={item.icon as any} size={20} color={item.danger ? "#FF453A" : "#fff"} />
              </Pressable>
            ))}
          </Animated.View>
        )}

        {/* ── Save toast ── */}
        {toastVisible && (
          <Animated.View style={[ivStyles.toast, { bottom: insets.bottom + 32 }, toastStyle]} pointerEvents="none">
            <BlurView intensity={80} tint="dark" style={[StyleSheet.absoluteFillObject, { borderRadius: 20 }]} />
            <Ionicons name="checkmark-circle" size={18} color="#fff" style={{ marginRight: 6 }} />
            <Text style={ivStyles.toastText}>Изображение сохранено в галерею.</Text>
          </Animated.View>
        )}
      </Reanimated.View>
    </Modal>
  );
}

const ivStyles = StyleSheet.create({
  floatingRow: {
    position: "absolute", left: 12, right: 12,
    flexDirection: "row", alignItems: "center",
    gap: 10,
    zIndex: 10,
  },
  glassCircle: {
    width: 42, height: 42, borderRadius: 21,
    justifyContent: "center", alignItems: "center",
    overflow: "hidden",
    backgroundColor: "rgba(255,255,255,0.12)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.4)",
  },
  pillWrapper: {
    flex: 1, alignItems: "center",
  },
  glassPill: {
    height: 42, borderRadius: 21,
    justifyContent: "center", alignItems: "center",
    overflow: "hidden",
    backgroundColor: "rgba(255,255,255,0.12)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.4)",
    paddingHorizontal: 20,
    maxWidth: 220,
    minWidth: 100,
  },
  senderName: {
    color: "#fff", fontSize: 15, fontWeight: "600",
    textAlign: "center",
  },
  dateLabel: {
    color: "rgba(255,255,255,0.50)", fontSize: 11,
    textAlign: "center", marginTop: 1,
  },
  menu: {
    position: "absolute",
    width: 220,
    borderRadius: 16,
    overflow: "hidden",
    zIndex: 20,
    // subtle shadow
    shadowColor: "#000", shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.5, shadowRadius: 16, elevation: 20,
  },
  menuItem: {
    flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    paddingVertical: 13, paddingHorizontal: 16,
  },
  menuItemBorder: {
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: "rgba(255,255,255,0.12)",
  },
  menuLabel: {
    color: "#fff", fontSize: 15, fontFamily: "Inter_400Regular",
  },
  toast: {
    position: "absolute", alignSelf: "center",
    flexDirection: "row", alignItems: "center",
    paddingVertical: 10, paddingHorizontal: 18,
    borderRadius: 20, overflow: "hidden",
    shadowColor: "#000", shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.4, shadowRadius: 10, elevation: 12,
  },
  toastText: {
    color: "#fff", fontSize: 14, fontFamily: "Inter_400Regular",
  },
});

// ─── Album cell: renders image or video thumbnail with play button ─────────────
function AlbumCell({ url, cellStyle, containerStyle, onTap, overlay }: {
  url: string; cellStyle: any; containerStyle?: any; onTap: () => void; overlay?: React.ReactNode;
}) {
  const isVid = isVideoUrl(url);
  const thumb = useVideoThumbnail(isVid ? url : undefined);
  return (
    <TapImage onTap={onTap} style={containerStyle ?? { position: "relative" }}>
      {isVid ? (
        <>
          {thumb
            ? <ExpoImage key={thumb.uri} source={{ uri: thumb.uri }} style={cellStyle} contentFit="cover" cachePolicy="memory-disk" />
            : <View style={[cellStyle, { backgroundColor: "#131320", alignItems: "center", justifyContent: "center" }]}>
                <Ionicons name="videocam" size={24} color="rgba(255,255,255,0.3)" />
              </View>
          }
          <View style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center" }]}>
            <View style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: "rgba(0,0,0,0.5)", alignItems: "center", justifyContent: "center" }}>
              <Ionicons name="play" size={13} color="#fff" style={{ marginLeft: 2 }} />
            </View>
          </View>
        </>
      ) : (
        <ExpoImage key={url} source={{ uri: url }} style={cellStyle} contentFit="cover" cachePolicy="memory-disk" placeholder={{ color: "#1a1a2e" }} transition={200} />
      )}
      {overlay}
    </TapImage>
  );
}

// ─── Album video page (used inside AlbumViewer) ───────────────────────────────
function AlbumVideoPage({ url, isActive, screenW }: { url: string; isActive: boolean; screenW: number }) {
  const player = useVideoPlayer(url, (p) => { p.loop = false; });
  useEffect(() => {
    if (isActive) { try { player.play(); } catch {} }
    else { try { player.pause(); } catch {} }
  }, [isActive]);
  return (
    <View style={{ width: screenW, flex: 1, backgroundColor: "#000", justifyContent: "center" }}>
      <VideoView player={player} style={{ width: screenW, flex: 1 }} contentFit="contain" nativeControls />
    </View>
  );
}

// ─── Album viewer: swipeable fullscreen with image + video support ─────────────
function AlbumViewer({ uris, startIndex, visible, onClose }: { uris: string[]; startIndex: number; visible: boolean; onClose: () => void }) {
  const [idx, setIdx] = useState(startIndex);
  const [saving, setSaving] = useState(false);
  const screenW = Dimensions.get("window").width;
  const screenH = Dimensions.get("window").height;
  const insets = useSafeAreaInsets();
  useEffect(() => { if (visible) setIdx(startIndex); }, [visible, startIndex]);

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const { status } = await MediaLibrary.requestPermissionsAsync();
      if (status !== "granted") { Alert.alert("Нет доступа", "Разрешите доступ к галерее"); setSaving(false); return; }
      const uri = uris[idx];
      const isVid = isVideoUrl(uri);
      await downloadAndSave(uri, isVid ? "video/mp4" : undefined);
      Alert.alert("Сохранено", isVid ? "Видео сохранено в галерею" : "Фото сохранено в галерею");
    } catch { Alert.alert("Ошибка", "Не удалось сохранить"); }
    setSaving(false);
  };

  if (!visible) return null;
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={{ flex: 1, backgroundColor: "#000" }}>
        {/* Counter */}
        {uris.length > 1 && (
          <Text style={{ color: "#fff", position: "absolute", top: insets.top + 14, alignSelf: "center", zIndex: 10, fontSize: 15, fontWeight: "600" }}>
            {idx + 1} / {uris.length}
          </Text>
        )}
        {/* Close */}
        <Pressable onPress={onClose} style={{ position: "absolute", top: insets.top + 10, right: 16, zIndex: 10, padding: 8 }}>
          <View style={{ backgroundColor: "rgba(0,0,0,0.5)", borderRadius: 16, padding: 6 }}>
            <Ionicons name="close" size={22} color="#fff" />
          </View>
        </Pressable>
        {/* Save */}
        <Pressable onPress={handleSave} style={{ position: "absolute", top: insets.top + 10, left: 16, zIndex: 10, padding: 8 }}>
          <View style={{ backgroundColor: "rgba(0,0,0,0.5)", borderRadius: 16, paddingHorizontal: 10, paddingVertical: 6, flexDirection: "row", alignItems: "center", gap: 4 }}>
            {saving
              ? <ActivityIndicator size="small" color="#fff" />
              : <><Ionicons name="download-outline" size={18} color="#fff" /><Text style={{ color: "#fff", fontSize: 13 }}>Сохранить</Text></>
            }
          </View>
        </Pressable>
        {/* Media pages */}
        <ScrollView
          horizontal pagingEnabled showsHorizontalScrollIndicator={false}
          style={{ flex: 1 }}
          contentOffset={{ x: startIndex * screenW, y: 0 }}
          onMomentumScrollEnd={(e) => setIdx(Math.round(e.nativeEvent.contentOffset.x / screenW))}
        >
          {uris.map((uri, i) => (
            isVideoUrl(uri)
              ? <AlbumVideoPage key={uri + i} url={uri} isActive={i === idx} screenW={screenW} />
              : <Pressable key={uri + i} style={{ width: screenW, height: screenH, justifyContent: "center", alignItems: "center" }} onPress={onClose}>
                  <ExpoImage source={{ uri }} style={{ width: screenW, height: screenH }} contentFit="contain" cachePolicy="memory-disk" />
                </Pressable>
          ))}
        </ScrollView>
      </View>
    </Modal>
  );
}

// ─── VideoViewer — hero animation identical to ImageViewer, plays video ──────
function VideoViewer({ uri, visible, onClose, thumbLayout }: {
  uri: string;
  visible: boolean;
  onClose: () => void;
  thumbLayout?: ThumbLayout;
}) {
  const insets = useSafeAreaInsets();
  const { width: screenW, height: screenH } = Dimensions.get("window");
  const [saving, setSaving] = useState(false);

  const heroProgress = useSharedValue(0);
  const offsetY     = useSharedValue(0);
  const bgOpacity   = useSharedValue(0);

  const player = useVideoPlayer(visible ? uri : null, (p) => { p.loop = false; });

  useEffect(() => {
    if (visible) {
      bgOpacity.value   = withTiming(1, { duration: 220 });
      heroProgress.value = withSpring(1, { damping: 20, stiffness: 260, mass: 0.9 });
      try { player.play(); } catch {}
    } else {
      bgOpacity.value    = 0;
      heroProgress.value = 0;
      offsetY.value      = 0;
      try { player.pause(); } catch {}
    }
  }, [visible]);

  const animateClose = () => {
    "worklet";
    bgOpacity.value    = withTiming(0, { duration: 200 });
    heroProgress.value = withSpring(0, { damping: 22, stiffness: 280, mass: 0.85 }, (done) => {
      if (done) runOnJS(onClose)();
    });
  };

  const pan = Gesture.Pan()
    .onUpdate(e => {
      const dy = e.translationY;
      if (dy > 0) {
        offsetY.value      = dy;
        const r = Math.max(0, 1 - dy / 300);
        bgOpacity.value    = r;
        heroProgress.value = r;
      }
    })
    .onEnd(e => {
      const shouldDismiss = e.translationY > 90 || (e.translationY > 30 && e.velocityY > 500);
      if (shouldDismiss) {
        offsetY.value = withTiming(0, { duration: 0 });
        animateClose();
      } else {
        offsetY.value      = withSpring(0, { damping: 22, stiffness: 260 });
        bgOpacity.value    = withTiming(1, { duration: 180 });
        heroProgress.value = withSpring(1, { damping: 22, stiffness: 260 });
      }
    });

  const tl = thumbLayout;
  const heroContainerStyle = useAnimatedStyle(() => {
    if (!tl) return { position: "absolute" as const, left: 0, top: 0, width: screenW, height: screenH };
    return {
      position: "absolute" as const,
      left:   interpolate(heroProgress.value, [0, 1], [tl.x, 0], Extrapolation.CLAMP),
      top:    interpolate(heroProgress.value, [0, 1], [tl.y, 0], Extrapolation.CLAMP),
      width:  interpolate(heroProgress.value, [0, 1], [tl.w, screenW], Extrapolation.CLAMP),
      height: interpolate(heroProgress.value, [0, 1], [tl.h, screenH], Extrapolation.CLAMP),
      borderRadius: interpolate(heroProgress.value, [0, 1], [12, 0], Extrapolation.CLAMP),
      overflow: "hidden" as const,
    };
  });

  const bgStyle      = useAnimatedStyle(() => ({ ...StyleSheet.absoluteFillObject, backgroundColor: "#000", opacity: bgOpacity.value }));
  const contentStyle = useAnimatedStyle(() => ({ transform: [{ translateY: offsetY.value }] }));
  const uiStyle      = useAnimatedStyle(() => ({ opacity: bgOpacity.value }));

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const { status } = await MediaLibrary.requestPermissionsAsync();
      if (status !== "granted") { Alert.alert("Нет доступа", "Разрешите доступ к галерее"); setSaving(false); return; }
      await downloadAndSave(uri, "video/mp4");
      Alert.alert("Сохранено", "Видео сохранено в галерею");
    } catch { Alert.alert("Ошибка", "Не удалось сохранить"); }
    setSaving(false);
  };

  if (!visible) return null;

  return (
    <Modal visible transparent animationType="none" statusBarTranslucent onRequestClose={onClose}>
      <View style={{ flex: 1 }}>
        <Reanimated.View style={bgStyle} />
        <GestureDetector gesture={pan}>
          <Reanimated.View style={[StyleSheet.absoluteFill, contentStyle]}>
            <Reanimated.View style={heroContainerStyle}>
              <VideoView
                player={player}
                style={{ flex: 1, backgroundColor: "#000" }}
                contentFit="contain"
                nativeControls
              />
            </Reanimated.View>
          </Reanimated.View>
        </GestureDetector>
        <Reanimated.View style={[{ position: "absolute", top: insets.top + 12, right: 16, zIndex: 20, flexDirection: "row", gap: 8 }, uiStyle]}>
          <Pressable
            onPress={handleSave}
            style={{ backgroundColor: "rgba(0,0,0,0.55)", borderRadius: 16, paddingHorizontal: 12, paddingVertical: 6, flexDirection: "row", alignItems: "center", gap: 4 }}
          >
            {saving
              ? <ActivityIndicator size="small" color="#fff" />
              : <><Ionicons name="download-outline" size={16} color="#fff" /><Text style={{ color: "#fff", fontSize: 13 }}>Сохранить</Text></>
            }
          </Pressable>
          <Pressable onPress={onClose} style={{ backgroundColor: "rgba(0,0,0,0.55)", borderRadius: 20, padding: 8 }}>
            <Ionicons name="close" size={24} color="#fff" />
          </Pressable>
        </Reanimated.View>
      </View>
    </Modal>
  );
}

type Corners = { borderTopLeftRadius: number; borderTopRightRadius: number; borderBottomLeftRadius: number; borderBottomRightRadius: number };
const INNER = 0;

function cornerFor(pos: "tl"|"tr"|"bl"|"br", corners: Corners) {
  return {
    borderTopLeftRadius:     pos === "tl" ? corners.borderTopLeftRadius     : INNER,
    borderTopRightRadius:    pos === "tr" ? corners.borderTopRightRadius    : INNER,
    borderBottomLeftRadius:  pos === "bl" ? corners.borderBottomLeftRadius  : INNER,
    borderBottomRightRadius: pos === "br" ? corners.borderBottomRightRadius : INNER,
  };
}

function TapImage({ onTap, style, children }: { onTap: () => void; style?: any; children: React.ReactNode }) {
  const tap = Gesture.Tap().maxDistance(10).onEnd(() => { "worklet"; runOnJS(onTap)(); });
  return <GestureDetector gesture={tap}><View style={style}>{children}</View></GestureDetector>;
}

// ─── Chat AlbumGrid — full layouts for 1-9, overlay for 10+ ──────────────────
function AlbumGrid({ urls, onOpen, corners, width }: { urls: string[]; onOpen: (i: number) => void; corners?: Corners; width: number }) {
  const count = urls.length;
  const W = width;
  const g = 2;   // gap between cells
  const c: Corners = corners ?? { borderTopLeftRadius: 0, borderTopRightRadius: 0, borderBottomLeftRadius: 0, borderBottomRightRadius: 0 };

  // Helper: renders AlbumCell with proper container sizing + overflow clip
  const img = (u: string, style: any, idx: number, overlay?: React.ReactNode) => (
    <AlbumCell
      key={u + idx}
      url={u}
      cellStyle={{ width: "100%", height: "100%" }}
      containerStyle={{ ...style, overflow: "hidden" }}
      onTap={() => onOpen(idx)}
      overlay={overlay}
    />
  );

  const col  = Math.floor((W - g) / 2);       // 2-column cell width
  const col3 = Math.floor((W - g * 2) / 3);   // 3-column cell width

  // Heights scaled to W (previously designed for W=222)
  const h1  = Math.round(W * 0.90);            // count=1 tall portrait
  const h2  = Math.round(W * 0.59);            // count=2 row height
  const h3  = Math.round(W * 0.90);            // count=3 total height

  if (count === 1) {
    return img(urls[0], { width: W, height: h1, ...c }, 0);
  }

  if (count === 2) {
    return (
      <View style={{ flexDirection: "row", gap: g }}>
        {urls.map((u, i) => img(u, {
          width: col, height: h2,
          borderTopLeftRadius: i === 0 ? c.borderTopLeftRadius : 0,
          borderTopRightRadius: i === 1 ? c.borderTopRightRadius : 0,
          borderBottomLeftRadius: i === 0 ? c.borderBottomLeftRadius : 0,
          borderBottomRightRadius: i === 1 ? c.borderBottomRightRadius : 0,
        }, i))}
      </View>
    );
  }

  if (count === 3) {
    // Big left + 2 stacked right
    const bigW = Math.floor(W * 0.58);
    const smlW = W - bigW - g;
    const h = h3;
    return (
      <View style={{ flexDirection: "row", gap: g }}>
        {img(urls[0], { width: bigW, height: h, borderTopLeftRadius: c.borderTopLeftRadius, borderBottomLeftRadius: c.borderBottomLeftRadius }, 0)}
        <View style={{ flexDirection: "column", gap: g }}>
          {img(urls[1], { width: smlW, height: Math.floor((h - g) / 2), borderTopRightRadius: c.borderTopRightRadius }, 1)}
          {img(urls[2], { width: smlW, height: Math.floor((h - g) / 2), borderBottomRightRadius: c.borderBottomRightRadius }, 2)}
        </View>
      </View>
    );
  }

  if (count === 4) {
    // 2×2 grid — square cells
    return (
      <View style={{ flexDirection: "column", gap: g }}>
        <View style={{ flexDirection: "row", gap: g }}>
          {img(urls[0], { width: col, height: col, borderTopLeftRadius: c.borderTopLeftRadius }, 0)}
          {img(urls[1], { width: col, height: col, borderTopRightRadius: c.borderTopRightRadius }, 1)}
        </View>
        <View style={{ flexDirection: "row", gap: g }}>
          {img(urls[2], { width: col, height: col, borderBottomLeftRadius: c.borderBottomLeftRadius }, 2)}
          {img(urls[3], { width: col, height: col, borderBottomRightRadius: c.borderBottomRightRadius }, 3)}
        </View>
      </View>
    );
  }

  if (count === 5) {
    // Row of 2 + row of 3
    const h5a = Math.round(W * 0.45);
    const h5b = Math.round(W * 0.30);
    return (
      <View style={{ flexDirection: "column", gap: g }}>
        <View style={{ flexDirection: "row", gap: g }}>
          {img(urls[0], { width: col, height: h5a, borderTopLeftRadius: c.borderTopLeftRadius }, 0)}
          {img(urls[1], { width: col, height: h5a, borderTopRightRadius: c.borderTopRightRadius }, 1)}
        </View>
        <View style={{ flexDirection: "row", gap: g }}>
          {img(urls[2], { width: col3, height: col3, borderBottomLeftRadius: c.borderBottomLeftRadius }, 2)}
          {img(urls[3], { width: col3, height: col3 }, 3)}
          {img(urls[4], { width: col3, height: col3, borderBottomRightRadius: c.borderBottomRightRadius }, 4)}
        </View>
      </View>
    );
  }

  if (count === 6) {
    // 2 rows of 3
    return (
      <View style={{ flexDirection: "column", gap: g }}>
        <View style={{ flexDirection: "row", gap: g }}>
          {img(urls[0], { width: col3, height: col3, borderTopLeftRadius: c.borderTopLeftRadius }, 0)}
          {img(urls[1], { width: col3, height: col3 }, 1)}
          {img(urls[2], { width: col3, height: col3, borderTopRightRadius: c.borderTopRightRadius }, 2)}
        </View>
        <View style={{ flexDirection: "row", gap: g }}>
          {img(urls[3], { width: col3, height: col3, borderBottomLeftRadius: c.borderBottomLeftRadius }, 3)}
          {img(urls[4], { width: col3, height: col3 }, 4)}
          {img(urls[5], { width: col3, height: col3, borderBottomRightRadius: c.borderBottomRightRadius }, 5)}
        </View>
      </View>
    );
  }

  if (count === 7) {
    // Row of 3 + row of 4 (last in 4-row uses col/2-sized cells)
    const col4 = Math.floor((W - g * 3) / 4);
    return (
      <View style={{ flexDirection: "column", gap: g }}>
        <View style={{ flexDirection: "row", gap: g }}>
          {img(urls[0], { width: col3, height: col3, borderTopLeftRadius: c.borderTopLeftRadius }, 0)}
          {img(urls[1], { width: col3, height: col3 }, 1)}
          {img(urls[2], { width: col3, height: col3, borderTopRightRadius: c.borderTopRightRadius }, 2)}
        </View>
        <View style={{ flexDirection: "row", gap: g }}>
          {img(urls[3], { width: col4, height: col4, borderBottomLeftRadius: c.borderBottomLeftRadius }, 3)}
          {img(urls[4], { width: col4, height: col4 }, 4)}
          {img(urls[5], { width: col4, height: col4 }, 5)}
          {img(urls[6], { width: col4, height: col4, borderBottomRightRadius: c.borderBottomRightRadius }, 6)}
        </View>
      </View>
    );
  }

  if (count === 8) {
    // 2 rows of 4
    const col4 = Math.floor((W - g * 3) / 4);
    return (
      <View style={{ flexDirection: "column", gap: g }}>
        <View style={{ flexDirection: "row", gap: g }}>
          {img(urls[0], { width: col4, height: col4, borderTopLeftRadius: c.borderTopLeftRadius }, 0)}
          {img(urls[1], { width: col4, height: col4 }, 1)}
          {img(urls[2], { width: col4, height: col4 }, 2)}
          {img(urls[3], { width: col4, height: col4, borderTopRightRadius: c.borderTopRightRadius }, 3)}
        </View>
        <View style={{ flexDirection: "row", gap: g }}>
          {img(urls[4], { width: col4, height: col4, borderBottomLeftRadius: c.borderBottomLeftRadius }, 4)}
          {img(urls[5], { width: col4, height: col4 }, 5)}
          {img(urls[6], { width: col4, height: col4 }, 6)}
          {img(urls[7], { width: col4, height: col4, borderBottomRightRadius: c.borderBottomRightRadius }, 7)}
        </View>
      </View>
    );
  }

  if (count === 9) {
    // 3×3 grid
    return (
      <View style={{ flexDirection: "column", gap: g }}>
        {[0, 3, 6].map(row => (
          <View key={row} style={{ flexDirection: "row", gap: g }}>
            {[0, 1, 2].map(col_ => {
              const i = row + col_;
              return img(urls[i], {
                width: col3, height: col3,
                borderTopLeftRadius: i === 0 ? c.borderTopLeftRadius : 0,
                borderTopRightRadius: i === 2 ? c.borderTopRightRadius : 0,
                borderBottomLeftRadius: i === 6 ? c.borderBottomLeftRadius : 0,
                borderBottomRightRadius: i === 8 ? c.borderBottomRightRadius : 0,
              }, i);
            })}
          </View>
        ))}
      </View>
    );
  }

  // 10+: show 9 in 3×3, last cell has +N overlay
  const extra = count - 9;
  return (
    <View style={{ flexDirection: "column", gap: g }}>
      {[0, 3, 6].map(row => (
        <View key={row} style={{ flexDirection: "row", gap: g }}>
          {[0, 1, 2].map(col_ => {
            const i = row + col_;
            const isLast = i === 8;
            return img(urls[i], {
              width: col3, height: col3,
              borderTopLeftRadius: i === 0 ? c.borderTopLeftRadius : 0,
              borderTopRightRadius: i === 2 ? c.borderTopRightRadius : 0,
              borderBottomLeftRadius: i === 6 ? c.borderBottomLeftRadius : 0,
              borderBottomRightRadius: i === 8 ? c.borderBottomRightRadius : 0,
            }, i, isLast && extra > 0 ? (
              <View style={{ position: "absolute", inset: 0, backgroundColor: "rgba(0,0,0,0.55)", borderBottomRightRadius: c.borderBottomRightRadius, alignItems: "center", justifyContent: "center" }}>
                <Text style={{ color: "#fff", fontSize: 20, fontFamily: "Inter_700Bold" }}>+{extra}</Text>
              </View>
            ) : undefined);
          })}
        </View>
      ))}
    </View>
  );
}

// ─── Animated Reaction Bubble ─────────────────────────────────────────────────
interface BurstParticle { key: number; x: Animated.Value; y: Animated.Value; opacity: Animated.Value; scale: Animated.Value; }

const AnimatedReaction = memo(({
  emoji, count, iReacted, isMine, colors, colorScheme, onPress,
}: {
  emoji: string; count: number; iReacted: boolean; isMine: boolean;
  colors: any; colorScheme: string | null | undefined; onPress: () => void;
}) => {
  const scale = useRef(new Animated.Value(1)).current;
  const [particles, setParticles] = useState<BurstParticle[]>([]);
  const particleCounter = useRef(0);

  const triggerBurst = useCallback(() => {
    if (iReacted) return; // Only burst when adding
    const newParticles: BurstParticle[] = Array.from({ length: 6 }, (_, i) => ({
      key: particleCounter.current++,
      x: new Animated.Value(0),
      y: new Animated.Value(0),
      opacity: new Animated.Value(1),
      scale: new Animated.Value(1),
    }));
    setParticles(prev => [...prev, ...newParticles]);
    newParticles.forEach((p, i) => {
      const angle = (i / 6) * Math.PI * 2;
      const dist = 24 + Math.random() * 16;
      Animated.parallel([
        Animated.timing(p.x, { toValue: Math.cos(angle) * dist, duration: 500, useNativeDriver: true }),
        Animated.timing(p.y, { toValue: Math.sin(angle) * dist - 20, duration: 500, useNativeDriver: true }),
        Animated.timing(p.opacity, { toValue: 0, duration: 500, useNativeDriver: true }),
        Animated.timing(p.scale, { toValue: 1.4, duration: 500, useNativeDriver: true }),
      ]).start(() => {
        setParticles(prev => prev.filter(pp => pp.key !== p.key));
      });
    });
  }, [iReacted]);

  const handlePress = useCallback(() => {
    Animated.sequence([
      Animated.spring(scale, { toValue: 1.35, useNativeDriver: true, speed: 40, bounciness: 12 }),
      Animated.spring(scale, { toValue: 1, useNativeDriver: true, speed: 20, bounciness: 4 }),
    ]).start();
    triggerBurst();
    onPress();
  }, [scale, onPress, triggerBurst]);

  return (
    <View style={{ position: "relative" }}>
      {particles.map(p => (
        <Animated.Text
          key={p.key}
          style={{
            position: "absolute",
            fontSize: 16,
            top: -8,
            left: 2,
            pointerEvents: "none",
            transform: [{ translateX: p.x }, { translateY: p.y }, { scale: p.scale }],
            opacity: p.opacity,
            zIndex: 99,
          }}
        >{emoji}</Animated.Text>
      ))}
      <Pressable
        onPress={handlePress}
        style={[
          styles.reaction,
          isMine ? {
            backgroundColor: iReacted ? "rgba(255,255,255,0.92)" : "rgba(255,255,255,0.24)",
            borderColor: iReacted ? "rgba(255,255,255,0.85)" : "rgba(255,255,255,0.40)",
          } : {
            backgroundColor: iReacted
              ? colors.primary
              : (colorScheme === "dark" ? "rgba(255,255,255,0.14)" : "rgba(0,0,0,0.08)"),
            borderColor: iReacted
              ? colors.primary
              : (colorScheme === "dark" ? "rgba(255,255,255,0.28)" : "rgba(0,0,0,0.15)"),
          }
        ]}
      >
        <Animated.View style={{ transform: [{ scale }] }}>
          <Text style={{ fontSize: 15 }}>{emoji}</Text>
        </Animated.View>
        <Text style={[styles.reactionCount, {
          color: isMine
            ? (iReacted ? colors.primary : "rgba(255,255,255,0.95)")
            : (iReacted ? "#fff" : colors.text)
        }]}>{count}</Text>
      </Pressable>
    </View>
  );
});

function MessageBubbleInner({ message, currentUserId, showSenderName, isChannel, channelName, onReplyPress, onReplySwipeStart, onReply, onReact, onForward, onSenderPress, onOpenGallery, onCommandPress, footer, highlightAnim, bubbleMeasureRef }: MessageBubbleProps & { bubbleMeasureRef?: React.MutableRefObject<any> }) {
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? "light"];
  const isMine = !isChannel && message.senderId === currentUserId;
  const [imgVisible, setImgVisible] = useState(false);
  const [imgThumbLayout, setImgThumbLayout] = useState<ThumbLayout | undefined>(undefined);
  const imgThumbRef = useRef<View>(null);
  const [albumVisible, setAlbumVisible] = useState(false);
  const [albumIndex, setAlbumIndex] = useState(0);
  const [isReplySwiping, setIsReplySwiping] = useState(false);
  // Adaptive image sizing for regular chat: stores natural {width,height} of the photo
  const [chatImgDims, setChatImgDims] = useState<{width:number;height:number}|null>(null);
  // Aspect ratio for channel post image (height / width)
  const [chImgAspect, setChImgAspect] = useState<number | null>(null);

  const openImgViewer = useCallback(() => {
    if (imgThumbRef.current) {
      imgThumbRef.current.measureInWindow((x, y, w, h) => {
        setImgThumbLayout({ x, y, w, h });
        setImgVisible(true);
      });
    } else {
      setImgVisible(true);
    }
  }, []);

  // When gallery prop is provided, open the chat-level gallery instead of internal viewer
  const handleMediaTap = useCallback((uri: string) => {
    if (onOpenGallery) {
      onOpenGallery(uri);
    } else {
      openImgViewer();
    }
  }, [onOpenGallery, openImgViewer]);

  const handleAlbumTap = useCallback((albumUrls: string[], i: number) => {
    if (onOpenGallery) {
      onOpenGallery(albumUrls[i]);
    } else {
      setAlbumIndex(i);
      setAlbumVisible(true);
    }
  }, [onOpenGallery]);

  // FlashList recycles cells — reset per-message UI state when message.id changes
  const prevMsgIdRef = useRef(message.id);
  if (prevMsgIdRef.current !== message.id) {
    prevMsgIdRef.current = message.id;
    if (imgVisible) setImgVisible(false);
    if (imgThumbLayout !== undefined) setImgThumbLayout(undefined);
    if (albumVisible) setAlbumVisible(false);
    if (albumIndex !== 0) setAlbumIndex(0);
    if (chatImgDims !== null) setChatImgDims(null);
    if (chImgAspect !== null) setChImgAspect(null);
  }

  const translateX = useSharedValue(0);
  const hapticFired = useSharedValue(false);
  const heartScale = useSharedValue(0);
  const heartOpacity = useSharedValue(0);

  const fireHaptic = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
  }, []);

  const kbAtStart = useRef(false);
  const captureKbState = useCallback(() => { kbAtStart.current = swipeState.kbVisible; }, []);
  const notifyReplySwipeStart = useCallback(() => { onReplySwipeStart?.(); }, [onReplySwipeStart]);

  const triggerReply = useCallback(() => {
    onReply?.(kbAtStart.current);
  }, [onReply]);

  const startReplySwiping = useCallback(() => setIsReplySwiping(true), []);
  const stopReplySwiping = useCallback(() => setIsReplySwiping(false), []);

  const doubleTapReact = useCallback(() => {
    onReact?.("❤️");
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
  }, [onReact]);

  const doubleTap = Gesture.Tap()
    .numberOfTaps(2)
    .maxDuration(300)
    .onEnd(() => {
      "worklet";
      heartScale.value = 0;
      heartOpacity.value = 1;
      heartScale.value = withSpring(1, { damping: 9, stiffness: 440 }, () => {
        heartOpacity.value = withDelay(1, withTiming(0, { duration: 140 }, () => {
          heartScale.value = 0;
        }));
      });
      runOnJS(doubleTapReact)();
    });

  // Telegram-exact swipe-to-reply tuning
  const SWIPE_THRESHOLD = 55;
  const SWIPE_MAX = 85;
  const iconPop = useSharedValue(1);

  const popIcon = useCallback(() => {
    iconPop.value = 1.25;
    iconPop.value = withSpring(1, { damping: 8, stiffness: 500 });
  }, [iconPop]);

  const pan = Gesture.Pan()
    .enabled(!!onReply)
    .activeOffsetX([-8, 9999])
    .failOffsetY([-16, 16])
    .onStart(() => {
      "worklet";
      runOnJS(captureKbState)();
      runOnJS(notifyReplySwipeStart)();
      runOnJS(startReplySwiping)();
    })
    .onUpdate((e) => {
      "worklet";
      if (e.translationX < 0) {
        const raw = e.translationX;
        // Rubber-band past threshold
        let dx = raw;
        if (raw < -SWIPE_THRESHOLD) {
          const past = raw + SWIPE_THRESHOLD;
          dx = -SWIPE_THRESHOLD + past * 0.4;
        }
        translateX.value = Math.max(dx, -SWIPE_MAX);
        const abs = Math.abs(translateX.value);
        if (abs >= SWIPE_THRESHOLD && !hapticFired.value) {
          hapticFired.value = true;
          runOnJS(fireHaptic)();
          runOnJS(popIcon)();
        }
        if (abs < SWIPE_THRESHOLD) hapticFired.value = false;
      }
    })
    .onEnd((e) => {
      "worklet";
      if (Math.abs(translateX.value) >= SWIPE_THRESHOLD || (e.velocityX < -550 && Math.abs(translateX.value) > 20)) {
        runOnJS(triggerReply)();
      }
      translateX.value = withSpring(0, { damping: 18, stiffness: 380, mass: 0.7 });
      hapticFired.value = false;
    })
    .onFinalize(() => {
      "worklet";
      runOnJS(stopReplySwiping)();
    });

  const bubbleAnimStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }],
  }));

  // Icon stays pinned, bubble slides over to reveal it (Telegram behavior)
  const replyIconStyle = useAnimatedStyle(() => {
    const abs = Math.abs(translateX.value);
    return {
      opacity: interpolate(abs, [0, 10, SWIPE_THRESHOLD], [0, 0.35, 1], Extrapolation.CLAMP),
      transform: [
        { scale: interpolate(abs, [0, SWIPE_THRESHOLD], [0.55, 1], Extrapolation.CLAMP) * iconPop.value },
      ],
    };
  });

  const heartAnimStyle = useAnimatedStyle(() => ({
    opacity: heartOpacity.value,
    transform: [{ scale: heartScale.value }],
  }));

  const composed = Gesture.Race(pan, doubleTap);

  const router = useRouter();
  const { fs } = useFontSize();
  const { bubbleTheme, bubbleStyle } = useChatBubble();

  const isForwarded = !!(message.forwardedFrom || message.forwardedFromChat);
  const isAnimEmoji = !!(message.content && !message.mediaUrl && !message.type?.match(/image|video|sticker|album|voice|audio|document|contact|call|video_note/) && getAnimatedEmojiUrl(message.content));
  const bubbleBg = isMine ? bubbleTheme.mine : (colorScheme === "dark" ? "#2C2C2E" : bubbleTheme.their);
  const bubbleTextColor = isMine ? bubbleTheme.mineText : (colorScheme === "dark" ? "#FFFFFF" : bubbleTheme.theirText);
  const bubbleRadius = bubbleStyle === "sharp" ? 4 : bubbleStyle === "pill" ? 24 : 16;
  const tailRadius = bubbleStyle === "pill" ? 24 : 4;
  // Попиксельные радиусы углов для медиа — применяются прямо на нативный элемент (iOS не клипает через overflow parent)
  const mediaCorners = {
    borderTopLeftRadius: bubbleRadius,
    borderTopRightRadius: bubbleRadius,
    borderBottomLeftRadius: isMine ? bubbleRadius : tailRadius,
    borderBottomRightRadius: isMine ? tailRadius : bubbleRadius,
  };

  const mediaUrl = message.mediaUrl ? getMediaUrl(message.mediaUrl) : undefined;

  // Telegram-exact media width: ~62% of screen, capped at 255pt
  const MEDIA_W = Math.min(Math.round(Dimensions.get("window").width * 0.62), 255);
  const MAX_IMG_H = 320; // portrait cap (same as Telegram iOS)

  // Telegram-style image sizing:
  //   landscape / square → fill MEDIA_W, height adapts
  //   portrait           → fix height to MAX_IMG_H, width adapts from aspect
  const { chatImgW, chatImgH } = (() => {
    if (!chatImgDims) return { chatImgW: MEDIA_W, chatImgH: Math.round(MEDIA_W * 0.62) };
    const ar = chatImgDims.width / chatImgDims.height;
    if (ar >= 1) {
      return {
        chatImgW: MEDIA_W,
        chatImgH: Math.max(80, Math.min(Math.round(MEDIA_W / ar), MAX_IMG_H)),
      };
    }
    const h = MAX_IMG_H;
    return {
      chatImgW: Math.max(80, Math.round(h * ar)),
      chatImgH: h,
    };
  })();

  const videoThumb = useVideoThumbnail(message.type === "video" ? mediaUrl : undefined);
  const videoDims = videoThumb ? telegramVideoDims(videoThumb.width, videoThumb.height, MEDIA_W) : { w: MEDIA_W, h: Math.round(MEDIA_W * 0.62) };
  const isVideoCircle = message.type === "video_note";
  const isChannelImage = isChannel && message.type === "image";
  const isChannelAlbum = isChannel && message.type === "album";
  const INLINE_TIME_BLOCKED_TYPES = ["image","video","album","voice","video_note","sticker","contact","call","audio"];
  const isInlineTime = !isChannel && !isChannelImage && !isChannelAlbum && !isVideoCircle &&
    !message.isDeleted && !!message.content &&
    !INLINE_TIME_BLOCKED_TYPES.includes(message.type);

  // Media is loaded on demand — no eager prefetch to avoid unnecessary network usage.
  // Images: expo-image handles caching internally when rendered.
  // Videos/audio: loaded only when user taps play.
  // Albums: loaded when user opens viewer.

  const durationLabel = message.content?.match(/\d+:\d+/)?.[0];

  // ── Inline reply preview for channel posts (Telegram-style) ─────────────────
  const renderChReplyPreview = () => {
    if (!message.replyTo) return null;
    const r = message.replyTo;
    const hasImage = (r.type === "image" || r.type === "video") && !!r.mediaUrl;
    // Channel posts always display the channel name (not the individual poster)
    const senderName = channelName ?? "Пост канала";
    // Text preview: if image post and no text — use type label; otherwise text with ellipsis
    const previewText = r.content
      ? r.content
      : (r.type && r.type !== "text" ? getMediaTypeLabel(r.type) : "");
    return (
      <Pressable
        onPress={() => r.id && onReplyPress?.(r.id)}
        style={[styles.chReplyPreview, {
          backgroundColor: colorScheme === "dark" ? "rgba(255,255,255,0.07)" : "rgba(0,0,0,0.06)",
          borderLeftColor: colors.primary,
        }]}
      >
        <View style={styles.chReplyInner}>
          {/* Thumbnail: shown on the LEFT if original post had image */}
          {hasImage && !!r.mediaUrl && (
            <Image
              source={{ uri: getMediaUrl(r.mediaUrl as string) }}
              style={styles.chReplyThumb}
              resizeMode="cover"
            />
          )}
          {/* Text block: name + text */}
          <View style={styles.chReplyBody}>
            <Text style={[styles.chReplyName, { color: colors.primary }]} numberOfLines={1}>
              {senderName}
            </Text>
            {previewText ? (
              <Text
                style={[styles.chReplyText, { color: colors.textSecondary }]}
                numberOfLines={hasImage ? 1 : 2}
                ellipsizeMode="tail"
              >
                {previewText}
              </Text>
            ) : null}
          </View>
        </View>
      </Pressable>
    );
  };

  const renderContent = () => {
    if (message.isDeleted) {
      return (
        <Text style={[styles.deletedText, { color: isMine ? `${bubbleTheme.mineText}99` : colors.textSecondary }]}>
          Сообщение удалено
        </Text>
      );
    }

    switch (message.type) {
      case "image": {
        if (!mediaUrl) return null;
        if (isChannel) {
          // ── Telegram-style channel post ──────────────────────────────────────────
          const reactions = message.reactions ?? [];
          const viewCnt = message.viewCount ?? 0;
          // clamp portrait images to max 1:1 (square) so they don't run very tall
          const imgAspect = Math.min(chImgAspect ?? 0.75, 1.0);
          return (
            <>
              <View style={[styles.chPostCard, { backgroundColor: bubbleBg, borderWidth: StyleSheet.hairlineWidth, borderColor: colorScheme === "dark" ? "rgba(255,255,255,0.10)" : "rgba(0,0,0,0.13)" }]}>
                {/* Inline reply preview at top of card */}
                {renderChReplyPreview()}
                {/* Full-width image, clamped aspect ratio */}
                <View ref={imgThumbRef} collapsable={false}>
                  <GestureDetector gesture={Gesture.Tap().maxDistance(20).numberOfTaps(1).onEnd(() => { "worklet"; runOnJS(handleMediaTap)(mediaUrl!); })}>
                    <ExpoImage
                      key={mediaUrl}
                      source={{ uri: mediaUrl }}
                      style={[styles.chPostImg, { aspectRatio: 1 / imgAspect }]}
                      contentFit="cover"
                      cachePolicy="memory-disk"
                      placeholder={message.mediaBlurhash ? { blurhash: message.mediaBlurhash } : { color: "#1a1a2e" }}
                      transition={200}
                      onLoad={(e: any) => {
                        const { width, height } = e.source;
                        if (width > 0 && height > 0) setChImgAspect(height / width);
                      }}
                    />
                  </GestureDetector>
                </View>
                {/* Post text */}
                {message.content ? (
                  <View style={styles.chPostBody}>
                    <MentionText
                      text={message.content}
                      textColor={bubbleTextColor}
                      mentionColor={colors.primary}
                      fontSize={fs(15)}
                      onCommandPress={onCommandPress}
                    />
                  </View>
                ) : null}
                {/* Reactions grid: 4 per row, Telegram pill style */}
                {reactions.length > 0 && (
                  <View style={styles.chPostReactions}>
                    {reactions.map((r, i) => {
                      const iReacted = r.userIds?.includes(currentUserId);
                      return (
                        <Pressable
                          key={r.emoji + i}
                          onPress={() => onReact?.(r.emoji)}
                          style={[
                            styles.chPostReactionPill,
                            {
                              backgroundColor: iReacted
                                ? (colorScheme === "dark" ? "rgba(10,132,255,0.28)" : "rgba(10,132,255,0.14)")
                                : (colorScheme === "dark" ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.07)"),
                              borderColor: iReacted
                                ? (colorScheme === "dark" ? "rgba(10,132,255,0.55)" : "rgba(10,132,255,0.4)")
                                : (colorScheme === "dark" ? "rgba(255,255,255,0.1)" : "rgba(0,0,0,0.09)"),
                            },
                          ]}
                        >
                          <Text style={styles.chPostReactionEmoji}>{r.emoji}</Text>
                          <Text style={[styles.chPostReactionCount, {
                            color: iReacted ? colors.primary : colors.textSecondary,
                          }]}>{r.count}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                )}
                {/* Meta: views + time — both on the right */}
                <View style={styles.chPostMeta}>
                  {viewCnt > 0 && (
                    <>
                      <Ionicons name="eye-outline" size={12} color={colors.textSecondary} />
                      <Text style={[styles.chPostMetaText, { color: colors.textSecondary }]}>
                        {viewCnt >= 1000000
                          ? `${(viewCnt / 1000000).toFixed(1)}M`
                          : viewCnt >= 1000
                          ? `${(viewCnt / 1000).toFixed(1)}K`
                          : String(viewCnt)}
                      </Text>
                    </>
                  )}
                  <Text style={[styles.chPostMetaText, { color: colors.textSecondary }]}>
                    {formatTime(message.createdAt)}
                  </Text>
                </View>
              </View>
              <ImageViewer uri={mediaUrl} visible={imgVisible} onClose={() => setImgVisible(false)} sender={message.sender} channelName={channelName} date={message.createdAt} thumbLayout={imgThumbLayout} />
            </>
          );
        }
        // ── Regular chat: full-proportion thumbnail with Telegram-style border ──
        const imgBorderColor = colorScheme === "dark" ? "rgba(255,255,255,0.10)" : "rgba(0,0,0,0.13)";
        return (
          <>
            {/* Outer: border + ref measurement */}
            <View
              ref={imgThumbRef}
              collapsable={false}
              style={{ ...mediaCorners, borderWidth: StyleSheet.hairlineWidth, borderColor: imgBorderColor }}
            >
              {/* Inner: clip image to rounded corners */}
              <View style={{ ...mediaCorners, overflow: "hidden" }}>
                <GestureDetector gesture={Gesture.Tap().maxDistance(20).numberOfTaps(1).onEnd(() => { "worklet"; runOnJS(handleMediaTap)(mediaUrl!); })}>
                  <ExpoImage
                    key={mediaUrl}
                    source={{ uri: mediaUrl }}
                    style={{ width: chatImgW, height: chatImgH }}
                    contentFit="cover"
                    cachePolicy="memory-disk"
                    placeholder={message.mediaBlurhash ? { blurhash: message.mediaBlurhash } : { color: "#1a1a2e" }}
                    transition={200}
                    onLoad={(e: any) => {
                      const { width, height } = e.source;
                      if (width > 0 && height > 0) {
                        requestAnimationFrame(() => setChatImgDims({ width, height }));
                      }
                    }}
                  />
                </GestureDetector>
              </View>
            </View>
            {message.content ? (
              <View style={{ backgroundColor: bubbleBg, paddingHorizontal: 10, paddingTop: 5, paddingBottom: 4 }}>
                <MentionText text={message.content} textColor={bubbleTextColor} mentionColor={isMine ? "rgba(255,255,255,0.95)" : colors.primary} fontSize={fs(16)} onCommandPress={onCommandPress} />
              </View>
            ) : null}
            <ImageViewer uri={mediaUrl} visible={imgVisible} onClose={() => setImgVisible(false)} sender={message.sender} channelName={channelName} date={message.createdAt} thumbLayout={imgThumbLayout} />
          </>
        );
      }

      case "album": {
        let albumUrls: string[] = [];
        try {
          const parsed = JSON.parse(message.mediaUrl || "[]");
          albumUrls = Array.isArray(parsed) ? parsed.map(getMediaUrl) : [];
        } catch {}
        if (!albumUrls.length) return null;

        // ── Channel album: Telegram-style card ───────────────────────────────
        if (isChannel) {
          const reactions = message.reactions ?? [];
          const viewCnt = message.viewCount ?? 0;
          const count = albumUrls.length;
          // Build full-width photo grid — all layouts 1-9, overlay for 10+
          const G = 2; // gap between cells
          const R = 14; // card border radius (top corners)
          const tap = (i: number) => { if (!swipeState.isBackSwiping) handleAlbumTap(albumUrls, i); };

          const chImg = (u: string, i: number, style: any, overlay?: React.ReactNode) => (
            <AlbumCell
              key={u + i}
              url={u}
              cellStyle={{ width: "100%", height: "100%" }}
              containerStyle={{ overflow: "hidden", ...style }}
              onTap={() => tap(i)}
              overlay={overlay}
            />
          );

          const buildGrid = () => {
            if (count === 1) {
              return (
                <View style={{ height: 260 }}>
                  {chImg(albumUrls[0], 0, { borderTopLeftRadius: R, borderTopRightRadius: R, height: 260 })}
                </View>
              );
            }
            if (count === 2) {
              return (
                <View style={{ flexDirection: "row", gap: G, height: 220 }}>
                  {chImg(albumUrls[0], 0, { flex: 1, borderTopLeftRadius: R })}
                  {chImg(albumUrls[1], 1, { flex: 1, borderTopRightRadius: R })}
                </View>
              );
            }
            if (count === 3) {
              // Big left + 2 stacked right
              return (
                <View style={{ flexDirection: "row", gap: G, height: 280 }}>
                  {chImg(albumUrls[0], 0, { flex: 1.6, borderTopLeftRadius: R })}
                  <View style={{ flex: 1, gap: G }}>
                    {chImg(albumUrls[1], 1, { flex: 1, borderTopRightRadius: R })}
                    {chImg(albumUrls[2], 2, { flex: 1 })}
                  </View>
                </View>
              );
            }
            if (count === 4) {
              // 2×2 grid
              return (
                <View style={{ flexDirection: "column", gap: G }}>
                  <View style={{ flexDirection: "row", gap: G, height: 170 }}>
                    {chImg(albumUrls[0], 0, { flex: 1, borderTopLeftRadius: R })}
                    {chImg(albumUrls[1], 1, { flex: 1, borderTopRightRadius: R })}
                  </View>
                  <View style={{ flexDirection: "row", gap: G, height: 170 }}>
                    {chImg(albumUrls[2], 2, { flex: 1 })}
                    {chImg(albumUrls[3], 3, { flex: 1 })}
                  </View>
                </View>
              );
            }
            if (count === 5) {
              // Row of 2 + row of 3
              return (
                <View style={{ flexDirection: "column", gap: G }}>
                  <View style={{ flexDirection: "row", gap: G, height: 180 }}>
                    {chImg(albumUrls[0], 0, { flex: 1, borderTopLeftRadius: R })}
                    {chImg(albumUrls[1], 1, { flex: 1, borderTopRightRadius: R })}
                  </View>
                  <View style={{ flexDirection: "row", gap: G, height: 130 }}>
                    {chImg(albumUrls[2], 2, { flex: 1 })}
                    {chImg(albumUrls[3], 3, { flex: 1 })}
                    {chImg(albumUrls[4], 4, { flex: 1 })}
                  </View>
                </View>
              );
            }
            if (count === 6) {
              // 2 rows of 3
              return (
                <View style={{ flexDirection: "column", gap: G }}>
                  <View style={{ flexDirection: "row", gap: G, height: 155 }}>
                    {chImg(albumUrls[0], 0, { flex: 1, borderTopLeftRadius: R })}
                    {chImg(albumUrls[1], 1, { flex: 1 })}
                    {chImg(albumUrls[2], 2, { flex: 1, borderTopRightRadius: R })}
                  </View>
                  <View style={{ flexDirection: "row", gap: G, height: 155 }}>
                    {chImg(albumUrls[3], 3, { flex: 1 })}
                    {chImg(albumUrls[4], 4, { flex: 1 })}
                    {chImg(albumUrls[5], 5, { flex: 1 })}
                  </View>
                </View>
              );
            }
            if (count === 7) {
              // Row of 3 + row of 4
              return (
                <View style={{ flexDirection: "column", gap: G }}>
                  <View style={{ flexDirection: "row", gap: G, height: 155 }}>
                    {chImg(albumUrls[0], 0, { flex: 1, borderTopLeftRadius: R })}
                    {chImg(albumUrls[1], 1, { flex: 1 })}
                    {chImg(albumUrls[2], 2, { flex: 1, borderTopRightRadius: R })}
                  </View>
                  <View style={{ flexDirection: "row", gap: G, height: 115 }}>
                    {chImg(albumUrls[3], 3, { flex: 1 })}
                    {chImg(albumUrls[4], 4, { flex: 1 })}
                    {chImg(albumUrls[5], 5, { flex: 1 })}
                    {chImg(albumUrls[6], 6, { flex: 1 })}
                  </View>
                </View>
              );
            }
            if (count === 8) {
              // 2 rows of 4
              return (
                <View style={{ flexDirection: "column", gap: G }}>
                  <View style={{ flexDirection: "row", gap: G, height: 140 }}>
                    {chImg(albumUrls[0], 0, { flex: 1, borderTopLeftRadius: R })}
                    {chImg(albumUrls[1], 1, { flex: 1 })}
                    {chImg(albumUrls[2], 2, { flex: 1 })}
                    {chImg(albumUrls[3], 3, { flex: 1, borderTopRightRadius: R })}
                  </View>
                  <View style={{ flexDirection: "row", gap: G, height: 140 }}>
                    {chImg(albumUrls[4], 4, { flex: 1 })}
                    {chImg(albumUrls[5], 5, { flex: 1 })}
                    {chImg(albumUrls[6], 6, { flex: 1 })}
                    {chImg(albumUrls[7], 7, { flex: 1 })}
                  </View>
                </View>
              );
            }
            // 9 or 10+ → 3×3 with overlay on last
            const shown9 = albumUrls.slice(0, 9);
            const extra9 = count - 9;
            return (
              <View style={{ flexDirection: "column", gap: G }}>
                {[0, 3, 6].map(row => (
                  <View key={row} style={{ flexDirection: "row", gap: G, height: 130 }}>
                    {[0, 1, 2].map(col_ => {
                      const i = row + col_;
                      const isLast = i === 8 && extra9 > 0;
                      return chImg(shown9[i], i, {
                        flex: 1,
                        borderTopLeftRadius: i === 0 ? R : 0,
                        borderTopRightRadius: i === 2 ? R : 0,
                      }, isLast ? (
                        <View style={{ position: "absolute", inset: 0, backgroundColor: "rgba(0,0,0,0.55)", alignItems: "center", justifyContent: "center" }}>
                          <Text style={{ color: "#fff", fontSize: 22, fontFamily: "Inter_700Bold" }}>+{extra9}</Text>
                        </View>
                      ) : undefined);
                    })}
                  </View>
                ))}
              </View>
            );
          };
          return (
            <>
              <View style={[styles.chPostCard, { backgroundColor: bubbleBg, borderWidth: StyleSheet.hairlineWidth, borderColor: colorScheme === "dark" ? "rgba(255,255,255,0.10)" : "rgba(0,0,0,0.13)" }]}>
                {renderChReplyPreview()}
                {buildGrid()}
                {message.content ? (
                  <View style={styles.chPostBody}>
                    <MentionText text={message.content} textColor={bubbleTextColor} mentionColor={colors.primary} fontSize={fs(15)} onCommandPress={onCommandPress} />
                  </View>
                ) : null}
                {reactions.length > 0 && (
                  <View style={styles.chPostReactions}>
                    {reactions.map((r, i) => {
                      const iReacted = r.userIds?.includes(currentUserId);
                      return (
                        <Pressable key={r.emoji + i} onPress={() => onReact?.(r.emoji)}
                          style={[styles.chPostReactionPill, {
                            backgroundColor: iReacted ? (colorScheme === "dark" ? "rgba(10,132,255,0.28)" : "rgba(10,132,255,0.14)") : (colorScheme === "dark" ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.07)"),
                            borderColor: iReacted ? (colorScheme === "dark" ? "rgba(10,132,255,0.55)" : "rgba(10,132,255,0.4)") : (colorScheme === "dark" ? "rgba(255,255,255,0.1)" : "rgba(0,0,0,0.09)"),
                          }]}
                        >
                          <Text style={styles.chPostReactionEmoji}>{r.emoji}</Text>
                          <Text style={[styles.chPostReactionCount, { color: iReacted ? colors.primary : colors.textSecondary }]}>{r.count}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                )}
                <View style={styles.chPostMeta}>
                  {viewCnt > 0 && (
                    <>
                      <Ionicons name="eye-outline" size={12} color={colors.textSecondary} />
                      <Text style={[styles.chPostMetaText, { color: colors.textSecondary }]}>
                        {viewCnt >= 1000000 ? `${(viewCnt / 1000000).toFixed(1)}M` : viewCnt >= 1000 ? `${(viewCnt / 1000).toFixed(1)}K` : String(viewCnt)}
                      </Text>
                    </>
                  )}
                  <Text style={[styles.chPostMetaText, { color: colors.textSecondary }]}>{formatTime(message.createdAt)}</Text>
                </View>
              </View>
              <AlbumViewer uris={albumUrls} startIndex={albumIndex} visible={albumVisible} onClose={() => setAlbumVisible(false)} />
            </>
          );
        }

        // Regular chat album
        return (
          <>
            <AlbumGrid
              urls={albumUrls}
              onOpen={(i) => { if (!swipeState.isBackSwiping) handleAlbumTap(albumUrls, i); }}
              corners={mediaCorners}
              width={MEDIA_W}
            />
            {message.content ? (
              <MentionText text={message.content} textColor={bubbleTextColor} mentionColor={isMine ? "rgba(255,255,255,0.95)" : colors.primary} fontSize={fs(16)} />
            ) : null}
            <AlbumViewer
              uris={albumUrls}
              startIndex={albumIndex}
              visible={albumVisible}
              onClose={() => setAlbumVisible(false)}
            />
          </>
        );
      }

      case "video": {
        // ── Channel video post: Telegram-style full-width card ────────────────
        if (isChannel && mediaUrl) {
          const reactions = message.reactions ?? [];
          const viewCnt = message.viewCount ?? 0;
          const chBorderColor = colorScheme === "dark" ? "rgba(255,255,255,0.10)" : "rgba(0,0,0,0.13)";
          // clamp portrait videos to max 1:1 (square) — same cap as images
          const vidAR = Math.max(videoThumb ? videoThumb.width / videoThumb.height : 4 / 3, 1.0);
          return (
            <>
              <View style={[styles.chPostCard, { backgroundColor: bubbleBg, borderWidth: StyleSheet.hairlineWidth, borderColor: chBorderColor }]}>
                {renderChReplyPreview()}
                {/* Full-width video thumbnail with play button, clamped aspect ratio */}
                <View ref={imgThumbRef} collapsable={false} style={{ width: "100%", aspectRatio: vidAR, backgroundColor: "#0d0d1a", overflow: "hidden" }}>
                  <GestureDetector gesture={Gesture.Tap().maxDistance(20).numberOfTaps(1).onEnd(() => { "worklet"; runOnJS(handleMediaTap)(mediaUrl!); })}>
                    <View style={{ flex: 1 }}>
                      {videoThumb ? (
                        <ExpoImage
                          key={videoThumb.uri}
                          source={{ uri: videoThumb.uri }}
                          style={{ width: "100%", height: "100%" }}
                          contentFit="cover"
                          cachePolicy="memory-disk"
                        />
                      ) : message.mediaBlurhash ? (
                        <ExpoImage
                          source={{ blurhash: message.mediaBlurhash }}
                          style={{ width: "100%", height: "100%" }}
                          contentFit="cover"
                        />
                      ) : (
                        <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
                          <Ionicons name="videocam" size={52} color="rgba(255,255,255,0.15)" />
                        </View>
                      )}
                      {/* Play circle — Telegram large center */}
                      <View style={styles.chVidPlayCircle}>
                        <View style={styles.chVidPlayInner}>
                          <Ionicons name="play" size={30} color="#fff" style={{ marginLeft: 3 }} />
                        </View>
                      </View>
                      {/* Duration badge bottom-right if available */}
                      {durationLabel ? (
                        <View style={styles.vidDurationBadge}>
                          <Text style={styles.vidDurationText}>{durationLabel}</Text>
                        </View>
                      ) : null}
                    </View>
                  </GestureDetector>
                </View>
                {/* Post text */}
                {message.content && !durationLabel ? (
                  <View style={styles.chPostBody}>
                    <MentionText text={message.content} textColor={bubbleTextColor} mentionColor={colors.primary} fontSize={fs(15)} onCommandPress={onCommandPress} />
                  </View>
                ) : null}
                {/* Reactions */}
                {reactions.length > 0 && (
                  <View style={styles.chPostReactions}>
                    {reactions.map((r, i) => {
                      const iReacted = r.userIds?.includes(currentUserId);
                      return (
                        <Pressable
                          key={r.emoji + i}
                          onPress={() => onReact?.(r.emoji)}
                          style={[styles.chPostReactionPill, {
                            backgroundColor: iReacted ? (colorScheme === "dark" ? "rgba(10,132,255,0.28)" : "rgba(10,132,255,0.14)") : (colorScheme === "dark" ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.07)"),
                            borderColor: iReacted ? (colorScheme === "dark" ? "rgba(10,132,255,0.55)" : "rgba(10,132,255,0.4)") : (colorScheme === "dark" ? "rgba(255,255,255,0.1)" : "rgba(0,0,0,0.09)"),
                          }]}
                        >
                          <Text style={styles.chPostReactionEmoji}>{r.emoji}</Text>
                          <Text style={[styles.chPostReactionCount, { color: iReacted ? colors.primary : colors.textSecondary }]}>{r.count}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                )}
                {/* Meta: views + time */}
                <View style={styles.chPostMeta}>
                  {viewCnt > 0 && (
                    <>
                      <Ionicons name="eye-outline" size={12} color={colors.textSecondary} />
                      <Text style={[styles.chPostMetaText, { color: colors.textSecondary }]}>
                        {viewCnt >= 1000000 ? `${(viewCnt / 1000000).toFixed(1)}M` : viewCnt >= 1000 ? `${(viewCnt / 1000).toFixed(1)}K` : String(viewCnt)}
                      </Text>
                    </>
                  )}
                  <Text style={[styles.chPostMetaText, { color: colors.textSecondary }]}>{formatTime(message.createdAt)}</Text>
                </View>
              </View>
              <VideoViewer uri={mediaUrl} visible={imgVisible} onClose={() => setImgVisible(false)} thumbLayout={imgThumbLayout} />
            </>
          );
        }

        const vW = videoDims.w;
        const vH = videoDims.h;
        return mediaUrl ? (
          <>
            {/* Telegram-style video thumbnail: adaptive size, real first frame, overlays */}
            <View
              ref={imgThumbRef}
              collapsable={false}
              style={[{ width: vW, height: vH, overflow: "hidden" }, mediaCorners]}
            >
              <GestureDetector gesture={Gesture.Tap().maxDistance(20).numberOfTaps(1).onEnd(() => { "worklet"; runOnJS(handleMediaTap)(mediaUrl!); })}>
                <View style={{ flex: 1, backgroundColor: "#131320" }}>
                  {/* First frame thumbnail — or blurhash while it loads */}
                  {videoThumb ? (
                    <ExpoImage
                      key={videoThumb.uri}
                      source={{ uri: videoThumb.uri }}
                      style={{ width: vW, height: vH }}
                      contentFit="cover"
                      cachePolicy="memory-disk"
                    />
                  ) : message.mediaBlurhash ? (
                    <ExpoImage
                      source={{ blurhash: message.mediaBlurhash }}
                      style={{ width: vW, height: vH }}
                      contentFit="cover"
                    />
                  ) : (
                    <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
                      <Ionicons name="videocam" size={36} color="rgba(255,255,255,0.18)" />
                    </View>
                  )}
                  {/* Play button — center */}
                  <View style={styles.vidPlayCircle}>
                    <View style={styles.vidPlayInner}>
                      <Ionicons name="play" size={20} color="#fff" style={{ marginLeft: 2 }} />
                    </View>
                  </View>
                  {/* Sound icon — top-right */}
                  <View style={styles.vidSoundBadge}>
                    <Ionicons name="volume-medium" size={12} color="#fff" />
                  </View>
                  {/* Duration badge — bottom-right (from content if available) */}
                  {durationLabel ? (
                    <View style={styles.vidDurationBadge}>
                      <Text style={styles.vidDurationText}>{durationLabel}</Text>
                    </View>
                  ) : null}
                  {/* Progress bar stub — bottom edge */}
                  <View style={styles.vidProgressBar} />
                </View>
              </GestureDetector>
            </View>
            {message.content && !durationLabel ? (
              <View style={{ paddingTop: 6, paddingHorizontal: 10, paddingBottom: 2 }}>
                <MentionText text={message.content} textColor={bubbleTextColor} mentionColor={isMine ? "rgba(255,255,255,0.95)" : colors.primary} fontSize={fs(16)} onCommandPress={onCommandPress} />
              </View>
            ) : null}
            <VideoViewer
              uri={mediaUrl}
              visible={imgVisible}
              onClose={() => setImgVisible(false)}
              thumbLayout={imgThumbLayout}
            />
          </>
        ) : null;
      }

      case "video_note":
        return mediaUrl ? (
          <LazyVideoCirclePlayer url={mediaUrl} isMine={isMine} isPending={message.id < 0} sender={message.sender} />
        ) : null;

      case "audio":
        return mediaUrl ? (
          <AudioPlayer
            url={mediaUrl}
            isMine={isMine}
            durationLabel={durationLabel}
            messageId={message.id}
            transcription={message.transcription ?? null}
            isPending={message.id < 0}
          />
        ) : null;

      case "sticker":
        return <AnimatedStickerDisplay content={message.content ?? ""} />;

      case "document": {
        const docMime = (() => {
          const e = (mediaUrl ?? "").split("?")[0].split(".").pop()?.toLowerCase() || "";
          const m: Record<string, string> = {
            zip: "application/zip", rar: "application/x-rar-compressed",
            "7z": "application/x-7z-compressed", tar: "application/x-tar",
            gz: "application/gzip",
            pdf: "application/pdf",
            doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            xls: "application/vnd.ms-excel", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            ppt: "application/vnd.ms-powerpoint", pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
            txt: "text/plain", csv: "text/csv", json: "application/json",
            mp3: "audio/mpeg", mp4: "video/mp4",
          };
          return m[e] || "application/octet-stream";
        })();
        return mediaUrl ? (
          <Pressable style={styles.docRow} onPress={async () => {
            try {
              await downloadAndSave(mediaUrl, docMime, message.content || undefined);
            } catch {
              Linking.openURL(mediaUrl).catch(() => Alert.alert("Ошибка", "Не удалось открыть файл"));
            }
          }}>
            <View style={[styles.docIcon, { backgroundColor: isMine ? "rgba(255,255,255,0.2)" : colors.primary + "20" }]}>
              <Feather name="file" size={22} color={isMine ? "rgba(255,255,255,0.9)" : colors.primary} />
            </View>
            <View style={styles.docInfo}>
              <Text style={[styles.docName, { color: bubbleTextColor }]} numberOfLines={2}>
                {message.content || "Файл"}
              </Text>
              <Text style={[styles.docSub, { color: isMine ? "rgba(255,255,255,0.6)" : colors.textSecondary }]}>
                Нажмите для сохранения
              </Text>
            </View>
            <Feather name="download" size={18} color={isMine ? "rgba(255,255,255,0.7)" : colors.textSecondary} />
          </Pressable>
        ) : null;
      }

      case "call": {
        let callData: { callType?: string; status?: string; duration?: number } = {};
        try { callData = JSON.parse(message.content || "{}"); } catch {}
        const isMissed = callData.status === "missed";
        const isVideoCall = callData.callType === "video";
        const dur = callData.duration || 0;
        const durStr = dur > 0
          ? `${Math.floor(dur / 60) > 0 ? Math.floor(dur / 60) + " мин " : ""}${dur % 60} сек`
          : null;
        const iconName = isMissed
          ? (isVideoCall ? "videocam-off" : "call")
          : (isVideoCall ? "videocam" : "call");
        const iconColor = isMissed
          ? (isMine ? "rgba(255,100,100,0.9)" : "#FF3B30")
          : (isMine ? "rgba(255,255,255,0.9)" : colors.primary);
        const label = isMissed
          ? (isMine ? "Вы не позвонили" : "Пропущенный звонок")
          : (isMine ? "Исходящий звонок" : "Входящий звонок");
        return (
          <View style={styles.callRow}>
            <View style={[styles.callIconWrap, {
              backgroundColor: isMine
                ? (isMissed ? "rgba(255,100,100,0.2)" : "rgba(255,255,255,0.2)")
                : (isMissed ? "#FF3B3015" : colors.primary + "18"),
            }]}>
              <Ionicons
                name={iconName as any}
                size={20}
                color={iconColor}
                style={isMissed && !isMine ? { transform: [{ rotate: "45deg" }] } : undefined}
              />
            </View>
            <View>
              <Text style={[styles.callLabel, { color: bubbleTextColor, fontSize: fs(14) }]}>
                {label}
              </Text>
              {durStr ? (
                <Text style={[styles.callDur, { color: isMine ? "rgba(255,255,255,0.65)" : colors.textSecondary, fontSize: fs(12) }]}>
                  {durStr}
                </Text>
              ) : null}
            </View>
          </View>
        );
      }

      default: {
        if (message.content) {
          const animUrl = getAnimatedEmojiUrl(message.content);
          if (animUrl) {
            return (
              <View style={{ padding: 6, alignItems: isMine ? "flex-end" : "flex-start" }}>
                <ExpoImage
                  source={{ uri: animUrl }}
                  style={{ width: 80, height: 80 }}
                  contentFit="contain"
                  autoplay
                />
              </View>
            );
          }
        }
        // ── Channel text post: Telegram-style card ─────────────────────────────
        if (isChannel && message.content) {
          const reactions = message.reactions ?? [];
          const viewCnt = message.viewCount ?? 0;
          return (
            <View style={[styles.chPostTextCard, { backgroundColor: bubbleBg, borderWidth: StyleSheet.hairlineWidth, borderColor: colorScheme === "dark" ? "rgba(255,255,255,0.10)" : "rgba(0,0,0,0.13)" }]}>
              {/* Inline reply preview at top of card */}
              {renderChReplyPreview()}
              <View style={styles.chPostBody}>
                <MentionText
                  text={message.content}
                  textColor={bubbleTextColor}
                  mentionColor={colors.primary}
                  fontSize={fs(15)}
                  onCommandPress={onCommandPress}
                />
              </View>
              {reactions.length > 0 && (
                <View style={styles.chPostReactions}>
                  {reactions.map((r, i) => {
                    const iReacted = r.userIds?.includes(currentUserId);
                    return (
                      <Pressable
                        key={r.emoji + i}
                        onPress={() => onReact?.(r.emoji)}
                        style={[
                          styles.chPostReactionPill,
                          {
                            backgroundColor: iReacted
                              ? (colorScheme === "dark" ? "rgba(10,132,255,0.28)" : "rgba(10,132,255,0.14)")
                              : (colorScheme === "dark" ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.07)"),
                            borderColor: iReacted
                              ? (colorScheme === "dark" ? "rgba(10,132,255,0.55)" : "rgba(10,132,255,0.4)")
                              : (colorScheme === "dark" ? "rgba(255,255,255,0.1)" : "rgba(0,0,0,0.09)"),
                          },
                        ]}
                      >
                        <Text style={styles.chPostReactionEmoji}>{r.emoji}</Text>
                        <Text style={[styles.chPostReactionCount, {
                          color: iReacted ? colors.primary : colors.textSecondary,
                        }]}>{r.count}</Text>
                      </Pressable>
                    );
                  })}
                </View>
              )}
              <View style={styles.chPostMeta}>
                {viewCnt > 0 && (
                  <>
                    <Ionicons name="eye-outline" size={12} color={colors.textSecondary} />
                    <Text style={[styles.chPostMetaText, { color: colors.textSecondary }]}>
                      {viewCnt >= 1000000
                        ? `${(viewCnt / 1000000).toFixed(1)}M`
                        : viewCnt >= 1000
                        ? `${(viewCnt / 1000).toFixed(1)}K`
                        : String(viewCnt)}
                    </Text>
                  </>
                )}
                <Text style={[styles.chPostMetaText, { color: colors.textSecondary }]}>
                  {formatTime(message.createdAt)}
                </Text>
              </View>
            </View>
          );
        }
        const ikb = (message as any).inlineKeyboard;
        return (
          <>
            {message.content ? (
              <MentionText
                text={message.content}
                textColor={bubbleTextColor}
                mentionColor={isMine ? "rgba(255,255,255,0.95)" : colors.primary}
                fontSize={fs(16)}
                trailingSpacer={(isInlineTime && !message.reactions?.length)
                  ? ` ${message.isEdited ? `изм. ${formatTime(message.createdAt)}` : formatTime(message.createdAt)}${isMine ? "  " : ""}`
                  : undefined}
                onCommandPress={onCommandPress}
              />
            ) : null}
            {ikb && Array.isArray(ikb) && ikb.length > 0 && (
              <InlineKeyboard
                keyboard={ikb}
                messageId={message.id}
                chatId={message.chatId}
                botUserId={message.senderId}
                isDark={colorScheme === "dark"}
              />
            )}
          </>
        );
      }
    }
  };

  return (
    <GestureDetector gesture={composed}>
    <Reanimated.View style={[styles.row, isMine ? styles.rowMine : styles.rowOther]}>
      {onReply && (
        <Reanimated.View style={[styles.replyIconWrap, replyIconStyle]}>
          <View style={styles.replyIconCircle}>
            <Ionicons name="arrow-undo" size={14} color="#fff" />
          </View>
        </Reanimated.View>
      )}
      {!isMine && showSenderName && !isChannel && (
        <Pressable
          onPress={() => {
            const sender = message.sender || { id: message.senderId, firstName: "?" };
            onSenderPress ? onSenderPress(sender) : router.push({ pathname: "/user-profile" as any, params: { userId: String(sender.id), name: sender.firstName } });
          }}
          hitSlop={6}
        >
          <Avatar user={message.sender || { id: message.senderId, firstName: "?" }} size={40} />
        </Pressable>
      )}
      <Reanimated.View
        ref={bubbleMeasureRef as any}
        layout={LinearTransition.duration(220)}
        style={[styles.bubbleCol, isVideoCircle && styles.bubbleColCircle, (isChannelImage || isChannelAlbum) && styles.bubbleColChannel, bubbleAnimStyle]}
      >
        {highlightAnim && (
          <Animated.View
            pointerEvents="none"
            style={{
              position: "absolute",
              left: -6,
              right: -6,
              top: -3,
              bottom: -3,
              borderRadius: 14,
              backgroundColor: colorScheme === "dark" ? "rgba(255,255,255,0.10)" : "rgba(0,0,0,0.08)",
              opacity: highlightAnim,
              zIndex: -1,
            }}
          />
        )}
        {!isMine && showSenderName && !isChannel && message.sender && (
          <Text style={[styles.senderName, { color: colors.primary }]}>
            {message.sender.firstName} {message.sender.lastName || ""}
          </Text>
        )}
        {(message.forwardedFrom || message.forwardedFromChat) && (
          <Pressable
            onPress={() => {
              if (message.forwardedFromChat) {
                router.push({ pathname: "/chat/[id]" as any, params: { id: String(message.forwardedFromChat.id), name: message.forwardedFromChat.name || "" } });
              } else if (message.forwardedFrom) {
                router.push({ pathname: "/user-profile" as any, params: { userId: String(message.forwardedFrom.id), name: message.forwardedFrom.firstName } });
              }
            }}
            style={[styles.forwardedContainer, {
              backgroundColor: isMine ? "rgba(255,255,255,0.18)" : colorScheme === "dark" ? "rgba(255,255,255,0.08)" : "rgba(42,171,238,0.10)",
            }]}
          >
            <Text style={[styles.forwardedLabel, { color: isMine ? "rgba(255,255,255,0.75)" : colors.textSecondary }]}>
              Переслано из
            </Text>
            <View style={styles.forwardedRow}>
              <View style={{ marginRight: 5 }}>
                {message.forwardedFromChat
                  ? <Avatar user={{ id: message.forwardedFromChat.id, firstName: message.forwardedFromChat.name || "", avatarUrl: message.forwardedFromChat.avatarUrl }} size={18} />
                  : <Avatar user={message.forwardedFrom!} size={18} />
                }
              </View>
              <Text style={[styles.forwardedName, { color: isMine ? "#fff" : colors.primary }]} numberOfLines={1}>
                {message.forwardedFromChat
                  ? (message.forwardedFromChat.name || "Канал")
                  : (message.forwardedFrom!.username
                    ? `@${message.forwardedFrom!.username}`
                    : `${message.forwardedFrom!.firstName}${message.forwardedFrom!.lastName ? " " + message.forwardedFrom!.lastName : ""}`)
                }
              </Text>
            </View>
          </Pressable>
        )}
        {message.replyTo && !isChannel && (
          <Pressable
            onPress={() => message.replyTo?.id && onReplyPress?.(message.replyTo.id)}
            style={[styles.replyContainer, {
              borderLeftColor: colors.primary,
              backgroundColor: isMine ? "rgba(255,255,255,0.2)" : colorScheme === "dark" ? "#2C2C2E" : "#E9E9EB"
            }]}
          >
            <Text style={[styles.replyName, { color: colors.primary }]}>
              {message.replyTo.sender?.firstName}
            </Text>
            <Text style={[styles.replyText, { color: isMine ? "rgba(255,255,255,0.8)" : colors.textSecondary }]} numberOfLines={1}>
              {message.replyTo.type && message.replyTo.type !== "text"
                ? getMediaTypeLabel(message.replyTo.type)
                : message.replyTo.content}
            </Text>
          </Pressable>
        )}

        {isVideoCircle ? (
          <View>
            {renderContent()}
            <View style={styles.circleMeta}>
              <Text style={[styles.time, { color: colors.textSecondary }]}>{formatTime(message.createdAt)}</Text>
              {isMine && <StatusIcon status={message.status} />}
            </View>
          </View>
        ) : (
          <View style={[
            styles.bubble,
            {
              backgroundColor: (isChannel || isChannelImage || isChannelAlbum || message.type === "sticker" || isAnimEmoji || (!isChannel && !isForwarded && ["image","video","album"].includes(message.type))) ? "transparent" : bubbleBg,
              borderRadius: (isChannelImage || isChannelAlbum) ? 0 : bubbleRadius,
              borderBottomRightRadius: (isChannelImage || isChannelAlbum) ? 0 : (isMine ? (bubbleStyle === "pill" ? 24 : 4) : bubbleRadius),
              borderBottomLeftRadius: (isChannelImage || isChannelAlbum) ? 0 : (isMine ? bubbleRadius : (bubbleStyle === "pill" ? 24 : 4)),
            },
            !isMine && !isChannel && !isChannelImage && !isChannelAlbum && !isAnimEmoji && (!["sticker","image","video","album"].includes(message.type) || isForwarded) && { borderColor: colors.border, borderWidth: StyleSheet.hairlineWidth },
            (message.type === "image" || message.type === "video" || message.type === "album") && !isChannelImage && !isChannelAlbum && !isForwarded && { ...styles.mediaBubble, overflow: message.reactions?.length ? "visible" : "hidden" },
            (isChannelImage || isChannelAlbum) && styles.channelImageBubble,
          ]}>
            {renderContent()}
            {isInlineTime && !message.reactions?.length ? (
              <View style={styles.metaInline} pointerEvents="none">
                <Text style={[styles.time, { color: isMine ? `${bubbleTheme.mineText}AA` : colors.textSecondary }]}>
                  {message.isEdited ? `изм. ${formatTime(message.createdAt)}` : formatTime(message.createdAt)}
                </Text>
                {isMine && <StatusIcon status={message.status} />}
              </View>
            ) : !isChannel && ((isInlineTime && !!message.reactions?.length) || (!isChannelImage && ((message.type !== "image" && message.type !== "video") || (message.type === "video" && !!message.content)))) ? (
              <View style={[styles.meta, (message.type === "video" && !!message.content) && { paddingHorizontal: 8, paddingBottom: 4 }]}>
                <Text style={[styles.time, { color: isMine ? `${bubbleTheme.mineText}AA` : colors.textSecondary }]}>
                  {formatTime(message.createdAt)}
                </Text>
                {message.isEdited && (
                  <Text style={[styles.edited, { color: isMine ? `${bubbleTheme.mineText}AA` : colors.textSecondary }]}>
                    {" "}изм.
                  </Text>
                )}
                {isMine && <StatusIcon status={message.status} />}
              </View>
            ) : null}
            {!isChannelImage && (message.type === "image" || (message.type === "video" && !message.content)) && (
              <View style={[styles.metaOverlay]}>
                <Text style={styles.timeOverlay}>{formatTime(message.createdAt)}</Text>
                {isMine && <StatusIcon status={message.status} light />}
              </View>
            )}
            {/* For channel posts reactions are rendered inside the card */}
            {!isChannel && message.reactions && message.reactions.length > 0 && (
              <Reanimated.View
                entering={FadeIn.duration(180)}
                exiting={FadeOut.duration(150)}
                style={[
                  styles.reactions,
                  isMine ? styles.reactionsRight : styles.reactionsLeft,
                  (message.type === "image" || message.type === "video" || message.type === "album") && styles.reactionsMedia,
                  (message.type === "sticker" || isAnimEmoji) && styles.reactionsSticker,
                  (["image","video","album"].includes(message.type)) && (
                    message.content
                      ? { backgroundColor: bubbleBg, borderRadius: 12, marginTop: 4 }
                      : { backgroundColor: "transparent", marginTop: 4, paddingHorizontal: 0 }
                  ),
                ]}
              >
                {message.reactions.map((r, i) => {
                  const iReacted = r.userIds?.includes(currentUserId);
                  return (
                    <AnimatedReaction
                      key={r.emoji + i}
                      emoji={r.emoji}
                      count={r.count}
                      iReacted={!!iReacted}
                      isMine={isMine}
                      colors={colors}
                      colorScheme={colorScheme}
                      onPress={() => onReact?.(r.emoji)}
                    />
                  );
                })}
              </Reanimated.View>
            )}
            {footer}
          </View>
        )}
        <Reanimated.View
          pointerEvents="none"
          style={[styles.heartOverlay, heartAnimStyle]}
        >
          <Text style={styles.heartEmoji}>❤️</Text>
        </Reanimated.View>
        {isReplySwiping && (
          <View style={StyleSheet.absoluteFillObject} pointerEvents="box-only" />
        )}
      </Reanimated.View>
      {/* Forward button — outside card, to the right, aligned to bottom */}
      {isChannel && onForward && (
        <Pressable onPress={onForward} hitSlop={10} style={styles.chFwdBtn}>
          <BlurView
            intensity={55}
            tint={colorScheme === "dark" ? "dark" : "light"}
            style={StyleSheet.absoluteFill}
          />
          <View style={styles.chFwdBtnGlass} />
          <Ionicons name="arrow-redo-outline" size={16} color={colorScheme === "dark" ? "rgba(255,255,255,0.75)" : "rgba(0,0,0,0.55)"} />
        </Pressable>
      )}
    </Reanimated.View>
    </GestureDetector>
  );
}

function StatusIcon({ status, light }: { status: string; light?: boolean }) {
  const color = light ? "rgba(255,255,255,0.9)" : "rgba(255,255,255,0.6)";
  return (
    <View style={styles.status}>
      {status === "sending" ? (
        <Ionicons name="time-outline" size={13} color={color} />
      ) : status === "read" ? (
        <Ionicons name="checkmark-done" size={14} color="#4FC3F7" />
      ) : status === "delivered" ? (
        <Ionicons name="checkmark-done" size={14} color={color} />
      ) : (
        <Ionicons name="checkmark" size={14} color={color} />
      )}
    </View>
  );
}

function InlineVideoPlayer({ url, isMine, corners }: { url: string; isMine: boolean; corners?: object }) {
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? "light"];
  const videoRef = useRef<Video>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [saving, setSaving] = useState(false);
  const cachedUrl = useCachedMedia(url);
  const myId = useRef(`inline-video-${url}`).current;
  const videoDismissX = useSharedValue(0);
  const videoDismissY = useSharedValue(0);
  const videoBgOpacity = useSharedValue(1);

  const closeFullscreen = () => { setFullscreen(false); audioManager.unregister(myId); };
  const vScreenW = Dimensions.get("window").width;
  const vScreenH = Dimensions.get("window").height;

  const videoDismiss = Gesture.Pan()
    .onUpdate(e => {
      const isHorizontal = Math.abs(e.translationX) > Math.abs(e.translationY);
      if (isHorizontal && e.translationX > 0) {
        videoDismissX.value = e.translationX;
        videoBgOpacity.value = Math.max(0.2, 1 - e.translationX / 250);
      } else if (!isHorizontal && e.translationY < 0) {
        videoDismissY.value = e.translationY;
        videoBgOpacity.value = Math.max(0.2, 1 - Math.abs(e.translationY) / 180);
      }
    })
    .onEnd(e => {
      const isHorizontal = Math.abs(e.translationX) > Math.abs(e.translationY);
      if (isHorizontal && e.translationX > 80) {
        videoBgOpacity.value = withTiming(0, { duration: 220 });
        videoDismissX.value = withTiming(vScreenW + 60, { duration: 260 }, (done) => {
          if (done) runOnJS(closeFullscreen)();
        });
        return;
      }
      if (!isHorizontal && e.translationY < -80) {
        videoBgOpacity.value = withTiming(0, { duration: 220 });
        videoDismissY.value = withTiming(-(vScreenH + 60), { duration: 260 }, (done) => {
          if (done) runOnJS(closeFullscreen)();
        });
        return;
      }
      videoDismissX.value = withSpring(0, { damping: 20, stiffness: 200 });
      videoDismissY.value = withSpring(0, { damping: 20, stiffness: 200 });
      videoBgOpacity.value = withTiming(1, { duration: 200 });
    });

  const videoDismissStyle = useAnimatedStyle(() => ({
    ...StyleSheet.absoluteFillObject,
    transform: [{ translateX: videoDismissX.value }, { translateY: videoDismissY.value }],
  }));

  const videoBgStyle = useAnimatedStyle(() => ({
    flex: 1,
    backgroundColor: `rgba(0,0,0,${videoBgOpacity.value})`,
  }));

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const { status } = await MediaLibrary.requestPermissionsAsync();
      if (status !== "granted") { Alert.alert("Нет доступа", "Разрешите доступ к галерее"); setSaving(false); return; }
      await downloadAndSave(url, "video/mp4");
      Alert.alert("Сохранено", "Видео сохранено в галерею");
    } catch { Alert.alert("Ошибка", "Не удалось сохранить"); }
    setSaving(false);
  };

  const stopMe = async () => {
    await videoRef.current?.pauseAsync().catch(() => {});
  };

  const handlePress = () => {
    audioManager.requestPlay(myId, stopMe);
    Audio.setAudioModeAsync({ allowsRecordingIOS: false, playsInSilentModeIOS: true }).catch(() => {});
    videoDismissX.value = 0; videoDismissY.value = 0; videoBgOpacity.value = 1;
    setFullscreen(true);
  };

  return (
    <>
      {/* Thumbnail: static placeholder + play button — no video loaded until fullscreen */}
      <Pressable onPress={handlePress} style={[styles.inlineVideoWrap, corners]}>
        <View style={[styles.inlineVideoThumb, corners, { backgroundColor: "#111", alignItems: "center", justifyContent: "center" }]}>
          <Ionicons name="videocam" size={32} color="rgba(255,255,255,0.35)" />
        </View>
        <View style={styles.inlineVideoOverlay}>
          <View style={styles.inlinePlayBtn}>
            <Ionicons name="play" size={22} color="#fff" />
          </View>
        </View>
      </Pressable>

      <Modal
        visible={fullscreen}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={closeFullscreen}
      >
        <Reanimated.View style={videoBgStyle}>
          <StatusBar hidden={fullscreen} />
          <GestureDetector gesture={videoDismiss}>
            <Reanimated.View style={videoDismissStyle}>
              <Video
                source={{ uri: cachedUrl }}
                style={StyleSheet.absoluteFill}
                resizeMode={ResizeMode.CONTAIN}
                shouldPlay={fullscreen}
                isMuted={false}
                useNativeControls
                onPlaybackStatusUpdate={(s) => {
                  if (s.isLoaded && s.didJustFinish) { audioManager.unregister(myId); }
                }}
              />
            </Reanimated.View>
          </GestureDetector>
          <Pressable
            style={{ position: "absolute", top: 50, right: 20, padding: 12, zIndex: 10 }}
            onPress={closeFullscreen}
          >
            <View style={{ backgroundColor: "rgba(0,0,0,0.5)", borderRadius: 20, padding: 4 }}>
              <Ionicons name="close" size={28} color="#fff" />
            </View>
          </Pressable>
          <Pressable
            style={{ position: "absolute", top: 50, left: 20, padding: 12, zIndex: 10, flexDirection: "row", alignItems: "center", gap: 4 }}
            onPress={handleSave}
          >
            <View style={{ backgroundColor: "rgba(0,0,0,0.5)", borderRadius: 16, paddingHorizontal: 10, paddingVertical: 6, flexDirection: "row", alignItems: "center", gap: 4 }}>
              {saving
                ? <ActivityIndicator size="small" color="#fff" />
                : <><Ionicons name="download-outline" size={18} color="#fff" /><Text style={{ color: "#fff", fontSize: 13 }}>Сохранить</Text></>
              }
            </View>
          </Pressable>
        </Reanimated.View>
      </Modal>
    </>
  );
}


function getMediaTypeLabel(type: string): string {
  switch (type) {
    case "image": return "📷 Фото";
    case "album": return "📷 Альбом";
    case "video": return "🎥 Видео";
    case "video_note": return "⭕ Видеосообщение";
    case "audio": return "🎤 Голосовое";
    case "document": return "📄 Файл";
    default: return type;
  }
}

function AnimatedStickerDisplay({ content }: { content: string }) {
  const scale = useRef(new Animated.Value(0.6)).current;
  const opacity = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.parallel([
      Animated.spring(scale, { toValue: 1, useNativeDriver: true, damping: 12, stiffness: 200 }),
      Animated.timing(opacity, { toValue: 1, duration: 120, useNativeDriver: true }),
    ]).start();
  }, []);
  if (isStickerUrl(content)) {
    return (
      <Animated.View style={{ transform: [{ scale }], opacity }}>
        {isChpicUrl(content) ? (
          <TgsSticker webpUrl={content} size={150} loop />
        ) : (
          <ExpoImage
            source={{ uri: content }}
            style={{ width: 150, height: 150 }}
            contentFit="contain"
            autoplay
          />
        )}
      </Animated.View>
    );
  }
  return (
    <Animated.Text style={[{ fontSize: 72, lineHeight: 84 }, { transform: [{ scale }], opacity }]}>
      {content}
    </Animated.Text>
  );
}

const MessageBubbleInnerMemo = React.memo(MessageBubbleInner, (prev, next) => {
  return (
    prev.message.id === next.message.id &&
    prev.message.status === next.message.status &&
    prev.message.content === next.message.content &&
    prev.message.isEdited === next.message.isEdited &&
    prev.message.isDeleted === next.message.isDeleted &&
    prev.message.reactions === next.message.reactions &&
    prev.message.viewCount === next.message.viewCount &&
    prev.currentUserId === next.currentUserId &&
    prev.showSenderName === next.showSenderName &&
    prev.isChannel === next.isChannel &&
    prev.channelName === next.channelName &&
    prev.isDeleting === next.isDeleting &&
    prev.highlightAnim === next.highlightAnim
  );
});

export function MessageBubble(props: MessageBubbleProps) {
  const deleteAnim = useRef(new Animated.Value(1)).current;
  const prevDeleting = useRef(false);

  useEffect(() => {
    if (props.isDeleting && !prevDeleting.current) {
      prevDeleting.current = true;
      Animated.parallel([
        Animated.timing(deleteAnim, { toValue: 0, duration: 260, useNativeDriver: true }),
      ]).start();
    } else if (!props.isDeleting) {
      prevDeleting.current = false;
      deleteAnim.setValue(1);
    }
  }, [props.isDeleting]);

  const onLongPressRef = useRef(props.onLongPress);
  onLongPressRef.current = props.onLongPress;
  const onLongPressReleaseRef = useRef(props.onLongPressRelease);
  onLongPressReleaseRef.current = props.onLongPressRelease;

  const viewRef = useRef<any>(null);
  const bubbleMeasureRef = useRef<any>(null);
  const pressScale = useSharedValue(1);

  const fireLongPress = useCallback((startX: number, startY: number) => {
    if (!onLongPressRef.current) return;
    const cb = onLongPressRef.current;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    const target = bubbleMeasureRef.current ?? viewRef.current;

    const doFire = (uri?: string) => {
      if (target?.measureInWindow) {
        target.measureInWindow((px: number, py: number, pw: number, ph: number) => {
          cb(px, py, pw, ph, startX, startY, uri);
        });
      } else {
        cb(0, 0, 200, 60, startX, startY, uri);
      }
    };

    // Try to snapshot the real bubble so the ghost is a pixel-perfect mini-post.
    // Falls back gracefully if capture fails.
    if (target) {
      captureRef(target, { format: "png", quality: 0.9, result: "data-uri" })
        .then((uri) => doFire(uri))
        .catch((err) => { console.log("[ctxmenu] snapshot failed", err?.message); doFire(undefined); });
    } else {
      doFire(undefined);
    }
  }, []);

  const fireRelease = useCallback(() => {
    onLongPressReleaseRef.current?.();
  }, []);

  const tapGesture = Gesture.Tap().maxDuration(250);

  const fingerX = props.fingerX;
  const fingerY = props.fingerY;
  const gestureActive = props.gestureActive;

  const longPressGesture = Gesture.LongPress()
    .minDuration(380)
    .maxDistance(10000)
    .shouldCancelWhenOutside(false)
    .onBegin(() => {
      "worklet";
      pressScale.value = withTiming(1.035, { duration: 360 });
    })
    .onStart((e) => {
      "worklet";
      if (gestureActive) gestureActive.value = 1;
      if (fingerX) fingerX.value = e.absoluteX;
      if (fingerY) fingerY.value = e.absoluteY;
      runOnJS(fireLongPress)(e.absoluteX, e.absoluteY);
    })
    .onTouchesMove((e) => {
      "worklet";
      if (!gestureActive || gestureActive.value !== 1) return;
      const t = e.allTouches[0];
      if (!t) return;
      if (fingerX) fingerX.value = t.absoluteX;
      if (fingerY) fingerY.value = t.absoluteY;
    })
    .onFinalize(() => {
      "worklet";
      pressScale.value = withSpring(1, { damping: 16, stiffness: 320 });
      if (gestureActive && gestureActive.value === 1) {
        gestureActive.value = 0;
        runOnJS(fireRelease)();
      }
    });

  const composed = Gesture.Simultaneous(tapGesture, longPressGesture);

  const liftStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pressScale.value }],
  }));

  return (
    <GestureDetector gesture={composed}>
      <Animated.View
        ref={viewRef}
        style={{ opacity: deleteAnim, transform: [{ scaleY: deleteAnim }, { translateX: deleteAnim.interpolate({ inputRange: [0, 1], outputRange: [80, 0] }) }] }}
      >
        <Reanimated.View style={liftStyle}>
          <MessageBubbleInnerMemo {...props} bubbleMeasureRef={bubbleMeasureRef} />
        </Reanimated.View>
      </Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", marginVertical: 3, paddingHorizontal: 8, gap: 6, alignItems: "flex-end" },
  rowMine: { justifyContent: "flex-end" },
  rowOther: { justifyContent: "flex-start" },
  bubbleCol: { maxWidth: "80%", flexDirection: "column" },
  bubbleColChannel: { flex: 1, maxWidth: "100%" },
  heartOverlay: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, alignItems: "center", justifyContent: "center", zIndex: 10 },
  heartEmoji: { fontSize: 56 },
  replyIconWrap: { position: "absolute", right: 6, bottom: 6, zIndex: 0 },
  replyIconCircle: { width: 28, height: 28, borderRadius: 14, backgroundColor: "#8E8E93", alignItems: "center", justifyContent: "center" },
  bubbleColCircle: { maxWidth: EXPANDED_SIZE + RING_SVG_EXTRA * 2 + 4 },
  senderName: { fontSize: 12, fontFamily: "Inter_600SemiBold", marginBottom: 2, marginLeft: 12 },
  bubble: { borderRadius: 18, paddingHorizontal: 14, paddingVertical: 8, paddingBottom: 6 },
  bubbleMine: { borderBottomRightRadius: 4 },
  bubbleOther: { borderBottomLeftRadius: 4, borderWidth: 0.5 },
  mediaBubble: { padding: 0 },
  messageText: { fontSize: 16, fontFamily: "Inter_400Regular", lineHeight: 22 },
  deletedText: { fontSize: 14, fontFamily: "Inter_400Regular", fontStyle: "italic" },
  meta: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", marginTop: 2, gap: 2 },
  metaInline: {
    position: "absolute", bottom: 6, right: 14,
    flexDirection: "row", alignItems: "center", gap: 2,
  },
  metaOverlay: {
    position: "absolute", bottom: 6, right: 8,
    flexDirection: "row", alignItems: "center", gap: 3,
    backgroundColor: "rgba(0,0,0,0.4)", borderRadius: 8,
    paddingHorizontal: 5, paddingVertical: 2,
  },
  time: { fontSize: 11, fontFamily: "Inter_400Regular" },
  timeOverlay: { fontSize: 11, fontFamily: "Inter_400Regular", color: "#fff" },
  edited: { fontSize: 11, fontFamily: "Inter_400Regular" },
  status: { marginLeft: 2 },
  replyContainer: {
    borderLeftWidth: 3, paddingLeft: 8, paddingVertical: 4, paddingRight: 4, marginBottom: 4, borderRadius: 4,
  },
  replyName: { fontSize: 12, fontFamily: "Inter_600SemiBold" },
  replyText: { fontSize: 13, fontFamily: "Inter_400Regular" },
  forwardedContainer: {
    borderRadius: 8, paddingHorizontal: 10, paddingVertical: 7, marginBottom: 5,
  },
  forwardedLabel: { fontSize: 11, fontFamily: "Inter_400Regular", marginBottom: 3 },
  forwardedRow: { flexDirection: "row", alignItems: "center" },
  forwardedName: { fontSize: 13, fontFamily: "Inter_600SemiBold", flexShrink: 1 },
  reactions: { flexDirection: "row", flexWrap: "wrap", gap: 4, marginTop: 6, paddingHorizontal: 8, paddingBottom: 6 },
  reactionsLeft: { justifyContent: "flex-start" },
  reactionsRight: { justifyContent: "flex-end" },
  reactionsMedia: { paddingHorizontal: 8, paddingTop: 4, paddingBottom: 8 },
  reactionsSticker: { paddingHorizontal: 4, paddingBottom: 2 },
  reaction: { flexDirection: "row", alignItems: "center", paddingHorizontal: 8, paddingVertical: 4, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, gap: 3, shadowColor: "#000", shadowOpacity: 0.10, shadowRadius: 3, shadowOffset: { width: 0, height: 1 }, elevation: 2 },
  reactionCount: { fontSize: 12, fontFamily: "Inter_600SemiBold" },
  viewCountInMeta: { flexDirection: "row", alignItems: "center", gap: 2, marginRight: 2 },
  viewCountInMetaText: { fontSize: 11, fontFamily: "Inter_400Regular" },
  channelMediaImage: { width: "100%", height: 240 },
  channelRow: { paddingHorizontal: 8, paddingVertical: 3 },
  channelCard: {
    borderRadius: 16, overflow: "hidden",
  },
  channelCardName: { fontSize: 14, fontFamily: "Inter_600SemiBold", paddingHorizontal: 14, paddingTop: 12, paddingBottom: 6 },
  channelMeta: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 14, paddingBottom: 10, paddingTop: 6 },
  channelReactions: { flexDirection: "row", flexWrap: "wrap", gap: 5, flex: 1 },
  channelMetaRight: { flexDirection: "row", alignItems: "center", gap: 4, paddingLeft: 8 },

  // ── Channel image post card ────────────────────────────────────────────────
  channelImageBubble: { padding: 0, backgroundColor: "transparent" },
  channelPostCard: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 14,
    overflow: "hidden",
    width: "100%",
  },
  channelPostImg: {
    width: "100%",
    height: 240,
  },
  channelPostBody: {
    paddingHorizontal: 13,
    paddingTop: 10,
    paddingBottom: 6,
  },
  channelPostMeta: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 4,
    paddingHorizontal: 13,
    paddingBottom: 10,
    paddingTop: 4,
  },

  // ── Channel post inline reply preview ─────────────────────────────────────
  chReplyPreview: {
    borderLeftWidth: 3,
    marginHorizontal: 10,
    marginTop: 10,
    marginBottom: 2,
    borderRadius: 6,
  },
  chReplyInner: {
    flexDirection: "row",
    alignItems: "stretch",
    paddingLeft: 10,
    paddingVertical: 7,
    paddingRight: 6,
    gap: 8,
  },
  chReplyBody: { flex: 1, justifyContent: "center" },
  chReplyThumb: { width: 44, height: 44, borderRadius: 4 },
  chReplyName: { fontSize: 13, fontFamily: "Inter_600SemiBold", marginBottom: 2 },
  chReplyText: { fontSize: 13, fontFamily: "Inter_400Regular" },

  // ── Telegram-style channel post ───────────────────────────────────────────
  chPostCard: {
    borderRadius: 12,
    overflow: "hidden",
  },
  chPostTextCard: {
    borderRadius: 12,
    overflow: "hidden",
  },
  chPostImg: {
    width: "100%",
  },
  chPostBody: {
    paddingHorizontal: 12,
    paddingTop: 9,
    paddingBottom: 5,
  },
  chPostReactions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 4,
    paddingHorizontal: 10,
    paddingTop: 7,
    paddingBottom: 5,
  },
  chPostReactionPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 9,
    height: 30,
    borderRadius: 15,
    borderWidth: StyleSheet.hairlineWidth,
  },
  chPostReactionEmoji: {
    fontSize: 18,
    lineHeight: 22,
  },
  chPostReactionCount: {
    fontSize: 13,
    fontFamily: "Inter_500Medium",
    lineHeight: 16,
  },
  chPostMeta: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 3,
    paddingHorizontal: 11,
    paddingTop: 3,
    paddingBottom: 8,
  },
  chPostMetaText: {
    fontSize: 12,
    fontFamily: "Inter_400Regular",
    letterSpacing: -0.1,
  },
  chMetaFwdBtn: {
    marginLeft: 2,
    padding: 2,
  },
  chFwdBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "flex-end",
    marginBottom: 7,
    marginLeft: -4,
  },
  chFwdBtnGlass: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: 15,
    backgroundColor: "rgba(255,255,255,0.07)",
    borderWidth: 0.5,
    borderColor: "rgba(255,255,255,0.18)",
  },

  // ── Regular chat image (compact) ──────────────────────────────────────────
  compactChatImage: { width: 200, height: 155 },
  mediaImage: { width: 220, height: 200 },
  videoContainer: { alignItems: "center" },
  videoThumb: {
    width: 220, height: 160,
    alignItems: "center", justifyContent: "center",
  },
  mediaLabel: { fontSize: 12, fontFamily: "Inter_400Regular", marginTop: 4 },
  inlineVideoWrap: { width: 220, height: 150, overflow: "hidden", position: "relative" },
  inlineVideoThumb: { width: 220, height: 150 },
  inlineVideoOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: "center", justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.3)",
  },
  inlinePlayBtn: {
    width: 48, height: 48, borderRadius: 24,
    backgroundColor: "rgba(0,0,0,0.55)",
    alignItems: "center", justifyContent: "center",
    paddingLeft: 3,
  },
  // ─── Telegram-style video thumbnail overlays ─────────────────────────────────
  vidPlayCircle: {
    position: "absolute", top: 0, left: 0, right: 0, bottom: 0,
    alignItems: "center", justifyContent: "center",
  },
  vidPlayInner: {
    width: 44, height: 44, borderRadius: 22,
    backgroundColor: "rgba(0,0,0,0.5)",
    alignItems: "center", justifyContent: "center",
  },
  vidSoundBadge: {
    position: "absolute", top: 6, right: 6,
    width: 22, height: 22, borderRadius: 11,
    backgroundColor: "rgba(0,0,0,0.55)",
    alignItems: "center", justifyContent: "center",
  },
  vidDurationBadge: {
    position: "absolute", bottom: 6, right: 6,
    backgroundColor: "rgba(0,0,0,0.6)",
    borderRadius: 4, paddingHorizontal: 5, paddingVertical: 1,
  },
  vidDurationText: {
    color: "#fff", fontSize: 11, fontWeight: "600" as const,
  },
  vidProgressBar: {
    position: "absolute", bottom: 0, left: 0, right: 0,
    height: 2, backgroundColor: "rgba(255,255,255,0.25)",
  },
  // Channel-post-sized play circle (larger than chat thumbnail)
  chVidPlayCircle: {
    position: "absolute", top: 0, left: 0, right: 0, bottom: 0,
    alignItems: "center", justifyContent: "center",
  },
  chVidPlayInner: {
    width: 64, height: 64, borderRadius: 32,
    backgroundColor: "rgba(0,0,0,0.45)",
    alignItems: "center", justifyContent: "center",
    borderWidth: 2, borderColor: "rgba(255,255,255,0.35)",
  },
  stickerEmoji: { fontSize: 72, lineHeight: 84 },

  videoCircleWrapper: {
    width: CIRCLE_SIZE,
    height: CIRCLE_SIZE,
    borderRadius: CIRCLE_SIZE / 2,
    overflow: "hidden",
    position: "relative",
    backgroundColor: "#111",
  },
  videoCircleView: {
    width: CIRCLE_SIZE,
    height: CIRCLE_SIZE,
    borderRadius: CIRCLE_SIZE / 2,
  },
  videoCircleOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: CIRCLE_SIZE / 2,
  },
  videoPlayBtn: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: "rgba(0,0,0,0.45)",
    alignItems: "center",
    justifyContent: "center",
    paddingLeft: 3,
  },
  videoCircleBorder: {
    position: "absolute",
    top: 0, left: 0,
    width: CIRCLE_SIZE,
    height: CIRCLE_SIZE,
    borderRadius: CIRCLE_SIZE / 2,
    borderWidth: 2.5,
  },
  pendingOverlay: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "rgba(0,0,0,0.4)",
    alignItems: "center",
    justifyContent: "center",
  },
  circleMeta: {
    flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, marginTop: 4,
  },

  fullscreenBg: {
    flex: 1, backgroundColor: "rgba(0,0,0,0.92)",
    alignItems: "center", justifyContent: "center",
  },
  fullscreenCircle: {
    width: 300, height: 300, borderRadius: 150, overflow: "hidden",
    backgroundColor: "#000",
  },
  fullscreenVideo: {
    width: 300, height: 300,
  },

  audioRow: {
    flexDirection: "row", alignItems: "center", gap: 10,
    paddingVertical: 4, minWidth: 230,
  },
  playBtn: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center", flexShrink: 0 },
  audioRight: { flex: 1, minWidth: 0, gap: 4 },
  waveformContainer: {
    flexDirection: "row", alignItems: "center", gap: 2, height: 32, width: "100%",
  },
  audioDuration: { fontSize: 11, fontFamily: "Inter_400Regular" },

  docRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 4, minWidth: 180, maxWidth: 240 },
  docIcon: { width: 44, height: 44, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  docInfo: { flex: 1 },
  docName: { fontSize: 14, fontFamily: "Inter_500Medium", lineHeight: 18 },
  docSub: { fontSize: 11, fontFamily: "Inter_400Regular", marginTop: 2 },

  callRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 4, minWidth: 160 },
  callIconWrap: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center" },
  callLabel: { fontFamily: "Inter_500Medium", lineHeight: 18 },
  callDur: { fontFamily: "Inter_400Regular", marginTop: 1 },

  imageViewerBg: {
    flex: 1, backgroundColor: "rgba(0,0,0,0.95)",
    alignItems: "center", justifyContent: "center",
  },
  imageViewerImg: { width: "100%", height: "100%" },
});
