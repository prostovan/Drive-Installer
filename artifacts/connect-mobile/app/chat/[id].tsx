import React, { useState, useRef, useCallback, useEffect, useMemo, useReducer, startTransition } from "react";
import {
  View, Text, StyleSheet, TextInput, TouchableWithoutFeedback, TouchableOpacity,
  useColorScheme, Platform, NativeModules,
  Alert, ActionSheetIOS, ActivityIndicator, Animated, Modal, ScrollView, Clipboard, Dimensions, Keyboard, KeyboardAvoidingView, InteractionManager,
} from "react-native";

import { SwipeAwarePressable as Pressable } from "@/components/SwipeAwarePressable";
import { FlashList } from "@shopify/flash-list";
const ChatList = FlashList;
import Reanimated from "react-native-reanimated";
import { useKeyboardMargin, useKeyboardBarPadding } from "@/hooks/useKeyboardMargin";
import { Image } from "expo-image";
import { useLocalSearchParams, useRouter, useFocusEffect } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons, Feather } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import * as ImagePicker from "expo-image-picker";
import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system/legacy";
import { Audio, Video, ResizeMode } from "expo-av";
import {
  useAudioRecorder,
  RecordingPresets,
  setAudioModeAsync as setAudioModeAsyncNew,
  requestRecordingPermissionsAsync,
  getRecordingPermissionsAsync,
} from "expo-audio";
import { LinearGradient } from "expo-linear-gradient";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { runOnJS, useSharedValue, useAnimatedStyle, useDerivedValue, withSpring, withTiming, withRepeat, Easing } from "react-native-reanimated";
import Colors from "@/constants/colors";
import { MessageBubble } from "@/components/MessageBubble";
import { MediaGalleryViewer, type GalleryItem } from "@/components/MediaGalleryViewer";
import VideoCircleRecorder, { VideoCircleRecorderHandle } from "@/components/VideoCircleRecorder";
import MediaEditorModal from "@/components/MediaEditorModal";
import { Avatar } from "@/components/Avatar";
import { EmojiPanel } from "@/components/EmojiPanel";
import { api, ApiMessage, ApiChat, uploadFile, uploadAudio, getToken, getMediaUrl } from "@/lib/api";
import { getDisplayName, applyContactOverride, subscribeContactOverrides } from "@/lib/contactOverrides";
import { useAuth } from "@/lib/auth";
import { formatLastSeen as utilFormatLastSeen, getAvatarColor, compressImage } from "@/lib/utils";
import { getSocket } from "@/lib/socket";
import { getCachedMessages, setCachedMessages, addCachedMessage, removeCachedMessage, replaceCachedMessage, getCachedChat, setCachedChat, loadPersistedMessages, onMessageAdded, onMessageReplaced } from "@/lib/messageCache";
import { swipeState } from "@/lib/swipeState";
import { setCachedUser, prefetchProfile } from "@/lib/userCache";
import { useInAppNotification } from "@/lib/inAppNotificationContext";
import { useChatWallpaper } from "@/lib/chatWallpaperContext";
import { PatternBackground } from "@/components/PatternBackground";
import type { PatternKey } from "@/components/PatternBackground";
import { useFontSize } from "@/lib/fontSizeContext";
import { playNotificationSound, playSendSound, audioManager } from "@/lib/audioManager";
import { SwipeBack, SwipeBackHandle } from "@/components/SwipeBack";
import { MessageContextMenu, type MessageContextMenuHandle } from "@/components/MessageContextMenu";
import { AnimatedBtn } from "@/components/AnimatedBtn";

// True in real dev/production builds (KeyboardController native module present).
// False in Expo Go — falls back to standard KeyboardAvoidingView.
const HAS_KEYBOARD_CONTROLLER = !!NativeModules.KeyboardControllerNative;

function fmtSubscribers(n: number): string {
  if (n >= 1_000_000) return `${+(n / 1_000_000).toFixed(1)} млн`;
  if (n >= 1_000)     return `${Math.floor(n / 1_000)} к`;
  return String(n);
}

// Telegram-like pop animation for newly sent outgoing messages.
// Only runs on mount when `enabled` is true (status === "sending").
// Only NEW messages get the pop animation; existing ones skip Reanimated entirely
// to avoid creating 3 shared values per cell on initial render.
function NewMsgAnimationInner({ children }: { children: React.ReactNode }) {
  const scale = useSharedValue(0.68);
  const translateY = useSharedValue(10);
  const opacity = useSharedValue(0);

  useEffect(() => {
    opacity.value = withTiming(1, { duration: 160 });
    scale.value = withTiming(1, { duration: 260, easing: Easing.out(Easing.cubic) });
    translateY.value = withTiming(0, { duration: 260, easing: Easing.out(Easing.cubic) });
  }, []);

  const style = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ scale: scale.value }, { translateY: translateY.value }],
  }));

  return <Reanimated.View style={style}>{children}</Reanimated.View>;
}

function NewMsgAnimation({ children, enabled }: { children: React.ReactNode; enabled: boolean }) {
  if (!enabled) return <>{children}</>;
  return <NewMsgAnimationInner>{children}</NewMsgAnimationInner>;
}

// ── Telegram-style skeleton loading ──────────────────────────────────────────
const SKELETON_ROWS: Array<{ align: "left" | "right"; widths: number[] }> = [
  { align: "right", widths: [56] },
  { align: "left",  widths: [70] },
  { align: "right", widths: [42] },
  { align: "left",  widths: [65, 52] },
  { align: "right", widths: [60] },
  { align: "left",  widths: [78] },
  { align: "right", widths: [48] },
  { align: "left",  widths: [55] },
  { align: "right", widths: [62, 38] },
  { align: "left",  widths: [44] },
];

function SkeletonBubble({
  widthPct, align, shimmerX, screenW, dark,
}: {
  widthPct: number;
  align: "left" | "right";
  shimmerX: import("react-native-reanimated").SharedValue<number>;
  screenW: number;
  dark: boolean;
}) {
  const shimStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: shimmerX.value }],
  }));
  const bg = dark ? "#2C2C2E" : "#E5E5EA";
  const shimColors: [string, string, string] = dark
    ? ["rgba(255,255,255,0.00)", "rgba(255,255,255,0.07)", "rgba(255,255,255,0.00)"]
    : ["rgba(255,255,255,0.00)", "rgba(255,255,255,0.65)", "rgba(255,255,255,0.00)"];
  const bubbleW = Math.round(screenW * widthPct / 100);
  const isMine = align === "right";
  return (
    <View
      style={{
        alignSelf: isMine ? "flex-end" : "flex-start",
        marginHorizontal: 12,
        marginVertical: 3,
        width: bubbleW,
        height: 40,
        borderRadius: 18,
        borderBottomRightRadius: isMine ? 4 : 18,
        borderBottomLeftRadius:  isMine ? 18 : 4,
        backgroundColor: bg,
        overflow: "hidden",
      }}
    >
      <Reanimated.View style={[StyleSheet.absoluteFill, shimStyle]}>
        <LinearGradient
          colors={shimColors}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={{ width: screenW * 0.35, height: "100%" }}
        />
      </Reanimated.View>
    </View>
  );
}

function SkeletonMessages({ dark }: { dark: boolean }) {
  const screenW = Dimensions.get("window").width;
  const shimmerX = useSharedValue(-screenW * 0.35);

  useEffect(() => {
    shimmerX.value = withRepeat(
      withTiming(screenW * 1.05, { duration: 1300, easing: Easing.linear }),
      -1,
      false,
    );
  }, []);

  return (
    <View style={{ flex: 1, justifyContent: "flex-end", paddingBottom: 8 }}>
      {SKELETON_ROWS.map((row, i) =>
        row.widths.map((w, j) => (
          <SkeletonBubble
            key={`${i}-${j}`}
            widthPct={w}
            align={row.align}
            shimmerX={shimmerX}
            screenW={screenW}
            dark={dark}
          />
        ))
      )}
    </View>
  );
}


// Live mic-level waveform: redraws ~12fps from the parent's rolling buffer
// without re-rendering the chat screen. Bars animate in from the right.
function MicWaveformLive({
  levelsRef,
  color,
  height = 22,
  barCount = 36,
  barWidth = 2.5,
  gap = 2,
}: {
  levelsRef: React.MutableRefObject<number[]>;
  color: string;
  height?: number;
  barCount?: number;
  barWidth?: number;
  gap?: number;
}) {
  const [, force] = useReducer((x: number) => (x + 1) % 1000000, 0);
  useEffect(() => {
    const id = setInterval(() => force(), 80);
    return () => clearInterval(id);
  }, []);
  const levels = levelsRef.current;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", height, gap }}>
      {levels.slice(-barCount).map((v, i) => {
        const h = Math.max(3, Math.min(1, v) * height);
        return (
          <View
            key={i}
            style={{
              width: barWidth,
              height: h,
              backgroundColor: color,
              borderRadius: barWidth / 2,
              opacity: 0.55 + Math.min(1, v) * 0.45,
            }}
          />
        );
      })}
    </View>
  );
}

// Static waveform used in the post-release preview.
function MicWaveformStatic({
  levels,
  color,
  height = 22,
  barWidth = 2.5,
  gap = 2,
  maxBars = 60,
}: {
  levels: number[];
  color: string;
  height?: number;
  barWidth?: number;
  gap?: number;
  maxBars?: number;
}) {
  const data = levels.length > maxBars ? levels.slice(-maxBars) : levels;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", height, gap }}>
      {data.map((v, i) => {
        const h = Math.max(3, Math.min(1, v) * height);
        return (
          <View
            key={i}
            style={{
              width: barWidth,
              height: h,
              backgroundColor: color,
              borderRadius: barWidth / 2,
              opacity: 0.6 + Math.min(1, v) * 0.4,
            }}
          />
        );
      })}
    </View>
  );
}

export default function ChatDetailScreen() {
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? "light"];
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { user } = useAuth();
  const [, _bumpContacts] = React.useReducer((x: number) => x + 1, 0);
  React.useEffect(() => subscribeContactOverrides(_bumpContacts), []);
  const { setCurrentChatId } = useInAppNotification();
  const { wallpaper } = useChatWallpaper();
  const { fs } = useFontSize();
  const { id, name, chatType: paramChatType, isMember: paramIsMember, highlightMsgId } = useLocalSearchParams<{ id: string; name: string; chatType?: string; isMember?: string; highlightMsgId?: string }>();
  const chatId = parseInt(id || "0");
  const swipeBackRef = useRef<SwipeBackHandle>(null);
  const inputRef = useRef<TextInput>(null);
  const listRef = useRef<FlashList<ApiMessage>>(null);
  const isAtBottomRef = useRef(true);
  const initialLoadDoneRef = useRef(false);
  // Chat fade — runs on UI thread via Reanimated so JS render won't stutter the animation
  const chatFadeAnim = useSharedValue(0);
  const chatFadeAnimStyle = useAnimatedStyle(() => ({ opacity: chatFadeAnim.value }));
  const chatVisibleRef = useRef(false);
  const chatVisibleFallbackRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isWeb = Platform.OS === "web";
  const userRef = useRef(user);
  useEffect(() => { userRef.current = user; }, [user]);
  const isMutedRef = useRef(false);

  const [chat, setChat] = useState<ApiChat | null>(() => getCachedChat(chatId));
  useEffect(() => { isMutedRef.current = chat?.isMuted || false; }, [chat?.isMuted]);
  useEffect(() => { chatTypeRef.current = chat?.type; }, [chat?.type]);
  // Initialise from preloaded in-memory cache (filled by the chat list before navigation).
  // The list is invisible (opacity 0) during the SwipeBack spring, so pre-rendering data
  // here costs nothing visually and makes the fade-in instant once the spring completes.
  // Always start empty so the chat-screen mount cost is O(1), independent of
  // chat size. Telegram-style: every chat opens identically — the slide-in
  // shows a skeleton, the cached messages get applied AFTER the spring
  // completes (in loadCacheAndShow). This eliminates the perceptible
  // difference between opening a 2-message chat and a 5000-message chat.
  const [messages, setMessages] = useState<ApiMessage[]>([]);

  const firstFocusRef = useRef(true);
  // Coordinates SwipeBack entry animation with cache load.
  // swipeReadyRef: true after the first spring animation completes (or on re-focus).
  // pendingCacheLoadRef: set by useFocusEffect; called by onSwipeReady or immediately if already ready.
  const swipeReadyRef = useRef(false);
  const pendingCacheLoadRef = useRef<(() => void) | null>(null);

  // IDs present at mount — anything added later is "new" and gets the pop
  // animation. Built lazily inside loadCacheAndShow so we don't iterate the
  // full cache during the initial render.
  const initialMsgIdsRef = useRef<Set<number>>(new Set());
  const [deletingMsgIds, setDeletingMsgIds] = useState<Set<number>>(new Set());
  const [inputText, setInputText] = useState("");
  const [replyTo, setReplyTo] = useState<ApiMessage | null>(null);
  const [showScrollDown, setShowScrollDown] = useState(false);
  const showScrollDownRef = useRef(false); // throttle: avoid setState on every frame
  const [sending, setSending] = useState(false);
  const [uploading, setUploading] = useState(false);

  // Skeleton: show when there are no pre-cached messages, hide once data arrives
  // Always start skeleton on — keeps mount cost identical for all chats.
  // Hides as soon as cached or fresh messages are applied (after slide-in).
  const [skeletonMounted, setSkeletonMounted] = useState(true);
  const skeletonOpacity = useRef(new Animated.Value(1)).current;
  const skeletonHiddenRef = useRef(false);
  const hideSkeleton = useCallback(() => {
    if (skeletonHiddenRef.current) return;
    skeletonHiddenRef.current = true;
    Animated.timing(skeletonOpacity, { toValue: 0, duration: 200, useNativeDriver: true }).start(() => setSkeletonMounted(false));
  }, [skeletonOpacity]);

  const [botMenuApp, setBotMenuApp] = useState<{ url: string; text: string } | null>(null);
  const [botStartNeeded, setBotStartNeeded] = useState(false);

  const [blockStatus, setBlockStatus] = useState<{ iBlockedThem: boolean; theyBlockedMe: boolean } | null>(null);
  const [blockLoading, setBlockLoading] = useState(false);
  const [requestSent, setRequestSent] = useState(false);
  const [joinLoading, setJoinLoading] = useState(false);
  const [muteLoading, setMuteLoading] = useState(false);

  const [circleMode, setCircleMode] = useState(false);
  const circleModeAnim = useRef(new Animated.Value(0)).current;

  const [circleRecorderVisible, setCircleRecorderVisible] = useState(false);
  const circleRecorderRef = useRef<VideoCircleRecorderHandle>(null);
  const circleHoldTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const circleHoldTriggeredRef = useRef(false);
  const circleEndedRef = useRef(false);
  const lockTriggeredSV = useSharedValue(false);
  const lockTriggeredJSRef = useRef(false);
  // Telegram-style hold-to-record visuals for the cam button
  const circleHoldActive = useSharedValue(0);
  const circlePanX = useSharedValue(0);
  const circlePanY = useSharedValue(0);
  const circleLockedSV = useSharedValue(0);

  const handleCircleRecorderDone = useCallback(() => {
    setCircleRecorderVisible(false);
    circleHoldTriggeredRef.current = false;
    circleEndedRef.current = false;
    lockTriggeredSV.value = false;
    lockTriggeredJSRef.current = false;
    circleHoldActive.value = 0;
    circleLockedSV.value = 0;
    circlePanX.value = 0;
    circlePanY.value = 0;
  }, [lockTriggeredSV, circleHoldActive, circleLockedSV, circlePanX, circlePanY]);

  const audioRecorder = useAudioRecorder({ ...RecordingPresets.HIGH_QUALITY, isMeteringEnabled: true } as any);
  const audioRecorderRef = useRef(audioRecorder);
  useEffect(() => { audioRecorderRef.current = audioRecorder; }, [audioRecorder]);
  const [recordingDuration, setRecordingDuration] = useState(0);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingLocked, setRecordingLocked] = useState(false);
  const recordingLockedJSRef = useRef(false);
  const recordHoldTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recordHoldTriggeredRef = useRef(false);
  const recPanX = useSharedValue(0);
  const recPanY = useSharedValue(0);
  const recHoldActive = useSharedValue(0);
  const recLockedSV = useSharedValue(0);
  const recordingTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const recordAnim = useRef(new Animated.Value(1)).current;
  // Voice waveform: rolling window of normalized 0..1 mic levels, sampled
  // from expo-audio metering while recording.
  const VOICE_WAVE_BARS = 36;
  const liveWaveLevelsRef = useRef<number[]>(Array(VOICE_WAVE_BARS).fill(0.05));
  const liveWaveIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // Preview state shown after the user releases the hold (not locked) — they
  // see a static waveform of what they recorded plus Send / Trash buttons.
  const [voicePreview, setVoicePreview] = useState<{ uri: string; duration: number; levels: number[] } | null>(null);
  const voicePreviewReplyRef = useRef<number | undefined>(undefined);
  useEffect(() => {
    recordingLockedJSRef.current = recordingLocked;
    recLockedSV.value = recordingLocked ? 1 : 0;
  }, [recordingLocked, recLockedSV]);
  useEffect(() => {
    return () => {
      if (liveWaveIntervalRef.current) clearInterval(liveWaveIntervalRef.current);
      liveWaveIntervalRef.current = null;
    };
  }, []);
  const socketCleanupRef = useRef<(() => void) | null>(null);
  const [contextMsg, setContextMsg] = useState<ApiMessage | null>(null);
  const [contextMsgLayout, setContextMsgLayout] = useState<{ pageX: number; pageY: number; width: number; height: number }>({ pageX: 0, pageY: 0, width: 200, height: 60 });
  const [contextSnapshotUri, setContextSnapshotUri] = useState<string | undefined>(undefined);
  const menuHandleRef = useRef<MessageContextMenuHandle>(null);
  const ctxFingerX = useSharedValue(-1);
  const ctxFingerY = useSharedValue(-1);
  const ctxGestureActive = useSharedValue(0);
  const [emojiPickerMsg, setEmojiPickerMsg] = useState<ApiMessage | null>(null);
  const [editingMsg, setEditingMsg] = useState<ApiMessage | null>(null);
  const [editText, setEditText] = useState("");
  // Saves the user's in-progress draft when they enter edit mode, restored on cancel/save (Telegram-style)
  const draftBeforeEditRef = useRef<string>("");
  const [pinnedMessage, setPinnedMessage] = useState<ApiChat["pinnedMessage"] | null>(() => getCachedChat(chatId)?.pinnedMessage || null);
  const [joinRequestsCount, setJoinRequestsCount] = useState(0);
  const [joinRequestorAvatars, setJoinRequestorAvatars] = useState<Array<{ userId: number; avatarUrl?: string; firstName?: string }>>([]);
  const [forwardMsg, setForwardMsg] = useState<ApiMessage | null>(null);
  const [forwardChats, setForwardChats] = useState<ApiChat[]>([]);
  const [forwardLoading, setForwardLoading] = useState(false);
  const [forwardSelected, setForwardSelected] = useState<Set<number>>(new Set());
  const [forwardComment, setForwardComment] = useState("");
  const [forwardSearch, setForwardSearch] = useState("");
  const [galleryVisible, setGalleryVisible] = useState(false);
  const [galleryStartIndex, setGalleryStartIndex] = useState(0);
  const [galleryFallbackUri, setGalleryFallbackUri] = useState<string | null>(null);
  const [forwardSending, setForwardSending] = useState(false);
  const [highlightedMsgId, setHighlightedMsgId] = useState<number | null>(null);
  const highlightedMsgIdRef = useRef<number | null>(null);
  const highlightAnim = useRef(new Animated.Value(0)).current;
  const didScrollToHighlight = useRef(false);
  const [chatUserOnline, setChatUserOnline] = useState<{ isOnline: boolean; lastSeen?: string }>(() => {
    const cached = getCachedChat(chatId);
    if (cached?.type === "direct" && cached.members) {
      const other = cached.members.find((m: any) => m.userId !== user?.id);
      if (other?.user) return { isOnline: other.user.isOnline || false, lastSeen: other.user.lastSeen };
    }
    return { isOnline: false };
  });
  const [typingInfo, setTypingInfo] = useState<{ typingType: string } | null>(null);
  const [hasMore, setHasMore] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const oldestMsgIdRef = useRef<number | null>(null);
  const loadingMoreRef = useRef(false);
  const sendBtnScale = useRef(new Animated.Value(1)).current;
  const avatarPulseScale = useRef(new Animated.Value(1)).current;
  // Lock to prevent double/triple navigation when the user taps the header
  // multiple times during the (laggy) push animation. Cleared on blur.
  const navLockRef = useRef(false);

  const [mediaPreviewAssets, setMediaPreviewAssets] = useState<ImagePicker.ImagePickerAsset[]>([]);
  const [mediaCaption, setMediaCaption] = useState("");
  const [mediaPreviewVisible, setMediaPreviewVisible] = useState(false);
  const [mediaPreviewIndex, setMediaPreviewIndex] = useState(0);
  // Inline media attach (Telegram-style: preview in input bar)
  const [pendingMediaAssets, setPendingMediaAssets] = useState<ImagePicker.ImagePickerAsset[]>([]);
  const [showEmojiPanel, setShowEmojiPanel] = useState(false);
  const kbStyle = useKeyboardMargin();
  const barPadStyle = useKeyboardBarPadding(insets.bottom, 8);
  const [kbVisible, setKbVisible] = useState(false);
  const kbVisibleRef = useRef(false);
  // kbWasVisibleRef stays true for 600ms after keyboard starts hiding,
  // so swipe gestures (which activate after RNGH threshold) still know keyboard was open
  const kbWasVisibleRef = useRef(false);
  const kbHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow", () => {
      if (kbHideTimerRef.current) { clearTimeout(kbHideTimerRef.current); kbHideTimerRef.current = null; }
      setKbVisible(true); kbVisibleRef.current = true; kbWasVisibleRef.current = true; swipeState.setKbVisible(true);
    });
    const hide = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide", () => {
      setKbVisible(false); kbVisibleRef.current = false; swipeState.setKbVisible(false);
      kbHideTimerRef.current = setTimeout(() => { kbWasVisibleRef.current = false; kbHideTimerRef.current = null; }, 600);
    });
    return () => { show.remove(); hide.remove(); if (kbHideTimerRef.current) clearTimeout(kbHideTimerRef.current); };
  }, []);

  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const typingEmitTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isEmittingTypingRef = useRef(false);
  const chatUserIdRef = useRef<number | null>(null);
  const viewedMessageIdsRef = useRef<Set<number>>(new Set());
  const chatTypeRef = useRef<string | undefined>(undefined);
  const viewabilityConfig = useRef({ viewAreaCoveragePercentThreshold: 50 }).current;
  const socketRef2 = useRef<ReturnType<typeof getSocket> | null>(null);
  const messageRefs = useRef<Record<number, any>>({});
  const tempIdRef = useRef(-1);
  const scrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // inverted list: "bottom" is always offset 0 — no scrollToEnd calculation needed
  const scheduleScrollToEnd = useCallback((animated: boolean = false, delay: number = 0) => {
    if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
    if (delay > 0) {
      scrollTimerRef.current = setTimeout(() => {
        listRef.current?.scrollToOffset({ offset: 0, animated });
        scrollTimerRef.current = null;
      }, delay);
    } else {
      listRef.current?.scrollToOffset({ offset: 0, animated });
    }
  }, []);
  const reversedMessages = useMemo(() => {
    const seen = new Set<number>();
    return [...messages].filter(m => { if (seen.has(m.id)) return false; seen.add(m.id); return true; }).reverse();
  }, [messages]);

  useEffect(() => {
    let socketRef: ReturnType<typeof getSocket> | null = null;

    const setup = async () => {
      const token = await getToken();
      if (!token) { InteractionManager.runAfterInteractions(() => loadData(true)); return; }

      const sock = getSocket(token);
      socketRef = sock;

      const joinChat = () => sock.emit("join_chat", chatId);

      const onNewMessage = (msg: ApiMessage) => {
        if (msg.chatId !== chatId) return;
        addCachedMessage(chatId, msg);
        setMessages(prev => {
          if (prev.find(m => m.id === msg.id)) return prev;
          const withoutTemp = prev.filter(m => {
            if (m.id > 0) return true;
            if (m.type === msg.type && m.senderId === msg.senderId) return false;
            return true;
          });
          return [...withoutTemp, msg];
        });
        // inverted: new messages are at y=0 automatically; snap if user drifted slightly
        if (isAtBottomRef.current) {
          listRef.current?.scrollToOffset({ offset: 0, animated: false });
        }
        if (msg.senderId !== userRef.current?.id) {
          sock.emit("mark_delivered", { chatId, messageId: msg.id });
          sock.emit("mark_read", { chatId });
          if (!isMutedRef.current) {
            playNotificationSound().catch(() => {});
          }
        }
        setTypingInfo(null);
      };

      const onMessageDelivered = (data: { messageId: number; chatId: number }) => {
        if (data.chatId !== chatId) return;
        setMessages(prev => prev.map(m =>
          m.id === data.messageId ? { ...m, status: "delivered" } : m
        ));
      };

      const onMessagesRead = (data: { chatId: number; readerId: number }) => {
        if (data.chatId !== chatId) return;
        if (data.readerId === user?.id) return;
        setMessages(prev => prev.map(m =>
          m.senderId === user?.id && m.status !== "read" ? { ...m, status: "read" } : m
        ));
      };

      const onMessageDeleted = (data: { messageId: number; chatId: number }) => {
        if (data.chatId !== chatId) return;
        removeCachedMessage(chatId, data.messageId);
        setMessages(prev => prev.filter(m => m.id !== data.messageId));
      };

      const onMessageUpdated = (msg: ApiMessage) => {
        if (msg.chatId !== chatId) return;
        addCachedMessage(chatId, msg);
        setMessages(prev => prev.map(m => m.id === msg.id ? msg : m));
      };

      const onUserBlocked = (_: { blockerUserId: number }) => {
        setBlockStatus(bs => bs ? { ...bs, theyBlockedMe: true } : { iBlockedThem: false, theyBlockedMe: true });
      };

      const onUserUnblocked = (_: { blockerUserId: number }) => {
        setBlockStatus(bs => bs ? { ...bs, theyBlockedMe: false } : null);
      };

      const onReaction = (data: { messageId: number; chatId: number; reactions: any[] }) => {
        if (data.chatId !== chatId) return;
        startTransition(() => {
          setMessages(prev => prev.map(m => m.id === data.messageId ? { ...m, reactions: data.reactions } : m));
        });
      };

      const onMessageView = (data: { messageId: number; chatId: number; viewCount: number }) => {
        if (data.chatId !== chatId) return;
        startTransition(() => {
          setMessages(prev => prev.map(m => m.id === data.messageId ? { ...m, viewCount: data.viewCount } : m));
        });
      };

      const onMessagePinned = (data: { chatId: number; pinnedMessageId: number | null; message: any }) => {
        if (data.chatId !== chatId) return;
        setPinnedMessage(data.message);
        setChat(prev => prev ? { ...prev, pinnedMessageId: data.pinnedMessageId, pinnedMessage: data.message } : prev);
      };

      const onUserStatus = (data: { userId: number; isOnline: boolean; lastSeen?: string }) => {
        if (chatUserIdRef.current && data.userId === chatUserIdRef.current) {
          setChatUserOnline({ isOnline: data.isOnline, lastSeen: data.lastSeen });
        }
      };

      const onUserTyping = (data: { userId: number; chatId: number; isTyping: boolean; typingType?: string }) => {
        if (data.chatId !== chatId) return;
        if (chatUserIdRef.current && data.userId !== chatUserIdRef.current && !isGroup) return;
        if (data.isTyping) {
          setTypingInfo({ typingType: data.typingType || "message" });
          if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
          typingTimeoutRef.current = setTimeout(() => setTypingInfo(null), 5000);
        } else {
          if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
          setTypingInfo(null);
        }
      };

      socketRef2.current = sock;

      sock.on("connect", joinChat);
      sock.on("new_message", onNewMessage);
      sock.on("message_delivered", onMessageDelivered);
      sock.on("messages_read", onMessagesRead);
      sock.on("message_deleted", onMessageDeleted);
      sock.on("message_updated", onMessageUpdated);
      const onMessageTranscribed = (p: { messageId: number; chatId: number; transcription: string }) => {
        if (p.chatId !== chatId) return;
        setMessages(prev => prev.map(m => m.id === p.messageId ? { ...m, transcription: p.transcription } : m));
      };
      sock.on("message_transcribed", onMessageTranscribed);
      sock.on("user_blocked", onUserBlocked);
      sock.on("user_unblocked", onUserUnblocked);
      sock.on("message_reaction", onReaction);
      sock.on("message_view", onMessageView);
      sock.on("message_pinned", onMessagePinned);
      sock.on("user_status", onUserStatus);
      sock.on("user_typing", onUserTyping);

      if (sock.connected) joinChat();

      socketCleanupRef.current = () => {
        sock.off("connect", joinChat);
        sock.off("new_message", onNewMessage);
        sock.off("message_delivered", onMessageDelivered);
        sock.off("messages_read", onMessagesRead);
        sock.off("message_deleted", onMessageDeleted);
        sock.off("message_updated", onMessageUpdated);
        sock.off("message_transcribed", onMessageTranscribed);
        sock.off("user_blocked", onUserBlocked);
        sock.off("user_unblocked", onUserUnblocked);
        sock.off("message_reaction", onReaction);
        sock.off("message_view", onMessageView);
        sock.off("message_pinned", onMessagePinned);
        sock.off("user_status", onUserStatus);
        sock.off("user_typing", onUserTyping);
        socketRef2.current = null;
      };

      // Start data load immediately — animation runs on UI thread, JS fetch doesn't block it
      loadData();
      api.post(`/chats/${chatId}/messages/read`, {}).catch(() => {});
    };

    setup();

    return () => {
      if (socketRef) {
        socketRef.emit("leave_chat", chatId);
        socketCleanupRef.current?.();
        socketCleanupRef.current = null;
      }
    };
  }, [chatId]);

  useEffect(() => {
    const unsubAdded = onMessageAdded((cId, msg) => {
      if (cId !== chatId) return;
      setMessages(prev => {
        if (prev.find(m => m.id === msg.id)) return prev;
        return [...prev, msg];
      });
    });
    const unsubReplaced = onMessageReplaced((cId, tempId, realMsg) => {
      if (cId !== chatId) return;
      setMessages(prev => {
        const without = prev.filter(m => m.id !== tempId);
        if (without.find(m => m.id === realMsg.id)) return without;
        return [...without, realMsg];
      });
    });
    return () => { unsubAdded(); unsubReplaced(); };
  }, [chatId]);

  const isFocusedRef = useRef(false);

  const showChatList = useCallback((instant = false) => {
    if (!chatVisibleRef.current) {
      chatVisibleRef.current = true;
      if (instant) {
        chatFadeAnim.value = 1;
      } else {
        chatFadeAnim.value = withTiming(1, { duration: 120 });
      }
    }
    if (chatVisibleFallbackRef.current) {
      clearTimeout(chatVisibleFallbackRef.current);
      chatVisibleFallbackRef.current = null;
    }
  }, []);

  // Called by SwipeBack when the entry spring animation completes.
  // On first open this fires after ~280ms; on re-focus swipeReadyRef is already true.
  const onSwipeReady = useCallback(() => {
    swipeReadyRef.current = true;
    const pending = pendingCacheLoadRef.current;
    if (pending) {
      pendingCacheLoadRef.current = null;
      pending();
    }
    // Warm up the profile screen for the chat partner so tapping the header
    // opens it instantly with all data, photos and avatar video already cached.
    // Fire-and-forget; safe to call repeatedly (deduped + cached).
    const partnerId = chatUserIdRef.current;
    if (partnerId) {
      setTimeout(() => { prefetchProfile(partnerId).catch(() => {}); }, 100);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      isFocusedRef.current = true;
      // Release the navigation lock so the user can open the profile again
      // after returning to the chat.
      navLockRef.current = false;

      isAtBottomRef.current = true;
      firstFocusRef.current = false;

      // Build the cache-load task. It runs either:
      //   a) immediately if SwipeBack spring already completed (re-focus, or onReady fired first), OR
      //   b) when onSwipeReady fires (first open — waits for slide-in to finish).
      const loadCacheAndShow = async () => {
        // Ensure AsyncStorage is loaded into memory cache
        const inMemory = getCachedMessages(chatId);
        if (inMemory.length === 0) await loadPersistedMessages([chatId]);
        const cached = getCachedMessages(chatId);

        if (cached.length > 0) {
          // Show only the 30 most recent messages first — fast first paint.
          // Older messages load on-demand via loadOlderMessages when the user
          // scrolls towards the top. Telegram does the same — never hands the
          // list 1000 items at once.
          const initial = cached.length > 30 ? cached.slice(-30) : cached;
          // Seed initialMsgIdsRef from what we're actually rendering so the
          // pop-in animation only fires for genuinely new messages.
          if (initialMsgIdsRef.current.size === 0) {
            const ids = new Set<number>();
            for (let i = 0; i < initial.length; i++) ids.add(initial[i].id);
            initialMsgIdsRef.current = ids;
          }
          setMessages(prev => {
            if (prev.length > 0) return prev; // API already responded
            return initial;
          });
          // Seed pagination cursor so loadOlderMessages can fetch beyond what
          // we've shown from cache.
          if (initial.length > 0 && oldestMsgIdRef.current === null) {
            oldestMsgIdRef.current = initial[0].id;
          }
          hideSkeleton();
        }

        showChatList(); // fade in (120ms)
      };

      if (swipeReadyRef.current) {
        // Re-focus or onReady already fired — run immediately
        loadCacheAndShow();
      } else {
        // First open — wait for SwipeBack spring to finish
        pendingCacheLoadRef.current = loadCacheAndShow;
        // Safety net: if onSwipeReady never fires (e.g. spring callback gets
        // dropped, or platform interrupts the animation), make sure we still
        // load the cache and unblock the API setMessages after a short delay.
        setTimeout(() => {
          if (swipeReadyRef.current) return;
          swipeReadyRef.current = true;
          const pending = pendingCacheLoadRef.current;
          pendingCacheLoadRef.current = null;
          if (pending) pending();
        }, 400);
      }

      setCurrentChatId(chatId);

      // Fetch fresh messages in background — reveals chat if onSwipeReady hasn't yet.
      // The actual setMessages is deferred until after the slide-in animation
      // finishes so the FlashList doesn't re-render mid-transition (the cause
      // of the perceived "jank" when opening heavy chats).
      api.get<ApiMessage[]>(`/chats/${chatId}/messages?limit=30`).then(fresh => {
        setCachedMessages(chatId, fresh);
        const applyFresh = () => {
          if (!isFocusedRef.current) return;
          setMessages(prev => {
            const tempMsgs = prev.filter(m => m.id < 0);
            return [...fresh, ...tempMsgs];
          });
          if (fresh.length > 0) {
            oldestMsgIdRef.current = fresh[0].id;
            setBotStartNeeded(false);
          }
          setHasMore(fresh.length >= 30);
          initialLoadDoneRef.current = true;
          hideSkeleton();
          showChatList();
          const sock = socketRef2.current;
          if (sock?.connected) sock.emit("mark_read", { chatId });
          else api.post(`/chats/${chatId}/messages/read`, {}).catch(() => {});
        };
        if (swipeReadyRef.current) applyFresh();
        else InteractionManager.runAfterInteractions(applyFresh);
      }).catch(() => { hideSkeleton(); showChatList(); }); // show even on error

      // Поллинг только когда сокет недоступен, с интервалом 8 сек
      const pollInterval = setInterval(() => {
        if (!isFocusedRef.current) return;
        const sock = socketRef2.current;
        if (sock?.connected) return; // сокет активен — поллинг не нужен
        api.get<ApiMessage[]>(`/chats/${chatId}/messages?limit=30`).then(fresh => {
          setMessages(prev => {
            const maxPrevId = Math.max(0, ...prev.filter(m => m.id > 0).map(m => m.id));
            const maxFreshId = Math.max(0, ...fresh.map(m => m.id));
            if (maxFreshId <= maxPrevId) return prev;
            setCachedMessages(chatId, fresh);
            const tempMsgs = prev.filter(m => m.id < 0);
            return [...fresh, ...tempMsgs];
          });
        }).catch(() => {});
      }, 8000);

      return () => {
        pendingCacheLoadRef.current = null;
        isFocusedRef.current = false;
        clearInterval(pollInterval);
        setCurrentChatId(null);
        // При выходе помечаем все видимые сообщения прочитанными
        const sock = socketRef2.current;
        if (sock?.connected) {
          sock.emit("mark_read", { chatId });
        } else {
          api.post(`/chats/${chatId}/messages/read`, {}).catch(() => {});
        }
      };
    }, [chatId, setCurrentChatId])
  );

  const applyMessages = (msgsData: ApiMessage[]) => {
    setCachedMessages(chatId, msgsData);
    setMessages(prev => {
      const tempMsgs = prev.filter(m => m.id < 0);
      return tempMsgs.length > 0 ? [...msgsData, ...tempMsgs] : msgsData;
    });
    if (msgsData.length > 0) oldestMsgIdRef.current = msgsData[0].id;
    setHasMore(msgsData.length >= 40);
  };

  const loadData = (fetchMessages = false) => {
    const applyChat = (chatData: ApiChat) => {
      setChat(chatData);
      setCachedChat(chatId, chatData);
      isMutedRef.current = chatData.isMuted || false;
      if (chatData.pinnedMessage) setPinnedMessage(chatData.pinnedMessage);
      if (chatData.type === "channel" && chatData.isPrivate) {
        const me = chatData.members?.find((m: any) => m.userId === userRef.current?.id);
        if (me?.role === "owner" || me?.role === "admin") {
          api.get<{ requests: Array<{ user_id: number; avatar_url?: string; first_name?: string }>; count: number }>(
            `/chats/${chatId}/join-requests`
          ).then(d => {
            setJoinRequestsCount(d.count || 0);
            setJoinRequestorAvatars((d.requests || []).slice(0, 3).map(r => ({ userId: r.user_id, avatarUrl: r.avatar_url, firstName: r.first_name })));
          }).catch(() => {});
        }
      }
      if (chatData.type === "direct") {
        const other = chatData.members?.find((m: any) => m.userId !== user?.id);
        if (other) {
          chatUserIdRef.current = other.userId;
          // Cache the full user object (already formatted server-side) so the
          // profile screen mounts with everything in memory — no /users/{id}
          // round-trip on tap.
          if (other.user) setCachedUser(other.user);
          // If the slide-in already finished by the time chat data resolves,
          // the onSwipeReady prefetch missed this user — kick it off here.
          if (swipeReadyRef.current) {
            setTimeout(() => { prefetchProfile(other.userId).catch(() => {}); }, 50);
          }
          setChatUserOnline({ isOnline: other.user.isOnline || false, lastSeen: other.user.lastSeen });
          api.get<{ iBlockedThem: boolean; theyBlockedMe: boolean }>(
            `/blocks/check/${other.userId}`
          ).then(bs => setBlockStatus(bs)).catch(() => {});
          if (other.user.isBot) {
            api.get<{ webAppUrl?: string; menuButtonText?: string }>(
              `/bots/info/${other.userId}`
            ).then(info => {
              if (info.webAppUrl) {
                setBotMenuApp({ url: info.webAppUrl, text: info.menuButtonText || "Открыть приложение" });
              }
            }).catch(() => {});
          }
          if (other.user.isBot && other.user.username !== "botfather") {
            const cached = getCachedMessages(chatId);
            if (cached.length === 0) {
              setBotStartNeeded(true);
            }
          }
        }
      }
    };

    // Chat info always needed; messages only when useFocusEffect can't handle it (no-token fallback)
    api.get<ApiChat>(`/chats/${chatId}`).then(applyChat).catch(() => {});
    if (fetchMessages) {
      api.get<ApiMessage[]>(`/chats/${chatId}/messages`).then(applyMessages).catch(() => {});
    }
  };

  const getChatName = () => {
    if (chat?.type === "saved") return "Избранное";
    if (chat?.name) return chat.name;
    const other = chat?.members?.find(m => m.userId !== user?.id);
    if (other) {
      const dn = getDisplayName(other.user);
      if (dn) return dn;
    }
    if (name) return name;
    return "Чат";
  };

  const getChatUser = () => {
    if (chat?.type !== "direct") return null;
    const other = chat?.members?.find(m => m.userId !== user?.id);
    return applyContactOverride(other?.user) || null;
  };

  const chatName = getChatName();
  const chatUser = getChatUser();
  const isSavedChat = chat?.type === "saved";
  const isGroup = chat?.type === "group" || chat?.type === "channel";

  const loadOlderMessages = async () => {
    if (loadingMoreRef.current || !hasMore || oldestMsgIdRef.current === null) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    try {
      const older = await api.get<ApiMessage[]>(
        `/chats/${chatId}/messages?before=${oldestMsgIdRef.current}&limit=30`
      );
      if (older.length === 0) {
        setHasMore(false);
        return;
      }
      if (older.length < 30) setHasMore(false);
      oldestMsgIdRef.current = older[0].id;
      setMessages(prev => [...older, ...prev.filter(m => m.id < 0 || m.id >= older[0].id)]);
    } catch {}
    loadingMoreRef.current = false;
    setLoadingMore(false);
  };

  const emitTyping = (typingType: string = "message") => {
    const sock = socketRef2.current;
    if (!sock) return;
    if (!isEmittingTypingRef.current) {
      sock.emit("typing", { chatId, isTyping: true, typingType });
      isEmittingTypingRef.current = true;
    }
    if (typingEmitTimeoutRef.current) clearTimeout(typingEmitTimeoutRef.current);
    typingEmitTimeoutRef.current = setTimeout(() => {
      sock.emit("typing", { chatId, isTyping: false, typingType });
      isEmittingTypingRef.current = false;
    }, 3000);
  };

  const stopEmitTyping = (typingType: string = "message") => {
    const sock = socketRef2.current;
    if (typingEmitTimeoutRef.current) clearTimeout(typingEmitTimeoutRef.current);
    if (isEmittingTypingRef.current && sock) {
      sock.emit("typing", { chatId, isTyping: false, typingType });
      isEmittingTypingRef.current = false;
    }
  };

  const handleUnblock = async () => {
    if (!chatUser) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setBlockLoading(true);
    try {
      await api.delete(`/blocks/${chatUser.id}`);
      setBlockStatus(bs => bs ? { ...bs, iBlockedThem: false } : null);
    } catch {
      Alert.alert("Ошибка", "Не удалось разблокировать");
    } finally {
      setBlockLoading(false);
    }
  };

  const handleRequestUnblock = async () => {
    if (!chatUser || requestSent) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      await api.post(`/chats/${chatId}/messages`, {
        content: "Прошу разблокировать меня",
        type: "text",
      });
      setRequestSent(true);
      Alert.alert("Запрос отправлен", "Ваш запрос отправлен пользователю");
    } catch {
      Alert.alert("Ошибка", "Не удалось отправить запрос");
    }
  };

  const handleJoinChannel = async () => {
    if (joinLoading) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setJoinLoading(true);
    try {
      await api.post(`/chats/${chatId}/join`, {});
      const updated = await api.get<ApiChat>(`/chats/${chatId}`);
      setChat(updated);
      setCachedChat(chatId, updated);
      // Загружаем сообщения канала если их ещё нет
      if (messages.length === 0) {
        const msgs = await api.get<ApiMessage[]>(`/chats/${chatId}/messages`);
        setMessages(msgs);
        setCachedMessages(chatId, msgs);
      }
    } catch {
      Alert.alert("Ошибка", "Не удалось подписаться на канал");
    } finally {
      setJoinLoading(false);
    }
  };

  const handleToggleMute = async () => {
    if (!chat || muteLoading) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setMuteLoading(true);
    try {
      const result = await api.post<{ isMuted: boolean }>(`/chats/${chatId}/mute`, {});
      setChat(prev => prev ? { ...prev, isMuted: result.isMuted } : prev);
      isMutedRef.current = result.isMuted;
    } catch {
      Alert.alert("Ошибка", "Не удалось изменить настройки уведомлений");
    } finally {
      setMuteLoading(false);
    }
  };

  const isSendingRef = useRef(false);

  const sendMessage = useCallback(async (
    content: string,
    type: string = "text",
    mediaUrl?: string,
    mediaBlurhash?: string | null
  ) => {
    // Защита от двойного нажатия — не отправляем пока идёт предыдущая отправка
    if (isSendingRef.current) return;
    isSendingRef.current = true;

    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    playSendSound().catch(() => {});
    Animated.sequence([
      Animated.timing(sendBtnScale, { toValue: 1.22, duration: 90, useNativeDriver: true }),
      Animated.spring(sendBtnScale, { toValue: 1, useNativeDriver: true, bounciness: 14, speed: 20 }),
    ]).start();
    const replyId = replyTo?.id;
    setReplyTo(null);

    const tempId = tempIdRef.current--;
    const tempMsg: ApiMessage = {
      id: tempId,
      chatId,
      senderId: user?.id || 0,
      sender: user ? { id: user.id, firstName: user.firstName, lastName: user.lastName, avatarUrl: user.avatarUrl } : undefined,
      content: content || undefined,
      type,
      mediaUrl,
      mediaBlurhash: mediaBlurhash ?? null,
      isEdited: false,
      isDeleted: false,
      status: "sending",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    setMessages(prev => [...prev, tempMsg]);
    // inverted list: new message appears at top of reversed array = y=0, no scroll needed

    if (type === "text") setSending(true);
    try {
      const msg = await api.post<ApiMessage>(`/chats/${chatId}/messages`, {
        content: content || "",
        type,
        mediaUrl,
        mediaBlurhash: mediaBlurhash ?? null,
        replyToId: replyId,
      });
      addCachedMessage(chatId, msg);
      setMessages(prev => prev.map(m => m.id === tempId ? msg : m));
    } catch (e: any) {
      setMessages(prev => prev.filter(m => m.id !== tempId));
      if (type === "text") setInputText(content);
    } finally {
      if (type === "text") setSending(false);
      isSendingRef.current = false;
    }
  }, [chatId, replyTo, uploading, user]);

  const handleSendText = useCallback(() => {
    const text = inputText.trim();
    if (!text) return;
    setInputText("");
    stopEmitTyping("message");
    sendMessage(text, "text");
    listRef.current?.scrollToOffset({ offset: 0, animated: true });
  }, [inputText, sendMessage, stopEmitTyping]);

  const handleLongPress = useCallback((msg: ApiMessage, pageX = 0, pageY = 0, width = 200, height = 60, startX = 0, startY = 0, snapshotUri?: string) => {
    setContextMsgLayout({ pageX, pageY, width, height });
    setContextSnapshotUri(snapshotUri);
    ctxFingerX.value = startX;
    ctxFingerY.value = startY;
    setContextMsg(msg);
  }, []);

  const handleLongPressRelease = useCallback(() => {
    const committed = menuHandleRef.current?.commitHover();
    if (!committed) {
      // menu stays open for tap interaction
    }
  }, []);

  const closeContextMenu = useCallback(() => setContextMsg(null), []);

  const handleDeleteMessage = useCallback(async (msg: ApiMessage, forAll: boolean) => {
    closeContextMenu();
    // Start delete animation
    setDeletingMsgIds(prev => new Set([...prev, msg.id]));
    try {
      if (forAll) {
        await api.delete(`/chats/${chatId}/messages/${msg.id}`);
      }
    } catch {
      setDeletingMsgIds(prev => { const s = new Set(prev); s.delete(msg.id); return s; });
      Alert.alert("Ошибка", "Не удалось удалить сообщение");
      return;
    }
    // Remove after animation duration
    setTimeout(() => {
      setMessages(prev => prev.filter(m => m.id !== msg.id));
      setDeletingMsgIds(prev => { const s = new Set(prev); s.delete(msg.id); return s; });
    }, 280);
  }, [chatId]);

  const handleEditSave = useCallback(async () => {
    if (!editingMsg) return;
    const newText = inputText.trim();
    if (!newText) return;
    const msgId = editingMsg.id;
    const original = editingMsg.content || "";
    setEditingMsg(null);
    setInputText(draftBeforeEditRef.current);
    draftBeforeEditRef.current = "";
    if (newText === original) return;
    try {
      const updated = await api.put<ApiMessage>(`/chats/${chatId}/messages/${msgId}`, { content: newText });
      setMessages(prev => prev.map(m => m.id === msgId ? updated : m));
    } catch { Alert.alert("Ошибка", "Не удалось изменить сообщение"); }
  }, [editingMsg, inputText, chatId]);

  const handleEditCancel = useCallback(() => {
    setEditingMsg(null);
    setInputText(draftBeforeEditRef.current);
    draftBeforeEditRef.current = "";
  }, []);

  const handleEditStart = useCallback((msg: ApiMessage) => {
    draftBeforeEditRef.current = inputText;
    setEditingMsg(msg);
    setInputText(msg.content || "");
    setTimeout(() => inputRef.current?.focus(), 50);
  }, [inputText]);

  const handleReact = useCallback(async (msg: ApiMessage, emoji: string) => {
    closeContextMenu();
    try {
      const updated = await api.post<{ reactions: any[] }>(`/messages/${msg.id}/react`, { emoji });
      setMessages(prev => prev.map(m => m.id === msg.id ? { ...m, reactions: updated.reactions } : m));
    } catch {}
  }, [closeContextMenu]);

  const handleViewableItemsChanged = useRef(({ viewableItems }: { viewableItems: any[] }) => {
    for (const vi of viewableItems) {
      const msg: ApiMessage | undefined = vi.item;
      if (!msg) continue;

      // Mark channel messages as viewed
      if (chatTypeRef.current === "channel") {
        const msgId = msg.id;
        if (!msgId || msgId < 0) continue;
        if (viewedMessageIdsRef.current.has(msgId)) continue;
        viewedMessageIdsRef.current.add(msgId);
        api.post(`/messages/${msgId}/view`, {}).catch(() => {});
      }
    }
  }).current;

  const handlePin = useCallback(async (msg: ApiMessage) => {
    closeContextMenu();
    try {
      await api.post(`/chats/${chatId}/messages/${msg.id}/pin`, {});
    } catch { Alert.alert("Ошибка", "Не удалось закрепить сообщение"); }
  }, [chatId, closeContextMenu]);

  const openForward = useCallback(async (msg: ApiMessage) => {
    closeContextMenu();
    setForwardMsg(msg);
    setForwardSelected(new Set());
    setForwardComment("");
    setForwardSearch("");
    setForwardLoading(true);
    try {
      const chats = await api.get<ApiChat[]>("/chats");
      setForwardChats(chats.filter(c => c.id !== chatId));
    } catch {}
    setForwardLoading(false);
  }, [chatId, closeContextMenu]);

  const [forwardedToast, setForwardedToast] = useState(false);
  const forwardToastAnim = useRef(new Animated.Value(0)).current;

  const showForwardToast = useCallback(() => {
    setForwardedToast(true);
    Animated.sequence([
      Animated.spring(forwardToastAnim, { toValue: 1, useNativeDriver: true, speed: 20, bounciness: 10 }),
      Animated.delay(1200),
      Animated.timing(forwardToastAnim, { toValue: 0, duration: 250, useNativeDriver: true }),
    ]).start(() => setForwardedToast(false));
  }, [forwardToastAnim]);

  const handleForward = useCallback(async (targetChatId?: number) => {
    if (!forwardMsg) return;
    const msg = forwardMsg;
    const targets = targetChatId ? [targetChatId] : Array.from(forwardSelected);
    if (targets.length === 0) return;
    setForwardSending(true);
    try {
      await Promise.all(targets.map(tid =>
        api.post(`/chats/${msg.chatId}/messages/${msg.id}/forward`, {
          targetChatId: tid,
          comment: forwardComment.trim() || undefined,
        })
      ));
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setForwardMsg(null);
      showForwardToast();
    } catch { Alert.alert("Ошибка", "Не удалось переслать сообщение"); }
    setForwardSending(false);
  }, [forwardMsg, forwardSelected, forwardComment, showForwardToast]);

  // Use a ref so scrollToMessage never changes identity — removing it from
  // renderChatItem's deps chain prevents ALL cells from re-rendering every
  // time a new message arrives (messages state change → scrollToMessage change).
  const messagesRef = useRef(messages);
  messagesRef.current = messages;

  const scrollToMessage = useCallback((msgId: number) => {
    const msgs = messagesRef.current;
    const idx = msgs.findIndex(m => m.id === msgId);
    if (idx === -1) return;
    const invertedIdx = msgs.length - 1 - idx;
    listRef.current?.scrollToIndex({ index: invertedIdx, animated: true, viewPosition: 0.5 });
    // Highlight the target message after scroll settles
    setTimeout(() => {
      highlightedMsgIdRef.current = msgId;
      setHighlightedMsgId(msgId);
      highlightAnim.setValue(0);
      Animated.sequence([
        Animated.timing(highlightAnim, { toValue: 1, duration: 300, useNativeDriver: false }),
        Animated.delay(700),
        Animated.timing(highlightAnim, { toValue: 0, duration: 500, useNativeDriver: false }),
      ]).start(() => { highlightedMsgIdRef.current = null; setHighlightedMsgId(null); });
    }, 350);
  }, [highlightAnim]);

  useEffect(() => {
    if (!highlightMsgId || didScrollToHighlight.current || messages.length === 0) return;
    const targetId = parseInt(highlightMsgId);
    const idx = messages.findIndex(m => m.id === targetId);
    if (idx === -1) return;
    didScrollToHighlight.current = true;
    const invertedIdx = messages.length - 1 - idx;
    setTimeout(() => {
      listRef.current?.scrollToIndex({ index: invertedIdx, animated: true, viewPosition: 0.5 });
      highlightedMsgIdRef.current = targetId;
      setHighlightedMsgId(targetId);
      highlightAnim.setValue(0);
      Animated.sequence([
        Animated.timing(highlightAnim, { toValue: 1, duration: 300, useNativeDriver: false }),
        Animated.delay(800),
        Animated.timing(highlightAnim, { toValue: 0, duration: 500, useNativeDriver: false }),
      ]).start(() => { highlightedMsgIdRef.current = null; setHighlightedMsgId(null); });
    }, 400);
  }, [messages, highlightMsgId, highlightAnim]);

  const formatLastSeen = (lastSeen?: string) => {
    if (!lastSeen) return "давно в сети";
    return utilFormatLastSeen(lastSeen);
  };

  const requestPermission = async (type: "camera" | "media"): Promise<boolean> => {
    if (type === "camera") {
      const { status } = await ImagePicker.requestCameraPermissionsAsync();
      return status === "granted";
    } else {
      const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
      return status === "granted";
    }
  };

  const pickerOpeningRef = useRef(false);
  const pickAndSendGallery = async () => {
    if (pickerOpeningRef.current) return;
    pickerOpeningRef.current = true;
    try {
      // Dismiss the keyboard first — on iOS the system picker can fail to
      // present (or appear "stuck" until a 2nd tap) when the keyboard is up.
      Keyboard.dismiss();
      await new Promise(r => setTimeout(r, 120));

      const ok = await requestPermission("media");
      if (!ok) { Alert.alert("Нет доступа к галерее"); return; }

      let result: ImagePicker.ImagePickerResult;
      try {
        result = await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ["images", "videos"] as any,
          quality: 0.85,
          allowsMultipleSelection: true,
          selectionLimit: 10,
        });
      } catch {
        result = await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ["images", "videos"] as any,
          quality: 0.85,
          allowsMultipleSelection: false,
        });
      }
      if (result.canceled || !result.assets?.length) return;
      setMediaPreviewAssets(result.assets);
      setMediaCaption("");
      setMediaPreviewIndex(0);
      setMediaPreviewVisible(true);
    } finally {
      pickerOpeningRef.current = false;
    }
  };

  // Optimistic media send: show message immediately with local URI, upload in bg
  const sendMediaInstant = async () => {
    if (!pendingMediaAssets.length) return;
    const assets = [...pendingMediaAssets];
    const caption = inputText.trim();
    const replyId = replyTo?.id;

    setPendingMediaAssets([]);
    setInputText("");
    setReplyTo(null);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    playSendSound().catch(() => {});

    // Group multiple items (images + videos) into one album message
    if (assets.length > 1) {
      const tempId = tempIdRef.current--;
      const tempMsg: ApiMessage = {
        id: tempId, chatId, senderId: user?.id || 0,
        sender: user ? { id: user.id, firstName: user.firstName, lastName: user.lastName, avatarUrl: user.avatarUrl } : undefined,
        content: caption || undefined,
        type: "album",
        mediaUrl: JSON.stringify(assets.map(a => a.uri)),
        isEdited: false, isDeleted: false, status: "sending",
        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      };
      setMessages(prev => [...prev, tempMsg]);
      try {
        const uploads = await Promise.all(assets.map(async (asset) => {
          const isVid = asset.type === "video";
          const isGif = asset.uri.endsWith(".gif");
          const mime = isVid ? "video/mp4" : (isGif ? "image/gif" : "image/jpeg");
          const ext = isVid ? "mp4" : (isGif ? "gif" : "jpg");
          const uploadUri = (!isVid && !isGif) ? await compressImage(asset.uri) : asset.uri;
          const { objectPath } = await uploadFile(uploadUri, mime, `media_${Date.now()}_${Math.random().toString(36).slice(2)}.${ext}`);
          return objectPath;
        }));
        const msg = await api.post<ApiMessage>(`/chats/${chatId}/messages`, {
          content: caption || "", type: "album", mediaUrl: JSON.stringify(uploads), replyToId: replyId,
        });
        addCachedMessage(chatId, msg);
        setMessages(prev => prev.map(m => m.id === tempId ? msg : m));
      } catch {
        setMessages(prev => prev.filter(m => m.id !== tempId));
      }
      return;
    }

    // Single item
    for (let i = 0; i < assets.length; i++) {
      const asset = assets[i];
      const isVideo = asset.type === "video";
      const msgCaption = i === assets.length - 1 ? caption : "";
      const tempId = tempIdRef.current--;
      const tempMsg: ApiMessage = {
        id: tempId, chatId, senderId: user?.id || 0,
        sender: user ? { id: user.id, firstName: user.firstName, lastName: user.lastName, avatarUrl: user.avatarUrl } : undefined,
        content: msgCaption || undefined,
        type: isVideo ? "video" : "image",
        mediaUrl: asset.uri,  // local URI for instant display
        isEdited: false, isDeleted: false, status: "sending",
        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      };
      setMessages(prev => [...prev, tempMsg]);
      // inverted: new message at y=0, no scroll needed
      try {
        const isGif3 = asset.uri.endsWith(".gif");
        const mime = isVideo ? "video/mp4" : (isGif3 ? "image/gif" : "image/jpeg");
        const ext = isVideo ? "mp4" : (isGif3 ? "gif" : "jpg");
        const uploadUri = (!isVideo && !isGif3) ? await compressImage(asset.uri) : asset.uri;
        const { objectPath, blurhash } = await uploadFile(uploadUri, mime, `media_${Date.now()}.${ext}`);
        const msg = await api.post<ApiMessage>(`/chats/${chatId}/messages`, {
          content: msgCaption || "", type: isVideo ? "video" : "image",
          mediaUrl: objectPath, mediaBlurhash: blurhash, replyToId: i === 0 ? replyId : undefined,
        });
        addCachedMessage(chatId, msg);
        setMessages(prev => prev.map(m => m.id === tempId ? msg : m));
      } catch {
        setMessages(prev => prev.filter(m => m.id !== tempId));
      }
    }
  };

  const confirmAndSendMedia = async (passedAssets?: ImagePicker.ImagePickerAsset[], hdMode?: boolean) => {
    const assets = passedAssets?.length ? passedAssets : [...mediaPreviewAssets];
    if (!assets.length) return;
    const caption = mediaCaption.trim();
    const replyId = replyTo?.id;
    const compressQ = hdMode ? 0.97 : 0.82;

    setMediaPreviewVisible(false);
    setMediaCaption("");
    setMediaPreviewAssets([]);
    setReplyTo(null);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    playSendSound().catch(() => {});

    // Group multiple items (images + videos) into one album
    if (assets.length > 1) {
      const tempId = tempIdRef.current--;
      const tempMsg: ApiMessage = {
        id: tempId, chatId, senderId: user?.id || 0,
        sender: user ? { id: user.id, firstName: user.firstName, lastName: user.lastName, avatarUrl: user.avatarUrl } : undefined,
        content: caption || undefined, type: "album",
        mediaUrl: JSON.stringify(assets.map(a => a.uri)),
        isEdited: false, isDeleted: false, status: "sending",
        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      };
      setMessages(prev => [...prev, tempMsg]);
      try {
        const paths = await Promise.all(assets.map(async (asset) => {
          const isVid2 = asset.type === "video";
          const isGif5 = asset.uri.endsWith(".gif");
          const mime = isVid2 ? "video/mp4" : (isGif5 ? "image/gif" : "image/jpeg");
          const ext = isVid2 ? "mp4" : (isGif5 ? "gif" : "jpg");
          const uploadUri3 = (!isVid2 && !isGif5) ? await compressImage(asset.uri) : asset.uri;
          const trimExtra: Record<string, number> = {};
          const ts = (asset as any)._trimStart;
          const te = (asset as any)._trimEnd;
          if (isVid2 && typeof ts === "number" && typeof te === "number" && te > ts) {
            trimExtra.startTime = ts;
            trimExtra.endTime = te;
          }
          const { objectPath } = await uploadFile(uploadUri3, mime, `media_${Date.now()}.${ext}`, undefined, trimExtra);
          return objectPath;
        }));
        const msg = await api.post<ApiMessage>(`/chats/${chatId}/messages`, {
          content: caption || "", type: "album", mediaUrl: JSON.stringify(paths), replyToId: replyId,
        });
        addCachedMessage(chatId, msg);
        setMessages(prev => prev.map(m => m.id === tempId ? msg : m));
      } catch {
        setMessages(prev => prev.filter(m => m.id !== tempId));
      }
      return;
    }

    // Single item
    for (let i = 0; i < assets.length; i++) {
      const asset = assets[i];
      const isVideo = asset.type === "video";
      const msgCaption = i === assets.length - 1 ? caption : "";
      const tempId = tempIdRef.current--;
      const tempMsg: ApiMessage = {
        id: tempId, chatId, senderId: user?.id || 0,
        sender: user ? { id: user.id, firstName: user.firstName, lastName: user.lastName, avatarUrl: user.avatarUrl } : undefined,
        content: msgCaption || undefined, type: isVideo ? "video" : "image",
        mediaUrl: asset.uri,
        isEdited: false, isDeleted: false, status: "sending",
        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      };
      setMessages(prev => [...prev, tempMsg]);
      // inverted: new message at y=0, no scroll needed
      try {
        const isGif4 = asset.uri.endsWith(".gif");
        const mime = isVideo ? "video/mp4" : (isGif4 ? "image/gif" : "image/jpeg");
        const ext = isVideo ? "mp4" : (isGif4 ? "gif" : "jpg");
        const uploadUri2 = (!isVideo && !isGif4) ? await compressImage(asset.uri) : asset.uri;
        const trimExtra2: Record<string, number> = {};
        const ts2 = (asset as any)._trimStart;
        const te2 = (asset as any)._trimEnd;
        if (isVideo && typeof ts2 === "number" && typeof te2 === "number" && te2 > ts2) {
          trimExtra2.startTime = ts2;
          trimExtra2.endTime = te2;
        }
        const { objectPath, blurhash } = await uploadFile(uploadUri2, mime, `media_${Date.now()}.${ext}`, undefined, trimExtra2);
        const msg = await api.post<ApiMessage>(`/chats/${chatId}/messages`, {
          content: msgCaption || "", type: isVideo ? "video" : "image",
          mediaUrl: objectPath, mediaBlurhash: blurhash, replyToId: i === 0 ? replyId : undefined,
        });
        addCachedMessage(chatId, msg);
        setMessages(prev => prev.map(m => m.id === tempId ? msg : m));
      } catch {
        setMessages(prev => prev.filter(m => m.id !== tempId));
      }
    }
  };

  const pickAndSendMedia = async (type: "camera" | "videocircle") => {
    setUploading(true);
    try {
      let result: ImagePicker.ImagePickerResult;
      if (type === "videocircle") {
        const ok = await requestPermission("camera");
        if (!ok) { Alert.alert("Нет доступа к камере"); setUploading(false); return; }
        result = await ImagePicker.launchCameraAsync({
          mediaTypes: ["videos"] as any,
          quality: 0.7,
        });
      } else {
        const ok = await requestPermission("camera");
        if (!ok) { Alert.alert("Нет доступа к камере"); setUploading(false); return; }
        result = await ImagePicker.launchCameraAsync({
          mediaTypes: ["images"] as any,
          quality: 0.85,
          allowsEditing: false,
        });
      }

      if (result.canceled || !result.assets?.[0]) { setUploading(false); return; }

      const asset = result.assets[0];
      const isVideo = asset.type === "video" || type === "videocircle";

      if (type === "camera" && !isVideo) {
        setUploading(false);
        setMediaPreviewAssets([asset]);
        setMediaCaption("");
        setMediaPreviewIndex(0);
        setMediaPreviewVisible(true);
        return;
      }

      const mime = isVideo ? "video/mp4" : "image/jpeg";
      const ext = isVideo ? "mp4" : "jpg";
      const fileName = `media_${Date.now()}.${ext}`;

      const uploaded = await uploadFile(asset.uri, mime, fileName);
      const msgType = type === "videocircle" ? "video_note" : isVideo ? "video" : "image";
      setUploading(false);
      await sendMessage("", msgType, uploaded.objectPath, uploaded.blurhash);
    } catch (e: any) {
      Alert.alert("Ошибка", e.message || "Не удалось отправить медиа");
      setUploading(false);
    }
  };

  const pickAndSendFile = async () => {
    setUploading(true);
    try {
      const result = await DocumentPicker.getDocumentAsync({
        
        multiple: false,
      });

      if (result.canceled || !result.assets?.[0]) { setUploading(false); return; }

      const asset = result.assets[0];
      const uploaded = await uploadFile(
        asset.uri,
        asset.mimeType || "application/octet-stream",
        asset.name
      );
      setUploading(false);
      await sendMessage(asset.name, "document", uploaded.objectPath);
    } catch (e: any) {
      Alert.alert("Ошибка", e.message || "Не удалось отправить файл");
      setUploading(false);
    }
  };

  // Begins polling the recorder's metering and pushing normalized levels
  // (0..1) into the rolling liveWaveLevelsRef buffer. The MicWaveformLive
  // component reads from that ref via a tick state to redraw bars.
  const startMeteringLoop = () => {
    if (liveWaveIntervalRef.current) clearInterval(liveWaveIntervalRef.current);
    liveWaveLevelsRef.current = Array(VOICE_WAVE_BARS).fill(0.05);
    liveWaveIntervalRef.current = setInterval(() => {
      try {
        const rec: any = audioRecorderRef.current;
        // expo-audio: getStatus() may be sync or return a promise; handle both.
        const s = rec?.getStatus?.();
        const apply = (status: any) => {
          const m = typeof status?.metering === "number" ? status.metering : -160;
          // -60..0 dB → 0..1, clamped. Values above -60 dB are normal speech.
          const v = Math.max(0, Math.min(1, (m + 60) / 60));
          const buf = liveWaveLevelsRef.current.slice(1);
          buf.push(v);
          liveWaveLevelsRef.current = buf;
        };
        if (s && typeof s.then === "function") s.then(apply).catch(() => {});
        else apply(s);
      } catch {}
    }, 70);
  };
  const stopMeteringLoop = () => {
    if (liveWaveIntervalRef.current) {
      clearInterval(liveWaveIntervalRef.current);
      liveWaveIntervalRef.current = null;
    }
  };
  const snapshotWaveform = (): number[] => {
    // Return a downsampled snapshot for the static preview (fewer bars looks
    // cleaner). If we have less than half the buffer filled, pad on the left.
    const src = liveWaveLevelsRef.current.slice();
    return src;
  };

  const startRecording = async () => {
    try { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => {}); } catch {}
    try {
      // Permissions
      let perm = await getRecordingPermissionsAsync();
      if (!perm.granted) {
        perm = await requestRecordingPermissionsAsync();
        if (!perm.granted) { Alert.alert("Нет доступа к микрофону"); return; }
      }

      // Stop any currently-playing voice/audio message — leftover loaded Sound
      // objects keep the audio session in playback mode and block recording.
      try {
        const stopFn = (audioManager as any).getCurrentStopFn?.();
        if (stopFn) await stopFn();
      } catch {}

      // Switch iOS audio session to recording mode. expo-audio uses different
      // option keys than expo-av (allowsRecording / playsInSilentMode).
      try {
        await setAudioModeAsyncNew({
          allowsRecording: true,
          playsInSilentMode: true,
          interruptionMode: "doNotMix",
          shouldPlayInBackground: false,
        } as any);
      } catch {}

      const rec = audioRecorderRef.current;
      // If a previous recording was left running for any reason, stop it cleanly.
      try { if (rec.isRecording) await rec.stop(); } catch {}

      // expo-audio occasionally invalidates the native SharedObject backing
      // the recorder (after backgrounding, audio interruptions, calls, etc).
      // First call throws "Unable to find the native shared object…" — we
      // recover by re-applying the audio mode and retrying once.
      const tryPrepareAndRecord = async () => {
        await rec.prepareToRecordAsync();
        rec.record();
      };
      try {
        await tryPrepareAndRecord();
      } catch (err: any) {
        const msg = String(err?.message || err);
        if (msg.includes("SharedObject") || msg.includes("native shared object")) {
          console.warn("[startRecording] SharedObject lost — resetting audio session and retrying");
          try {
            await setAudioModeAsyncNew({
              allowsRecording: true,
              playsInSilentMode: true,
              interruptionMode: "doNotMix",
              shouldPlayInBackground: false,
            } as any);
          } catch {}
          await new Promise(r => setTimeout(r, 200));
          await tryPrepareAndRecord();
        } else {
          throw err;
        }
      }

      setIsRecording(true);
      setRecordingDuration(0);
      emitTyping("audio");

      recordingTimer.current = setInterval(() => {
        setRecordingDuration(d => d + 1);
      }, 1000);

      Animated.loop(
        Animated.sequence([
          Animated.timing(recordAnim, { toValue: 1.3, duration: 600, useNativeDriver: true }),
          Animated.timing(recordAnim, { toValue: 1, duration: 600, useNativeDriver: true }),
        ])
      ).start();

      startMeteringLoop();

    } catch (e: any) {
      console.warn("[startRecording] failed", e?.message || e);
      Alert.alert("Ошибка", `Не удалось начать запись: ${e?.message || "неизвестная ошибка"}`);
    }
  };

  // Internal: actually upload+POST the recorded audio. Used by both locked
  // direct-send and the preview screen's Send button.
  const sendVoiceByUri = async (uri: string, capturedDuration: number, replyId?: number) => {
    const tempId = tempIdRef.current--;
    const contentLabel = `Голосовое ${formatDuration(Math.max(capturedDuration, 1))}`;
    const tempMsg: ApiMessage = {
      id: tempId,
      chatId,
      senderId: user?.id || 0,
      sender: user ? { id: user.id, firstName: user.firstName, lastName: user.lastName, avatarUrl: user.avatarUrl } : undefined,
      content: contentLabel,
      type: "audio",
      mediaUrl: uri,
      mediaBlurhash: null,
      isEdited: false,
      isDeleted: false,
      status: "sending",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    } as ApiMessage;
    setMessages(prev => [...prev, tempMsg]);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    playSendSound().catch(() => {});
    try {
      const uploaded = await uploadAudio(uri);
      const msg = await api.post<ApiMessage>(`/chats/${chatId}/messages`, {
        content: contentLabel,
        type: "audio",
        mediaUrl: uploaded.objectPath,
        mediaBlurhash: null,
        replyToId: replyId,
      });
      addCachedMessage(chatId, msg);
      setMessages(prev => prev.map(m => m.id === tempId ? msg : m));
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (e: any) {
      setMessages(prev => prev.filter(m => m.id !== tempId));
      Alert.alert("Ошибка", "Не удалось отправить голосовое");
    }
  };

  // Stops the recorder and returns the captured uri + duration + waveform
  // snapshot. Tears down all recording-loop side effects.
  const finalizeRecordingCapture = async (): Promise<{ uri: string; duration: number; levels: number[] } | null> => {
    const rec = audioRecorderRef.current;
    if (recordingTimer.current) clearInterval(recordingTimer.current);
    recordAnim.stopAnimation();
    recordAnim.setValue(1);
    stopMeteringLoop();
    const capturedDuration = recordingDuration;
    const levels = snapshotWaveform();
    setIsRecording(false);
    setRecordingLocked(false);
    setRecordingDuration(0);
    stopEmitTyping("audio");
    // Make absolutely sure the gesture-driven shared values can't leave the
    // mic button in a scaled / translated state if the JS path runs before
    // onFinalize for any reason.
    recHoldActive.value = 0;
    recLockedSV.value = 0;
    recPanX.value = withTiming(0, { duration: 120 });
    recPanY.value = withTiming(0, { duration: 120 });
    recordHoldTriggeredRef.current = false;
    let uri: string | null = null;
    try {
      await rec.stop();
      uri = rec.uri;
    } catch {}
    if (!uri) return null;
    return { uri, duration: capturedDuration, levels };
  };

  // Locked-mode direct send: skips the preview screen since the user is
  // already explicitly tapping the send arrow.
  const stopRecordingAndSend = async () => {
    if (!isRecording && !voicePreview) return;
    if (voicePreview) {
      const { uri, duration } = voicePreview;
      const replyId = voicePreviewReplyRef.current;
      voicePreviewReplyRef.current = undefined;
      setVoicePreview(null);
      await sendVoiceByUri(uri, duration, replyId);
      return;
    }
    const captured = await finalizeRecordingCapture();
    if (!captured) return;
    const replyId = replyTo?.id;
    setReplyTo(null);
    await sendVoiceByUri(captured.uri, captured.duration, replyId);
  };

  // Non-locked release path: stop recording and enter the Send/Trash preview.
  const stopRecordingAndPreview = async () => {
    if (!isRecording) return;
    const captured = await finalizeRecordingCapture();
    if (!captured) return;
    voicePreviewReplyRef.current = replyTo?.id;
    // Clear the in-input reply pill while the user reviews the preview — the
    // reply target is snapshotted in the ref above and re-applied on Send.
    setReplyTo(null);
    setVoicePreview(captured);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  };

  const cancelRecording = async () => {
    const rec = audioRecorderRef.current;
    if (recordingTimer.current) clearInterval(recordingTimer.current);
    recordAnim.stopAnimation();
    recordAnim.setValue(1);
    stopMeteringLoop();
    setIsRecording(false);
    setRecordingLocked(false);
    setRecordingDuration(0);
    stopEmitTyping("audio");
    setVoicePreview(null);
    voicePreviewReplyRef.current = undefined;
    recHoldActive.value = 0;
    recLockedSV.value = 0;
    recPanX.value = withTiming(0, { duration: 120 });
    recPanY.value = withTiming(0, { duration: 120 });
    recordHoldTriggeredRef.current = false;
    try {
      if (rec.isRecording) await rec.stop();
    } catch {}
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
  };

  const discardVoicePreview = () => {
    voicePreviewReplyRef.current = undefined;
    setVoicePreview(null);
    recHoldActive.value = 0;
    recLockedSV.value = 0;
    recPanX.value = 0;
    recPanY.value = 0;
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
  };

  const toggleCircleMode = useCallback(() => {
    Haptics.selectionAsync();
    setCircleMode(prev => {
      Animated.spring(circleModeAnim, {
        toValue: prev ? 0 : 1,
        useNativeDriver: true,
        speed: 25,
      }).start();
      return !prev;
    });
  }, []);

  const CIRCLE_LOCK_THRESHOLD = -85;
  const CIRCLE_CANCEL_THRESHOLD = -110;
  const CIRCLE_LONG_PRESS_MS = 250;
  const circleGesture = useMemo(() => {
    const beginRecording = () => {
      circleHoldTriggeredRef.current = true;
      circleEndedRef.current = false;
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      setCircleRecorderVisible(true);
    };

    const lockRecording = () => {
      if (!circleHoldTriggeredRef.current || !circleRecorderRef.current) return;
      lockTriggeredJSRef.current = true;
      circleRecorderRef.current?.lock();
    };

    const cancelRecording = () => {
      if (!circleHoldTriggeredRef.current) return;
      // Already ended/sent — do NOT cancel a video that's about to fly out.
      if (circleEndedRef.current) return;
      try { Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {}); } catch {}
      circleRecorderRef.current?.cancel();
    };

    const endRecording = () => {
      if (!circleHoldTriggeredRef.current) return;
      if (lockTriggeredJSRef.current) return;
      // Mark as ended BEFORE calling stopAndSend so any onFinalize(success=false)
      // arriving after onEnd cannot cancel the in-flight send.
      circleEndedRef.current = true;
      circleRecorderRef.current?.stopAndSend();
      // NOTE: do NOT call setCircleRecorderVisible(false) here — it would unmount
      // CameraView before recordAsync() resolves, killing the promise. Instead,
      // onDone (→ handleCircleRecorderDone) closes the overlay after the video is ready.
    };

    // Telegram-style: after lock, tapping the cam button sends the locked recording.
    const sendLockedRecording = () => {
      if (!lockTriggeredJSRef.current) return;
      if (circleEndedRef.current) return;
      circleEndedRef.current = true;
      circleRecorderRef.current?.stopAndSend();
    };

    const handleGestureFail = () => {
      // Skip if user already locked (handled separately) OR already ended/sent.
      if (lockTriggeredJSRef.current || circleEndedRef.current) return;
      if (circleHoldTriggeredRef.current) cancelRecording();
    };

    // Quick tap behaves differently depending on state:
    //  • locked recording → send the recording (Telegram-style "tap to send")
    //  • otherwise        → switch back to voice mode
    const tap = Gesture.Tap()
      .maxDuration(CIRCLE_LONG_PRESS_MS)
      .onEnd((_e, success) => {
        "worklet";
        if (!success) return;
        if (circleLockedSV.value === 1) {
          runOnJS(sendLockedRecording)();
        } else {
          runOnJS(toggleCircleMode)();
        }
      });

    // Long press → drag: only activates AFTER the user holds CIRCLE_LONG_PRESS_MS.
    const pan = Gesture.Pan()
      .activateAfterLongPress(CIRCLE_LONG_PRESS_MS)
      .onStart(() => {
        "worklet";
        lockTriggeredSV.value = false;
        circleHoldActive.value = 1;
        circleLockedSV.value = 0;
        circlePanX.value = 0;
        circlePanY.value = 0;
        runOnJS(beginRecording)();
      })
      .onUpdate((e) => {
        "worklet";
        if (circleLockedSV.value === 1) return;
        const tx = Math.min(0, e.translationX);
        const ty = Math.min(0, e.translationY);
        circlePanX.value = tx;
        circlePanY.value = ty;
        if (tx < CIRCLE_CANCEL_THRESHOLD) {
          circleHoldActive.value = 0;
          circlePanX.value = withTiming(0);
          circlePanY.value = withTiming(0);
          runOnJS(cancelRecording)();
          return;
        }
        if (ty < CIRCLE_LOCK_THRESHOLD && circleLockedSV.value === 0) {
          circleLockedSV.value = 1;
          lockTriggeredSV.value = true;
          circlePanX.value = withTiming(0);
          circlePanY.value = withTiming(0);
          runOnJS(lockRecording)();
        }
      })
      .onEnd((e) => {
        "worklet";
        // Once locked, finger release MUST NOT cancel — user is hands-free now
        // and any further finger movement is irrelevant to send/cancel intent.
        if (circleLockedSV.value === 1) return;
        const tx = Math.min(0, e.translationX);
        if (tx < CIRCLE_CANCEL_THRESHOLD) {
          runOnJS(cancelRecording)();
          return;
        }
        runOnJS(endRecording)();
      })
      .onFinalize((_e, success) => {
        "worklet";
        circleHoldActive.value = 0;
        circlePanX.value = withTiming(0);
        circlePanY.value = withTiming(0);
        if (!success) runOnJS(handleGestureFail)();
      });

    return Gesture.Race(tap, pan);
  }, [toggleCircleMode, lockTriggeredSV, circleHoldActive, circleLockedSV, circlePanX, circlePanY]);

  // Animated styles for hold-to-record cam button (Telegram-style).
  // Scale lives in a derived value so withTiming is only re-created when
  // the holding flag actually flips — calling withTiming inside
  // useAnimatedStyle on every shared-value tick causes the animation to
  // restart each frame and produces a visible "grow back" artifact when the
  // pan resets to (0,0) after release.
  const circleMicScale = useDerivedValue(() => {
    const holding = circleHoldActive.value === 1 && circleLockedSV.value === 0;
    return withTiming(holding ? 1.6 : 1, {
      duration: holding ? 180 : 200,
      easing: Easing.out(Easing.cubic),
    });
  });
  const circleMicAnimStyle = useAnimatedStyle(() => {
    return {
      transform: [
        { translateX: circlePanX.value },
        { translateY: circlePanY.value },
        { scale: circleMicScale.value },
      ],
    };
  });
  const circleSlideHintStyle = useAnimatedStyle(() => {
    const opacity = circleHoldActive.value === 1 && circleLockedSV.value === 0
      ? withTiming(1) : withTiming(0);
    const translateX = circlePanX.value * 0.5;
    return { opacity, transform: [{ translateX }] };
  });
  const circleLockPillStyle = useAnimatedStyle(() => {
    const visible = circleHoldActive.value === 1 && circleLockedSV.value === 0;
    const lockProgress = Math.min(1, Math.max(0, -circlePanY.value / 85));
    const translateY = circlePanY.value * 0.5;
    return {
      opacity: visible ? withTiming(1) : withTiming(0),
      transform: [
        { translateY },
        { scale: visible ? withTiming(1 + lockProgress * 0.15) : withTiming(0.6) },
      ],
    };
  });
  const circleLockChevronStyle = useAnimatedStyle(() => {
    const lockProgress = Math.min(1, Math.max(0, -circlePanY.value / 85));
    return { opacity: 1 - lockProgress };
  });

  // ─── Telegram-style voice gesture: instant Tap + hold-to-record Pan ────────
  const VOICE_LOCK_THRESHOLD = -85;   // pixels up to lock recording
  const VOICE_CANCEL_THRESHOLD = -110; // pixels left to cancel recording
  // Pan only activates after this long press — until then a quick release
  // is treated as a Tap and toggles voice/circle mode INSTANTLY (no animation,
  // no recording).
  const VOICE_LONG_PRESS_MS = 90;
  // The gesture object below is built once via useMemo. Without an indirection,
  // its handlers would close over stale versions of startRecording / cancel /
  // preview that read state from the first render. We update this ref every
  // render so the gesture always invokes the latest functions, and those
  // functions in turn read the latest state from their own closures.
  const recCallbacksRef = useRef({
    startRecording, cancelRecording, stopRecordingAndPreview, stopRecordingAndSend,
  });
  recCallbacksRef.current = {
    startRecording, cancelRecording, stopRecordingAndPreview, stopRecordingAndSend,
  };
  const voiceHoldGesture = useMemo(() => {
    const startRec = () => {
      recordHoldTriggeredRef.current = true;
      recCallbacksRef.current.startRecording();
    };
    const lockRec = () => {
      if (!recordHoldTriggeredRef.current || recordingLockedJSRef.current) return;
      recordingLockedJSRef.current = true;
      setRecordingLocked(true);
      try { Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {}); } catch {}
    };
    const endHold = (tx: number) => {
      if (!recordHoldTriggeredRef.current) return;
      if (recordingLockedJSRef.current) return; // wait for explicit send/cancel tap
      if (tx < VOICE_CANCEL_THRESHOLD) {
        recCallbacksRef.current.cancelRecording();
      } else {
        // Telegram-style: never auto-send on release. Stop the recording and
        // show the Send / Trash preview bar with a static waveform so the
        // user can review before sending.
        recCallbacksRef.current.stopRecordingAndPreview();
      }
    };
    const handleFail = () => {
      if (recordHoldTriggeredRef.current && !recordingLockedJSRef.current) {
        recCallbacksRef.current.cancelRecording();
      }
    };

    // Quick tap: fires instantly on release. Switches voice ↔ circle mode.
    const tap = Gesture.Tap()
      .maxDuration(VOICE_LONG_PRESS_MS)
      .onEnd((_e, success) => {
        "worklet";
        if (success) runOnJS(toggleCircleMode)();
      });

    // Long press → drag: only activates AFTER the user holds VOICE_LONG_PRESS_MS.
    // Until then, no overlay shows and no recording happens.
    const pan = Gesture.Pan()
      .activateAfterLongPress(VOICE_LONG_PRESS_MS)
      .onStart(() => {
        "worklet";
        recHoldActive.value = 1;
        recPanX.value = 0;
        recPanY.value = 0;
        runOnJS(startRec)();
      })
      .onUpdate((e) => {
        "worklet";
        if (recLockedSV.value === 1) return;
        const tx = Math.min(0, e.translationX);
        const ty = Math.min(0, e.translationY);
        recPanX.value = tx;
        recPanY.value = ty;
        if (ty < VOICE_LOCK_THRESHOLD && recLockedSV.value === 0) {
          recLockedSV.value = 1;
          recPanX.value = withTiming(0);
          recPanY.value = withTiming(0);
          runOnJS(lockRec)();
        }
      })
      .onEnd((e) => {
        "worklet";
        const tx = Math.min(0, e.translationX);
        runOnJS(endHold)(tx);
      })
      .onFinalize((_e, success) => {
        "worklet";
        recHoldActive.value = 0;
        recPanX.value = withTiming(0);
        recPanY.value = withTiming(0);
        if (!success) runOnJS(handleFail)();
      });

    return Gesture.Race(tap, pan);
  }, [toggleCircleMode]);

  // Animated styles for the hold-recording overlay. See circleMicScale above
  // for why scale is split into a useDerivedValue.
  const voiceMicScale = useDerivedValue(() => {
    const holding = recHoldActive.value === 1 && recLockedSV.value === 0;
    return withTiming(holding ? 1.6 : 1, {
      duration: holding ? 180 : 200,
      easing: Easing.out(Easing.cubic),
    });
  });
  const voiceMicAnimStyle = useAnimatedStyle(() => {
    return {
      transform: [
        { translateX: recPanX.value },
        { translateY: recPanY.value },
        { scale: voiceMicScale.value },
      ],
    };
  });
  const voiceSlideHintStyle = useAnimatedStyle(() => {
    const opacity = recHoldActive.value === 1 && recLockedSV.value === 0
      ? withTiming(1) : withTiming(0);
    const translateX = recPanX.value * 0.5;
    return { opacity, transform: [{ translateX }] };
  });
  // Recording strip uses only the slide-X transform — opacity is gated by
  // the (isRecording && !recordingLocked) JS condition that wraps it, so the
  // strip never fades to invisible while recording state is still true.
  const voiceRecordingStripStyle = useAnimatedStyle(() => {
    return { transform: [{ translateX: recPanX.value }] };
  });
  const voiceLockPillStyle = useAnimatedStyle(() => {
    const visible = recHoldActive.value === 1 && recLockedSV.value === 0;
    const lockProgress = Math.min(1, Math.max(0, -recPanY.value / 85));
    const translateY = recPanY.value * 0.5; // pill follows finger up
    return {
      opacity: visible ? withTiming(1) : withTiming(0),
      transform: [
        { translateY },
        { scale: visible ? withTiming(1 + lockProgress * 0.15) : withTiming(0.6) },
      ],
    };
  });
  const voiceLockChevronStyle = useAnimatedStyle(() => {
    const lockProgress = Math.min(1, Math.max(0, -recPanY.value / 85));
    return { opacity: 1 - lockProgress };
  });

  // ─── Memoized renderItem ────────────────────────────────────────────────────
  // Extracting renderItem into useCallback prevents FlatList from re-rendering
  // ALL visible cells on every parent state change (typing indicator, input text,
  // send button state, etc.). Cells only update when the deps below actually change.
  const deletingMsgIdsRef = useRef(deletingMsgIds);
  deletingMsgIdsRef.current = deletingMsgIds;

  // extraData: tells FlatList to re-render visible items when highlight or deleting changes.
  // Using useMemo ensures a new object reference only when deps actually change.
  const listExtraData = useMemo(
    () => ({ deletingMsgIds, highlightedMsgId }),
    [deletingMsgIds, highlightedMsgId]
  );

  // Build flat list of all media (images + videos + album items) for gallery swipe
  const isVidUri = (u: string) => /\.(mp4|mov|webm|m4v|avi)$/i.test(u.split("?")[0]);
  const galleryItems = useMemo((): GalleryItem[] => {
    const items: GalleryItem[] = [];
    const sorted = [...messages].reverse(); // chronological order
    for (const msg of sorted) {
      if (msg.type === "image" && msg.mediaUrl) {
        items.push({ uri: getMediaUrl(msg.mediaUrl), type: "image", blurhash: msg.mediaBlurhash });
      } else if (msg.type === "video" && msg.mediaUrl) {
        items.push({ uri: getMediaUrl(msg.mediaUrl), type: "video", blurhash: msg.mediaBlurhash });
      } else if (msg.type === "album" && msg.mediaUrl) {
        try {
          const urls = JSON.parse(msg.mediaUrl) as string[];
          for (const u of urls) {
            const full = getMediaUrl(u);
            items.push({ uri: full, type: isVidUri(full) ? "video" : "image", blurhash: msg.mediaBlurhash });
          }
        } catch {}
      }
    }
    return items;
  }, [messages]);

  const openGallery = useCallback((uri: string) => {
    let idx = galleryItems.findIndex(item => item.uri === uri);
    if (idx < 0) {
      // Fallback: match by base URL ignoring query params (signed URLs may differ)
      const stripQuery = (u: string) => u.split("?")[0];
      const target = stripQuery(uri);
      idx = galleryItems.findIndex(item => stripQuery(item.uri) === target);
    }
    if (idx < 0) {
      // True fallback: open just the tapped URI as a single-item gallery
      // (avoids opening a wrong item like a video when the photo URI doesn't match)
      setGalleryFallbackUri(uri);
      setGalleryStartIndex(0);
    } else {
      setGalleryFallbackUri(null);
      setGalleryStartIndex(idx);
    }
    setGalleryVisible(true);
  }, [galleryItems]);

  const effectiveGalleryItems = useMemo((): GalleryItem[] => {
    if (galleryFallbackUri) {
      const isVid = /\.(mp4|mov|webm|m4v|avi)$/i.test(galleryFallbackUri.split("?")[0]);
      return [{ uri: galleryFallbackUri, type: isVid ? "video" : "image" }];
    }
    return galleryItems;
  }, [galleryFallbackUri, galleryItems]);

  const renderChatItem = useCallback(({ item }: { item: ApiMessage }) => {
    const isNew =
      (item.status === "sending" && item.senderId === user?.id) ||
      (item.id > 0 && !initialMsgIdsRef.current.has(item.id) && item.senderId !== user?.id);
    // Only create Animated.View for the ONE highlighted cell — not every cell.
    // This avoids JS-thread interpolation on every row during scroll.
    const isHighlighted = item.id === highlightedMsgIdRef.current;
    const showCommentBtn = chat?.type === "channel" && chat?.discussionEnabled && item.id > 0;
    const commentFooter = showCommentBtn ? (
      <TouchableOpacity
        activeOpacity={0.7}
        onPress={() => router.push((`/post-comments?chatId=${chat!.id}&messageId=${item.id}`) as any)}
        style={styles.commentBtn}
      >
        <Ionicons name="chatbubble-outline" size={16} color="#A78BFA" />
        <Text style={styles.commentBtnText}>
          {(item.commentCount ?? 0) > 0 ? `Прокомментировать ${item.commentCount}` : "Прокомментировать"}
        </Text>
        <Ionicons name="chevron-forward" size={16} color="#A78BFA" />
      </TouchableOpacity>
    ) : null;
    const commentWrapped = (
      <View style={{ opacity: contextMsg?.id === item.id ? 0 : 1 }}>
        <MessageBubble
          message={item as any}
          currentUserId={user?.id || 0}
          showSenderName={isGroup && chat?.type !== "channel"}
          isChannel={chat?.type === "channel"}
          channelName={chat?.type === "channel" ? (chat?.name || undefined) : undefined}
          onReplyPress={scrollToMessage}
          onReplySwipeStart={undefined}
          onReply={chat?.type !== "channel" ? (kbWasVisible) => { setReplyTo(item); if (!kbWasVisible && !kbVisibleRef.current) setTimeout(() => inputRef.current?.focus(), 50); } : undefined}
          onReact={(emoji) => handleReact(item, emoji)}
          onForward={chat?.type === "channel" ? () => openForward(item) : undefined}
          isDeleting={deletingMsgIdsRef.current.has(item.id)}
          onLongPress={(px, py, pw, ph, sx, sy, uri) => handleLongPress(item, px, py, pw, ph, sx, sy, uri)}
          onLongPressRelease={handleLongPressRelease}
          fingerX={ctxFingerX}
          fingerY={ctxFingerY}
          gestureActive={ctxGestureActive}
          onOpenGallery={openGallery}
          onCommandPress={(cmd) => sendMessage(cmd, "text")}
          footer={commentFooter}
          highlightAnim={isHighlighted ? highlightAnim : undefined}
        />
      </View>
    );
    return (
      <NewMsgAnimation enabled={isNew}>
        {commentWrapped}
      </NewMsgAnimation>
    );
  }, [user?.id, isGroup, chat?.type, chat?.name, chat?.discussionEnabled, chat?.id, router, scrollToMessage, handleReact, handleLongPress, openForward, highlightAnim, contextMsg?.id]);
  // ────────────────────────────────────────────────────────────────────────────

  const { width: _SW, height: _SH } = Dimensions.get("window");
  const wallpaperLayer = wallpaper.customUri ? (
    <Image
      source={{ uri: wallpaper.customUri }}
      style={StyleSheet.absoluteFillObject}
      contentFit="cover"
      pointerEvents="none"
    />
  ) : wallpaper.image ? (
    <Image
      source={wallpaper.image}
      style={StyleSheet.absoluteFillObject}
      contentFit="cover"
      cachePolicy="memory-disk"
      pointerEvents="none"
    />
  ) : wallpaper.patternKey ? (
    <PatternBackground
      patternKey={wallpaper.patternKey as PatternKey}
      width={_SW}
      height={_SH}
      style={StyleSheet.absoluteFillObject}
    />
  ) : (
    <LinearGradient
      colors={wallpaper.colors.length >= 2 ? (wallpaper.colors as any) : [wallpaper.colors[0], wallpaper.colors[0]]}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={StyleSheet.absoluteFillObject}
      pointerEvents="none"
    />
  );

  return (
    <SwipeBack ref={swipeBackRef} onReady={onSwipeReady}>
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: colors.background }}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
      enabled={false}
    >
    <Reanimated.View style={[{ flex: 1 }, kbStyle]}>
      {wallpaperLayer}
      <View style={[styles.header, {
        paddingTop: isWeb ? 67 : insets.top + 4,
        backgroundColor: colors.surface,
        borderBottomColor: colors.separator,
      }]}>
        <Pressable
          style={styles.backBtn}
          hitSlop={8}
          onPressIn={() => { if (Platform.OS !== "web") Haptics.selectionAsync(); }}
          onPress={() => swipeBackRef.current?.triggerExit()}
        >
          <Ionicons name="chevron-back" size={28} color={colors.primary} />
        </Pressable>
        <Pressable
          style={styles.headerInfo}
          onPressIn={() => {
            if (Platform.OS !== "web") Haptics.selectionAsync();
            Animated.sequence([
              Animated.timing(avatarPulseScale, { toValue: 1.15, duration: 100, useNativeDriver: true }),
              Animated.spring(avatarPulseScale, { toValue: 1, useNativeDriver: true, bounciness: 12, speed: 20 }),
            ]).start();
          }}
          onPress={() => {
            // Guard against double/triple taps during the push animation.
            // Without this, every tap fires another router.push and stacks
            // multiple profile screens on top of each other.
            if (navLockRef.current) return;
            navLockRef.current = true;
            setTimeout(() => { navLockRef.current = false; }, 800);

            if (isGroup) {
              router.push({ pathname: "/group-info" as any, params: { chatId: String(chatId) } });
            } else if (chatUser) {
              // Cache user so profile opens instantly
              setCachedUser(chatUser as any);
              router.push({
                pathname: "/user-profile",
                params: {
                  userId: String(chatUser.id),
                  name: chatName,
                  chatId: String(chatId),
                  avatarUrl: chatUser.avatarUrl ? getMediaUrl(chatUser.avatarUrl) : "",
                },
              });
            }
          }}
        >
          <Animated.View style={{ transform: [{ scale: avatarPulseScale }] }}>
            {isSavedChat ? (
              <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: "#8B5CF6", alignItems: "center", justifyContent: "center" }}>
                <Ionicons name="bookmark" size={18} color="#fff" />
              </View>
            ) : (
              <Avatar
                user={chatUser || { id: chatId, firstName: chatName, avatarUrl: chat?.avatarUrl ?? undefined, isOnline: chatUserOnline.isOnline }}
                size={36}
                showOnline={!isGroup && !chatUser?.isBot && chatUserOnline.isOnline}
              />
            )}
          </Animated.View>
          <View style={styles.headerText}>
            <View style={{ flexDirection: "row", alignItems: "center" }}>
              <Text style={[styles.headerName, { color: colors.text }]} numberOfLines={1}>{chatName}</Text>
              {!isSavedChat && (chat?.isVerified || chatUser?.isVerified || chatUser?.isBot) && (
                <Ionicons name="checkmark-circle" size={15} color="#2AABEE" style={{ marginLeft: 3 }} />
              )}
              {(chatUser?.isScam || chat?.isScam) && (
                <View style={{ backgroundColor: "#FF3B3022", borderRadius: 4, paddingHorizontal: 5, paddingVertical: 1, marginLeft: 4 }}>
                  <Text style={{ fontSize: 10, fontWeight: "700", color: "#FF3B30" }}>SCAM</Text>
                </View>
              )}
            </View>
            <Text style={[styles.headerStatus, { color: (typingInfo && chat?.type !== "channel") ? colors.primary : (chatUserOnline.isOnline ? colors.online : colors.textSecondary) }]}>
              {isSavedChat
                ? "Личные заметки"
                : chatUser?.isBot
                ? ""
                : (typingInfo && chat?.type !== "channel")
                ? (typingInfo.typingType === "audio" ? "записывает голосовое..." : typingInfo.typingType === "video" ? "записывает видео..." : "печатает...")
                : chat?.type === "channel"
                  ? `Канал · ${fmtSubscribers(chat?.subscriberCount ?? chat?.members?.length ?? 0)} подписчиков`
                  : isGroup
                  ? `${chat?.members?.length || 0} участников`
                  : chatUserOnline.isOnline ? "в сети" : formatLastSeen(chatUserOnline.lastSeen)}
            </Text>
          </View>
        </Pressable>
        {!isGroup && !chatUser?.isBot && !isSavedChat && (
          <View style={styles.headerActions}>
            <AnimatedBtn
              style={[styles.actionBtn, { backgroundColor: colors.inputBg }]}
              hitSlop={6}
              pressedScale={0.88}
              onPress={() => {
                if (!chatUser) return;
                router.push({
                  pathname: "/call",
                  params: {
                    chatId: String(chatId),
                    callerId: String(chatUser.id),
                    callerName: chatName,
                    callerAvatar: chatUser.avatarUrl || "",
                    callType: "audio",
                    outgoing: "true",
                  },
                });
              }}
            >
              <Feather name="phone" size={18} color={colors.primary} />
            </AnimatedBtn>
            <AnimatedBtn
              style={[styles.actionBtn, { backgroundColor: colors.inputBg }]}
              hitSlop={6}
              pressedScale={0.88}
              onPress={() => {
                if (!chatUser) return;
                router.push({
                  pathname: "/call",
                  params: {
                    chatId: String(chatId),
                    callerId: String(chatUser.id),
                    callerName: chatName,
                    callerAvatar: chatUser.avatarUrl || "",
                    callType: "video",
                    outgoing: "true",
                  },
                });
              }}
            >
              <Ionicons name="videocam-outline" size={18} color={colors.primary} />
            </AnimatedBtn>
          </View>
        )}
      </View>

      {joinRequestsCount > 0 && (
        <Pressable
          style={[styles.joinReqBar, { backgroundColor: colors.surface, borderBottomColor: colors.separator }]}
          onPress={() => router.push({ pathname: "/channel-join-requests", params: { chatId: String(chatId) } } as any)}
        >
          <View style={{ flexDirection: "row", marginRight: 10 }}>
            {joinRequestorAvatars.map((r, i) => {
              const avatarUri = r.avatarUrl ? getMediaUrl(r.avatarUrl) : null;
              const initials = (r.firstName || "?")[0].toUpperCase();
              return (
                <View
                  key={r.userId}
                  style={{ marginLeft: i > 0 ? -10 : 0, width: 28, height: 28, borderRadius: 14, backgroundColor: getAvatarColor(r.userId), alignItems: "center", justifyContent: "center", borderWidth: 1.5, borderColor: colors.surface, overflow: "hidden" }}
                >
                  <Text style={{ color: "#fff", fontSize: 11, fontFamily: "Inter_600SemiBold" }}>{initials}</Text>
                  {avatarUri && (
                    <Image source={{ uri: avatarUri }} style={{ position: "absolute", top: 0, left: 0, width: 28, height: 28 }} contentFit="cover" />
                  )}
                </View>
              );
            })}
          </View>
          <Text style={[styles.joinReqText, { color: colors.text }]} numberOfLines={1}>
            <Text style={{ fontFamily: "Inter_600SemiBold" }}>{joinRequestsCount}</Text>
            {` ${joinRequestsCount === 1 ? "заявка" : joinRequestsCount < 5 ? "заявки" : "заявок"} на вступление`}
          </Text>
          <Pressable
            style={styles.joinReqClose}
            hitSlop={10}
            onPress={() => setJoinRequestsCount(0)}
          >
            <Ionicons name="close-circle" size={18} color={colors.textSecondary} />
          </Pressable>
        </Pressable>
      )}

      {pinnedMessage && (
        <Pressable
          style={[styles.pinnedBar, { backgroundColor: colors.surface, borderBottomColor: colors.separator }]}
          onPress={() => pinnedMessage.id && scrollToMessage(pinnedMessage.id)}
        >
          <View style={[styles.pinnedIndicator, { backgroundColor: colors.primary }]} />
          <View style={{ flex: 1 }}>
            <Text style={[styles.pinnedLabel, { color: colors.primary }]}>Закреплено</Text>
            <Text style={[styles.pinnedText, { color: colors.text }]} numberOfLines={1}>
              {pinnedMessage.content || (pinnedMessage.type === "image" ? "Фото" : pinnedMessage.type === "audio" ? "Голосовое" : "Медиа")}
            </Text>
          </View>
          <Pressable style={styles.pinnedClose} onPress={() => chat && handlePin({ id: pinnedMessage.id, chatId, senderId: 0, type: pinnedMessage.type || "text", isEdited: false, isDeleted: false, status: "read", createdAt: "", updatedAt: "" } as any)}>
            <Feather name="x" size={16} color={colors.textSecondary} />
          </Pressable>
        </Pressable>
      )}

      {/* Telegram-style skeleton: shown when no messages cached, fades out when data arrives */}
      {skeletonMounted && (
        <Animated.View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, { opacity: skeletonOpacity, zIndex: 5 }]}
        >
          <SkeletonMessages dark={colorScheme === "dark"} />
        </Animated.View>
      )}

      <Reanimated.View style={[{ flex: 1, position: "relative" }, chatFadeAnimStyle]}>
        <ChatList
          ref={listRef}
          data={reversedMessages}
          keyExtractor={(item) => String(item.id)}
          estimatedItemSize={80}
          getItemType={(item) => (item as ApiMessage).type ?? "text"}
          initialNumToRender={20}
          removeClippedSubviews={Platform.OS !== "web"}
          maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingVertical: 8 }}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="always"
          inverted={true}
          // Telegram-like scroll feel: natural long glide on iOS (the system
          // "normal" curve, ~0.998), and the same "normal" curve on Android so
          // it doesn't snap to a stop the way decelerationRate="fast" does.
          decelerationRate="normal"
          bounces={Platform.OS === "ios"}
          bouncesZoom={false}
          alwaysBounceVertical={Platform.OS === "ios"}
          overScrollMode={Platform.OS === "android" ? "always" : undefined}
          disableIntervalMomentum={false}
          showsVerticalScrollIndicator={true}
          onScroll={(e) => {
            const { contentOffset, layoutMeasurement, contentSize } = e.nativeEvent;
            const y = contentOffset.y;
            // inverted: y=0 is bottom (newest), top is oldest
            isAtBottomRef.current = y < 80;
            // Only call setState when value actually changes — prevents 60fps re-renders
            const shouldShow = y > 200;
            if (shouldShow !== showScrollDownRef.current) {
              showScrollDownRef.current = shouldShow;
              startTransition(() => setShowScrollDown(shouldShow));
            }
            const distanceFromTop = contentSize.height - layoutMeasurement.height - y;
            if (distanceFromTop < 400 && hasMore && !loadingMoreRef.current) {
              loadOlderMessages();
            }
          }}
          scrollEventThrottle={16}
          ListFooterComponent={
            hasMore ? (
              <View style={{ paddingVertical: 4 }} />
            ) : messages.length > 0 ? (
              <View style={{ paddingVertical: 8, alignItems: "center" }}>
                <Text style={{ fontSize: 12, color: colors.textSecondary }}>Начало переписки</Text>
              </View>
            ) : null
          }
          extraData={listExtraData}
          onViewableItemsChanged={handleViewableItemsChanged}
          viewabilityConfig={viewabilityConfig}
          renderItem={renderChatItem}
          ListEmptyComponent={
            <View style={styles.empty}>
              <Text style={[styles.emptyText, { color: colors.textSecondary }]}>Напишите первое сообщение</Text>
            </View>
          }
        />
        {showScrollDown && (
          <Pressable
            onPress={() => listRef.current?.scrollToOffset({ offset: 0, animated: true })}
            style={[styles.scrollDownBtn, { backgroundColor: colors.surface, shadowColor: colors.text }]}
          >
            <Ionicons name="chevron-down" size={22} color={colors.text} />
          </Pressable>
        )}
      </Reanimated.View>

      {editingMsg ? (
        <View style={[styles.replyBar, { backgroundColor: colors.surface, borderTopColor: colors.separator }]}>
          <Ionicons name="pencil" size={18} color={colors.primary} style={{ marginLeft: 4, marginRight: 8 }} />
          <View style={[styles.replyIndicator, { backgroundColor: colors.primary }]} />
          <View style={styles.replyContent}>
            <Text style={[styles.replyName, { color: colors.primary }]}>Редактирование</Text>
            <Text style={[styles.replyText, { color: colors.textSecondary }]} numberOfLines={1}>
              {editingMsg.content || getMediaTypeLabel(editingMsg.type)}
            </Text>
          </View>
          <Pressable onPress={handleEditCancel} style={styles.replyClose}>
            <Ionicons name="close-circle" size={20} color={colors.textSecondary} />
          </Pressable>
        </View>
      ) : replyTo && (
        <View style={[styles.replyBar, { backgroundColor: colors.surface, borderTopColor: colors.separator }]}>
          <View style={[styles.replyIndicator, { backgroundColor: colors.primary }]} />
          <View style={styles.replyContent}>
            <Text style={[styles.replyName, { color: colors.primary }]}>{replyTo.sender?.firstName}</Text>
            <Text style={[styles.replyText, { color: colors.textSecondary }]} numberOfLines={1}>
              {replyTo.content || getMediaTypeLabel(replyTo.type)}
            </Text>
          </View>
          <Pressable onPress={() => setReplyTo(null)} style={styles.replyClose}>
            <Ionicons name="close-circle" size={20} color={colors.textSecondary} />
          </Pressable>
        </View>
      )}

      {(chat?.type === "channel" || (!chat && paramChatType === "channel")) && (() => {
        // Если чат ещё не загрузился, но знаем из params что это канал
        if (!chat) {
          const isKnownNonMember = paramIsMember === "0";
          if (!isKnownNonMember) return null;
          return (
            <View style={[styles.blockBar, { backgroundColor: colors.surface, borderTopColor: colors.separator, paddingBottom: isWeb ? 34 : insets.bottom + 16, paddingTop: 16 }]}>
              <Pressable
                style={({ pressed }) => ({ alignSelf: "stretch", justifyContent: "center", alignItems: "center", backgroundColor: colors.primary, opacity: pressed ? 0.8 : 1, borderRadius: 14, paddingVertical: 15 })}
                onPress={handleJoinChannel}
                disabled={joinLoading}
              >
                {joinLoading
                  ? <ActivityIndicator size="small" color="#fff" />
                  : <Text style={{ fontFamily: "Inter_600SemiBold", color: "#fff", textAlign: "center", fontSize: 16 }}>Подписаться</Text>
                }
              </Pressable>
            </View>
          );
        }
        const myMember = chat?.members?.find((m: any) => m.userId === user?.id);
        const canPost = myMember?.role === "owner" || myMember?.role === "admin";
        if (canPost) return null;
        if (!myMember) {
          return (
            <View style={[styles.blockBar, { backgroundColor: colors.surface, borderTopColor: colors.separator, paddingBottom: isWeb ? 34 : insets.bottom + 16, paddingTop: 16 }]}>
              <Pressable
                style={({ pressed }) => ({ alignSelf: "stretch", justifyContent: "center", alignItems: "center", backgroundColor: colors.primary, opacity: pressed ? 0.8 : 1, borderRadius: 14, paddingVertical: 15 })}
                onPress={handleJoinChannel}
                disabled={joinLoading}
              >
                {joinLoading
                  ? <ActivityIndicator size="small" color="#fff" />
                  : <Text style={{ fontFamily: "Inter_600SemiBold", color: "#fff", textAlign: "center", fontSize: 16 }}>Подписаться</Text>
                }
              </Pressable>
            </View>
          );
        }
        const isMuted = chat?.isMuted ?? false;
        return (
          <View style={[styles.blockBar, { backgroundColor: colors.surface, borderTopColor: colors.separator, paddingBottom: isWeb ? 34 : insets.bottom + 16, paddingTop: 18, alignItems: "center" }]}>
            <Pressable
              style={({ pressed }) => ({
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "center",
                gap: 8,
                backgroundColor: isMuted ? colors.inputBg : colors.primary + "1A",
                borderRadius: 14,
                paddingVertical: 14,
                paddingHorizontal: 32,
                borderWidth: isMuted ? 1 : 0,
                borderColor: colors.separator,
                opacity: pressed ? 0.7 : 1,
                minWidth: 200,
              })}
              onPress={handleToggleMute}
              disabled={muteLoading}
            >
              {muteLoading
                ? <ActivityIndicator size="small" color={colors.primary} />
                : <>
                    <Ionicons
                      name={isMuted ? "volume-mute-outline" : "volume-high-outline"}
                      size={20}
                      color={isMuted ? colors.textSecondary : colors.primary}
                    />
                    <Text style={{ fontFamily: "Inter_500Medium", fontSize: 16, color: isMuted ? colors.textSecondary : colors.primary }}>
                      {isMuted ? "Вкл. звук" : "Выкл. звук"}
                    </Text>
                  </>
              }
            </Pressable>
          </View>
        );
      })()}

      {chat?.type !== "channel" && blockStatus?.iBlockedThem && (
        <View style={[styles.blockBar, { backgroundColor: colors.surface, borderTopColor: colors.separator, paddingBottom: isWeb ? 34 : insets.bottom + 12 }]}>
          <View style={styles.blockInfo}>
            <Feather name="slash" size={18} color={colors.destructive} />
            <Text style={[styles.blockText, { color: colors.textSecondary }]}>
              Пользователь заблокирован
            </Text>
          </View>
          <Pressable
            style={({ pressed }) => [styles.blockAction, { backgroundColor: colors.primary + "18", opacity: pressed ? 0.7 : 1 }]}
            onPress={handleUnblock}
            disabled={blockLoading}
          >
            {blockLoading
              ? <ActivityIndicator size="small" color={colors.primary} />
              : <Text style={[styles.blockActionText, { color: colors.primary }]}>Разблокировать</Text>
            }
          </Pressable>
        </View>
      )}

      {chat?.type !== "channel" && blockStatus?.theyBlockedMe && !blockStatus?.iBlockedThem && (
        <View style={[styles.blockBar, { backgroundColor: colors.surface, borderTopColor: colors.separator, paddingBottom: isWeb ? 34 : insets.bottom + 12 }]}>
          <View style={styles.blockInfo}>
            <Feather name="lock" size={18} color={colors.textSecondary} />
            <Text style={[styles.blockText, { color: colors.textSecondary }]}>
              Вы заблокированы
            </Text>
          </View>
          <Pressable
            style={({ pressed }) => [styles.blockAction, { backgroundColor: colors.primary + "18", opacity: pressed ? (requestSent ? 1 : 0.7) : 1 }]}
            onPress={handleRequestUnblock}
            disabled={requestSent}
          >
            <Text style={[styles.blockActionText, { color: requestSent ? colors.textSecondary : colors.primary }]}>
              {requestSent ? "Запрос отправлен" : "Попросить разблокировать"}
            </Text>
          </Pressable>
        </View>
      )}

      {botStartNeeded && chatUser?.isBot && !blockStatus?.iBlockedThem && !blockStatus?.theyBlockedMe && (
        <View style={[styles.blockBar, { backgroundColor: colors.surface, borderTopColor: colors.separator, paddingBottom: isWeb ? 34 : insets.bottom + 16, paddingTop: 16 }]}>
          <Pressable
            style={({ pressed }) => ({
              alignSelf: "stretch", justifyContent: "center", alignItems: "center",
              backgroundColor: colors.primary, opacity: pressed ? 0.8 : 1,
              borderRadius: 14, paddingVertical: 15,
            })}
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
              setBotStartNeeded(false);
              sendMessage("/start", "text");
            }}
          >
            <Text style={{ fontFamily: "Inter_600SemiBold", color: "#fff", textAlign: "center", fontSize: 16 }}>Старт</Text>
          </Pressable>
        </View>
      )}

      {!botStartNeeded && botMenuApp && chatUser?.isBot && !blockStatus?.iBlockedThem && !blockStatus?.theyBlockedMe && (
        <Pressable
          style={[styles.botMenuBtn, { backgroundColor: colors.primary + "14", borderTopColor: colors.separator }]}
          onPress={() => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
            router.push({
              pathname: "/webapp",
              params: {
                url: botMenuApp.url,
                title: botMenuApp.text,
                botUserId: String(chatUser.id),
                chatId: String(chatId),
              },
            });
          }}
        >
          <Ionicons name="apps-outline" size={18} color={colors.primary} style={{ marginRight: 8 }} />
          <Text style={{ color: colors.primary, fontSize: 15, fontWeight: "600" }}>{botMenuApp.text}</Text>
        </Pressable>
      )}

      {!botStartNeeded && !blockStatus?.iBlockedThem && !blockStatus?.theyBlockedMe && (() => {
        if (chat?.type === "channel") {
          const myMember = chat?.members?.find((m: any) => m.userId === user?.id);
          if (!myMember || (myMember.role !== "owner" && myMember.role !== "admin")) return null;
        }
        return true;
      })() && (voicePreview ? (
        <Reanimated.View style={[styles.recordingBar, {
          backgroundColor: colors.surface,
          borderTopColor: colors.separator,
        }, isWeb ? { paddingBottom: 34 } : barPadStyle]}>
          <Pressable onPress={discardVoicePreview} style={styles.cancelRecBtn}>
            <Ionicons name="trash" size={22} color={colors.destructive} />
          </Pressable>
          <View style={[styles.recordingInfo, { gap: 8 }]}>
            <Text style={[styles.recTimer, { color: colors.text }]}>{formatDuration(voicePreview.duration)}</Text>
            <View style={{ flex: 1, marginLeft: 6 }}>
              <MicWaveformStatic levels={voicePreview.levels} color={colors.primary} height={22} />
            </View>
          </View>
          <Pressable
            style={[styles.sendVoiceBtn, { backgroundColor: colors.primary }]}
            onPress={stopRecordingAndSend}
          >
            <Ionicons name="send" size={18} color="#fff" />
          </Pressable>
        </Reanimated.View>
      ) : (isRecording && recordingLocked) ? (
        <Reanimated.View style={[styles.recordingBar, {
          backgroundColor: colors.surface,
          borderTopColor: colors.separator,
        }, isWeb ? { paddingBottom: 34 } : barPadStyle]}>
          <Pressable onPress={cancelRecording} style={styles.cancelRecBtn}>
            <Ionicons name="trash" size={22} color={colors.destructive} />
          </Pressable>
          <View style={[styles.recordingInfo, { gap: 8 }]}>
            <Animated.View style={[styles.recDot, { transform: [{ scale: recordAnim }] }]} />
            <Text style={[styles.recTimer, { color: colors.text }]}>{formatDuration(recordingDuration)}</Text>
            <View style={{ flex: 1, marginLeft: 6 }}>
              <MicWaveformLive levelsRef={liveWaveLevelsRef} color={colors.primary} height={22} barCount={32} />
            </View>
          </View>
          <Pressable
            style={[styles.sendVoiceBtn, { backgroundColor: colors.primary }]}
            onPress={stopRecordingAndSend}
          >
            <Ionicons name="send" size={18} color="#fff" />
          </Pressable>
        </Reanimated.View>
      ) : (
        <Reanimated.View style={[{
          backgroundColor: colors.surface,
          borderTopColor: colors.separator,
          borderTopWidth: 0.5,
        }, isWeb ? { paddingBottom: 34 } : barPadStyle]}>
          {/* Полоска миниатюр выбранных фото */}
          {pendingMediaAssets.length > 0 && (
            <View style={[styles.pendingThumbRow, { borderBottomColor: colors.separator }]}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingHorizontal: 12, paddingVertical: 8 }}>
                {pendingMediaAssets.map((asset, i) => (
                  <View key={i} style={styles.pendingThumbWrap}>
                    <Image source={{ uri: asset.uri }} style={styles.pendingThumb} contentFit="cover" />
                    <Pressable
                      hitSlop={4}
                      style={styles.pendingThumbRemove}
                      onPress={() => {
                        const next = pendingMediaAssets.filter((_, j) => j !== i);
                        setPendingMediaAssets(next);
                      }}
                    >
                      <Ionicons name="close-circle" size={18} color="#fff" />
                    </Pressable>
                  </View>
                ))}
                {/* Кнопка добавить ещё */}
                <Pressable
                  style={[styles.pendingThumbAdd, { backgroundColor: colors.inputBg }]}
                  onPress={() => { Haptics.selectionAsync(); pickAndSendGallery(); }}
                >
                  <Ionicons name="add" size={24} color={colors.textSecondary} />
                </Pressable>
              </ScrollView>
            </View>
          )}

          <View style={[styles.inputBar, { borderTopWidth: 0, paddingBottom: 0 }]}>
          {(isRecording && !recordingLocked) ? (
            <Reanimated.View style={[{ flex: 1, flexDirection: "row", alignItems: "center", height: 40, paddingHorizontal: 8, opacity: 1 }, voiceRecordingStripStyle]}>
              <Animated.View style={[styles.recDot, { transform: [{ scale: recordAnim }] }]} />
              <Text style={[styles.recTimer, { color: colors.text, fontSize: 16, marginLeft: 10, minWidth: 48 }]}>{formatDuration(recordingDuration)}</Text>
              <View style={{ flex: 1, marginLeft: 8, marginRight: 8, overflow: "hidden" }}>
                <MicWaveformLive levelsRef={liveWaveLevelsRef} color={colors.primary} height={20} barCount={28} barWidth={2} gap={2} />
              </View>
              <Ionicons name="chevron-back" size={14} color={colors.textSecondary} />
              <Text style={{ color: colors.textSecondary, fontSize: 14, marginLeft: 4, marginRight: 12 }}>Отмена</Text>
            </Reanimated.View>
          ) : (
          <>
          {!pendingMediaAssets.length && (
          <AnimatedBtn
            style={[styles.inputAction, { backgroundColor: colors.inputBg }]}
            onPress={pickAndSendGallery}
            pressedScale={0.88}
          >
            <Feather name="paperclip" size={18} color={colors.textSecondary} />
          </AnimatedBtn>
          )}

          <View style={[styles.inputWrapper, { backgroundColor: colors.inputBg }]}>
            <TextInput
              ref={inputRef}
              style={[styles.input, { color: colors.text, fontFamily: "Inter_400Regular" }]}
              placeholder={pendingMediaAssets.length > 0 ? "Добавить подпись..." : "Сообщение..."}
              placeholderTextColor={colors.placeholder}
              value={inputText}
              onChangeText={(t) => { setInputText(t); if (t.trim()) emitTyping("message"); else stopEmitTyping("message"); }}
              onFocus={() => setShowEmojiPanel(false)}
              multiline
              maxLength={4096}
            />
            <AnimatedBtn
              style={styles.emojiBtn}
              hitSlop={8}
              pressedScale={0.82}
              onPress={() => { setShowEmojiPanel(v => !v); inputRef.current?.blur(); }}
            >
              <Ionicons name={showEmojiPanel ? "happy" : "happy-outline"} size={20} color={showEmojiPanel ? colors.primary : colors.textSecondary} />
            </AnimatedBtn>
          </View>
          </>
          )}

          {uploading ? (
            <View style={[styles.sendBtn, { backgroundColor: colors.inputBg }]}>
              <ActivityIndicator size="small" color={colors.primary} />
            </View>
          ) : pendingMediaAssets.length > 0 ? (
            <Animated.View style={{ transform: [{ scale: sendBtnScale }] }}>
              <Pressable
                style={[styles.sendBtn, { backgroundColor: colors.primary }]}
                onPress={sendMediaInstant}
              >
                <Ionicons name="send" size={18} color="#fff" />
              </Pressable>
            </Animated.View>
          ) : inputText.trim() ? (
            <Animated.View style={{ transform: [{ scale: sendBtnScale }] }}>
              <Pressable
                style={[styles.sendBtn, { backgroundColor: colors.primary }]}
                onPress={editingMsg ? handleEditSave : handleSendText}
                disabled={sending}
              >
                {sending
                  ? <ActivityIndicator size="small" color="#fff" />
                  : <Ionicons name={editingMsg ? "checkmark" : "send"} size={editingMsg ? 22 : 18} color="#fff" />
                }
              </Pressable>
            </Animated.View>
          ) : circleMode ? (
            <View style={{ position: "relative" }}>
              {/* Slide-to-cancel hint to the left of the cam button */}
              {circleRecorderVisible && (
                <Reanimated.View
                  pointerEvents="none"
                  style={[
                    {
                      position: "absolute",
                      right: 52,
                      top: 0,
                      bottom: 0,
                      flexDirection: "row",
                      alignItems: "center",
                    },
                    circleSlideHintStyle,
                  ]}
                >
                  <Ionicons name="chevron-back" size={14} color={colors.textSecondary} />
                  <Text style={{ color: colors.textSecondary, fontSize: 13, marginLeft: 4 }}>
                    Отмена
                  </Text>
                </Reanimated.View>
              )}
              {/* Lock pill above the cam button */}
              {circleRecorderVisible && (
                <Reanimated.View
                  pointerEvents="none"
                  style={[
                    {
                      position: "absolute",
                      bottom: 48,
                      left: 0,
                      right: 0,
                      alignItems: "center",
                      justifyContent: "center",
                    },
                    circleLockPillStyle,
                  ]}
                >
                  <View
                    style={{
                      width: 36,
                      paddingVertical: 10,
                      borderRadius: 18,
                      backgroundColor: colors.surface,
                      alignItems: "center",
                      justifyContent: "center",
                      shadowColor: "#000",
                      shadowOpacity: 0.15,
                      shadowRadius: 6,
                      shadowOffset: { width: 0, height: 2 },
                      elevation: 3,
                    }}
                  >
                    <Ionicons name="lock-closed" size={16} color={colors.primary} />
                    <Reanimated.View style={[{ marginTop: 2 }, circleLockChevronStyle]}>
                      <Ionicons name="chevron-up" size={12} color={colors.textSecondary} />
                    </Reanimated.View>
                  </View>
                </Reanimated.View>
              )}
              <GestureDetector gesture={circleGesture}>
                <Reanimated.View
                  style={[
                    styles.sendBtn,
                    {
                      backgroundColor: circleRecorderVisible ? colors.primary : colors.inputBg,
                    },
                    circleMicAnimStyle,
                  ]}
                >
                  <Animated.View style={{
                    transform: [{ scale: circleModeAnim.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }) }],
                    opacity: circleModeAnim,
                  }}>
                    <Ionicons
                      name="videocam"
                      size={circleRecorderVisible ? 24 : 22}
                      color={circleRecorderVisible ? "#fff" : colors.primary}
                    />
                  </Animated.View>
                </Reanimated.View>
              </GestureDetector>
            </View>
          ) : (
            <View style={{ position: "relative" }}>
              {/* Floating lock pill above the mic, shown only while holding (not yet locked) */}
              {(isRecording && !recordingLocked) && (
                <Reanimated.View
                  pointerEvents="none"
                  style={[
                    {
                      position: "absolute",
                      bottom: 48,
                      left: 0,
                      right: 0,
                      alignItems: "center",
                      justifyContent: "center",
                    },
                    voiceLockPillStyle,
                  ]}
                >
                  <View
                    style={{
                      width: 36,
                      paddingVertical: 10,
                      borderRadius: 18,
                      backgroundColor: colors.surface,
                      alignItems: "center",
                      justifyContent: "center",
                      shadowColor: "#000",
                      shadowOpacity: 0.15,
                      shadowRadius: 6,
                      shadowOffset: { width: 0, height: 2 },
                      elevation: 3,
                    }}
                  >
                    <Ionicons name="lock-closed" size={16} color={colors.primary} />
                    <Reanimated.View style={[{ marginTop: 2 }, voiceLockChevronStyle]}>
                      <Ionicons name="chevron-up" size={12} color={colors.textSecondary} />
                    </Reanimated.View>
                  </View>
                </Reanimated.View>
              )}
              <GestureDetector gesture={voiceHoldGesture}>
                <Reanimated.View
                  style={[
                    styles.sendBtn,
                    {
                      backgroundColor: (isRecording && !recordingLocked) ? colors.primary : colors.inputBg,
                    },
                    voiceMicAnimStyle,
                  ]}
                >
                  <Feather
                    name="mic"
                    size={(isRecording && !recordingLocked) ? 20 : 18}
                    color={(isRecording && !recordingLocked) ? "#fff" : colors.textSecondary}
                  />
                </Reanimated.View>
              </GestureDetector>
            </View>
          )}
          </View>
        </Reanimated.View>
      ))}

      {showEmojiPanel && !blockStatus?.iBlockedThem && !blockStatus?.theyBlockedMe && (
        <EmojiPanel
          onSelectEmoji={(emoji) => {
            setInputText(prev => prev + emoji);
            inputRef.current?.focus();
          }}
          onSelectGif={async (gifUrl) => {
            setShowEmojiPanel(false);
            setUploading(true);
            try {
              const localUri = `${FileSystem.cacheDirectory}gif_${Date.now()}.gif`;
              await FileSystem.downloadAsync(gifUrl, localUri);
              const uploaded = await uploadFile(localUri, "image/gif", `gif_${Date.now()}.gif`);
              setUploading(false);
              await sendMessage("", "image", uploaded.objectPath);
            } catch (e: any) {
              setUploading(false);
              Alert.alert("Ошибка", e.message || "Не удалось отправить GIF");
            }
          }}
          onSelectSticker={async (emoji) => {
            setShowEmojiPanel(false);
            await sendMessage(emoji, "sticker");
          }}
        />
      )}


      {/* Context Menu — Telegram-style emoji bar + bottom action sheet */}
      {contextMsg && (
        <MessageContextMenu
          ref={menuHandleRef}
          msg={contextMsg}
          msgPageX={contextMsgLayout.pageX}
          msgPageY={contextMsgLayout.pageY}
          msgWidth={contextMsgLayout.width}
          msgHeight={contextMsgLayout.height}
          snapshotUri={contextSnapshotUri}
          isMine={contextMsg.senderId === user?.id}
          pinLabel={chat?.pinnedMessageId === contextMsg.id ? "Открепить" : "Закрепить"}
          fingerX={ctxFingerX}
          fingerY={ctxFingerY}
          gestureActive={ctxGestureActive}
          onClose={closeContextMenu}
          onPin={() => handlePin(contextMsg)}
          onReact={(emoji) => { handleReact(contextMsg, emoji); }}
          onReply={() => { setReplyTo(contextMsg); setTimeout(() => inputRef.current?.focus(), 50); }}
          onCopy={() => { if (contextMsg?.content) Clipboard.setString(contextMsg.content); }}
          onEdit={() => { handleEditStart(contextMsg); }}
          onForward={() => { openForward(contextMsg); }}
          onDeleteSelf={() => { handleDeleteMessage(contextMsg, false); }}
          onDeleteAll={() => { handleDeleteMessage(contextMsg, true); }}
        />
      )}

      {/* Forward success toast */}
      {forwardedToast && (
        <Animated.View
          style={{
            position: "absolute", bottom: 100, left: 0, right: 0,
            alignItems: "center", zIndex: 999,
            opacity: forwardToastAnim,
            transform: [{ scale: forwardToastAnim.interpolate({ inputRange: [0, 1], outputRange: [0.8, 1] }) }],
            pointerEvents: "none",
          }}
        >
          <View style={{ backgroundColor: "rgba(0,0,0,0.75)", paddingHorizontal: 20, paddingVertical: 10, borderRadius: 24, flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Ionicons name="checkmark-circle" size={18} color="#4CD964" />
            <Text style={{ color: "#fff", fontSize: 14, fontFamily: "Inter_500Medium" }}>Сообщение переслано</Text>
          </View>
        </Animated.View>
      )}

      {/* ── Telegram-style forward sheet ─────────────────────────────── */}
      <Modal visible={!!forwardMsg} transparent animationType="slide" onRequestClose={() => setForwardMsg(null)}>
        <TouchableWithoutFeedback onPress={() => setForwardMsg(null)}>
          <View style={styles.fwdOverlay}>
            <TouchableWithoutFeedback>
              <View style={[styles.fwdSheet, { backgroundColor: colorScheme === "dark" ? "#1C1C1E" : "#F2F2F7" }]}>
                {/* Handle bar */}
                <View style={styles.fwdHandle} />
                {/* Header: search + title + share */}
                <View style={styles.fwdHeaderRow}>
                  <Ionicons name="search" size={20} color={colors.textSecondary} style={{ marginRight: 8 }} />
                  <Text style={[styles.fwdTitle, { color: colors.text, flex: 1 }]}>Отправить</Text>
                  <Ionicons name="share-outline" size={22} color={colors.textSecondary} />
                </View>
                {/* Selected chips row (horizontal scroll) */}
                {forwardSelected.size > 0 && (
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.fwdSelectedRow} contentContainerStyle={{ gap: 12, paddingHorizontal: 16 }}>
                    {Array.from(forwardSelected).map(id => {
                      const c = forwardChats.find(x => x.id === id);
                      if (!c) return null;
                      const other = c.type === "direct" ? c.members?.find(m => m.userId !== user?.id)?.user : null;
                      const nm = c.name || (other ? `${other.firstName}`.trim() : "Чат");
                      return (
                        <Pressable key={id} onPress={() => setForwardSelected(s => { const ns = new Set(s); ns.delete(id); return ns; })} style={{ alignItems: "center", width: 64 }}>
                          <View style={{ position: "relative" }}>
                            <Avatar user={other || { id: c.id, firstName: nm }} size={52} />
                            <View style={styles.fwdSelBadge}>
                              <Ionicons name="close" size={12} color="#fff" />
                            </View>
                          </View>
                          <Text style={[styles.fwdGridName, { color: colors.text }]} numberOfLines={2}>{nm}</Text>
                        </Pressable>
                      );
                    })}
                  </ScrollView>
                )}
                {/* Grid of chats */}
                {forwardLoading ? (
                  <View style={{ height: 200, alignItems: "center", justifyContent: "center" }}>
                    <ActivityIndicator color={colors.primary} />
                  </View>
                ) : (
                  <ScrollView style={{ maxHeight: 340 }} showsVerticalScrollIndicator={false}>
                    <View style={styles.fwdGrid}>
                      {forwardChats
                        .filter(c => {
                          if (!forwardSearch) return true;
                          const other = c.type === "direct" ? c.members?.find(m => m.userId !== user?.id)?.user : null;
                          const nm = c.name || (other ? `${other.firstName} ${other.lastName || ""}` : "");
                          return nm.toLowerCase().includes(forwardSearch.toLowerCase());
                        })
                        .map(c => {
                          const other = c.type === "direct" ? c.members?.find(m => m.userId !== user?.id)?.user : null;
                          const nm = c.name || (other ? `${other.firstName} ${other.lastName || ""}`.trim() : "Чат");
                          const isSelected = forwardSelected.has(c.id);
                          return (
                            <Pressable
                              key={c.id}
                              style={styles.fwdGridItem}
                              onPress={() => {
                                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                                setForwardSelected(s => {
                                  const ns = new Set(s);
                                  if (ns.has(c.id)) ns.delete(c.id); else ns.add(c.id);
                                  return ns;
                                });
                              }}
                            >
                              <View style={{ position: "relative" }}>
                                <View style={[styles.fwdGridAvatar, isSelected && { borderWidth: 3, borderColor: colors.primary }]}>
                                  <Avatar user={other || { id: c.id, firstName: nm }} size={56} />
                                </View>
                                {isSelected && (
                                  <View style={styles.fwdGridCheck}>
                                    <Ionicons name="checkmark" size={14} color="#fff" />
                                  </View>
                                )}
                              </View>
                              <Text style={[styles.fwdGridName, { color: colors.text }]} numberOfLines={2}>{nm}</Text>
                            </Pressable>
                          );
                        })}
                    </View>
                    {forwardChats.length === 0 && (
                      <Text style={{ color: colors.textSecondary, textAlign: "center", padding: 20 }}>Нет доступных чатов</Text>
                    )}
                  </ScrollView>
                )}
                {/* Comment input */}
                <View style={[styles.fwdCommentRow, { borderTopColor: colors.border, backgroundColor: colorScheme === "dark" ? "#2C2C2E" : "#fff" }]}>
                  <TextInput
                    style={[styles.fwdCommentInput, { color: colors.text }]}
                    placeholder="Добавить комментарий..."
                    placeholderTextColor={colors.textSecondary}
                    value={forwardComment}
                    onChangeText={setForwardComment}
                    returnKeyType="done"
                  />
                </View>
                {/* Send button */}
                <Pressable
                  style={[styles.fwdSendBtn, { backgroundColor: colors.primary, opacity: forwardSelected.size === 0 ? 0.45 : 1 }]}
                  disabled={forwardSelected.size === 0 || forwardSending}
                  onPress={() => handleForward()}
                >
                  {forwardSending ? (
                    <ActivityIndicator color="#fff" size="small" />
                  ) : (
                    <Text style={styles.fwdSendBtnText}>
                      {forwardSelected.size > 0 ? `Отправить ${forwardSelected.size}` : "Отправить"}
                    </Text>
                  )}
                </Pressable>
                <View style={{ height: insets.bottom + 8 }} />
              </View>
            </TouchableWithoutFeedback>
          </View>
        </TouchableWithoutFeedback>
      </Modal>

      <MediaEditorModal
        assets={mediaPreviewAssets}
        visible={mediaPreviewVisible}
        caption={mediaCaption}
        onCaptionChange={setMediaCaption}
        onClose={() => { setMediaPreviewVisible(false); setMediaPreviewAssets([]); setMediaCaption(""); }}
        onSend={(editedAssets, timerOption, hdMode) => {
          setMediaPreviewVisible(false);
          setMediaPreviewAssets([]);
          confirmAndSendMedia(editedAssets, hdMode);
          setMediaCaption("");
        }}
      />

    </Reanimated.View>

    <VideoCircleRecorder
      ref={circleRecorderRef}
      visible={circleRecorderVisible}
      chatId={Number(chatId)}
      onDone={handleCircleRecorderDone}
      onOptimisticSend={(msg) => {
        setMessages(prev => {
          if (prev.find(m => m.id === msg.id)) return prev;
          return [...prev, msg];
        });
        scheduleScrollToEnd(true, 80);
      }}
      onSendError={(tempId) => {
        setMessages(prev => prev.filter(m => m.id !== tempId));
      }}
    />
    </KeyboardAvoidingView>

    {/* Chat-wide media gallery — swipe through all photos & videos */}
    <MediaGalleryViewer
      items={effectiveGalleryItems}
      startIndex={galleryStartIndex}
      visible={galleryVisible}
      onClose={() => { setGalleryVisible(false); setGalleryFallbackUri(null); }}
    />

    </SwipeBack>
  );
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function getMediaTypeLabel(type?: string): string {
  switch (type) {
    case "image": return "📷 Фото";
    case "album": return "📷 Альбом";
    case "video": return "🎥 Видео";
    case "video_note": return "⭕ Видеосообщение";
    case "audio": return "🎤 Голосовое";
    case "document": return "📄 Файл";
    default: return "";
  }
}

const styles = StyleSheet.create({
  header: {
    flexDirection: "row", alignItems: "flex-end",
    paddingBottom: 10, paddingHorizontal: 4,
    borderBottomWidth: 0.5, gap: 4,
  },
  backBtn: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  headerInfo: { flex: 1, flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 2 },
  headerText: { flex: 1 },
  headerName: { fontSize: 16, fontFamily: "Inter_600SemiBold" },
  headerStatus: { fontSize: 12, fontFamily: "Inter_400Regular", marginTop: 1 },
  headerActions: { flexDirection: "row", gap: 6, paddingRight: 8 },
  actionBtn: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center" },
  empty: { flex: 1, alignItems: "center", justifyContent: "center", paddingTop: 200 },
  emptyText: { fontSize: 14, fontFamily: "Inter_400Regular" },
  scrollDownBtn: {
    position: "absolute", bottom: 14, right: 14,
    width: 40, height: 40, borderRadius: 20,
    alignItems: "center", justifyContent: "center",
    shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.2, shadowRadius: 4, elevation: 4,
  },
  replyBar: {
    flexDirection: "row", alignItems: "center",
    paddingHorizontal: 12, paddingVertical: 8, borderTopWidth: 0.5, gap: 8,
  },
  replyIndicator: { width: 3, height: 40, borderRadius: 2 },
  replyContent: { flex: 1 },
  replyName: { fontSize: 13, fontFamily: "Inter_600SemiBold", marginBottom: 2 },
  replyText: { fontSize: 13, fontFamily: "Inter_400Regular" },
  replyClose: { padding: 4 },
  inputBar: {
    flexDirection: "row", alignItems: "flex-end",
    paddingHorizontal: 8, paddingTop: 8, borderTopWidth: 0.5, gap: 6,
  },
  inputAction: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", marginBottom: 2 },
  inputWrapper: {
    flex: 1, flexDirection: "row", alignItems: "flex-end",
    borderRadius: 20, paddingHorizontal: 14, paddingVertical: 8,
    minHeight: 40, maxHeight: 120,
  },
  input: { flex: 1, fontSize: 16, lineHeight: 22, maxHeight: 100 },
  emojiBtn: { paddingLeft: 6, paddingBottom: 2 },
  sendBtn: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", marginBottom: 2 },
  blockBar: {
    borderTopWidth: 0.5,
    paddingHorizontal: 16,
    paddingTop: 12,
    gap: 10,
    alignItems: "center",
  },
  blockInfo: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  blockText: {
    fontSize: 14,
    fontFamily: "Inter_400Regular",
  },
  blockAction: {
    width: "100%",
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 2,
  },
  blockActionText: {
    fontSize: 15,
    fontFamily: "Inter_600SemiBold",
  },
  botMenuBtn: {
    flexDirection: "row", alignItems: "center", justifyContent: "center",
    paddingVertical: 10, borderTopWidth: 0.5,
  },
  recordingBar: {
    flexDirection: "row", alignItems: "center",
    paddingHorizontal: 12, paddingTop: 10, borderTopWidth: 0.5, gap: 12,
  },
  cancelRecBtn: { padding: 6 },
  recordingInfo: { flex: 1, flexDirection: "row", alignItems: "center", gap: 8 },
  recDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: "#FF3B30" },
  recTimer: { fontSize: 18, fontFamily: "Inter_600SemiBold" },
  recLabel: { fontSize: 14, fontFamily: "Inter_400Regular" },
  sendVoiceBtn: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },

  attachOverlay: {
    flex: 1, justifyContent: "flex-end",
    backgroundColor: "rgba(0,0,0,0.4)",
  },
  attachSheet: {
    borderTopLeftRadius: 20, borderTopRightRadius: 20,
    paddingTop: 12, paddingHorizontal: 16,
  },
  attachHandle: {
    width: 36, height: 4, borderRadius: 2,
    alignSelf: "center", marginBottom: 16,
  },
  attachTitle: { fontSize: 16, fontFamily: "Inter_600SemiBold", marginBottom: 20, textAlign: "center" },
  attachGrid: {
    flexDirection: "row", flexWrap: "wrap",
    gap: 0, justifyContent: "space-around", marginBottom: 16,
  },
  attachItem: { alignItems: "center", gap: 8, width: "18%", marginBottom: 16 },
  attachIcon: { width: 56, height: 56, borderRadius: 28, alignItems: "center", justifyContent: "center" },
  attachLabel: { fontSize: 12, fontFamily: "Inter_400Regular", textAlign: "center" },
  attachCancel: {
    paddingVertical: 14, borderRadius: 14, alignItems: "center", marginBottom: 4,
  },
  attachCancelText: { fontSize: 16, fontFamily: "Inter_500Medium" },

  ctxOverlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.45)", justifyContent: "flex-end" },
  ctxSheet: { borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingTop: 10, paddingBottom: 16 },
  ctxHandle: { width: 36, height: 4, borderRadius: 2, alignSelf: "center", marginBottom: 14 },
  ctxReactions: { flexDirection: "row", justifyContent: "space-around", paddingHorizontal: 16, paddingBottom: 14 },
  ctxEmoji: { padding: 4 },
  ctxSep: { height: 0.5, marginVertical: 6, marginHorizontal: 16 },
  ctxRow: { flexDirection: "row", alignItems: "center", paddingHorizontal: 20, paddingVertical: 13, gap: 16 },
  ctxLabel: { fontFamily: "Inter_400Regular" },

  editOverlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.45)", justifyContent: "flex-end" },
  editSheet: { borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20 },
  editTitle: { fontSize: 17, fontFamily: "Inter_700Bold", marginBottom: 16 },
  editInputWrap: { borderRadius: 12, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 10, marginBottom: 16 },
  editInput: { fontSize: 16, fontFamily: "Inter_400Regular", minHeight: 60 },
  editBtns: { flexDirection: "row", gap: 12 },
  editBtnCancel: { flex: 1, height: 46, borderRadius: 12, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  editBtnSave: { flex: 1, height: 46, borderRadius: 12, alignItems: "center", justifyContent: "center" },

  joinReqBar: {
    flexDirection: "row", alignItems: "center",
    paddingHorizontal: 14, paddingVertical: 8,
    borderBottomWidth: 0.5,
  },
  joinReqText: { flex: 1, fontSize: 14, fontFamily: "Inter_400Regular" },
  joinReqClose: { padding: 4, marginLeft: 6 },
  pinnedBar: {
    flexDirection: "row", alignItems: "center",
    paddingHorizontal: 12, paddingVertical: 8,
    borderBottomWidth: 0.5, gap: 10,
  },
  pinnedIndicator: { width: 3, height: 36, borderRadius: 2 },
  pinnedLabel: { fontSize: 11, fontFamily: "Inter_600SemiBold", marginBottom: 2 },
  pinnedText: { fontSize: 13, fontFamily: "Inter_400Regular" },
  pinnedClose: { padding: 6 },

  fwdOverlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.45)", justifyContent: "flex-end" },
  fwdSheet: { borderTopLeftRadius: 20, borderTopRightRadius: 20, overflow: "hidden" },
  fwdHandle: { width: 36, height: 4, borderRadius: 2, backgroundColor: "rgba(128,128,128,0.4)", alignSelf: "center", marginTop: 10, marginBottom: 6 },
  fwdHeaderRow: { flexDirection: "row", alignItems: "center", paddingHorizontal: 18, paddingVertical: 12 },
  fwdTitle: { fontSize: 17, fontFamily: "Inter_700Bold" },
  fwdSelectedRow: { flexGrow: 0, paddingVertical: 6 },
  fwdGrid: { flexDirection: "row", flexWrap: "wrap", paddingHorizontal: 12, paddingTop: 8, paddingBottom: 4, gap: 4 },
  fwdGridItem: { width: "18.5%", alignItems: "center", marginBottom: 10 },
  fwdGridAvatar: { borderRadius: 32, overflow: "hidden" },
  fwdGridCheck: {
    position: "absolute", bottom: 0, right: 0, width: 22, height: 22,
    borderRadius: 11, backgroundColor: "#2AABEE",
    alignItems: "center", justifyContent: "center",
    borderWidth: 2, borderColor: "#fff",
  },
  fwdSelBadge: {
    position: "absolute", bottom: 0, right: 0, width: 20, height: 20,
    borderRadius: 10, backgroundColor: "#FF3B30",
    alignItems: "center", justifyContent: "center",
    borderWidth: 2, borderColor: "#fff",
  },
  fwdGridName: { fontSize: 11, fontFamily: "Inter_400Regular", textAlign: "center", marginTop: 4 },
  fwdCommentRow: { flexDirection: "row", alignItems: "center", borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 16, paddingVertical: 10 },
  fwdCommentInput: { flex: 1, fontSize: 15, fontFamily: "Inter_400Regular", minHeight: 36, maxHeight: 80 },
  fwdSendBtn: { marginHorizontal: 16, marginTop: 10, borderRadius: 22, paddingVertical: 13, alignItems: "center", justifyContent: "center" },
  fwdSendBtnText: { color: "#fff", fontSize: 16, fontFamily: "Inter_600SemiBold" },
  fwdItem: { flexDirection: "row", alignItems: "center", paddingHorizontal: 20, paddingVertical: 12, gap: 14 },
  fwdChatName: { fontSize: 15, fontFamily: "Inter_400Regular", flex: 1 },

  mediaPreviewHeader: {
    flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    paddingHorizontal: 8, paddingBottom: 8,
  },
  mediaPreviewClose: { padding: 8 },
  mediaPreviewCounter: {
    color: "#fff", fontSize: 16, fontFamily: "Inter_600SemiBold",
  },
  commentBtn: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginTop: 6,
    marginLeft: 0,
    marginRight: -14,
    marginBottom: -6,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "rgba(255,255,255,0.12)",
    gap: 6,
  },
  commentBtnText: {
    fontSize: 13,
    color: "#A78BFA",
    fontFamily: "Inter_500Medium",
  },
  mediaThumbRow: { height: 72, paddingVertical: 8 },
  mediaThumb: {
    width: 56, height: 56, borderRadius: 8, borderWidth: 1.5, borderColor: "transparent",
  },
  pendingThumbRow: {
    borderBottomWidth: 0.5,
  },
  pendingThumbWrap: {
    position: "relative",
    width: 72, height: 72, borderRadius: 10, overflow: "hidden",
  },
  pendingThumb: {
    width: 72, height: 72, borderRadius: 10,
  },
  pendingThumbRemove: {
    position: "absolute", top: 2, right: 2,
    backgroundColor: "rgba(0,0,0,0.45)", borderRadius: 9,
  },
  pendingThumbAdd: {
    width: 72, height: 72, borderRadius: 10,
    alignItems: "center", justifyContent: "center",
  },
  mediaCaptionRow: {
    flexDirection: "row", alignItems: "flex-end", gap: 10,
    paddingHorizontal: 12, paddingTop: 10,
    backgroundColor: "rgba(0,0,0,0.6)",
  },
  mediaCaptionInput: {
    flex: 1, minHeight: 44, maxHeight: 120, fontSize: 15,
    fontFamily: "Inter_400Regular", paddingHorizontal: 14, paddingVertical: 10,
    backgroundColor: "rgba(255,255,255,0.12)", borderRadius: 22, color: "#fff",
  },
  mediaSendBtn: {
    width: 44, height: 44, borderRadius: 22,
    alignItems: "center", justifyContent: "center", flexShrink: 0,
  },
});
