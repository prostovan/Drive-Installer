"use no memo";
import React, { useEffect, useState, useRef, useCallback, useMemo } from "react";
import { InteractionManager } from "react-native";
import {
  View, Text, StyleSheet, Animated, PanResponder,
  ActivityIndicator, useColorScheme, Alert,
  Modal, TextInput, FlatList, Dimensions, ActionSheetIOS, Platform, Share, Clipboard,
} from "react-native";
import { SwipeAwarePressable as Pressable } from "@/components/SwipeAwarePressable";
import { BlurView } from "expo-blur";
import { Image } from "expo-image";
import { useLocalSearchParams, useRouter, useFocusEffect } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons, Feather } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { LinearGradient } from "expo-linear-gradient";
import { VideoView } from "expo-video";
import { Video, ResizeMode } from "expo-av";
import { useProfileVideo } from "@/lib/profileVideoContext";
import { getOrCreateProfileVideoPlayer, prefetchProfileVideo } from "@/lib/profileVideoCache";
import * as ImagePicker from "expo-image-picker";
import { api, ApiUser, ApiMessage, ApiChat, ApiStory, getMediaUrl, uploadFile, getToken } from "@/lib/api";
import { getSocket } from "@/lib/socket";
import { getDisplayName, getDisplayAvatarUrl, removeContactOverride, getContactOverride, setContactOverrideLocal } from "@/lib/contactOverrides";
import { useAuth } from "@/lib/auth";
import Colors from "@/constants/colors";
import { getAvatarColor } from "@/lib/utils";
import { SwipeBack, SwipeBackHandle } from "@/components/SwipeBack";
import { getCachedUser, setCachedUser, getCachedAvatars, setCachedAvatars, getCachedPhotos, setCachedPhotos, CachedAvatar } from "@/lib/userCache";
import { OwnStoryViewer } from "@/components/OwnStoryViewer";
import * as VideoThumbnails from "expo-video-thumbnails";

const { width: SCREEN_W, height: SCREEN_H } = Dimensions.get("window");

/** Grid tile for own stories — handles video (loads thumbnail) and image (with error fallback). */
// Module-level thumbnail cache: prevents re-extraction every time the
// profile screen re-mounts (was a major source of lag on accounts with
// many video stories).
const STORY_THUMB_CACHE = new Map<string, string>();
const STORY_THUMB_INFLIGHT = new Map<string, Promise<string | null>>();

function getCachedStoryThumb(url: string): Promise<string | null> {
  const cached = STORY_THUMB_CACHE.get(url);
  if (cached) return Promise.resolve(cached);
  const inflight = STORY_THUMB_INFLIGHT.get(url);
  if (inflight) return inflight;
  const p = VideoThumbnails.getThumbnailAsync(url, { time: 0, quality: 0.4 })
    .then(({ uri }) => { STORY_THUMB_CACHE.set(url, uri); return uri; })
    .catch(() => null)
    .finally(() => { STORY_THUMB_INFLIGHT.delete(url); });
  STORY_THUMB_INFLIGHT.set(url, p);
  return p;
}

function StoryGridTile({ story, size, onPress }: {
  story: { id: number; mediaUrl: string; type: string; viewCount: number };
  size: number;
  onPress: () => void;
}) {
  const isVideo = story.type === "video" || story.type === "pairedVideo";
  // Synchronously read from cache so subsequent visits paint with no flash
  const initialThumb = isVideo && story.mediaUrl ? (STORY_THUMB_CACHE.get(story.mediaUrl) ?? null) : null;
  const [thumbUri, setThumbUri] = useState<string | null>(initialThumb);
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setThumbUri(isVideo && story.mediaUrl ? (STORY_THUMB_CACHE.get(story.mediaUrl) ?? null) : null);
    setImgError(false);
  }, [story.id, isVideo, story.mediaUrl]);

  useEffect(() => {
    if (!isVideo || !story.mediaUrl) return;
    if (STORY_THUMB_CACHE.has(story.mediaUrl)) return;
    let cancelled = false;
    // Defer thumbnail extraction off the entry animation so the screen
    // opens smoothly before doing N native bridge calls.
    const task = InteractionManager.runAfterInteractions(() => {
      getCachedStoryThumb(story.mediaUrl).then(uri => {
        if (!cancelled && uri) setThumbUri(uri);
      });
    });
    return () => { cancelled = true; task.cancel?.(); };
  }, [isVideo, story.mediaUrl]);

  // Tile base: always dark background so no grey ever shows
  const tileStyle = {
    width: size,
    height: size,
    backgroundColor: "#1a1a1a",
    overflow: "hidden" as const,
  };

  return (
    <Pressable
      style={({ pressed }) => [tileStyle, { opacity: pressed ? 0.8 : 1 }]}
      onPress={onPress}
    >
      {isVideo ? (
        thumbUri ? (
          <Image source={{ uri: thumbUri }} style={{ width: "100%", height: "100%" }} contentFit="cover" />
        ) : (
          // Dark placeholder with camera icon while thumbnail loads or if it fails
          <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
            <Ionicons name="videocam" size={28} color="rgba(255,255,255,0.35)" />
          </View>
        )
      ) : (
        // Image story
        <>
          {!imgError && (
            <Image
              source={{ uri: story.mediaUrl }}
              style={{ width: "100%", height: "100%" }}
              contentFit="cover"
              onError={() => setImgError(true)}
            />
          )}
          {/* Show icon overlay if error OR if not loaded yet (dark bg already showing via tileStyle) */}
          {imgError && (
            <View style={{ ...StyleSheet.absoluteFillObject, alignItems: "center", justifyContent: "center" }}>
              <Ionicons name="image-outline" size={28} color="rgba(255,255,255,0.35)" />
            </View>
          )}
        </>
      )}

      {/* Play badge for videos */}
      {isVideo && (
        <View style={{ position: "absolute", bottom: 4, right: 4, backgroundColor: "rgba(0,0,0,0.65)", borderRadius: 4, padding: 3 }}>
          <Ionicons name="play" size={10} color="#fff" />
        </View>
      )}
      {/* View count */}
      <View style={{ position: "absolute", bottom: 4, left: 6, flexDirection: "row", alignItems: "center", gap: 3 }}>
        <Ionicons name="eye-outline" size={11} color="rgba(255,255,255,0.85)" />
        <Text style={{ color: "rgba(255,255,255,0.85)", fontSize: 10, fontFamily: "Inter_500Medium" }}>{story.viewCount}</Text>
      </View>
    </Pressable>
  );
}

const CONNECT_LOGO = require("../assets/connect_logo_transparent.png");

function getFirstMediaUrl(msg: ApiMessage): string {
  if (msg.type === "album" && msg.mediaUrl) {
    try {
      const raw = msg.mediaUrl.trim();
      const arr: string[] = JSON.parse(raw);
      if (Array.isArray(arr) && arr.length > 0) return getMediaUrl(arr[0]);
    } catch {}
  }
  return getMediaUrl(msg.mediaUrl || "");
}

function getAlbumCount(msg: ApiMessage): number {
  if (msg.type !== "album" || !msg.mediaUrl) return 1;
  try {
    const arr = JSON.parse(msg.mediaUrl);
    return Array.isArray(arr) ? arr.length : 1;
  } catch { return 1; }
}

function MediaThumbCell({ url, isAlbum, colors }: { url: string; isAlbum: boolean; colors: typeof Colors.light }) {
  const [errored, setErrored] = useState(false);
  if (errored) {
    return (
      <View style={{ width: "100%", height: "100%", alignItems: "center", justifyContent: "center", backgroundColor: colors.surface }}>
        <Ionicons name="image-outline" size={28} color={colors.textSecondary} style={{ opacity: 0.35 }} />
      </View>
    );
  }
  return (
    <Image
      source={{ uri: url }}
      style={{ width: "100%", height: "100%" }}
      contentFit="cover"
      cachePolicy="memory-disk"
      onError={() => setErrored(true)}
    />
  );
}

const FLOATING_LOGOS = [
  { x: SCREEN_W * 0.03,  y: 10,  size: 32, opacity: 0.13, rotate: "-18deg", factor: 0.30 },
  { x: SCREEN_W * 0.30,  y: 5,   size: 22, opacity: 0.10, rotate:  "28deg", factor: 0.25 },
  { x: SCREEN_W * 0.58,  y: 8,   size: 38, opacity: 0.08, rotate:  "-8deg", factor: 0.42 },
  { x: SCREEN_W * 0.82,  y: 4,   size: 26, opacity: 0.11, rotate:  "16deg", factor: 0.50 },
  { x: SCREEN_W * 0.15,  y: 62,  size: 20, opacity: 0.09, rotate: "-32deg", factor: 0.20 },
  { x: SCREEN_W * 0.44,  y: 55,  size: 30, opacity: 0.12, rotate:  "22deg", factor: 0.35 },
  { x: SCREEN_W * 0.70,  y: 52,  size: 24, opacity: 0.10, rotate: "-14deg", factor: 0.28 },
  { x: SCREEN_W * 0.88,  y: 68,  size: 36, opacity: 0.07, rotate:  "35deg", factor: 0.45 },
  { x: SCREEN_W * 0.02,  y: 118, size: 28, opacity: 0.11, rotate:  "12deg", factor: 0.22 },
  { x: SCREEN_W * 0.25,  y: 110, size: 40, opacity: 0.08, rotate: "-20deg", factor: 0.38 },
  { x: SCREEN_W * 0.52,  y: 120, size: 22, opacity: 0.13, rotate:  "40deg", factor: 0.30 },
  { x: SCREEN_W * 0.75,  y: 105, size: 32, opacity: 0.09, rotate: "-10deg", factor: 0.48 },
  { x: SCREEN_W * 0.05,  y: 178, size: 24, opacity: 0.10, rotate:  "25deg", factor: 0.18 },
  { x: SCREEN_W * 0.32,  y: 170, size: 34, opacity: 0.08, rotate: "-28deg", factor: 0.40 },
  { x: SCREEN_W * 0.60,  y: 175, size: 20, opacity: 0.12, rotate:  "15deg", factor: 0.32 },
  { x: SCREEN_W * 0.84,  y: 165, size: 30, opacity: 0.09, rotate: "-38deg", factor: 0.44 },
  { x: SCREEN_W * 0.16,  y: 232, size: 36, opacity: 0.07, rotate:  "30deg", factor: 0.24 },
  { x: SCREEN_W * 0.42,  y: 228, size: 22, opacity: 0.11, rotate: "-15deg", factor: 0.36 },
  { x: SCREEN_W * 0.67,  y: 235, size: 28, opacity: 0.09, rotate:  "20deg", factor: 0.50 },
  { x: SCREEN_W * 0.88,  y: 225, size: 42, opacity: 0.07, rotate: "-25deg", factor: 0.28 },
];

export default function UserProfileScreen() {
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? "light"];
  const isDark = colorScheme === "dark";
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { userId, name, chatId, avatarUrl: avatarParam } = useLocalSearchParams<{
    userId: string; name: string; chatId: string; avatarUrl: string;
  }>();
  const globalVideoPlayer = useProfileVideo();

  // Pre-warm a video player from cached user (synchronous on mount), so the
  // background video starts playing immediately on screen open.
  const initialCachedUser = useRef(getCachedUser(Number(userId))).current;
  if (initialCachedUser?.avatarVideoUrl) {
    getOrCreateProfileVideoPlayer(getMediaUrl(initialCachedUser.avatarVideoUrl));
  }

  // Initialize from cache — profile opens instantly without loading spinner
  const [user, setUser] = useState<ApiUser | null>(() => getCachedUser(Number(userId)));
  const [loading, setLoading] = useState(false);
  const [addingContact, setAddingContact] = useState(false);
  const [contactAdded, setContactAdded] = useState(false);
  const [contactRecord, setContactRecord] = useState<any>(null);
  const [removingContact, setRemovingContact] = useState(false);
  const [blockStatus, setBlockStatus] = useState<{ iBlockedThem: boolean; theyBlockedMe: boolean } | null>(null);
  const [blockLoading, setBlockLoading] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [openingChat, setOpeningChat] = useState(false);
  const [usernameOverlayVisible, setUsernameOverlayVisible] = useState(false);
  const [usernameCardPos, setUsernameCardPos] = useState({ x: 0, y: 0, width: 0, height: 0 });
  const usernameRowRef = useRef<View>(null);
  const dotsButtonRef = useRef<View>(null);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const moreMenuAnim = useRef(new Animated.Value(0)).current;
  const [moreMenuPos, setMoreMenuPos] = useState({ top: 200, right: 12 });
  const moreMenuVisibleRef = useRef(false);
  const [moreMenuHovered, setMoreMenuHovered] = useState<string | null>(null);
  const moreMenuHoveredRef = useRef<string | null>(null);
  const moreMenuPanMoveRef = useRef((_y: number, _x: number) => {});
  const moreMenuPanReleaseRef = useRef(() => {});
  const moreMenuPanTerminateRef = useRef(() => {});
  const moreMenuPosRef = useRef({ top: 200, right: 12, left: 0 });
  const MM_ITEM_H = 65;
  const moreMenuPan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => moreMenuVisibleRef.current,
      onStartShouldSetPanResponderCapture: () => moreMenuVisibleRef.current,
      onMoveShouldSetPanResponder: () => moreMenuVisibleRef.current,
      onMoveShouldSetPanResponderCapture: () => moreMenuVisibleRef.current,
      onPanResponderGrant: (e) => moreMenuPanMoveRef.current(e.nativeEvent.pageY, e.nativeEvent.pageX),
      onPanResponderMove: (e) => moreMenuPanMoveRef.current(e.nativeEvent.pageY, e.nativeEvent.pageX),
      onPanResponderRelease: () => moreMenuPanReleaseRef.current(),
      onPanResponderTerminate: () => moreMenuPanTerminateRef.current(),
    })
  ).current;
  const [reportModalVisible, setReportModalVisible] = useState(false);
  const [reportSelected, setReportSelected] = useState<string | null>(null);
  const [reportOtherText, setReportOtherText] = useState("");
  const [reportSubmitting, setReportSubmitting] = useState(false);
  const [reportToastVisible, setReportToastVisible] = useState(false);
  const reportToastAnim = useRef(new Animated.Value(0)).current;

  const [photoVisible, setPhotoVisible] = useState(false);
  const [userPhotos, setUserPhotos] = useState<string[]>(() => {
    const cached = getCachedPhotos(Number(userId));
    if (cached && cached.length > 0) return cached;
    const cu = getCachedUser(Number(userId));
    if (cu?.avatarUrl) return [getMediaUrl(cu.avatarUrl)];
    return [];
  });
  const [userAvatarData, setUserAvatarData] = useState<CachedAvatar[]>(
    () => getCachedAvatars(Number(userId)) ?? []
  );
  const [photoIndex, setPhotoIndex] = useState(0);
  const [deletingPhoto, setDeletingPhoto] = useState(false);
  const [ownStories, setOwnStories] = useState<ApiStory[]>([]);
  const [viewingStoryIdx, setViewingStoryIdx] = useState<number | null>(null);
  const [activePublicationTab, setActivePublicationTab] = useState<"publications" | "gifts">("publications");
  const photosListRef = useRef<FlatList>(null);
  const [searchVisible, setSearchVisible] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<ApiMessage[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [allMessages, setAllMessages] = useState<ApiMessage[]>([]);
  const [activeMediaTab, setActiveMediaTab] = useState<"Медиа" | "Файлы" | "Голосовые" | "Кружки">("Медиа");
  const [chatMediaMsgs, setChatMediaMsgs] = useState<ApiMessage[]>([]);
  const [chatVoiceMsgs, setChatVoiceMsgs] = useState<ApiMessage[]>([]);
  const [chatVideoNotes, setChatVideoNotes] = useState<ApiMessage[]>([]);
  const [mediaLoaded, setMediaLoaded] = useState(false);
  const [showVerifiedModal, setShowVerifiedModal] = useState(false);

  const [mediaViewVisible, setMediaViewVisible] = useState(false);
  const [mediaViewIndex, setMediaViewIndex] = useState(0);
  const mediaViewListRef = useRef<FlatList>(null);
  const [mediaForwardVisible, setMediaForwardVisible] = useState(false);
  const [mediaForwardChats, setMediaForwardChats] = useState<ApiChat[]>([]);
  const [mediaForwardLoading, setMediaForwardLoading] = useState(false);
  const [mediaForwardedToast, setMediaForwardedToast] = useState(false);
  const mediaForwardToastAnim = useRef(new Animated.Value(0)).current;

  const { user: me, refreshUser } = useAuth();
  const isOwnProfile = me?.id === Number(userId);

  const [botEditVisible, setBotEditVisible] = useState(false);
  const [botEditName, setBotEditName] = useState("");
  const [botEditBio, setBotEditBio] = useState("");
  const [botEditAvatarUri, setBotEditAvatarUri] = useState<string | null>(null);
  const [botEditAvatarPath, setBotEditAvatarPath] = useState<string | null>(null);
  const [botEditSaving, setBotEditSaving] = useState(false);
  const [botAvatarUploading, setBotAvatarUploading] = useState(false);

  const isHomiscr = me?.id === 2;
  const canEditBot = isHomiscr && user?.isBot === true;

  const openBotEdit = () => {
    setBotEditName(user?.firstName || "");
    setBotEditBio(user?.bio || "");
    setBotEditAvatarUri(null);
    setBotEditAvatarPath(null);
    setBotEditVisible(true);
  };

  const pickBotAvatar = async () => {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== "granted") { Alert.alert("Нет доступа к галерее"); return; }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"] as any,
      quality: 0.85, allowsEditing: true, aspect: [1, 1],
    });
    if (result.canceled || !result.assets[0]) return;
    const asset = result.assets[0];
    setBotEditAvatarUri(asset.uri);
    setBotAvatarUploading(true);
    try {
      const uploaded = await uploadFile(asset.uri, "image/jpeg", `bot_avatar_${Date.now()}.jpg`);
      setBotEditAvatarPath(uploaded.objectPath);
    } catch {
      Alert.alert("Ошибка", "Не удалось загрузить фото");
      setBotEditAvatarUri(null);
    } finally {
      setBotAvatarUploading(false);
    }
  };

  const saveBotEdit = async () => {
    setBotEditSaving(true);
    try {
      const payload: any = {};
      if (botEditName.trim()) payload.firstName = botEditName.trim();
      if (botEditBio !== undefined) payload.bio = botEditBio;
      if (botEditAvatarPath) payload.avatarUrl = botEditAvatarPath;
      const endpoint = user?.username === "support" ? "/users/support-bot" : "/users/bot";
      const updated = await api.put<ApiUser>(endpoint, payload);
      setUser(updated);
      setBotEditVisible(false);
    } catch (e) {
      Alert.alert("Ошибка", "Не удалось сохранить изменения");
    } finally {
      setBotEditSaving(false);
    }
  };

  const scrollY = useRef(new Animated.Value(0)).current;
  const searchInputRef = useRef<TextInput>(null);

  // Coordinates SwipeBack entry animation with API work (mirrors chat/[id].tsx).
  // The slide-in animation runs ~280ms; firing 5 parallel API requests + their
  // cascading setState calls during that window causes JS-thread stalls and
  // makes the profile open feel laggy. We defer the API work until after the
  // spring completes — the cached data (user/avatars/photos) is already painted
  // and the background video player was pre-warmed synchronously above, so the
  // user sees the full profile immediately while fresh data lands silently.
  const swipeReadyRef = useRef(false);
  const pendingApiLoadRef = useRef<(() => void) | null>(null);
  // mountHeavySections gates the publications / media-tabs section (story
  // grid, media grid, voice/video-note lists). Those iterate over potentially
  // dozens of items and rendering them during the slide-in pushes mount cost
  // up dramatically. We render only the header + hero + action buttons during
  // the slide; the heavy below-the-fold content mounts after onReady fires.
  const [mountHeavySections, setMountHeavySections] = useState(false);
  const onSwipeReady = useCallback(() => {
    swipeReadyRef.current = true;
    setMountHeavySections(true);
    const pending = pendingApiLoadRef.current;
    if (pending) {
      pendingApiLoadRef.current = null;
      pending();
    }
  }, []);

  useEffect(() => {
    if (!userId) return;
    const uid = Number(userId);

    const runApiLoad = () => {
    // Fire ALL requests in parallel immediately — no chaining.
    api.get<ApiUser>(`/users/${userId}`).then(u => {
      setUser(u);
      setCachedUser(u);
      if (u?.avatarVideoUrl) {
        prefetchProfileVideo(getMediaUrl(u.avatarVideoUrl));
      }
      // Fallback photo from user.avatarUrl if no avatars list yet
      if (u?.avatarUrl && !getCachedPhotos(uid)) {
        const url = getMediaUrl(u.avatarUrl);
        setUserPhotos(prev => prev.length === 0 ? [url] : prev);
        Image.prefetch(url);
      }
      setLoading(false);
    }).catch(() => setLoading(false));

    api.get<{ iBlockedThem: boolean; theyBlockedMe: boolean }>(`/blocks/check/${userId}`)
      .then(bs => { if (bs) setBlockStatus(bs); }).catch(() => {});

    api.get<any[]>("/contacts").then(contacts => {
      if (Array.isArray(contacts)) {
        const found = contacts.find((c: any) => c.contactUserId === uid);
        setContactAdded(!!found);
        setContactRecord(found || null);
      }
    }).catch(() => {});

    if (chatId) {
      api.get<ApiChat>(`/chats/${chatId}`)
        .then(chat => { if (chat) setIsMuted(chat.isMuted || false); })
        .catch(() => {});
      if (!mediaLoaded) {
        api.get<ApiMessage[]>(`/chats/${chatId}/messages`).then(msgs => {
          const nonDeleted = msgs.filter(m => !m.isDeleted);
          setChatMediaMsgs(nonDeleted.filter(m => ["image", "video", "album"].includes(m.type) && m.mediaUrl));
          setChatVoiceMsgs(nonDeleted.filter(m => m.type === "audio" && m.mediaUrl));
          setChatVideoNotes(nonDeleted.filter(m => m.type === "video_note" && m.mediaUrl));
          setAllMessages(nonDeleted.filter(m => m.type === "text" && m.content));
          setMediaLoaded(true);
        }).catch(() => {});
      }
    }

    // Real-time online status updates for this user
    let statusSock: any = null;
    let cancelledStatus = false;
    (async () => {
      const token = await getToken();
      if (!token || cancelledStatus) return;
      const sock = getSocket(token);
      statusSock = sock;
      const onStatus = (data: { userId: number; isOnline: boolean; lastSeen: string | null }) => {
        if (data.userId !== uid) return;
        setUser(prev => prev ? { ...prev, isOnline: data.isOnline, lastSeen: (data.lastSeen ?? undefined) as any } : prev);
      };
      sock.on("user_status", onStatus);
      (statusSock as any)._onStatus = onStatus;
    })();

    // Avatars list — runs in parallel with user fetch (no longer chained)
    api.get<CachedAvatar[]>(`/users/${userId}/avatars`).then(avatars => {
      if (Array.isArray(avatars) && avatars.length > 0) {
        const photos = avatars.map(a => getMediaUrl(a.avatarUrl));
        setUserAvatarData(avatars);
        setUserPhotos(photos);
        setCachedAvatars(uid, avatars);
        setCachedPhotos(uid, photos);
        // Prefetch only the first few — full gallery prefetch can fire dozens
        // of network requests and blow expo-image's memory cache, which
        // visibly stalls the screen on accounts with many avatars.
        photos.slice(0, 3).forEach(p => Image.prefetch(p));
        // Defer the rest until after entry animation finishes
        if (photos.length > 3) {
          InteractionManager.runAfterInteractions(() => {
            photos.slice(3).forEach(p => Image.prefetch(p));
          });
        }
      }
    }).catch(() => {});
    }; // end runApiLoad

    if (swipeReadyRef.current) {
      // Re-focus path: animation already finished, run immediately
      runApiLoad();
    } else {
      // First open: queue until SwipeBack reports the spring is done
      pendingApiLoadRef.current = runApiLoad;
      // Safety net: if onReady never fires (interrupted spring, etc.), make
      // sure the API still gets loaded after a short delay so the screen
      // doesn't sit on stale cache forever.
      setTimeout(() => {
        if (swipeReadyRef.current) return;
        swipeReadyRef.current = true;
        setMountHeavySections(true);
        const pending = pendingApiLoadRef.current;
        pendingApiLoadRef.current = null;
        if (pending) pending();
      }, 400);
    }
  }, [userId]);

  // Load own stories for publications section
  const fetchOwnStories = useCallback(async () => {
    try {
      const data = await api.get<any[]>("/stories/mine");
      setOwnStories(data.map((s: any) => ({ ...s, mediaUrl: getMediaUrl(s.mediaUrl) })));
    } catch { setOwnStories([]); }
  }, []);

  useEffect(() => {
    if (isOwnProfile) fetchOwnStories();
  }, [isOwnProfile, fetchOwnStories]);

  // Pause the avatar background video while the screen is not focused so
  // the GPU/decoder isn't burning cycles on a video the user can't see.
  // The player itself stays in the cache, so coming back is instant — we
  // just resume play() without recreating the player or re-buffering.
  useFocusEffect(useCallback(() => {
    const videoUrl = user?.avatarVideoUrl ? getMediaUrl(user.avatarVideoUrl) : null;
    if (!videoUrl) return;
    const player = (isOwnProfile && globalVideoPlayer)
      ? globalVideoPlayer
      : getOrCreateProfileVideoPlayer(videoUrl);
    if (player) {
      try { player.play(); } catch {}
    }
    return () => {
      if (player) {
        try { player.pause(); } catch {}
      }
    };
  }, [user?.avatarVideoUrl, isOwnProfile, globalVideoPlayer]));

  // Refresh publications when returning from story-creator
  useFocusEffect(useCallback(() => {
    if (isOwnProfile) {
      fetchOwnStories();
      // Sync fresh profile data (profileEmoji, profileColor, etc.) from auth context
      // which was updated by refreshUser() after saving settings
      if (me) {
        setUser(prev => prev ? { ...prev, ...(me as any) } : prev);
      }
    } else {
      // Refresh contact record after returning from add/edit modal
      const uid = Number(userId);
      if (uid) {
        api.get<any[]>("/contacts").then(contacts => {
          if (Array.isArray(contacts)) {
            const found = contacts.find((c: any) => c.contactUserId === uid || c.user?.id === uid);
            setContactAdded(!!found);
            setContactRecord(found || null);
          }
        }).catch(() => {});
      }
    }
  }, [isOwnProfile, fetchOwnStories, me, userId]));

  const fullName = user
    ? (getDisplayName(user) || `${user.firstName}${user.lastName ? " " + user.lastName : ""}`)
    : name || "Пользователь";

  const handleDeletePhoto = () => {
    const avatarObj = userAvatarData[photoIndex];
    if (!avatarObj) return;
    Alert.alert(
      "Удалить фото",
      "Удалить это фото из профиля?",
      [
        { text: "Отмена", style: "cancel" },
        {
          text: "Удалить", style: "destructive", onPress: async () => {
            setDeletingPhoto(true);
            try {
              await api.delete(`/users/me/avatars/${avatarObj.id}`);
              const newAvatarData = userAvatarData.filter((_, i) => i !== photoIndex);
              const newPhotos = userPhotos.filter((_, i) => i !== photoIndex);
              setUserAvatarData(newAvatarData);
              setUserPhotos(newPhotos);
              const newIndex = Math.min(photoIndex, newPhotos.length - 1);
              setPhotoIndex(Math.max(0, newIndex));
              if (newPhotos.length === 0) setPhotoVisible(false);
              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
              await refreshUser();
            } catch (e: any) {
              Alert.alert("Ошибка", e.message || "Не удалось удалить фото");
            } finally {
              setDeletingPhoto(false);
            }
          },
        },
      ]
    );
  };

  const handleSetMainPhoto = async () => {
    const avatarObj = userAvatarData[photoIndex];
    if (!avatarObj || avatarObj.isMain) return;
    try {
      await api.put(`/users/me/avatars/${avatarObj.id}/main`, {});
      setUserAvatarData(prev => prev.map((a, i) => ({ ...a, isMain: i === photoIndex })));
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      await refreshUser();
    } catch (e: any) {
      Alert.alert("Ошибка", "Не удалось установить главным");
    }
  };

  const profileColor = (user as any)?.profileColor ?? null;
  const avatarColor = profileColor ?? getAvatarColor(Number(userId) || 0);

  const headerOpacity = scrollY.interpolate({
    inputRange: [0, 120, 180],
    outputRange: [0, 0, 1],
    extrapolate: "clamp",
  });

  const avatarScale = scrollY.interpolate({
    inputRange: [-60, 0, 100],
    outputRange: [1.15, 1, 0.7],
    extrapolate: "clamp",
  });

  const avatarTranslateY = scrollY.interpolate({
    inputRange: [0, 160],
    outputRange: [0, -30],
    extrapolate: "clamp",
  });

  // Memoise — was recreating 20 Animated interpolations on every state
  // update (online status, contacts, stories, etc.) which forced a JS-side
  // diff for the entire hero parallax layer.
  const logoParallax = useMemo(() =>
    FLOATING_LOGOS.map(logo =>
      scrollY.interpolate({
        inputRange: [-80, 0, 300],
        outputRange: [-(80 * (1 - logo.factor)), 0, 300 * (1 - logo.factor)],
        extrapolate: "clamp",
      })
    ),
    [scrollY]
  );

  const handleAddContact = () => {
    if (!user || addingContact || removingContact) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const params: Record<string, string> = {
      userId: String(user.id),
      firstName: user.firstName || "",
      lastName: user.lastName || "",
      avatarUrl: user.avatarUrl || "",
      isEdit: contactAdded ? "1" : "0",
    };
    if (contactRecord) {
      if (contactRecord.customFirstName) params.initialFirst = contactRecord.customFirstName;
      if (contactRecord.customLastName) params.initialLast = contactRecord.customLastName;
      if (contactRecord.customAvatarUrl) params.initialAvatar = contactRecord.customAvatarUrl;
      if (contactRecord.note) params.initialNote = contactRecord.note;
      params.initialShowPhone = contactRecord.showPhone === false ? "0" : "1";
    }
    router.push({ pathname: "/add-contact", params } as any);
  };

  const handleRemoveContact = () => {
    if (!user || removingContact || addingContact) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    Alert.alert(
      "Удалить из контактов",
      `Удалить ${fullName} из контактов?`,
      [
        { text: "Отмена", style: "cancel" },
        {
          text: "Удалить", style: "destructive",
          onPress: async () => {
            setRemovingContact(true);
            try {
              await api.delete(`/contacts/${user.id}`);
              removeContactOverride(user.id);
              setContactAdded(false);
              setContactRecord(null);
              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            } catch {
              Alert.alert("Ошибка", "Не удалось удалить контакт");
            } finally {
              setRemovingContact(false);
            }
          },
        },
      ]
    );
  };

  const handleBlock = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
    if (blockStatus?.iBlockedThem) {
      Alert.alert("Разблокировать", `Разблокировать ${fullName}?`, [
        { text: "Отмена", style: "cancel" },
        {
          text: "Разблокировать",
          onPress: async () => {
            setBlockLoading(true);
            try {
              await api.delete(`/blocks/${userId}`);
              setBlockStatus(bs => bs ? { ...bs, iBlockedThem: false } : null);
            } catch {
              Alert.alert("Ошибка", "Не удалось разблокировать");
            } finally { setBlockLoading(false); }
          },
        },
      ]);
    } else {
      Alert.alert("Заблокировать", `Заблокировать ${fullName}? Этот пользователь не сможет писать вам.`, [
        { text: "Отмена", style: "cancel" },
        {
          text: "Заблокировать", style: "destructive",
          onPress: async () => {
            setBlockLoading(true);
            try {
              await api.post("/blocks", { userId: Number(userId) });
              setBlockStatus(bs => ({ iBlockedThem: true, theyBlockedMe: bs?.theyBlockedMe || false }));
            } catch {
              Alert.alert("Ошибка", "Не удалось заблокировать");
            } finally { setBlockLoading(false); }
          },
        },
      ]);
    }
  };

  const handleAddStory = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    router.push("/story-creator" as any);
  };

  const handleMute = async () => {
    if (!chatId) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      await api.post(`/chats/${chatId}/mute`, {});
      setIsMuted(prev => !prev);
    } catch { Alert.alert("Ошибка", "Не удалось изменить уведомления"); }
  };

  const handleSearch = async () => {
    Haptics.selectionAsync();
    setSearchVisible(true);
    if (!chatId) return;
    if (allMessages.length > 0) { setTimeout(() => searchInputRef.current?.focus(), 300); return; }
    setSearchLoading(true);
    try {
      const msgs = await api.get<ApiMessage[]>(`/chats/${chatId}/messages`);
      const nonDeleted = msgs.filter(m => !m.isDeleted);
      setAllMessages(nonDeleted.filter(m => m.type === "text" && m.content));
      setChatMediaMsgs(nonDeleted.filter(m => ["image", "video", "album"].includes(m.type) && m.mediaUrl));
      setChatVoiceMsgs(nonDeleted.filter(m => m.type === "audio" && m.mediaUrl));
      setChatVideoNotes(nonDeleted.filter(m => m.type === "video_note" && m.mediaUrl));
      setMediaLoaded(true);
    } catch {}
    setSearchLoading(false);
    setTimeout(() => searchInputRef.current?.focus(), 300);
  };

  const handleSearchQuery = useCallback((q: string) => {
    setSearchQuery(q);
    if (!q.trim()) { setSearchResults([]); return; }
    const lower = q.toLowerCase();
    setSearchResults(allMessages.filter(m => m.content?.toLowerCase().includes(lower)));
  }, [allMessages]);

  const showMediaForwardToast = () => {
    setMediaForwardedToast(true);
    Animated.sequence([
      Animated.spring(mediaForwardToastAnim, { toValue: 1, useNativeDriver: true, speed: 20, bounciness: 10 }),
      Animated.delay(1200),
      Animated.timing(mediaForwardToastAnim, { toValue: 0, duration: 250, useNativeDriver: true }),
    ]).start(() => setMediaForwardedToast(false));
  };

  const openMediaViewer = (index: number) => {
    Haptics.selectionAsync();
    setMediaViewIndex(index);
    setMediaViewVisible(true);
  };

  const openMediaMoreMenu = () => {
    const msg = chatMediaMsgs[mediaViewIndex];
    if (!msg) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    if (Platform.OS === "ios") {
      ActionSheetIOS.showActionSheetWithOptions(
        { options: ["Перейти к сообщению", "Переслать", "Отмена"], cancelButtonIndex: 2 },
        (idx) => {
          if (idx === 0) {
            setMediaViewVisible(false);
            if (chatId) {
              router.push({ pathname: "/chat/[id]", params: { id: chatId, highlightMsgId: String(msg.id) } } as any);
            }
          } else if (idx === 1) {
            openMediaForward();
          }
        }
      );
    } else {
      Alert.alert("Действия", undefined, [
        { text: "Перейти к сообщению", onPress: () => {
          setMediaViewVisible(false);
          if (chatId) router.push({ pathname: "/chat/[id]", params: { id: chatId, highlightMsgId: String(msg.id) } } as any);
        }},
        { text: "Переслать", onPress: openMediaForward },
        { text: "Отмена", style: "cancel" },
      ]);
    }
  };

  const openMediaForward = async () => {
    setMediaForwardLoading(true);
    setMediaForwardVisible(true);
    try {
      const chats = await api.get<ApiChat[]>("/chats");
      setMediaForwardChats(chats);
    } catch {}
    setMediaForwardLoading(false);
  };

  const handleMediaForward = async (targetChatId: number) => {
    const msg = chatMediaMsgs[mediaViewIndex];
    if (!msg) return;
    setMediaForwardVisible(false);
    try {
      await api.post(`/chats/${msg.chatId}/messages/${msg.id}/forward`, { targetChatId });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showMediaForwardToast();
    } catch { Alert.alert("Ошибка", "Не удалось переслать сообщение"); }
  };

  const closeMoreMenu = (then?: () => void) => {
    if (!moreMenuVisibleRef.current) { then?.(); return; }
    moreMenuVisibleRef.current = false;
    Animated.timing(moreMenuAnim, { toValue: 0, duration: 130, useNativeDriver: true })
      .start(() => { setMoreMenuOpen(false); then?.(); });
  };

  const openMoreMenu = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    dotsButtonRef.current?.measureInWindow((pageX, pageY, _w, _h) => {
      const menuLeft = pageX + _w - 252;
      const pos = { top: pageY + _h + 8, right: SCREEN_W - pageX - _w, left: Math.max(8, menuLeft) };
      setMoreMenuPos(pos);
      moreMenuPosRef.current = pos;
      moreMenuHoveredRef.current = null;
      setMoreMenuHovered(null);
      moreMenuVisibleRef.current = true;
      setMoreMenuOpen(true);
      moreMenuAnim.setValue(0);
      Animated.spring(moreMenuAnim, { toValue: 1, tension: 220, friction: 16, useNativeDriver: true }).start();
    });
  };

  const handleMoreMenuAction = (key: string) => {
    closeMoreMenu();
    if (key === "share") {
      setTimeout(() => Share.share({ message: `${fullName}${user?.username ? ` — @${user.username}` : ""}` }), 80);
    } else if (key === "delete") {
      setTimeout(() => {
        Alert.alert("Удалить переписку?", "Это действие нельзя отменить", [
          { text: "Отмена", style: "cancel" },
          { text: "Удалить", style: "destructive", onPress: async () => {
            if (!chatId) return;
            try { await api.delete(`/chats/${chatId}`); router.replace("/(tabs)"); }
            catch { Alert.alert("Ошибка", "Не удалось удалить переписку"); }
          }},
        ]);
      }, 80);
    } else if (key === "block") {
      setTimeout(() => handleBlock(), 80);
    } else if (key === "report") {
      setTimeout(() => setReportModalVisible(true), 80);
    }
  };

  const showReportToast = () => {
    setReportToastVisible(true);
    reportToastAnim.setValue(0);
    Animated.sequence([
      Animated.spring(reportToastAnim, { toValue: 1, useNativeDriver: true, speed: 18, bounciness: 8 }),
      Animated.delay(2800),
      Animated.timing(reportToastAnim, { toValue: 0, duration: 300, useNativeDriver: true }),
    ]).start(() => setReportToastVisible(false));
  };

  const submitReport = async () => {
    if (!reportSelected) return;
    setReportSubmitting(true);
    try {
      await api.post(`/users/${userId}/report`, {
        reason: reportSelected,
        comment: reportSelected === "other" ? reportOtherText.trim() : undefined,
      });
      setReportModalVisible(false);
      setReportSelected(null);
      setReportOtherText("");
      setTimeout(showReportToast, 350);
    } catch {
      Alert.alert("Ошибка", "Не удалось отправить жалобу");
    }
    setReportSubmitting(false);
  };

  const formatLastSeen = (u: ApiUser | null) => {
    if (!u) return "давно в сети";
    if (u.isOnline) return "в сети";
    if (!u.lastSeen) return "давно в сети";
    const date = new Date(u.lastSeen);
    const now = new Date();
    const diffMin = Math.floor((now.getTime() - date.getTime()) / 60000);
    if (diffMin < 1) return "только что в сети";
    if (diffMin < 60) return `был(а) ${diffMin} мин. назад`;
    const timeStr = date.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
    const todayStart = new Date(); todayStart.setHours(0, 0, 0, 0);
    const yestStart = new Date(todayStart); yestStart.setDate(yestStart.getDate() - 1);
    if (date >= todayStart) return `был(а) в ${timeStr}`;
    if (date >= yestStart) return `был(а) вчера в ${timeStr}`;
    const dateStr = date.toLocaleDateString("ru-RU", { day: "numeric", month: "long" });
    return `был(а) ${dateStr} в ${timeStr}`;
  };

  if (loading) {
    return (
      <View style={[styles.loadingContainer, { backgroundColor: colors.background }]}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  const isOnline = user?.isOnline;
  const statusText = formatLastSeen(user);
  const HERO_HEIGHT = 300;
  // Use avatarParam (passed from previous screen) as instant fallback while user loads
  const _displayAvatar = getDisplayAvatarUrl(user) || user?.avatarUrl || null;
  const avatarUrl = _displayAvatar ? getMediaUrl(_displayAvatar) : (avatarParam || null);

  const swipeBackRef = React.useRef<SwipeBackHandle>(null);

  // ─── More menu: fresh-closure drag handlers (updated every render) ─────────
  const moreMenuItems = [
    { key: "share",  label: "Поделиться контактом", icon: "share-outline",  danger: false, color: colors.primary },
    { key: "delete", label: "Удалить переписку",     icon: "trash-outline",  danger: true,  color: "#FF3B30" },
    { key: "block",  label: blockStatus?.iBlockedThem ? "Разблокировать" : "Заблокировать",
                     icon: blockStatus?.iBlockedThem ? "checkmark-circle-outline" : "ban-outline",
                     danger: !blockStatus?.iBlockedThem, color: blockStatus?.iBlockedThem ? "#34C759" : "#FF3B30" },
    { key: "report", label: "Пожаловаться",          icon: "flag-outline",   danger: true,  color: "#FF3B30" },
  ];
  moreMenuPanMoveRef.current = (pageY: number, _pageX: number) => {
    const relY = pageY - moreMenuPosRef.current.top;
    let next: string | null = null;
    for (let i = 0; i < moreMenuItems.length; i++) {
      const itemTop = i * (MM_ITEM_H + StyleSheet.hairlineWidth);
      if (relY >= itemTop && relY < itemTop + MM_ITEM_H) { next = moreMenuItems[i].key; break; }
    }
    if (moreMenuHoveredRef.current !== next) {
      moreMenuHoveredRef.current = next;
      setMoreMenuHovered(next);
      if (next) Haptics.selectionAsync();
    }
  };
  moreMenuPanReleaseRef.current = () => {
    const key = moreMenuHoveredRef.current;
    moreMenuHoveredRef.current = null;
    setMoreMenuHovered(null);
    if (key) closeMoreMenu(() => handleMoreMenuAction(key));
    else closeMoreMenu();
  };
  moreMenuPanTerminateRef.current = () => {
    moreMenuHoveredRef.current = null;
    setMoreMenuHovered(null);
    closeMoreMenu();
  };
  // ──────────────────────────────────────────────────────────────────────────

  return (
    <>
    <SwipeBack ref={swipeBackRef} onReady={onSwipeReady}>
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <Animated.View
        style={[styles.compactHeader, {
          paddingTop: insets.top,
          height: insets.top + 52,
          opacity: headerOpacity,
          backgroundColor: isDark ? "#1C1C1E" : "#fff",
          borderBottomColor: colors.separator,
        }]}
        pointerEvents="none"
      />
      <View style={[styles.backButtonContainer, { top: insets.top + 8 }]}>
        <Pressable
          style={[styles.backCircle, { backgroundColor: isDark ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.08)" }]}
          onPress={() => { Haptics.selectionAsync(); swipeBackRef.current?.triggerExit(); }}
          hitSlop={8}
        >
          <Ionicons name="chevron-back" size={22} color={isDark ? "#fff" : "#000"} />
        </Pressable>
      </View>
      {isOwnProfile && (
        <View style={{ position: "absolute", top: insets.top + 8, right: 16, zIndex: 20 }}>
          <Pressable
            style={[styles.backCircle, { backgroundColor: isDark ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.08)" }]}
            onPress={() => {
              Haptics.selectionAsync();
              router.replace({ pathname: "/(tabs)/settings", params: { openEdit: "1" } });
            }}
            hitSlop={8}
          >
            <Feather name="edit-2" size={18} color={isDark ? "#fff" : "#000"} />
          </Pressable>
        </View>
      )}

      <Animated.ScrollView
        style={{ flex: 1 }}
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={16}
        onScroll={Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], { useNativeDriver: true })}
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
      >
        <View style={[styles.hero, { height: HERO_HEIGHT }]}>
          {profileColor ? (
            <LinearGradient
              colors={[profileColor + "DD", isDark ? "#000" : "#F2F2F7"]}
              style={StyleSheet.absoluteFill}
              start={{ x: 0, y: 0 }}
              end={{ x: 0, y: 1 }}
            />
          ) : null}

          {user?.avatarVideoUrl ? (
            <>
              {(() => {
                const videoUrl = getMediaUrl(user.avatarVideoUrl);
                const cachedPlayer = isOwnProfile && globalVideoPlayer
                  ? globalVideoPlayer
                  : getOrCreateProfileVideoPlayer(videoUrl);
                return cachedPlayer ? (
                  <VideoView
                    player={cachedPlayer}
                    style={[StyleSheet.absoluteFill, { opacity: 0.55 }]}
                    contentFit="cover"
                    nativeControls={false}
                  />
                ) : (
                  <Video
                    source={{ uri: videoUrl }}
                    style={[StyleSheet.absoluteFill, { opacity: 0.55 }]}
                    resizeMode={ResizeMode.COVER}
                    shouldPlay
                    isLooping
                    isMuted
                  />
                );
              })()}
              <LinearGradient
                colors={["transparent", isDark ? "#000" : "#F2F2F7"]}
                style={[StyleSheet.absoluteFill, { top: HERO_HEIGHT * 0.45 }]}
                start={{ x: 0, y: 0 }}
                end={{ x: 0, y: 1 }}
              />
            </>
          ) : null}

          {/* Floating background pattern: profile emoji OR Connect logos — same glassy animated layout */}
          {!user?.avatarVideoUrl && (user as any)?.profileEmoji ? (
            <>
              {FLOATING_LOGOS.map((logo, i) => (
                <Animated.Text
                  key={i}
                  style={{
                    position: "absolute",
                    left: logo.x,
                    top: logo.y,
                    fontSize: logo.size,
                    lineHeight: logo.size + 2,
                    width: logo.size + 4,
                    height: logo.size + 4,
                    textAlign: "center",
                    opacity: logo.opacity * 1.3,
                    transform: [
                      { rotate: logo.rotate },
                      { translateY: logoParallax[i] },
                    ],
                  }}
                  allowFontScaling={false}
                >
                  {(user as any).profileEmoji}
                </Animated.Text>
              ))}
            </>
          ) : (
            <>
              {FLOATING_LOGOS.map((logo, i) => (
                <Animated.Image
                  key={i}
                  source={CONNECT_LOGO}
                  style={{
                    position: "absolute",
                    left: logo.x,
                    top: logo.y,
                    width: logo.size,
                    height: logo.size,
                    opacity: logo.opacity,
                    tintColor: "#fff",
                    transform: [
                      { rotate: logo.rotate },
                      { translateY: logoParallax[i] },
                    ],
                  }}
                  resizeMode="contain"
                />
              ))}
            </>
          )}

          <Animated.View style={[styles.heroAvatarContainer, {
            transform: [{ scale: avatarScale }, { translateY: avatarTranslateY }],
          }]}>
            <Pressable onPress={() => { if (userPhotos.length > 0) { setPhotoIndex(0); setPhotoVisible(true); } }}>
              {avatarUrl ? (
                <Image source={{ uri: avatarUrl }} style={styles.heroAvatar} contentFit="cover" cachePolicy="memory-disk" />
              ) : (
                <View style={[styles.heroAvatar, { backgroundColor: avatarColor }]}>
                  <Text style={styles.heroAvatarInitials}>
                    {(user?.firstName?.[0] || name?.[0] || "?").toUpperCase()}
                    {(user?.lastName?.[0] || "").toUpperCase()}
                  </Text>
                </View>
              )}
              {isOnline && <View style={styles.onlineBadge} />}
            </Pressable>
          </Animated.View>

          <View style={styles.heroTextContainer}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center" }}>
              <Text style={[styles.heroName, { color: isDark ? "#fff" : "#000" }]} numberOfLines={1}>
                {fullName}
              </Text>
              {(user?.isVerified || user?.isBot) && (
                <Pressable onPress={() => { Haptics.selectionAsync(); setShowVerifiedModal(true); }} hitSlop={8}>
                  <Ionicons name="checkmark-circle" size={20} color="#2AABEE" style={{ marginLeft: 5 }} />
                </Pressable>
              )}
              {user?.isScam && (
                <View style={{ backgroundColor: "#FF3B3022", borderRadius: 6, paddingHorizontal: 7, paddingVertical: 2, marginLeft: 6 }}>
                  <Text style={{ fontSize: 11, fontWeight: "800", color: "#FF3B30" }}>SCAM</Text>
                </View>
              )}
            </View>
            {!user?.isBot && (
              <Text style={[styles.heroStatus, { color: isOnline ? colors.online : colors.textSecondary }]}>
                {statusText}
              </Text>
            )}
            {user?.bio ? (
              <Text style={[styles.heroBio, { color: isDark ? "rgba(255,255,255,0.75)" : "rgba(0,0,0,0.65)" }]}
                numberOfLines={2}>
                {user.bio}
              </Text>
            ) : null}
          </View>
        </View>

        {user?.isScam && (
          <View style={{ marginHorizontal: 16, marginBottom: 8, backgroundColor: "#FF3B3015", borderRadius: 12, borderWidth: 1, borderColor: "#FF3B3040", padding: 12 }}>
            <Text style={{ fontSize: 13, fontWeight: "700", color: "#FF3B30", textAlign: "center" }}>
              ⚠️ Этот аккаунт помечен как SCAM
            </Text>
            <Text style={{ fontSize: 12, color: "#FF3B30", textAlign: "center", marginTop: 3, opacity: 0.8 }}>
              Будьте осторожны при общении с этим пользователем
            </Text>
          </View>
        )}

        {isOwnProfile && <View style={[styles.actionsRow, { backgroundColor: colors.surface }]}>
          <ActionButton
            icon="aperture-outline"
            label="Публикация"
            color={colors.primary}
            onPress={handleAddStory}
          />
          <ActionButton
            icon="person-outline"
            label="Редактировать"
            color={colors.primary}
            onPress={() => {
              Haptics.selectionAsync();
              router.replace({ pathname: "/(tabs)/settings", params: { openEdit: "1" } });
            }}
          />
          <ActionButton icon="settings-outline" label="Настройки" color={colors.primary} onPress={() => router.replace("/(tabs)/settings")} />
        </View>}

        {!isOwnProfile && <View style={[styles.actionsRow, { backgroundColor: colors.surface }]}>
          <ActionButton
            icon={openingChat ? "time-outline" : "chatbubble-outline"}
            label="Открыть чат"
            color={colors.primary}
            onPress={async () => {
              if (openingChat) return;
              Haptics.selectionAsync();
              if (chatId) {
                router.push({ pathname: "/chat/[id]", params: { id: chatId, name: user?.firstName || name || "" } });
              } else if (userId) {
                setOpeningChat(true);
                try {
                  const chat = await api.post<{ id: number }>("/chats", { type: "direct", userId: Number(userId) });
                  router.push({ pathname: "/chat/[id]", params: { id: String(chat.id), name: user?.firstName || name || "" } });
                } catch {
                  Alert.alert("Ошибка", "Не удалось открыть чат");
                } finally {
                  setOpeningChat(false);
                }
              }
            }}
          />
          {!user?.isBot && (
            <ActionButton
              icon={isMuted ? "notifications-off-outline" : "notifications-outline"}
              label={isMuted ? "Звук вкл" : "Без звука"}
              color={isMuted ? colors.textSecondary : colors.primary}
              onPress={handleMute}
            />
          )}
          <ActionButton icon="search-outline" label="Поиск" color={colors.primary} onPress={handleSearch} />
          <View ref={dotsButtonRef} collapsable={false}>
            <ActionButton icon="ellipsis-horizontal" label="Ещё" color={colors.primary} onPress={openMoreMenu} />
          </View>
        </View>}

        <View style={[styles.section, { backgroundColor: colors.surface, marginTop: 20 }]}>
          {user?.bio ? (
            <InfoRow icon="file-text" label="О себе" value={user.bio} colors={colors} isDark={isDark} isLast={!user?.username && !user?.phone} />
          ) : null}
          {user?.username ? (
            <View ref={usernameRowRef} collapsable={false}>
              <Pressable
                onLongPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                  usernameRowRef.current?.measure((_x, _y, width, height, pageX, pageY) => {
                    setUsernameCardPos({ x: pageX, y: pageY, width, height });
                    setUsernameOverlayVisible(true);
                  });
                }}
                delayLongPress={300}
              >
                <InfoRow icon="at-sign" label="Юзернейм" value={`@${user.username}`} colors={colors} isDark={isDark} isLast={!user?.phone} />
              </Pressable>
            </View>
          ) : null}
          {user?.phone ? (
            <InfoRow icon="phone" label="Телефон" value={user.phone} colors={colors} isDark={isDark} isLast />
          ) : null}
          {!user?.bio && !user?.username && !user?.phone ? (
            <View style={[styles.infoRow, { borderBottomWidth: 0 }]}>
              <Text style={[styles.infoValue, { color: colors.textSecondary }]}>Нет информации</Text>
            </View>
          ) : null}
        </View>

        {!user?.isBot && !isOwnProfile && (
          <View style={[styles.section, { backgroundColor: colors.surface, marginTop: 12 }]}>
            <Pressable
              style={({ pressed }) => [styles.actionRow, { opacity: pressed ? 0.6 : 1, borderBottomWidth: 0 }]}
              onPress={contactAdded ? handleRemoveContact : handleAddContact}
            >
              <View style={[styles.actionIconWrap, { backgroundColor: contactAdded ? "#FF3B3022" : colors.primary + "18" }]}>
                {addingContact || removingContact ? (
                  <ActivityIndicator size="small" color={contactAdded ? "#FF3B30" : colors.primary} />
                ) : (
                  <Feather name={contactAdded ? "user-minus" : "user-plus"} size={18} color={contactAdded ? "#FF3B30" : colors.primary} />
                )}
              </View>
              <Text style={[styles.actionRowText, { color: contactAdded ? "#FF3B30" : colors.primary }]}>
                {contactAdded ? "Удалить из контактов" : "Добавить в контакты"}
              </Text>
            </Pressable>
          </View>
        )}

        {!user?.isBot && !isOwnProfile && (
          <View style={[styles.section, { backgroundColor: colors.surface, marginTop: 12 }]}>
            <Pressable
              style={({ pressed }) => [styles.actionRow, { opacity: pressed ? 0.6 : 1, borderBottomWidth: 0 }]}
              onPress={handleBlock}
              disabled={blockLoading}
            >
              <View style={[styles.actionIconWrap, { backgroundColor: blockStatus?.iBlockedThem ? colors.online + "18" : colors.destructive + "18" }]}>
                {blockLoading
                  ? <ActivityIndicator size="small" color={blockStatus?.iBlockedThem ? colors.online : colors.destructive} />
                  : <Feather name={blockStatus?.iBlockedThem ? "check-circle" : "slash"} size={18} color={blockStatus?.iBlockedThem ? colors.online : colors.destructive} />
                }
              </View>
              <Text style={[styles.actionRowText, { color: blockStatus?.iBlockedThem ? colors.online : colors.destructive }]}>
                {blockStatus?.iBlockedThem ? "Разблокировать" : "Заблокировать"}
              </Text>
            </Pressable>
          </View>
        )}

        {canEditBot && (
          <View style={[styles.section, { backgroundColor: colors.surface, marginTop: 12 }]}>
            <Pressable
              style={({ pressed }) => [styles.actionRow, { opacity: pressed ? 0.6 : 1, borderBottomWidth: 0 }]}
              onPress={openBotEdit}
            >
              <View style={[styles.actionIconWrap, { backgroundColor: colors.primary + "18" }]}>
                <Feather name="edit-2" size={18} color={colors.primary} />
              </View>
              <Text style={[styles.actionRowText, { color: colors.primary }]}>Редактировать профиль бота</Text>
            </Pressable>
          </View>
        )}

        <Modal visible={botEditVisible} animationType="slide" transparent onRequestClose={() => setBotEditVisible(false)}>
          <View style={{ flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.4)" }}>
            <View style={{ backgroundColor: colors.surface, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 24, paddingBottom: 40 }}>
              <Text style={{ fontSize: 18, fontFamily: "Inter_700Bold", color: colors.text, marginBottom: 20 }}>Редактировать Connect</Text>

              <Pressable onPress={pickBotAvatar} style={{ alignSelf: "center", marginBottom: 20 }}>
                <View style={{ width: 90, height: 90, borderRadius: 45, overflow: "hidden", backgroundColor: colors.inputBg, alignItems: "center", justifyContent: "center" }}>
                  {botAvatarUploading ? (
                    <ActivityIndicator size="large" color={colors.primary} />
                  ) : botEditAvatarUri ? (
                    <Image source={{ uri: botEditAvatarUri }} style={{ width: 90, height: 90 }} contentFit="cover" cachePolicy="memory-disk" />
                  ) : user?.avatarUrl ? (
                    <Image source={{ uri: getMediaUrl(user.avatarUrl) }} style={{ width: 90, height: 90 }} contentFit="cover" cachePolicy="memory-disk" />
                  ) : (
                    <Feather name="camera" size={30} color={colors.textSecondary} />
                  )}
                </View>
                <View style={{ position: "absolute", bottom: 0, right: 0, width: 28, height: 28, borderRadius: 14, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" }}>
                  <Feather name="camera" size={14} color="#fff" />
                </View>
              </Pressable>

              <Text style={{ fontSize: 13, color: colors.textSecondary, marginBottom: 6 }}>Название</Text>
              <TextInput
                style={{ backgroundColor: colors.inputBg, borderRadius: 10, padding: 12, color: colors.text, fontSize: 16, marginBottom: 14 }}
                value={botEditName}
                onChangeText={setBotEditName}
                placeholder="Название бота"
                placeholderTextColor={colors.textSecondary}
              />
              <Text style={{ fontSize: 13, color: colors.textSecondary, marginBottom: 6 }}>Описание</Text>
              <TextInput
                style={{ backgroundColor: colors.inputBg, borderRadius: 10, padding: 12, color: colors.text, fontSize: 16, marginBottom: 24, minHeight: 80, textAlignVertical: "top" }}
                value={botEditBio}
                onChangeText={setBotEditBio}
                placeholder="Описание бота"
                placeholderTextColor={colors.textSecondary}
                multiline
              />
              <View style={{ flexDirection: "row", gap: 12 }}>
                <Pressable onPress={() => setBotEditVisible(false)} style={{ flex: 1, padding: 14, backgroundColor: colors.inputBg, borderRadius: 12, alignItems: "center" }}>
                  <Text style={{ color: colors.text, fontFamily: "Inter_600SemiBold" }}>Отмена</Text>
                </Pressable>
                <Pressable onPress={saveBotEdit} disabled={botEditSaving || botAvatarUploading} style={{ flex: 1, padding: 14, backgroundColor: colors.primary, borderRadius: 12, alignItems: "center" }}>
                  {botEditSaving ? <ActivityIndicator size="small" color="#fff" /> : <Text style={{ color: "#fff", fontFamily: "Inter_600SemiBold" }}>Сохранить</Text>}
                </Pressable>
              </View>
            </View>
          </View>
        </Modal>

        {mountHeavySections && (isOwnProfile ? (
          /* ─── Own profile: Publications section ─── */
          <View style={{ marginTop: 16 }}>
            {/* Tabs row: Публикации | Подарки */}
            <View style={[styles.mediaTabs, { backgroundColor: colors.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.separator }]}>
              {([["publications", "Публикации"], ["gifts", "Подарки 🎁"]] as const).map(([key, label]) => (
                <Pressable key={key}
                  style={[styles.mediaTab, activePublicationTab === key && { borderBottomWidth: 2, borderBottomColor: colors.primary }]}
                  onPress={() => { Haptics.selectionAsync(); setActivePublicationTab(key); }}
                >
                  <Text style={[styles.mediaTabText, { color: activePublicationTab === key ? colors.primary : colors.textSecondary }]}>{label}</Text>
                </Pressable>
              ))}
            </View>

            {activePublicationTab === "publications" && (
              <View style={[{ backgroundColor: "#000", minHeight: 260 }]}>
                {/* Story items grid or empty state */}
                {ownStories.length > 0 ? (
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 2, paddingTop: 2, backgroundColor: "#000" }}>
                    {ownStories.map((story, idx) => (
                      <StoryGridTile
                        key={story.id}
                        story={story}
                        size={Math.floor((SCREEN_W - 4) / 3)}
                        onPress={() => setViewingStoryIdx(idx)}
                      />
                    ))}
                    {/* Add more tile */}
                    <Pressable
                      onPress={handleAddStory}
                      style={{ width: Math.floor((SCREEN_W - 4) / 3), height: Math.floor((SCREEN_W - 4) / 3), backgroundColor: colors.inputBg, alignItems: "center", justifyContent: "center" }}
                    >
                      <Ionicons name="add-circle-outline" size={36} color={colors.primary} />
                      <Text style={{ color: colors.primary, fontSize: 11, fontFamily: "Inter_500Medium", marginTop: 4 }}>Добавить</Text>
                    </Pressable>
                  </View>
                ) : (
                  /* Empty state */
                  <View style={{ alignItems: "center", justifyContent: "center", paddingVertical: 48, paddingHorizontal: 32 }}>
                    <Text style={{ fontSize: 52, marginBottom: 16 }}>📓</Text>
                    <Text style={{ color: colors.text, fontFamily: "Inter_700Bold", fontSize: 17, textAlign: "center", marginBottom: 8 }}>
                      Публикаций пока нет...
                    </Text>
                    <Text style={{ color: colors.textSecondary, fontFamily: "Inter_400Regular", fontSize: 14, textAlign: "center", marginBottom: 28 }}>
                      Публикуйте фотографии и видео в своём профиле.
                    </Text>
                    <Pressable
                      onPress={handleAddStory}
                      style={{ backgroundColor: colors.primary, borderRadius: 14, paddingHorizontal: 28, paddingVertical: 14, minWidth: 220, alignItems: "center" }}
                    >
                      <Text style={{ color: "#fff", fontFamily: "Inter_700Bold", fontSize: 16 }}>Добавить публикацию</Text>
                    </Pressable>
                  </View>
                )}
              </View>
            )}

            {activePublicationTab === "gifts" && (
              <View style={{ alignItems: "center", justifyContent: "center", paddingVertical: 60 }}>
                <Text style={{ fontSize: 48, marginBottom: 12 }}>🎁</Text>
                <Text style={{ color: colors.textSecondary, fontSize: 15, fontFamily: "Inter_400Regular" }}>Подарков пока нет</Text>
              </View>
            )}
          </View>
        ) : (
          /* ─── Other's profile: Media tabs ─── */
          <>
            <View style={[styles.mediaTabs, { backgroundColor: colors.surface, marginTop: 20 }]}>
              {(["Медиа", "Голосовые", "Кружки"] as const).map((tab) => (
                <Pressable key={tab}
                  style={[styles.mediaTab, activeMediaTab === tab && { borderBottomWidth: 2, borderBottomColor: colors.primary }]}
                  onPress={() => { Haptics.selectionAsync(); setActiveMediaTab(tab); }}
                >
                  <Text style={[styles.mediaTabText, { color: activeMediaTab === tab ? colors.primary : colors.textSecondary }]}>{tab}</Text>
                </Pressable>
              ))}
            </View>

            {activeMediaTab === "Медиа" && (
              chatMediaMsgs.length === 0
                ? <View style={[styles.mediaEmpty, { backgroundColor: colors.surface }]}>
                    <Feather name="image" size={40} color={colors.textSecondary} style={{ opacity: 0.4 }} />
                    <Text style={[styles.mediaEmptyText, { color: colors.textSecondary }]}>{!chatId ? "Нет чата" : "Нет медиафайлов"}</Text>
                  </View>
                : (() => {
                    const count = chatMediaMsgs.length;
                    const numCols = count === 1 ? 1 : count === 2 ? 2 : 3;
                    const gap = 2;
                    const cellW = (SCREEN_W - gap * (numCols - 1)) / numCols;
                    const cellH = count === 1 ? Math.round(SCREEN_W * 0.65) : cellW;
                    return (
                      <View style={{ backgroundColor: colors.surface }}>
                        <View style={{ flexDirection: "row", flexWrap: "wrap", gap }}>
                          {chatMediaMsgs.map((m, i) => {
                            const isVideo = m.type === "video";
                            const isAlbum = m.type === "album";
                            const thumbUrl = getFirstMediaUrl(m);
                            const albumCount = isAlbum ? getAlbumCount(m) : 1;
                            return (
                              <Pressable
                                key={m.id}
                                onPress={() => openMediaViewer(i)}
                                style={{ width: cellW, height: cellH, overflow: "hidden", backgroundColor: isVideo ? "#0d1117" : colors.surface }}
                              >
                                {isVideo ? (
                                  <View style={{ width: "100%", height: "100%", alignItems: "center", justifyContent: "center" }}>
                                    <LinearGradient
                                      colors={["#1a2540", "#0d1117"]}
                                      style={{ position: "absolute", inset: 0 }}
                                    />
                                    <View style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: "rgba(42,171,238,0.25)", alignItems: "center", justifyContent: "center", borderWidth: 1.5, borderColor: "rgba(42,171,238,0.5)" }}>
                                      <Ionicons name="play" size={26} color="#2AABEE" style={{ marginLeft: 3 }} />
                                    </View>
                                    <Text style={{ color: "rgba(255,255,255,0.4)", fontSize: 10, marginTop: 8, fontFamily: "Inter_400Regular" }}>Видео</Text>
                                  </View>
                                ) : (
                                  <MediaThumbCell url={thumbUrl} isAlbum={isAlbum} colors={colors} />
                                )}
                                {isAlbum && albumCount > 1 && (
                                  <View style={{ position: "absolute", top: 5, right: 5, backgroundColor: "rgba(0,0,0,0.55)", borderRadius: 8, paddingHorizontal: 6, paddingVertical: 2, flexDirection: "row", alignItems: "center", gap: 2 }}>
                                    <Ionicons name="images-outline" size={10} color="#fff" />
                                    <Text style={{ color: "#fff", fontSize: 10, fontFamily: "Inter_500Medium" }}>{albumCount}</Text>
                                  </View>
                                )}
                              </Pressable>
                            );
                          })}
                        </View>
                      </View>
                    );
                  })()
            )}

            {activeMediaTab === "Голосовые" && (
              chatVoiceMsgs.length === 0
                ? <View style={[styles.mediaEmpty, { backgroundColor: colors.surface }]}>
                    <Ionicons name="mic-outline" size={40} color={colors.textSecondary} style={{ opacity: 0.4 }} />
                    <Text style={[styles.mediaEmptyText, { color: colors.textSecondary }]}>Нет голосовых</Text>
                  </View>
                : <View style={{ backgroundColor: colors.surface }}>
                    {chatVoiceMsgs.map((m) => (
                      <View key={m.id} style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: 0.5, borderBottomColor: colors.separator, gap: 12 }}>
                        <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: colors.primary + "18", alignItems: "center", justifyContent: "center" }}>
                          <Ionicons name="mic" size={20} color={colors.primary} />
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={{ color: colors.text, fontFamily: "Inter_500Medium", fontSize: 14 }}>Голосовое</Text>
                          <Text style={{ color: colors.textSecondary, fontSize: 12 }}>{new Date(m.createdAt).toLocaleDateString("ru")}</Text>
                        </View>
                      </View>
                    ))}
                  </View>
            )}

            {activeMediaTab === "Кружки" && (
              chatVideoNotes.length === 0
                ? <View style={[styles.mediaEmpty, { backgroundColor: colors.surface }]}>
                    <Ionicons name="radio-button-on-outline" size={40} color={colors.textSecondary} style={{ opacity: 0.4 }} />
                    <Text style={[styles.mediaEmptyText, { color: colors.textSecondary }]}>Нет кружков</Text>
                  </View>
                : <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, padding: 8, backgroundColor: colors.surface }}>
                    {chatVideoNotes.map((m) => (
                      <View key={m.id} style={{ width: (SCREEN_W - 32) / 3, height: (SCREEN_W - 32) / 3, borderRadius: (SCREEN_W - 32) / 6, overflow: "hidden", backgroundColor: colors.inputBg }}>
                        <Image source={{ uri: getMediaUrl(m.mediaUrl!) }} style={{ width: "100%", height: "100%" }} contentFit="cover" />
                        <View style={{ position: "absolute", inset: 0, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,0.25)" }}>
                          <Ionicons name="play-circle" size={28} color="#fff" />
                        </View>
                      </View>
                    ))}
                  </View>
            )}
          </>
        ))}
      </Animated.ScrollView>

      {/* All overlays/modals defer mount until after slide-in. None of these
          are ever visible at first paint, but each native Modal allocates a
          ViewController across the bridge — mounting 7 of them synchronously
          during the push animation is what makes the screen feel laggy when
          opened from a freshly-mounted chat. */}
      {mountHeavySections && (<>
      {/* Fullscreen Photo Viewer */}
      <Modal visible={photoVisible} transparent animationType="fade" onRequestClose={() => setPhotoVisible(false)}>
        <View style={styles.photoModal}>
          <FlatList
            ref={photosListRef}
            data={userPhotos}
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            keyExtractor={(_, i) => String(i)}
            initialScrollIndex={photoIndex}
            getItemLayout={(_, index) => ({ length: SCREEN_W, offset: SCREEN_W * index, index })}
            onMomentumScrollEnd={e => {
              const idx = Math.round(e.nativeEvent.contentOffset.x / SCREEN_W);
              setPhotoIndex(idx);
            }}
            renderItem={({ item }) => (
              <Pressable style={styles.photoModalSlide} onPress={() => setPhotoVisible(false)}>
                <Image source={{ uri: item }} style={styles.photoModalImage} contentFit="contain" cachePolicy="memory-disk" />
              </Pressable>
            )}
          />
          {userPhotos.length > 1 && (
            <View style={styles.photoDots}>
              {userPhotos.map((_, i) => (
                <View key={i} style={[styles.photoDot, i === photoIndex && styles.photoDotActive]} />
              ))}
            </View>
          )}
          <Pressable
            style={[styles.photoCloseBtn, { top: insets.top + 12 }]}
            onPress={() => setPhotoVisible(false)}
          >
            <Ionicons name="close" size={24} color="#fff" />
          </Pressable>
          {userPhotos.length > 1 && (
            <View style={[styles.photoCounter, { top: insets.top + 12 }]}>
              <Text style={styles.photoCounterText}>{photoIndex + 1} / {userPhotos.length}</Text>
            </View>
          )}

          {isOwnProfile && userAvatarData.length > 0 && (
            <View style={{
              position: "absolute",
              bottom: insets.bottom + 24,
              left: 0, right: 0,
              flexDirection: "row",
              justifyContent: "center",
              gap: 16,
              paddingHorizontal: 24,
            }}>
              {!userAvatarData[photoIndex]?.isMain && (
                <Pressable
                  onPress={handleSetMainPhoto}
                  style={{ flex: 1, backgroundColor: "rgba(255,255,255,0.15)", paddingVertical: 12, borderRadius: 14, alignItems: "center", flexDirection: "row", justifyContent: "center", gap: 6 }}
                >
                  <Ionicons name="star-outline" size={18} color="#fff" />
                  <Text style={{ color: "#fff", fontSize: 14, fontWeight: "600" }}>Сделать главным</Text>
                </Pressable>
              )}
              <Pressable
                onPress={handleDeletePhoto}
                disabled={deletingPhoto}
                style={{ backgroundColor: "rgba(255,59,48,0.75)", paddingVertical: 12, paddingHorizontal: 20, borderRadius: 14, alignItems: "center", flexDirection: "row", justifyContent: "center", gap: 6 }}
              >
                {deletingPhoto
                  ? <ActivityIndicator size="small" color="#fff" />
                  : <><Ionicons name="trash-outline" size={18} color="#fff" /><Text style={{ color: "#fff", fontSize: 14, fontWeight: "600" }}>Удалить</Text></>
                }
              </Pressable>
            </View>
          )}
        </View>
      </Modal>

      {/* Search Modal */}
      <Modal visible={searchVisible} animationType="slide" onRequestClose={() => { setSearchVisible(false); setSearchQuery(""); setSearchResults([]); }}>
        <View style={[styles.searchModal, { backgroundColor: colors.background, paddingTop: insets.top }]}>
          <View style={[styles.searchHeader, { backgroundColor: colors.surface, borderBottomColor: colors.separator }]}>
            <Pressable onPress={() => { setSearchVisible(false); setSearchQuery(""); setSearchResults([]); }}>
              <Ionicons name="close" size={24} color={colors.text} />
            </Pressable>
            <TextInput
              ref={searchInputRef}
              style={[styles.searchInput, { color: colors.text }]}
              placeholder="Поиск по сообщениям..."
              placeholderTextColor={colors.placeholder}
              value={searchQuery}
              onChangeText={handleSearchQuery}
              autoFocus
            />
            {searchQuery ? (
              <Pressable onPress={() => handleSearchQuery("")}>
                <Ionicons name="close-circle" size={20} color={colors.textSecondary} />
              </Pressable>
            ) : null}
          </View>

          {searchLoading ? (
            <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
              <ActivityIndicator size="large" color={colors.primary} />
            </View>
          ) : searchQuery.trim() && searchResults.length === 0 ? (
            <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 12 }}>
              <Feather name="search" size={48} color={colors.textSecondary} style={{ opacity: 0.4 }} />
              <Text style={[styles.mediaEmptyText, { color: colors.textSecondary }]}>Ничего не найдено</Text>
            </View>
          ) : searchResults.length > 0 ? (
            <FlatList
              data={searchResults}
              keyExtractor={m => String(m.id)}
              contentContainerStyle={{ padding: 12, gap: 4 }}
              renderItem={({ item }) => {
                const lower = searchQuery.toLowerCase();
                const text = item.content || "";
                const idx = text.toLowerCase().indexOf(lower);
                const before = text.slice(0, idx);
                const match = text.slice(idx, idx + searchQuery.length);
                const after = text.slice(idx + searchQuery.length);
                return (
                  <Pressable
                    style={[styles.searchResult, { backgroundColor: colors.surface }]}
                    onPress={() => {
                      setSearchVisible(false);
                      setSearchQuery("");
                      setSearchResults([]);
                      if (chatId) router.push({ pathname: "/chat/[id]", params: { id: chatId } });
                    }}
                  >
                    <Text style={[styles.searchResultDate, { color: colors.textSecondary }]}>
                      {new Date(item.createdAt).toLocaleDateString("ru-RU", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}
                    </Text>
                    <Text style={[styles.searchResultText, { color: colors.text }]} numberOfLines={3}>
                      {before}
                      <Text style={{ color: colors.primary, fontFamily: "Inter_600SemiBold" }}>{match}</Text>
                      {after}
                    </Text>
                  </Pressable>
                );
              }}
            />
          ) : (
            <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 12 }}>
              <Feather name="search" size={48} color={colors.textSecondary} style={{ opacity: 0.3 }} />
              <Text style={[styles.mediaEmptyText, { color: colors.textSecondary }]}>Введите запрос для поиска</Text>
            </View>
          )}
        </View>
      </Modal>

      {/* ─── Chat Media Fullscreen Viewer ─── */}
      <Modal visible={mediaViewVisible} transparent={false} animationType="fade" onRequestClose={() => setMediaViewVisible(false)} statusBarTranslucent>
        <View style={{ flex: 1, backgroundColor: "#000" }}>
          <FlatList
            ref={mediaViewListRef}
            data={chatMediaMsgs}
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            keyExtractor={(m) => String(m.id)}
            initialScrollIndex={mediaViewIndex}
            getItemLayout={(_, index) => ({ length: SCREEN_W, offset: SCREEN_W * index, index })}
            onMomentumScrollEnd={e => {
              const idx = Math.round(e.nativeEvent.contentOffset.x / SCREEN_W);
              setMediaViewIndex(idx);
            }}
            renderItem={({ item }) => {
              const isVideo = item.type === "video";
              const mediaUrl = getFirstMediaUrl(item);
              return (
                <View style={{ width: SCREEN_W, height: SCREEN_H, alignItems: "center", justifyContent: "center", backgroundColor: "#000" }}>
                  {isVideo ? (
                    <Video
                      source={{ uri: mediaUrl }}
                      style={{ width: SCREEN_W, height: SCREEN_H * 0.78 }}
                      resizeMode={ResizeMode.CONTAIN}
                      useNativeControls
                      shouldPlay={false}
                      isLooping={false}
                    />
                  ) : (
                    <Image
                      source={{ uri: mediaUrl }}
                      style={{ width: SCREEN_W, height: SCREEN_H * 0.78 }}
                      contentFit="contain"
                      cachePolicy="memory-disk"
                    />
                  )}
                </View>
              );
            }}
          />

          {/* Top bar */}
          <View style={{ position: "absolute", top: insets.top + 8, left: 0, right: 0, flexDirection: "row", alignItems: "center", paddingHorizontal: 12, zIndex: 10 }}>
            <Pressable
              onPress={() => setMediaViewVisible(false)}
              style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: "rgba(255,255,255,0.15)", alignItems: "center", justifyContent: "center" }}
              hitSlop={8}
            >
              <Ionicons name="close" size={24} color="#fff" />
            </Pressable>
            <View style={{ flex: 1, alignItems: "center" }}>
              {chatMediaMsgs.length > 1 && (
                <Text style={{ color: "#fff", fontSize: 14, fontFamily: "Inter_500Medium" }}>
                  {mediaViewIndex + 1} / {chatMediaMsgs.length}
                </Text>
              )}
              {chatMediaMsgs[mediaViewIndex] && (
                <Text style={{ color: "rgba(255,255,255,0.6)", fontSize: 12 }}>
                  {new Date(chatMediaMsgs[mediaViewIndex].createdAt).toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric" })}
                </Text>
              )}
            </View>
            <Pressable
              onPress={openMediaMoreMenu}
              style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: "rgba(255,255,255,0.15)", alignItems: "center", justifyContent: "center" }}
              hitSlop={8}
            >
              <Ionicons name="ellipsis-horizontal" size={22} color="#fff" />
            </Pressable>
          </View>

          {/* Sender info bottom */}
          {chatMediaMsgs[mediaViewIndex]?.sender && (
            <View style={{ position: "absolute", bottom: insets.bottom + 20, left: 0, right: 0, alignItems: "center", zIndex: 10 }}>
              <Text style={{ color: "rgba(255,255,255,0.7)", fontSize: 13, fontFamily: "Inter_400Regular" }}>
                {chatMediaMsgs[mediaViewIndex].sender!.firstName}
              </Text>
            </View>
          )}
        </View>
      </Modal>

      {/* ─── Forward Modal from Media Viewer ─── */}
      <Modal visible={mediaForwardVisible} transparent animationType="slide" onRequestClose={() => setMediaForwardVisible(false)}>
        <View style={{ flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.5)" }}>
          <View style={{ backgroundColor: isDark ? "#1C1C1E" : "#fff", borderTopLeftRadius: 20, borderTopRightRadius: 20, maxHeight: SCREEN_H * 0.7 }}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20, paddingTop: 20, paddingBottom: 14 }}>
              <Text style={{ fontSize: 17, fontFamily: "Inter_700Bold", color: isDark ? "#fff" : "#000" }}>Переслать в...</Text>
              <Pressable onPress={() => setMediaForwardVisible(false)}>
                <Feather name="x" size={20} color={isDark ? "#fff" : "#000"} />
              </Pressable>
            </View>
            {mediaForwardLoading ? (
              <View style={{ height: 120, alignItems: "center", justifyContent: "center" }}>
                <ActivityIndicator color={isDark ? "#fff" : "#000"} />
              </View>
            ) : (
              <FlatList
                data={mediaForwardChats}
                keyExtractor={c => String(c.id)}
                style={{ maxHeight: SCREEN_H * 0.55 }}
                contentContainerStyle={{ paddingBottom: insets.bottom + 8 }}
                renderItem={({ item }) => {
                  const other = item.type === "direct"
                    ? item.members?.find((m: any) => m.userId !== me?.id)?.user
                    : null;
                  const chatName = item.name || (other ? `${other.firstName} ${other.lastName || ""}`.trim() : "Чат");
                  return (
                    <Pressable
                      style={({ pressed }) => [{
                        flexDirection: "row", alignItems: "center", gap: 12,
                        paddingHorizontal: 20, paddingVertical: 12,
                        backgroundColor: pressed ? (isDark ? "#2C2C2E" : "#F2F2F7") : "transparent",
                      }]}
                      onPress={() => handleMediaForward(item.id)}
                    >
                      <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: "#0A84FF22", alignItems: "center", justifyContent: "center" }}>
                        {other?.avatarUrl
                          ? <Image source={{ uri: getMediaUrl(other.avatarUrl) }} style={{ width: 44, height: 44, borderRadius: 22 }} />
                          : <Text style={{ fontSize: 18, color: "#0A84FF", fontFamily: "Inter_700Bold" }}>{chatName[0]?.toUpperCase()}</Text>
                        }
                      </View>
                      <Text style={{ flex: 1, fontSize: 16, fontFamily: "Inter_400Regular", color: isDark ? "#fff" : "#000" }} numberOfLines={1}>{chatName}</Text>
                    </Pressable>
                  );
                }}
                ListEmptyComponent={
                  <Text style={{ color: isDark ? "rgba(255,255,255,0.5)" : "rgba(0,0,0,0.4)", textAlign: "center", padding: 24 }}>Нет доступных чатов</Text>
                }
              />
            )}
          </View>
        </View>
      </Modal>

      {/* Forward toast */}
      {mediaForwardedToast && (
        <Animated.View style={{
          position: "absolute", bottom: insets.bottom + 20, left: 0, right: 0,
          alignItems: "center", zIndex: 999,
          opacity: mediaForwardToastAnim,
          transform: [{ scale: mediaForwardToastAnim.interpolate({ inputRange: [0, 1], outputRange: [0.8, 1] }) }],
        }}>
          <View style={{ backgroundColor: "rgba(0,0,0,0.82)", paddingVertical: 10, paddingHorizontal: 22, borderRadius: 24, flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Ionicons name="checkmark-circle" size={18} color="#34C759" />
            <Text style={{ color: "#fff", fontSize: 14, fontFamily: "Inter_500Medium" }}>Переслано</Text>
          </View>
        </Animated.View>
      )}

      <Modal visible={showVerifiedModal} transparent animationType="fade" onRequestClose={() => setShowVerifiedModal(false)}>
        <Pressable
          style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.45)", justifyContent: "center", alignItems: "center", padding: 32 }}
          onPress={() => setShowVerifiedModal(false)}
        >
          <Pressable onPress={e => e.stopPropagation()} style={{
            backgroundColor: isDark ? "#1C1C1E" : "#fff",
            borderRadius: 18, padding: 24, alignItems: "center", width: "100%", maxWidth: 320,
            shadowColor: "#000", shadowOpacity: 0.25, shadowRadius: 20, elevation: 10,
          }}>
            <View style={{ width: 60, height: 60, borderRadius: 30, backgroundColor: "#2AABEE22", alignItems: "center", justifyContent: "center", marginBottom: 14 }}>
              <Ionicons name="checkmark-circle" size={36} color="#2AABEE" />
            </View>
            <Text style={{ fontSize: 18, fontWeight: "700", color: isDark ? "#fff" : "#000", marginBottom: 8, textAlign: "center" }}>
              {user?.isBot ? "Официальный бот" : "Верифицированный аккаунт"}
            </Text>
            <Text style={{ fontSize: 14, color: isDark ? "rgba(255,255,255,0.6)" : "rgba(0,0,0,0.55)", textAlign: "center", lineHeight: 20 }}>
              {user?.isBot
                ? "Этот бот является официальным и был верифицирован командой Connect."
                : "Этот аккаунт принадлежит известной личности или организации и был верифицирован командой Connect."}
            </Text>
            <Pressable
              onPress={() => setShowVerifiedModal(false)}
              style={{ marginTop: 20, backgroundColor: "#2AABEE", borderRadius: 12, paddingVertical: 11, paddingHorizontal: 32 }}
            >
              <Text style={{ color: "#fff", fontWeight: "700", fontSize: 15 }}>Понятно</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>
      <Modal visible={usernameOverlayVisible} transparent animationType="fade" onRequestClose={() => setUsernameOverlayVisible(false)} statusBarTranslucent>
        <Pressable style={{ flex: 1 }} onPress={() => setUsernameOverlayVisible(false)}>
          <BlurView intensity={70} tint="dark" style={StyleSheet.absoluteFillObject} />
          <Pressable
            onPress={() => {}}
            style={{
              position: "absolute",
              top: usernameCardPos.y,
              left: usernameCardPos.x,
              width: usernameCardPos.width,
            }}
          >
            <View style={styles.usernameCard}>
              <Text style={styles.usernameCardLabel} selectable={false}>имя пользователя</Text>
              <Text style={styles.usernameCardValue} selectable={false}>@{user?.username}</Text>
            </View>
            <Pressable
              style={({ pressed }) => [styles.usernameCopyBtn, { opacity: pressed ? 0.7 : 1 }]}
              onPress={() => {
                if (user?.username) {
                  Clipboard.setString(`@${user.username}`);
                  Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                  setUsernameOverlayVisible(false);
                }
              }}
            >
              <Ionicons name="copy-outline" size={18} color="#fff" />
              <Text style={styles.usernameCopyLabel}>Копировать имя</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>

      {/* ── More menu — iOS 26 Liquid Glass ── */}
      <View
        style={StyleSheet.absoluteFill}
        pointerEvents={moreMenuOpen ? "auto" : "none"}
        {...moreMenuPan.panHandlers}
      >
        {/* Full-screen blur backdrop */}
        <Animated.View style={[StyleSheet.absoluteFill, { opacity: moreMenuAnim }]} pointerEvents="none">
          <BlurView intensity={22} tint={isDark ? "dark" : "light"} style={StyleSheet.absoluteFill} />
          <View style={[StyleSheet.absoluteFill, { backgroundColor: isDark ? "rgba(0,0,0,0.42)" : "rgba(0,0,0,0.18)" }]} />
        </Animated.View>

        {/* Tap-outside dismiss */}
        <Pressable style={StyleSheet.absoluteFill} onPress={() => closeMoreMenu()} />

        {/* Glass panel */}
        <Animated.View
          style={{
            position: "absolute",
            top: moreMenuPos.top,
            right: moreMenuPos.right,
            width: 252,
            borderRadius: 22,
            overflow: "hidden",
            opacity: moreMenuAnim,
            transform: [
              { scale: moreMenuAnim.interpolate({ inputRange: [0, 1], outputRange: [0.78, 1] }) },
              { translateY: moreMenuAnim.interpolate({ inputRange: [0, 1], outputRange: [-10, 0] }) },
            ],
            shadowColor: "#000",
            shadowOffset: { width: 0, height: 10 },
            shadowOpacity: isDark ? 0.55 : 0.18,
            shadowRadius: 28,
            elevation: 20,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: colors.separator,
          }}
        >
          <BlurView intensity={100} tint={isDark ? "dark" : "light"} style={{ width: "100%" }}>
            <View
              style={[StyleSheet.absoluteFill, {
                backgroundColor: isDark ? "rgba(30,30,32,0.35)" : "rgba(255,255,255,0.35)",
                borderRadius: 22,
              }]}
              pointerEvents="none"
            />
            {moreMenuItems.map((item, i) => (
              <View key={item.key}>
                {i > 0 && (
                  <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.separator, marginHorizontal: 16 }} />
                )}
                <Pressable
                  onPress={() => closeMoreMenu(() => handleMoreMenuAction(item.key))}
                  style={{
                    flexDirection: "row", alignItems: "center",
                    paddingHorizontal: 16, paddingVertical: 0, gap: 13,
                    minHeight: MM_ITEM_H,
                    backgroundColor: moreMenuHovered === item.key
                      ? (isDark ? "rgba(255,255,255,0.14)" : "rgba(0,0,0,0.07)") : "transparent",
                  }}
                >
                  <View style={{
                    width: 34, height: 34, borderRadius: 9,
                    backgroundColor: item.danger
                      ? (isDark ? "rgba(255,59,48,0.22)" : "rgba(255,59,48,0.12)")
                      : (isDark ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.07)"),
                    alignItems: "center", justifyContent: "center",
                    transform: [{ scale: moreMenuHovered === item.key ? 1.08 : 1 }],
                  }}>
                    <Ionicons name={item.icon as any} size={18} color={item.color} />
                  </View>
                  <Text style={{
                    color: item.danger ? item.color : colors.text,
                    fontSize: 15, flex: 1,
                    fontFamily: moreMenuHovered === item.key ? "Inter_700Bold" : "Inter_500Medium",
                  }}>
                    {item.label}
                  </Text>
                </Pressable>
              </View>
            ))}
          </BlurView>
        </Animated.View>
      </View>
      {/* Report Success Toast */}
      {reportToastVisible && (
        <Animated.View style={{
          position: "absolute", bottom: insets.bottom + 24, left: 20, right: 20,
          alignItems: "center", zIndex: 9999,
          opacity: reportToastAnim,
          transform: [{ translateY: reportToastAnim.interpolate({ inputRange: [0, 1], outputRange: [20, 0] }) }],
        }} pointerEvents="none">
          <BlurView intensity={75} tint={isDark ? "dark" : "light"} style={{ borderRadius: 18, overflow: "hidden" }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 13, paddingHorizontal: 20, backgroundColor: isDark ? "rgba(30,30,32,0.6)" : "rgba(255,255,255,0.55)" }}>
              <Ionicons name="flag" size={18} color="#FF453A" />
              <Text style={{ fontSize: 14, fontWeight: "600", color: isDark ? "#fff" : "#000", flexShrink: 1 }}>
                Ваша жалоба направлена администрации Connect
              </Text>
            </View>
          </BlurView>
        </Animated.View>
      )}

      {/* Report Modal */}
      <Modal visible={reportModalVisible} transparent animationType="slide" onRequestClose={() => { setReportModalVisible(false); setReportSelected(null); setReportOtherText(""); }}>
        <Pressable style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.45)", justifyContent: "flex-end" }} onPress={() => { setReportModalVisible(false); setReportSelected(null); setReportOtherText(""); }}>
          <Pressable onPress={() => {}} style={{ backgroundColor: isDark ? "#1c1c1e" : "#f2f2f7", borderTopLeftRadius: 16, borderTopRightRadius: 16, paddingBottom: insets.bottom + 8 }}>
            <View style={{ width: 36, height: 4, borderRadius: 2, backgroundColor: isDark ? "#48484a" : "#c7c7cc", alignSelf: "center", marginTop: 8, marginBottom: 12 }} />
            <Text style={{ fontSize: 17, fontWeight: "700", color: isDark ? "#fff" : "#000", textAlign: "center", marginBottom: 4, paddingHorizontal: 16 }}>Пожаловаться</Text>
            <Text style={{ fontSize: 13, color: isDark ? "#8e8e93" : "#6c6c70", textAlign: "center", marginBottom: 16, paddingHorizontal: 16 }}>Выберите причину жалобы на {fullName}</Text>
            <View style={{ backgroundColor: isDark ? "#2c2c2e" : "#fff", borderRadius: 12, marginHorizontal: 16, overflow: "hidden" }}>
              {[
                { key: "spam", label: "Спам", icon: "mail-unread-outline" },
                { key: "violence", label: "Насилие", icon: "warning-outline" },
                { key: "fake", label: "Фейковый аккаунт", icon: "person-remove-outline" },
                { key: "fraud", label: "Мошенничество", icon: "card-outline" },
                { key: "drugs", label: "Наркотики", icon: "skull-outline" },
                { key: "illegal", label: "Незаконная деятельность", icon: "ban-outline" },
                { key: "offensive", label: "Оскорбительный контент", icon: "alert-circle-outline" },
                { key: "harassment", label: "Преследование", icon: "eye-off-outline" },
                { key: "threats", label: "Угрозы", icon: "thunderstorm-outline" },
                { key: "copyright", label: "Нарушение авторских прав", icon: "copy-outline" },
                { key: "other", label: "Другое", icon: "ellipsis-horizontal-circle-outline" },
              ].map((item, i, arr) => (
                <Pressable
                  key={item.key}
                  onPress={() => setReportSelected(reportSelected === item.key ? null : item.key)}
                  style={({ pressed }) => [
                    { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 13, opacity: pressed ? 0.7 : 1 },
                    i < arr.length - 1 && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: isDark ? "#3a3a3c" : "#e5e5ea" },
                    reportSelected === item.key && { backgroundColor: isDark ? "#3a3a3c" : "#f0f0f5" },
                  ]}
                >
                  <Ionicons name={item.icon as any} size={20} color={isDark ? "#8e8e93" : "#6c6c70"} style={{ marginRight: 12 }} />
                  <Text style={{ flex: 1, fontSize: 15, color: isDark ? "#fff" : "#000" }}>{item.label}</Text>
                  {reportSelected === item.key && <Ionicons name="checkmark" size={18} color={colors.primary} />}
                </Pressable>
              ))}
            </View>
            {reportSelected === "other" && (
              <View style={{ marginHorizontal: 16, marginTop: 12, backgroundColor: isDark ? "#2c2c2e" : "#fff", borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10 }}>
                <TextInput
                  multiline
                  placeholder="Опишите причину жалобы..."
                  placeholderTextColor={isDark ? "#48484a" : "#aeaeb2"}
                  value={reportOtherText}
                  onChangeText={setReportOtherText}
                  maxLength={500}
                  style={{ color: isDark ? "#fff" : "#000", fontSize: 15, minHeight: 80, textAlignVertical: "top" }}
                  autoFocus
                />
                <Text style={{ fontSize: 12, color: isDark ? "#48484a" : "#aeaeb2", textAlign: "right", marginTop: 4 }}>{reportOtherText.length}/500</Text>
              </View>
            )}
            <Pressable
              onPress={submitReport}
              disabled={!reportSelected || reportSubmitting || (reportSelected === "other" && !reportOtherText.trim())}
              style={({ pressed }) => ({
                marginHorizontal: 16, marginTop: 16, backgroundColor: (!reportSelected || (reportSelected === "other" && !reportOtherText.trim())) ? (isDark ? "#3a3a3c" : "#c7c7cc") : "#FF453A",
                borderRadius: 12, paddingVertical: 14, alignItems: "center", opacity: pressed ? 0.8 : 1,
              })}
            >
              {reportSubmitting
                ? <ActivityIndicator color="#fff" />
                : <Text style={{ color: "#fff", fontSize: 16, fontWeight: "600" }}>Отправить жалобу</Text>
              }
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>
      </>)}
    </View>
    </SwipeBack>

    {/* Own story viewer — opened from profile publication grid */}
    {viewingStoryIdx !== null && ownStories.length > 0 && (
      <OwnStoryViewer
        stories={ownStories}
        initialIndex={viewingStoryIdx}
        onClose={() => setViewingStoryIdx(null)}
        onDeleted={(deletedId) => {
          setOwnStories(prev => prev.filter(s => s.id !== deletedId));
        }}
      />
    )}
    </>
  );
}

function ActionButton({ icon, label, color, onPress }: {
  icon: string; label: string; color: string; onPress: () => void;
}) {
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? "light"];
  return (
    <Pressable style={({ pressed }) => [styles.actionBtn, { opacity: pressed ? 0.7 : 1 }]} onPress={onPress}>
      <View style={[styles.actionBtnIcon, { backgroundColor: color + "18" }]}>
        <Ionicons name={icon as any} size={20} color={color} />
      </View>
      <Text style={[styles.actionBtnLabel, { color: colors.textSecondary }]}>{label}</Text>
    </Pressable>
  );
}

function InfoRow({ icon, label, value, colors, isDark, isLast }: {
  icon: string; label: string; value: string; colors: any; isDark: boolean; isLast?: boolean;
}) {
  return (
    <View style={[styles.infoRow, !isLast && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.separator }]}>
      <View style={[styles.infoIconWrap, { backgroundColor: colors.primary + "15" }]}>
        <Feather name={icon as any} size={16} color={colors.primary} />
      </View>
      <View style={styles.infoContent}>
        <Text style={[styles.infoLabel, { color: colors.textSecondary }]}>{label}</Text>
        <Text style={[styles.infoValue, { color: colors.text }]}>{value}</Text>
      </View>
    </View>
  );
}

const profileStyles = StyleSheet.create({
  moreMenu: {
    position: "absolute",
    width: 240,
    borderRadius: 16,
    overflow: "hidden",
    zIndex: 100,
    shadowColor: "#000", shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.25, shadowRadius: 16, elevation: 20,
  },
  moreMenuItem: {
    flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    paddingVertical: 13, paddingHorizontal: 16,
  },
  moreMenuItemBorder: {
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: "rgba(128,128,128,0.2)",
  },
  moreMenuLabel: {
    fontSize: 15,
  },
});

const styles = StyleSheet.create({
  container: { flex: 1 },
  loadingContainer: { flex: 1, alignItems: "center", justifyContent: "center" },
  compactHeader: {
    position: "absolute", top: 0, left: 0, right: 0, zIndex: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  backButtonContainer: { position: "absolute", left: 16, zIndex: 20 },
  backCircle: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center" },

  hero: { alignItems: "center", justifyContent: "flex-end", paddingBottom: 20, overflow: "hidden" },
  heroAvatarContainer: { marginBottom: 12, position: "relative" },
  heroAvatar: {
    width: 96, height: 96, borderRadius: 48,
    alignItems: "center", justifyContent: "center", overflow: "hidden",
    shadowColor: "#000", shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25, shadowRadius: 12, elevation: 8,
  },
  heroAvatarInitials: { fontSize: 38, fontFamily: "Inter_700Bold", color: "#fff" },
  onlineBadge: {
    position: "absolute", bottom: 3, right: 3,
    width: 18, height: 18, borderRadius: 9,
    backgroundColor: "#34C759", borderWidth: 3, borderColor: "#fff",
  },
  heroTextContainer: { alignItems: "center", gap: 4, paddingHorizontal: 32 },
  heroName: { fontSize: 22, fontFamily: "Inter_700Bold", letterSpacing: -0.3 },
  heroStatus: { fontSize: 14, fontFamily: "Inter_400Regular" },
  heroBio: { fontSize: 13, fontFamily: "Inter_400Regular", textAlign: "center", marginTop: 4, lineHeight: 18 },

  actionsRow: { flexDirection: "row", justifyContent: "space-around", paddingVertical: 16, paddingHorizontal: 12 },
  actionBtn: { alignItems: "center", gap: 6, flex: 1 },
  actionBtnIcon: { width: 52, height: 52, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  actionBtnLabel: { fontSize: 11, fontFamily: "Inter_400Regular" },

  section: { marginHorizontal: 0, overflow: "hidden" },
  infoRow: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 12, gap: 12 },
  infoIconWrap: { width: 34, height: 34, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  infoContent: { flex: 1, gap: 2 },
  infoLabel: { fontSize: 12, fontFamily: "Inter_400Regular" },
  infoValue: { fontSize: 15, fontFamily: "Inter_400Regular", lineHeight: 20 },

  actionRow: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 14, gap: 12 },
  actionIconWrap: { width: 34, height: 34, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  actionRowText: { fontSize: 16, fontFamily: "Inter_500Medium" },

  mediaTabs: { flexDirection: "row", marginTop: 0 },
  mediaTab: { flex: 1, alignItems: "center", paddingVertical: 12 },
  mediaTabText: { fontSize: 13, fontFamily: "Inter_500Medium" },
  mediaEmpty: { alignItems: "center", justifyContent: "center", paddingVertical: 48, gap: 10 },
  mediaEmptyText: { fontSize: 14, fontFamily: "Inter_400Regular" },

  photoModal: {
    flex: 1, backgroundColor: "#000",
  },
  photoModalSlide: {
    width: SCREEN_W, height: SCREEN_H,
    alignItems: "center", justifyContent: "center",
    backgroundColor: "#000",
  },
  photoModalImage: { width: SCREEN_W, height: SCREEN_H * 0.78 },
  photoCloseBtn: {
    position: "absolute", right: 20,
    width: 40, height: 40, borderRadius: 20,
    backgroundColor: "rgba(255,255,255,0.15)",
    alignItems: "center", justifyContent: "center",
    zIndex: 10,
  },
  photoDots: {
    position: "absolute", bottom: 44,
    left: 0, right: 0,
    flexDirection: "row", justifyContent: "center",
    gap: 6, zIndex: 10,
  },
  photoDot: {
    width: 6, height: 6, borderRadius: 3,
    backgroundColor: "rgba(255,255,255,0.4)",
  },
  photoDotActive: {
    width: 20, backgroundColor: "#fff",
  },
  photoCounter: {
    position: "absolute", left: 20,
    backgroundColor: "rgba(0,0,0,0.4)",
    paddingHorizontal: 10, paddingVertical: 4,
    borderRadius: 12, zIndex: 10,
  },
  photoCounterText: {
    color: "#fff", fontSize: 13, fontFamily: "Inter_500Medium",
  },

  searchModal: { flex: 1 },
  searchHeader: {
    flexDirection: "row", alignItems: "center", gap: 12,
    paddingHorizontal: 16, paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  searchInput: {
    flex: 1, fontSize: 16, fontFamily: "Inter_400Regular",
    paddingVertical: 0,
  },
  searchResult: {
    borderRadius: 12, padding: 14, marginVertical: 3,
    gap: 4,
  },
  searchResultDate: { fontSize: 12, fontFamily: "Inter_400Regular" },
  searchResultText: { fontSize: 15, fontFamily: "Inter_400Regular", lineHeight: 20 },

  usernameOverlayContent: {
    alignItems: "stretch", gap: 10,
  },
  usernameCard: {
    backgroundColor: "rgba(30,30,30,0.85)",
    borderRadius: 18, paddingHorizontal: 18, paddingVertical: 16,
    borderWidth: 0.5, borderColor: "rgba(255,255,255,0.12)",
  },
  usernameCardLabel: {
    fontSize: 12, fontFamily: "Inter_400Regular",
    color: "rgba(255,255,255,0.55)", marginBottom: 5,
  },
  usernameCardValue: {
    fontSize: 17, fontFamily: "Inter_600SemiBold", color: "#2AABEE",
  },
  usernameCopyBtn: {
    flexDirection: "row", alignItems: "center", justifyContent: "center",
    backgroundColor: "rgba(40,40,40,0.9)",
    borderRadius: 20, paddingVertical: 14, gap: 8, marginTop: 10,
    borderWidth: 0.5, borderColor: "rgba(255,255,255,0.1)",
  },
  usernameCopyLabel: {
    fontSize: 16, fontFamily: "Inter_500Medium", color: "#fff",
  },
});
