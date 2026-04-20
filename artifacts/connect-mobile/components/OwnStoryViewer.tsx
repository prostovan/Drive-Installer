"use no memo";
import React, { useState, useRef, useCallback, useEffect } from "react";
import {
  View, Text, StyleSheet, Modal, Pressable, Animated, Dimensions,
  Alert, useColorScheme, FlatList, ActivityIndicator, PanResponder,
} from "react-native";
import { BlurView } from "expo-blur";
import { LinearGradient } from "expo-linear-gradient";
import { Image } from "expo-image";
import { Video, ResizeMode } from "expo-av";
import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { api, ApiStory, getMediaUrl } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { getAvatarColor } from "@/lib/utils";
import Colors from "@/constants/colors";

const SW = Dimensions.get("window").width;
const STORY_DURATION = 7000;

const AUDIENCE_OPTIONS = [
  {
    icon: "📣",
    color: "#0088cc",
    label: "Все",
    sub: "добавить исключения >",
  },
  {
    icon: "👥",
    color: "#7B61FF",
    label: "Мои контакты",
    sub: "добавить исключения >",
  },
  {
    icon: "⭐",
    color: "#FF9500",
    label: "Близкие друзья",
    sub: "изменить >",
  },
  {
    icon: "🎯",
    color: "#FF6B00",
    label: "Выбранные пользователи",
    sub: "выбрать >",
  },
];

function fmtTime(iso: string) {
  const d = new Date(iso);
  const diffMs = Date.now() - d.getTime();
  if (diffMs < 60000) return "только что";
  if (diffMs < 3600000) return `${Math.floor(diffMs / 60000)} мин. назад`;
  if (diffMs < 86400000) return `сегодня в ${d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}`;
  return `вчера в ${d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}`;
}

interface OwnStoryViewerProps {
  stories: ApiStory[];
  initialIndex?: number;
  onClose: () => void;
  onDeleted: (id: number) => void;
}

export function OwnStoryViewer({ stories, initialIndex = 0, onClose, onDeleted }: OwnStoryViewerProps) {
  const insets = useSafeAreaInsets();
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? "light"];
  const { user: me } = useAuth();
  const router = useRouter();

  const [storyIdx, setStoryIdx] = useState(initialIndex);
  const [paused, setPaused] = useState(false);
  const [mediaLoaded, setMediaLoaded] = useState(false);
  const [audienceOpen, setAudienceOpen] = useState(false);
  const [selectedAudience, setSelectedAudience] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const [viewersOpen, setViewersOpen] = useState(false);

  // ── Delete confirm Liquid Glass menu ────────────────────────────────────────
  const [deleteMenuOpen, setDeleteMenuOpen] = useState(false);
  const deleteMenuAnim = useRef(new Animated.Value(0)).current;
  const deleteMenuVisibleRef = useRef(false);
  const [deleteHovered, setDeleteHovered] = useState<"delete" | "cancel" | null>(null);
  const deleteHoveredRef = useRef<"delete" | "cancel" | null>(null);
  const deletePanMoveRef    = useRef((_y: number) => {});
  const deletePanReleaseRef = useRef(() => {});
  const deletePanTermRef    = useRef(() => {});
  const [viewers, setViewers] = useState<Array<{
    id: number; firstName: string; lastName?: string;
    username?: string; avatarUrl?: string | null; viewedAt: string;
  }>>([]);
  const [viewersLoading, setViewersLoading] = useState(false);

  const progressAnim = useRef(new Animated.Value(0)).current;
  const animRef = useRef<Animated.CompositeAnimation | null>(null);
  const audienceSlide = useRef(new Animated.Value(300)).current;
  const viewersSlide = useRef(new Animated.Value(400)).current;
  const blurhashOpacity = useRef(new Animated.Value(1)).current;
  const blurhashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const videoFrameReadyRef = useRef(false);
  const touchStartTimeRef = useRef(0);
  const isScrubRef = useRef(false);
  const scrubStartPosRef = useRef(0);
  const videoDurationRef = useRef(0);
  const videoPositionRef = useRef(0);
  const videoRef = useRef<Video>(null);
  const lastSeekRef = useRef(0);
  const seekingRef = useRef(false);

  const story = stories[storyIdx];

  const currentStoryTypeRef = useRef(story?.type);
  currentStoryTypeRef.current = story?.type;

  const openAudience = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setPaused(true);
    setAudienceOpen(true);
    Animated.spring(audienceSlide, { toValue: 0, useNativeDriver: true, damping: 22, stiffness: 200 }).start();
  };

  const closeAudience = () => {
    Animated.timing(audienceSlide, { toValue: 300, useNativeDriver: true, duration: 200 }).start(() => {
      setAudienceOpen(false);
      setPaused(false);
    });
  };

  const openViewers = async () => {
    if (!story) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setPaused(true);
    setViewersOpen(true);
    setViewersLoading(true);
    viewersSlide.setValue(400);
    Animated.spring(viewersSlide, { toValue: 0, useNativeDriver: true, damping: 22, stiffness: 200 }).start();
    try {
      const data = await api.get<any[]>(`/stories/${story.id}/viewers`);
      setViewers(data);
    } catch {
      setViewers([]);
    } finally {
      setViewersLoading(false);
    }
  };

  const closeViewers = () => {
    Animated.timing(viewersSlide, { toValue: 400, useNativeDriver: true, duration: 200 }).start(() => {
      setViewersOpen(false);
      setViewers([]);
      setPaused(false);
    });
  };

  const goNext = useCallback(() => {
    animRef.current?.stop();
    if (storyIdx + 1 < stories.length) {
      setMediaLoaded(false);
      setStoryIdx(i => i + 1);
    } else {
      onClose();
    }
  }, [storyIdx, stories.length, onClose]);

  const goPrev = () => {
    animRef.current?.stop();
    if (storyIdx > 0) {
      setMediaLoaded(false);
      setStoryIdx(i => i - 1);
    }
  };

  const startProgress = useCallback(() => {
    progressAnim.setValue(0);
    animRef.current = Animated.timing(progressAnim, {
      toValue: 1,
      duration: STORY_DURATION,
      useNativeDriver: false,
    });
    animRef.current.start(({ finished }) => { if (finished) goNext(); });
  }, [storyIdx, goNext]);

  const hideBlur = () => {
    if (blurhashTimerRef.current) { clearTimeout(blurhashTimerRef.current); blurhashTimerRef.current = null; }
    blurhashOpacity.setValue(0);
    setMediaLoaded(true);
  };

  useEffect(() => {
    setMediaLoaded(false);
    blurhashOpacity.setValue(1);
    videoFrameReadyRef.current = false;
    if (blurhashTimerRef.current) clearTimeout(blurhashTimerRef.current);
    if (story?.type === "video") {
      blurhashTimerRef.current = setTimeout(() => hideBlur(), 3000);
    } else {
      setMediaLoaded(true);
    }
    return () => {
      if (blurhashTimerRef.current) clearTimeout(blurhashTimerRef.current);
    };
  }, [storyIdx]);

  useEffect(() => {
    if (!paused && mediaLoaded && !audienceOpen) {
      if (story?.type === "video") {
        const dur = videoDurationRef.current || 30000;
        const pos = videoPositionRef.current;
        const remaining = Math.max(dur - pos, 500);
        const startVal = dur > 0 ? pos / dur : 0;
        progressAnim.setValue(startVal);
        animRef.current = Animated.timing(progressAnim, { toValue: 1, duration: remaining, useNativeDriver: false });
        animRef.current.start(({ finished }) => { if (finished) goNext(); });
      } else {
        startProgress();
      }
    } else {
      animRef.current?.stop();
    }
    return () => { animRef.current?.stop(); };
  }, [storyIdx, paused, mediaLoaded, audienceOpen]);

  const doDeleteStory = async () => {
    if (!story) return;
    try {
      await api.delete(`/stories/${story.id}`);
      onDeleted(story.id);
      if (stories.length <= 1) { onClose(); }
      else { setStoryIdx(Math.max(0, storyIdx - 1)); setMediaLoaded(false); }
    } catch {
      Alert.alert("Ошибка", "Не удалось удалить историю");
    }
  };

  const openDeleteMenu = () => {
    if (!story) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setPaused(true);
    deleteMenuVisibleRef.current = true;
    setDeleteMenuOpen(true);
    deleteMenuAnim.setValue(0);
    Animated.spring(deleteMenuAnim, { toValue: 1, tension: 220, friction: 16, useNativeDriver: true }).start();
  };

  const closeDeleteMenu = (then?: () => void) => {
    if (!deleteMenuVisibleRef.current) { then?.(); return; }
    deleteMenuVisibleRef.current = false;
    Animated.timing(deleteMenuAnim, { toValue: 0, duration: 130, useNativeDriver: true }).start(() => {
      setDeleteMenuOpen(false);
      setDeleteHovered(null);
      deleteHoveredRef.current = null;
      setPaused(false);
      then?.();
    });
  };

  // Item heights for hit testing (delete row + separator + cancel row)
  const DM_ITEM_H = 50;
  deletePanMoveRef.current = (pageY: number) => {
    // menu is positioned at: bottom = insets.bottom + 60, right = 16, width = 240
    // We don't know exact screen Y, so use a rough hit: top half = "delete", bottom half = "cancel"
    const screenH = 812; // fallback; actual detection via pageY relative below
    const menuBottom = insets.bottom + 60 + DM_ITEM_H * 2 + 1; // approx from bottom
    const menuTop    = insets.bottom + 60;
    const relY = screenH - pageY - menuTop;
    const next: "delete" | "cancel" | null =
      relY > DM_ITEM_H ? "delete" : relY > 0 ? "cancel" : null;
    if (deleteHoveredRef.current !== next) {
      deleteHoveredRef.current = next;
      setDeleteHovered(next);
      if (next) Haptics.selectionAsync();
    }
  };
  deletePanReleaseRef.current = () => {
    const key = deleteHoveredRef.current;
    deleteHoveredRef.current = null;
    setDeleteHovered(null);
    if (key === "delete") closeDeleteMenu(doDeleteStory);
    else closeDeleteMenu();
  };
  deletePanTermRef.current = () => {
    deleteHoveredRef.current = null;
    setDeleteHovered(null);
    closeDeleteMenu();
  };

  const scrubPan = useRef(PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, gs) =>
      !deleteMenuVisibleRef.current &&
      Math.abs(gs.dx) > 12 &&
      Math.abs(gs.dx) > Math.abs(gs.dy) * 1.5,
    onPanResponderGrant: () => {
      const holdDuration = Date.now() - touchStartTimeRef.current;
      if (holdDuration >= 200 && currentStoryTypeRef.current === "video" && videoDurationRef.current > 0) {
        isScrubRef.current = true;
        scrubStartPosRef.current = videoPositionRef.current;
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      } else {
        isScrubRef.current = false;
      }
    },
    onPanResponderMove: (_, gs) => {
      if (isScrubRef.current) {
        const dur = videoDurationRef.current;
        if (dur <= 0 || seekingRef.current) return;
        const now = Date.now();
        if (now - lastSeekRef.current < 150) return;
        lastSeekRef.current = now;
        const seekDelta = (gs.dx / SW) * dur;
        const target = Math.max(0, Math.min(scrubStartPosRef.current + seekDelta, dur));
        seekingRef.current = true;
        videoRef.current?.setPositionAsync(target, { toleranceMillisBefore: 200, toleranceMillisAfter: 200 })
          .catch(() => {})
          .finally(() => { seekingRef.current = false; });
      }
    },
    onPanResponderRelease: () => {
      isScrubRef.current = false;
      setPaused(false);
    },
    onPanResponderTerminate: () => {
      isScrubRef.current = false;
      setPaused(false);
    },
  })).current;

  const deletePan = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => deleteMenuVisibleRef.current,
    onStartShouldSetPanResponderCapture: () => deleteMenuVisibleRef.current,
    onMoveShouldSetPanResponder: () => deleteMenuVisibleRef.current,
    onMoveShouldSetPanResponderCapture: () => deleteMenuVisibleRef.current,
    onPanResponderGrant: (e) => deletePanMoveRef.current(e.nativeEvent.pageY),
    onPanResponderMove: (e) => deletePanMoveRef.current(e.nativeEvent.pageY),
    onPanResponderRelease: () => deletePanReleaseRef.current(),
    onPanResponderTerminate: () => deletePanTermRef.current(),
  })).current;

  if (!story) return null;

  const viewLabel = story.viewCount === 0
    ? "Просмотров пока нет"
    : `${story.viewCount} ${story.viewCount === 1 ? "просмотр" : story.viewCount < 5 ? "просмотра" : "просмотров"}`;

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={[StyleSheet.absoluteFill, { backgroundColor: "#111" }]}>

        {/* Media */}
        {story.type === "video" ? (
          <>
            <Video
              ref={videoRef}
              source={{ uri: getMediaUrl(story.mediaUrl) }}
              style={StyleSheet.absoluteFill}
              resizeMode={ResizeMode.CONTAIN}
              shouldPlay={!paused && !audienceOpen && !isScrubRef.current}
              isMuted={false}
              isLooping={false}
              onError={() => {
                blurhashOpacity.setValue(0); setMediaLoaded(true);
              }}
              onReadyForDisplay={() => {
                if (!videoFrameReadyRef.current) {
                  videoFrameReadyRef.current = true;
                  hideBlur();
                }
              }}
              onPlaybackStatusUpdate={s => {
                if (!s.isLoaded) return;
                if (!videoFrameReadyRef.current && (s.positionMillis ?? 0) > 0) {
                  videoFrameReadyRef.current = true;
                  hideBlur();
                }
                if (s.durationMillis && s.durationMillis > 0) {
                  videoDurationRef.current = s.durationMillis;
                  videoPositionRef.current = s.positionMillis ?? 0;
                  if (isScrubRef.current) {
                    const pos = Math.min(s.positionMillis ?? 0, s.durationMillis);
                    progressAnim.setValue(pos / s.durationMillis);
                  }
                }
                if (s.didJustFinish) goNext();
              }}
            />
            {/* Thumbnail / Blurhash on TOP of video — fades out when video ready, hides black pre-roll */}
            {(story.thumbData || story.blurhash) && !mediaLoaded && (
              <Animated.View style={[StyleSheet.absoluteFill, { opacity: blurhashOpacity }]} pointerEvents="none">
                <Image
                  source={
                    story.thumbData
                      ? { uri: story.thumbData }
                      : { blurhash: story.blurhash!, width: 200, height: 400 }
                  }
                  style={StyleSheet.absoluteFill}
                  contentFit="cover"
                />
              </Animated.View>
            )}
          </>
        ) : (
          <Image
            source={{ uri: getMediaUrl(story.mediaUrl) }}
            style={StyleSheet.absoluteFill}
            contentFit="contain"
            placeholder={
              story.thumbData
                ? { uri: story.thumbData }
                : story.blurhash
                  ? { blurhash: story.blurhash }
                  : { color: "#111" }
            }
            transition={0}
            onLoad={() => setMediaLoaded(true)}
          />
        )}

        {/* Top gradient — behind progress bars + header */}
        <LinearGradient
          colors={["rgba(0,0,0,0.55)", "rgba(0,0,0,0.0)"]}
          style={{ position: "absolute", top: 0, left: 0, right: 0, height: 180, zIndex: 5 }}
          pointerEvents="none"
        />

        {/* Bottom gradient — behind caption + bottom bar */}
        <LinearGradient
          colors={["rgba(0,0,0,0.0)", "rgba(0,0,0,0.55)"]}
          style={{ position: "absolute", bottom: 0, left: 0, right: 0, height: 160, zIndex: 5 }}
          pointerEvents="none"
        />

        {/* Progress bars */}
        <View style={[styles.progressRow, { top: insets.top + 8 }]}>
          {stories.map((_, i) => (
            <View key={i} style={[styles.progressBg, { flex: 1 }]}>
              <Animated.View style={[styles.progressFill, {
                width: i < storyIdx ? "100%"
                  : i === storyIdx
                    ? progressAnim.interpolate({ inputRange: [0, 1], outputRange: ["0%", "100%"] })
                    : "0%",
              }]} />
            </View>
          ))}
        </View>

        {/* Header */}
        <View style={[styles.header, { top: insets.top + 22 }]}>
          {/* Avatar */}
          {me?.avatarUrl ? (
            <Image source={{ uri: getMediaUrl(me.avatarUrl) }} style={styles.avatar} contentFit="cover" />
          ) : (
            <View style={[styles.avatar, { backgroundColor: getAvatarColor(me?.id || 0), alignItems: "center", justifyContent: "center" }]}>
              <Text style={{ color: "#fff", fontFamily: "Inter_700Bold", fontSize: 14 }}>
                {(me?.firstName || "?")[0].toUpperCase()}
              </Text>
            </View>
          )}

          {/* Title */}
          <View style={{ flex: 1, marginLeft: 8 }}>
            <Text style={styles.headerName}>Ваша история</Text>
            <Text style={styles.headerTime}>{fmtTime(story.createdAt)}</Text>
          </View>

          {/* Audience (blue) button */}
          <Pressable
            onPress={openAudience}
            style={({ pressed }) => [styles.audienceBtn, pressed && { opacity: 0.8 }]}
          >
            <MaterialCommunityIcons name="bullhorn" size={14} color="#fff" />
            <Ionicons name="chevron-down" size={12} color="#fff" style={{ marginLeft: 1 }} />
          </Pressable>

          {/* More */}
          <Pressable onPress={() => { setPaused(true); setMenuOpen(true); }} style={styles.iconBtn}>
            <Ionicons name="ellipsis-horizontal" size={20} color="#fff" />
          </Pressable>

          {/* Close */}
          <Pressable onPress={onClose} style={styles.iconBtn}>
            <Ionicons name="close" size={24} color="#fff" />
          </Pressable>
        </View>

        {/* Bottom bar — hidden while the viewers sheet is open so it doesn't overlap the list */}
        <View
          style={[styles.bottomBar, { bottom: insets.bottom + 12, opacity: viewersOpen ? 0 : 1 }]}
          pointerEvents={viewersOpen ? "none" : "auto"}
        >
          <Pressable
            onPress={openViewers}
            style={({ pressed }) => [styles.viewCountBtn, pressed && { opacity: 0.7 }]}
            hitSlop={10}
          >
            <Ionicons name="eye-outline" size={16} color="rgba(255,255,255,0.85)" style={{ marginRight: 6 }} />
            <Text style={styles.viewCount}>{viewLabel}</Text>
            {story.viewCount > 0 && (
              <Ionicons name="chevron-up" size={14} color="rgba(255,255,255,0.6)" style={{ marginLeft: 4 }} />
            )}
          </Pressable>
          <Pressable onPress={openDeleteMenu} style={styles.iconBtn} hitSlop={10}>
            <Ionicons name="trash-outline" size={22} color="rgba(255,255,255,0.85)" />
          </Pressable>
        </View>

        {/* Touch zones: prev / center / next + long-press video scrub */}
        <View style={StyleSheet.absoluteFill} pointerEvents="box-none" {...scrubPan.panHandlers}>
          <Pressable
            style={{ position: "absolute", left: 0, top: 0, bottom: 80, width: "33%" }}
            onPress={goPrev}
            onPressIn={() => { touchStartTimeRef.current = Date.now(); setPaused(true); }}
            onPressOut={() => { if (!isScrubRef.current) setPaused(false); }}
          />
          <Pressable
            style={{ position: "absolute", left: "33%", top: 0, bottom: 80, width: "34%" }}
            onPress={goNext}
            onPressIn={() => { touchStartTimeRef.current = Date.now(); setPaused(true); }}
            onPressOut={() => { if (!isScrubRef.current) setPaused(false); }}
          />
          <Pressable
            style={{ position: "absolute", right: 0, top: 0, bottom: 80, width: "33%" }}
            onPress={goNext}
            onPressIn={() => { touchStartTimeRef.current = Date.now(); setPaused(true); }}
            onPressOut={() => { if (!isScrubRef.current) setPaused(false); }}
          />
        </View>

        {/* More options menu (simple) */}
        {menuOpen && (
          <Pressable style={StyleSheet.absoluteFill} onPress={() => { setMenuOpen(false); setPaused(false); }}>
            <View style={[styles.menuSheet, { bottom: insets.bottom, backgroundColor: colors.surface }]}>
              {[
                { label: "Поделиться историей", onPress: () => {} },
                { label: "Сохранить в галерею", onPress: () => {} },
                { label: "Статистика", onPress: () => {} },
              ].map((item, i) => (
                <Pressable
                  key={i}
                  style={[styles.menuItem, { borderTopColor: colors.separator, borderTopWidth: i > 0 ? StyleSheet.hairlineWidth : 0 }]}
                  onPress={() => { item.onPress(); setMenuOpen(false); setPaused(false); }}
                >
                  <Text style={[styles.menuItemText, { color: colors.text }]}>{item.label}</Text>
                </Pressable>
              ))}
              <Pressable
                style={[styles.menuItem, { borderTopWidth: 8, borderTopColor: colors.inputBg }]}
                onPress={() => { setMenuOpen(false); setPaused(false); }}
              >
                <Text style={[styles.menuItemText, { color: colors.primary, textAlign: "center" }]}>Отмена</Text>
              </Pressable>
            </View>
          </Pressable>
        )}

        {/* Viewers bottom sheet */}
        {viewersOpen && (
          <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: "rgba(0,0,0,0.5)" }]} onPress={closeViewers}>
            <Animated.View
              style={[styles.viewersSheet, { bottom: 0, backgroundColor: colors.surface, transform: [{ translateY: viewersSlide }] }]}
            >
              <Pressable onStartShouldSetResponder={() => true}>
                <View style={styles.viewersHandle} />
                <View style={styles.viewersHeader}>
                  <Text style={[styles.viewersTitle, { color: colors.text }]}>Просмотрели</Text>
                  <Pressable onPress={closeViewers} style={styles.viewersCloseBtn}>
                    <Ionicons name="close" size={20} color={colors.textSecondary} />
                  </Pressable>
                </View>

                {viewersLoading ? (
                  <View style={styles.viewersLoading}>
                    <ActivityIndicator color={colors.primary} />
                  </View>
                ) : viewers.length === 0 ? (
                  <View style={styles.viewersEmpty}>
                    <Ionicons name="eye-off-outline" size={40} color={colors.textSecondary} style={{ marginBottom: 10 }} />
                    <Text style={[styles.viewersEmptyText, { color: colors.textSecondary }]}>Никто ещё не посмотрел</Text>
                  </View>
                ) : (
                  <FlatList
                    data={viewers}
                    keyExtractor={item => String(item.id)}
                    style={{ maxHeight: 380 }}
                    contentContainerStyle={{ paddingBottom: insets.bottom + 12 }}
                    renderItem={({ item }) => (
                      <Pressable
                        style={({ pressed }) => [styles.viewerRow, pressed && { opacity: 0.7 }]}
                        onPress={() => {
                          closeViewers();
                          onClose();
                          router.push({ pathname: "/user-profile", params: { userId: String(item.id), name: item.firstName } } as any);
                        }}
                      >
                        {item.avatarUrl ? (
                          <Image source={{ uri: getMediaUrl(item.avatarUrl) }} style={styles.viewerAvatar} contentFit="cover" />
                        ) : (
                          <View style={[styles.viewerAvatar, { backgroundColor: getAvatarColor(item.id), alignItems: "center", justifyContent: "center" }]}>
                            <Text style={{ color: "#fff", fontFamily: "Inter_700Bold", fontSize: 15 }}>
                              {(item.firstName || "?")[0].toUpperCase()}
                            </Text>
                          </View>
                        )}
                        <View style={{ flex: 1, marginLeft: 12 }}>
                          <Text style={[styles.viewerName, { color: colors.text }]}>
                            {item.firstName}{item.lastName ? ` ${item.lastName}` : ""}
                          </Text>
                          {item.username && (
                            <Text style={[styles.viewerUsername, { color: colors.textSecondary }]}>@{item.username}</Text>
                          )}
                        </View>
                        <Text style={[styles.viewerTime, { color: colors.textSecondary }]}>{fmtTime(item.viewedAt)}</Text>
                      </Pressable>
                    )}
                    ItemSeparatorComponent={() => <View style={[styles.viewerSep, { backgroundColor: colors.separator }]} />}
                  />
                )}
              </Pressable>
            </Animated.View>
          </Pressable>
        )}

        {/* ── Delete confirm Liquid Glass menu ── */}
        {deleteMenuOpen && (
          <>
            {/* Blurred backdrop */}
            <Animated.View
              style={[StyleSheet.absoluteFill, { opacity: deleteMenuAnim }]}
              pointerEvents="none"
            >
              <BlurView intensity={22} tint="dark" style={StyleSheet.absoluteFill} />
              <View style={[StyleSheet.absoluteFill, { backgroundColor: "rgba(0,0,0,0.42)" }]} />
            </Animated.View>

            {/* Touch layer + PanResponder */}
            <View style={StyleSheet.absoluteFill}>
              <Pressable style={StyleSheet.absoluteFill} onPress={() => closeDeleteMenu()} />

              {/* Glass panel — top-right, below trash button */}
              <Animated.View style={{
                position: "absolute",
                right: 12,
                top: insets.top + 70,
                width: 240,
                borderRadius: 20,
                overflow: "hidden",
                opacity: deleteMenuAnim,
                transform: [
                  { scale: deleteMenuAnim.interpolate({ inputRange: [0, 1], outputRange: [0.78, 1] }) },
                  { translateY: deleteMenuAnim.interpolate({ inputRange: [0, 1], outputRange: [-10, 0] }) },
                ],
                shadowColor: "#000",
                shadowOffset: { width: 0, height: 10 },
                shadowOpacity: 0.55,
                shadowRadius: 28,
                elevation: 20,
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: "rgba(255,255,255,0.15)",
              }}>
                <BlurView intensity={100} tint="dark" style={{ width: "100%" }}>
                  <View style={[StyleSheet.absoluteFill, { backgroundColor: "rgba(30,30,32,0.35)", borderRadius: 20 }]} pointerEvents="none" />

                  {/* "Удалить историю" */}
                  <Pressable
                    onPress={() => closeDeleteMenu(doDeleteStory)}
                    style={{
                      flexDirection: "row", alignItems: "center",
                      paddingHorizontal: 16, paddingVertical: 15, gap: 14,
                      backgroundColor: deleteHovered === "delete" ? "rgba(255,59,48,0.28)" : "transparent",
                    }}
                  >
                    <Ionicons name="trash-outline" size={20} color="#FF453A" />
                    <Text style={{ flex: 1, color: "#FF453A", fontSize: 16, fontFamily: "Inter_500Medium" }}>
                      Удалить историю
                    </Text>
                  </Pressable>

                  {/* Separator */}
                  <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: "rgba(255,255,255,0.12)", marginHorizontal: 16 }} />

                  {/* "Отмена" */}
                  <Pressable
                    onPress={() => closeDeleteMenu()}
                    style={{
                      flexDirection: "row", alignItems: "center",
                      paddingHorizontal: 16, paddingVertical: 15, gap: 14,
                      backgroundColor: deleteHovered === "cancel" ? "rgba(255,255,255,0.12)" : "transparent",
                    }}
                  >
                    <Ionicons name="close-circle-outline" size={20} color="rgba(255,255,255,0.85)" />
                    <Text style={{ flex: 1, color: "rgba(255,255,255,0.85)", fontSize: 16, fontFamily: "Inter_500Medium" }}>
                      Отмена
                    </Text>
                  </Pressable>
                </BlurView>
              </Animated.View>
            </View>
          </>
        )}

        {/* Audience bottom sheet */}
        {audienceOpen && (
          <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: "rgba(0,0,0,0.4)" }]} onPress={closeAudience}>
            <Animated.View
              style={[styles.audienceSheet, { bottom: 0, backgroundColor: colors.surface, transform: [{ translateY: audienceSlide }] }]}
            >
              <Pressable onStartShouldSetResponder={() => true}>
                {/* Handle */}
                <View style={styles.audienceHandle} />

                {/* Header row */}
                <View style={styles.audienceHeader}>
                  <Pressable onPress={closeAudience}>
                    <Text style={[styles.audienceCancelBtn, { color: colors.primary }]}>Отмена</Text>
                  </Pressable>
                  <Text style={[styles.audienceTitle, { color: colors.text }]}>Изменить историю</Text>
                  <View style={{ width: 60 }} />
                </View>

                <Text style={[styles.audienceSectionLabel, { color: colors.textSecondary }]}>КТО ВИДИТ ЭТУ ИСТОРИЮ</Text>

                {/* Options */}
                <View style={[styles.audienceCard, { backgroundColor: colors.inputBg }]}>
                  {AUDIENCE_OPTIONS.map((opt, i) => (
                    <React.Fragment key={i}>
                      {i > 0 && <View style={[styles.sep, { backgroundColor: colors.separator }]} />}
                      <Pressable
                        style={styles.audienceRow}
                        onPress={() => { Haptics.selectionAsync(); setSelectedAudience(i); }}
                      >
                        {/* Radio */}
                        <View style={[styles.radio, selectedAudience === i && { backgroundColor: colors.primary, borderColor: colors.primary }]}>
                          {selectedAudience === i && <View style={styles.radioDot} />}
                        </View>
                        {/* Icon */}
                        <View style={[styles.audienceIcon, { backgroundColor: opt.color }]}>
                          <Text style={{ fontSize: 16 }}>{opt.icon}</Text>
                        </View>
                        {/* Label */}
                        <View style={{ flex: 1, marginLeft: 12 }}>
                          <Text style={[styles.audienceLabel, { color: colors.text }]}>{opt.label}</Text>
                          <Text style={[styles.audienceSub, { color: colors.primary }]}>{opt.sub}</Text>
                        </View>
                      </Pressable>
                    </React.Fragment>
                  ))}
                </View>

                {/* Save button */}
                <Pressable
                  style={[styles.audienceSaveBtn, { backgroundColor: colors.primary, marginBottom: insets.bottom + 12 }]}
                  onPress={closeAudience}
                >
                  <Text style={styles.audienceSaveBtnText}>Сохранить список</Text>
                </Pressable>
              </Pressable>
            </Animated.View>
          </Pressable>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  progressRow: {
    position: "absolute",
    left: 12,
    right: 12,
    flexDirection: "row",
    gap: 4,
    zIndex: 20,
  },
  progressBg: {
    height: 2.5,
    backgroundColor: "rgba(255,255,255,0.3)",
    borderRadius: 2,
    overflow: "hidden",
  },
  progressFill: {
    height: "100%",
    backgroundColor: "#fff",
    borderRadius: 2,
  },
  header: {
    position: "absolute",
    left: 12,
    right: 12,
    flexDirection: "row",
    alignItems: "center",
    zIndex: 20,
  },
  avatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
  },
  headerName: {
    color: "#fff",
    fontFamily: "Inter_600SemiBold",
    fontSize: 14,
    textShadowColor: "rgba(0,0,0,0.4)",
    textShadowRadius: 3,
  },
  headerTime: {
    color: "rgba(255,255,255,0.7)",
    fontSize: 11,
    fontFamily: "Inter_400Regular",
  },
  audienceBtn: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#0088cc",
    borderRadius: 14,
    paddingHorizontal: 8,
    paddingVertical: 5,
    gap: 2,
    marginRight: 4,
  },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "rgba(0,0,0,0.38)",
    alignItems: "center",
    justifyContent: "center",
  },
  bottomBar: {
    position: "absolute",
    left: 16,
    right: 16,
    flexDirection: "row",
    alignItems: "center",
    zIndex: 10,
  },
  viewCountBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
  },
  viewCount: {
    color: "rgba(255,255,255,0.85)",
    fontFamily: "Inter_400Regular",
    fontSize: 14,
  },
  // Viewers sheet
  viewersSheet: {
    position: "absolute",
    left: 0,
    right: 0,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  viewersHandle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: "rgba(150,150,150,0.5)",
    alignSelf: "center",
    marginBottom: 12,
  },
  viewersHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 16,
  },
  viewersTitle: {
    fontSize: 17,
    fontFamily: "Inter_600SemiBold",
  },
  viewersCloseBtn: {
    width: 30,
    height: 30,
    alignItems: "center",
    justifyContent: "center",
  },
  viewersLoading: {
    paddingVertical: 40,
    alignItems: "center",
  },
  viewersEmpty: {
    paddingVertical: 40,
    alignItems: "center",
  },
  viewersEmptyText: {
    fontFamily: "Inter_400Regular",
    fontSize: 14,
  },
  viewerRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 10,
    paddingHorizontal: 4,
  },
  viewerAvatar: {
    width: 46,
    height: 46,
    borderRadius: 23,
  },
  viewerName: {
    fontFamily: "Inter_500Medium",
    fontSize: 15,
  },
  viewerUsername: {
    fontFamily: "Inter_400Regular",
    fontSize: 13,
    marginTop: 1,
  },
  viewerTime: {
    fontFamily: "Inter_400Regular",
    fontSize: 12,
    marginLeft: 8,
  },
  viewerSep: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 62,
  },
  // More menu sheet (Android-style bottom)
  menuSheet: {
    position: "absolute",
    left: 0,
    right: 0,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    overflow: "hidden",
  },
  menuItem: {
    paddingVertical: 16,
    paddingHorizontal: 20,
  },
  menuItemText: {
    fontSize: 16,
    fontFamily: "Inter_400Regular",
  },
  // Audience sheet
  audienceSheet: {
    position: "absolute",
    left: 0,
    right: 0,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  audienceHandle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: "rgba(150,150,150,0.5)",
    alignSelf: "center",
    marginBottom: 12,
  },
  audienceHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 20,
  },
  audienceCancelBtn: {
    fontSize: 16,
    fontFamily: "Inter_400Regular",
    width: 60,
  },
  audienceTitle: {
    fontSize: 17,
    fontFamily: "Inter_600SemiBold",
    textAlign: "center",
  },
  audienceSectionLabel: {
    fontSize: 12,
    fontFamily: "Inter_600SemiBold",
    letterSpacing: 0.5,
    marginBottom: 8,
    marginLeft: 4,
  },
  audienceCard: {
    borderRadius: 14,
    overflow: "hidden",
    marginBottom: 12,
  },
  audienceRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 14,
    paddingHorizontal: 14,
  },
  radio: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: "rgba(150,150,150,0.5)",
    alignItems: "center",
    justifyContent: "center",
    marginRight: 12,
  },
  radioDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: "#fff",
  },
  audienceIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  audienceLabel: {
    fontSize: 15,
    fontFamily: "Inter_500Medium",
  },
  audienceSub: {
    fontSize: 12,
    fontFamily: "Inter_400Regular",
    marginTop: 1,
  },
  sep: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 14 + 22 + 12 + 40 + 12,
  },
  audienceSaveBtn: {
    borderRadius: 14,
    paddingVertical: 15,
    alignItems: "center",
    marginTop: 4,
  },
  audienceSaveBtnText: {
    color: "#fff",
    fontSize: 16,
    fontFamily: "Inter_600SemiBold",
  },
});
