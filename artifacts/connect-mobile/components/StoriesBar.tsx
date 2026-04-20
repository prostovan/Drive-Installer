"use no memo";
import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";
import {
  View, Text, StyleSheet, ScrollView, Pressable, Modal,
  ActivityIndicator, Dimensions, Animated, useColorScheme, Alert, FlatList, PanResponder,
} from "react-native";
import { GestureDetector, Gesture } from "react-native-gesture-handler";
import Reanimated, { useSharedValue, useAnimatedStyle, withSpring, runOnJS } from "react-native-reanimated";
import { LinearGradient } from "expo-linear-gradient";
import { Image } from "expo-image";
import { BlurView } from "expo-blur";
import { Video, ResizeMode } from "expo-av";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter, useFocusEffect } from "expo-router";
import { api, ApiUserStories, getMediaUrl } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import Colors from "@/constants/colors";
import { getAvatarColor } from "@/lib/utils";
import { useStoryUpload } from "@/lib/storyUploadContext";

const { width: SW, height: SH } = Dimensions.get("window");
const STORY_AVATAR_SIZE = 62;
const STORY_IMAGE_DURATION = 7000;  // 7 seconds for images

// Upload progress ring — sized to wrap around the avatar (62px) with room for stroke
const UP_SIZE = STORY_AVATAR_SIZE + 10;   // 72
const UP_R    = UP_SIZE / 2;              // 36
const UP_SW   = 3;

/**
 * Circular upload indicator — pure Animated.View, no react-native-svg.
 * Shows a grey track ring + rotating blue 270° arc while uploading.
 * Spins continuously to indicate activity, then shows full blue ring at 100%.
 */
function UploadRingArc({
  progressAnim,
}: {
  progressAnim: Animated.Value;
  backgroundColor: string;
}) {
  const spinAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(spinAnim, {
        toValue: 1,
        duration: 1100,
        useNativeDriver: true,
        easing: (t: number) => t,  // linear
      })
    );
    loop.start();
    return () => loop.stop();
  }, [spinAnim]);

  const rotate = spinAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ["0deg", "360deg"],
  });

  // Fade in immediately, then fade out when done (progress = 100)
  const opacity = progressAnim.interpolate({
    inputRange: [0, 85, 100],
    outputRange: [1, 1, 0],
    extrapolate: "clamp",
  });

  return (
    <Animated.View
      style={{
        position: "absolute", top: 0, left: 0,
        width: UP_SIZE, height: UP_SIZE,
        opacity,
      }}
      pointerEvents="none"
    >
      {/* Grey track — full circle, always visible */}
      <View
        style={{
          position: "absolute", top: 0, left: 0,
          width: UP_SIZE, height: UP_SIZE,
          borderRadius: UP_R, borderWidth: UP_SW,
          borderColor: "rgba(150,150,150,0.4)",
        }}
      />
      {/* Rotating blue arc — 270° (3 sides blue, 1 transparent) */}
      <Animated.View
        style={{
          position: "absolute", top: 0, left: 0,
          width: UP_SIZE, height: UP_SIZE,
          borderRadius: UP_R, borderWidth: UP_SW,
          borderTopColor: "#8B5CF6",
          borderRightColor: "#8B5CF6",
          borderBottomColor: "#8B5CF6",
          borderLeftColor: "transparent",
          transform: [{ rotate }],
        }}
      />
    </Animated.View>
  );
}
const STORY_VIDEO_MAX_DURATION = 60000; // 60 seconds max for videos

export interface AvatarMenuLongPressOpts {
  fingerX: number;
  fingerY: number;
  menuX: number;
  menuY: number;
  hasStory: boolean;
  onPublish: () => void;
  onViewStory: () => void;
}

interface StoriesBarProps {
  onAddStory?: () => void;
  isMenuOpen?: boolean;
  onAvatarLongPress?: (opts: AvatarMenuLongPressOpts) => void;
  onAvatarDragMove?: (absX: number, absY: number) => void;
  onAvatarDragRelease?: () => void;
  onAvatarDragCancel?: () => void;
  onGroupsLoaded?: (groups: ApiUserStories[]) => void;
  /** Scale animation для каждого кружка (1=полный, ~0.44=мини) */
  avatarScaleAnim?: Animated.AnimatedInterpolation<number | string>;
  /** Opacity animation для подписей под аватарками */
  nameOpacityAnim?: Animated.AnimatedInterpolation<number | string>;
}

export function StoriesBar({ onAddStory, isMenuOpen, onAvatarLongPress, onAvatarDragMove, onAvatarDragRelease, onAvatarDragCancel, onGroupsLoaded, avatarScaleAnim, nameOpacityAnim }: StoriesBarProps) {
  const colorScheme = useColorScheme();
  const isDark = colorScheme === "dark";
  const colors = Colors[colorScheme ?? "light"];
  const { user: me } = useAuth();
  const { isUploading, progressAnim: uploadProgressAnim, lastCompletedAt } = useStoryUpload();
  const [groups, setGroups] = useState<ApiUserStories[]>([]);
  const [loading, setLoading] = useState(true);
  const [viewerOpen, setViewerOpen] = useState(false);
  const [viewerGroupIndex, setViewerGroupIndex] = useState(0);
  const [viewerStoryIndex, setViewerStoryIndex] = useState(0);
  const router = useRouter();

  // Ref for measuring avatar position on screen
  const ownAvatarRef = useRef<View>(null);

  const fetchStories = useCallback(async () => {
    try {
      const data = await api.get<ApiUserStories[]>("/stories");
      const transformed = data.map(g => ({
        ...g,
        user: { ...g.user, avatarUrl: g.user.avatarUrl ? getMediaUrl(g.user.avatarUrl) : null },
        stories: g.stories.map(s => ({ ...s, mediaUrl: getMediaUrl(s.mediaUrl) })),
      }));
      setGroups(transformed);
      onGroupsLoaded?.(transformed);
      // Pre-cache all story images so they open instantly
      transformed.forEach(g => g.stories.forEach(s => {
        if (s.type === "image") Image.prefetch(s.mediaUrl);
      }));
    } catch { }
    setLoading(false);
  }, []);

  useFocusEffect(useCallback(() => { fetchStories(); }, [fetchStories]));

  // Auto-refresh stories immediately after a background upload finishes
  useEffect(() => {
    if (lastCompletedAt !== null) {
      fetchStories();
    }
  }, [lastCompletedAt]);

  // Viewer groups: my stories first, then others — same order as inside StoryViewer
  const viewerGroups = (me?.id
    ? [
        ...groups.filter(g => g.userId === me.id),
        ...groups.filter(g => g.userId !== me.id),
      ]
    : groups);

  const openViewer = (groupIdx: number, storyIdx = 0) => {
    if (groupIdx < 0 || groupIdx >= viewerGroups.length) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setViewerGroupIndex(groupIdx);
    setViewerStoryIndex(storyIdx);
    setViewerOpen(true);
  };

  const handleStoryDeleted = useCallback((storyId: number) => {
    setGroups(prev =>
      prev
        .map(g => ({ ...g, stories: g.stories.filter(s => s.id !== storyId) }))
        .filter(g => g.stories.length > 0)
    );
  }, []);

  const handleHideUser = async (userId: number, name: string) => {
    Alert.alert(
      "Скрыть истории",
      `Истории от ${name} больше не будут показываться.`,
      [
        { text: "Отмена", style: "cancel" },
        {
          text: "Скрыть", style: "destructive",
          onPress: async () => {
            try {
              await api.post(`/stories/hide/${userId}`, {});
              await fetchStories();
              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            } catch {
              Alert.alert("Ошибка", "Не удалось скрыть истории");
            }
          },
        },
      ]
    );
  };

  // Вычисляем ДО loading check, чтобы refs ниже имели актуальные значения
  const myGroup = viewerGroups.find(g => g.userId === me?.id);
  const myGroupIndex = myGroup ? viewerGroups.indexOf(myGroup) : -1;

  const handleAddStory = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    router.push("/story-creator" as any);
  };

  // ── Refs для стабильных замыканий в useMemo ─────────────────────────────
  const myGroupRef = useRef(myGroup);
  myGroupRef.current = myGroup;
  const myGroupIndexRef = useRef(myGroupIndex ?? -1);
  myGroupIndexRef.current = myGroupIndex ?? -1;
  const onAvatarLongPressRef = useRef(onAvatarLongPress);
  onAvatarLongPressRef.current = onAvatarLongPress;
  const onAvatarDragMoveRef = useRef(onAvatarDragMove);
  onAvatarDragMoveRef.current = onAvatarDragMove;
  const onAvatarDragReleaseRef = useRef(onAvatarDragRelease);
  onAvatarDragReleaseRef.current = onAvatarDragRelease;
  const onAvatarDragCancelRef = useRef(onAvatarDragCancel);
  onAvatarDragCancelRef.current = onAvatarDragCancel;

  // JS-обработчики, вызываемые через runOnJS из worklet'а
  const _onAvatarGestureStart = useCallback((absX: number, absY: number) => {
    ownAvatarRef.current?.measureInWindow((x, y, w, h) => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      onAvatarLongPressRef.current?.({
        fingerX: absX,
        fingerY: absY,
        menuX: Math.max(8, x),
        menuY: y + h + 8,
        hasStory: !!myGroupRef.current,
        onPublish: () => router.push("/story-creator" as any),
        onViewStory: () => {
          const mg = myGroupRef.current;
          if (mg) openViewer(myGroupIndexRef.current);
        },
      });
    });
  }, [openViewer]);

  const _onAvatarGestureMove = useCallback((absX: number, absY: number) => {
    onAvatarDragMoveRef.current?.(absX, absY);
  }, []);

  const _onAvatarGestureRelease = useCallback(() => {
    onAvatarDragReleaseRef.current?.();
  }, []);

  const _onAvatarGestureCancel = useCallback(() => {
    onAvatarDragCancelRef.current?.();
  }, []);

  const _onAvatarTap = useCallback(() => {
    const mg = myGroupRef.current;
    if (mg) openViewer(myGroupIndexRef.current);
    else handleAddStory();
  }, [openViewer, handleAddStory]);

  // Единый RNGH-жест: длинное нажатие → drag. Tap — отдельно.
  const avatarPanGesture = useMemo(() =>
    Gesture.Pan()
      .activateAfterLongPress(350)
      .onStart(({ absoluteX, absoluteY }) => {
        "worklet";
        runOnJS(_onAvatarGestureStart)(absoluteX, absoluteY);
      })
      .onChange(({ absoluteX, absoluteY }) => {
        "worklet";
        runOnJS(_onAvatarGestureMove)(absoluteX, absoluteY);
      })
      .onEnd(() => {
        "worklet";
        runOnJS(_onAvatarGestureRelease)();
      })
      .onFinalize((_e, success) => {
        "worklet";
        if (!success) runOnJS(_onAvatarGestureCancel)();
      }),
    [_onAvatarGestureStart, _onAvatarGestureMove, _onAvatarGestureRelease, _onAvatarGestureCancel]
  );

  const avatarTapGesture = useMemo(() =>
    Gesture.Tap()
      .maxDuration(350)
      .onEnd(() => {
        "worklet";
        runOnJS(_onAvatarTap)();
      }),
    [_onAvatarTap]
  );

  const avatarGesture = useMemo(() =>
    Gesture.Exclusive(avatarPanGesture, avatarTapGesture),
    [avatarPanGesture, avatarTapGesture]
  );

  // ── Swipe-down scale animation (Telegram-style) ──────────────────────────
  const circleScale = useSharedValue(1);

  const swipeDownGesture = useMemo(() =>
    Gesture.Pan()
      .failOffsetX([-8, 8])      // hand off to horizontal scroll if x-dominant
      .activeOffsetY([8, 999])    // only activate on downward swipe
      .onStart(() => {
        "worklet";
      })
      .onFinalize(() => {
        "worklet";
      }),
    []
  );

  const animatedRingStyle = useAnimatedStyle(() => ({
    transform: [{ scale: circleScale.value }],
  }));

  if (loading) return null;

  const otherGroups = viewerGroups.filter(g => g.userId !== me?.id);

  return (
    <>
      <GestureDetector gesture={swipeDownGesture}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.storiesRow}
        scrollEnabled={!isMenuOpen}
      >
        {/* Add Story button (own avatar) — RNGH Pan+LongPress, no Pressable */}
        <GestureDetector gesture={avatarGesture}>
          <View style={styles.storyItem}>
            <Animated.View style={avatarScaleAnim ? { transform: [{ scale: avatarScaleAnim as any }] } : undefined}>
              <View ref={ownAvatarRef} style={{ width: UP_SIZE, height: UP_SIZE, alignItems: "center", justifyContent: "center" }}>
                {/* Avatar */}
                <Reanimated.View style={animatedRingStyle}>
                  {myGroup && !myGroup.stories.every(s => s.viewed) ? (
                    <LinearGradient
                      colors={["#D946EF", "#8B5CF6", "#4338CA"]}
                      start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
                      style={styles.gradientRing}
                    >
                      <View style={[styles.gradientRingInner, { backgroundColor: colors.background }]}>
                        {me?.avatarUrl
                          ? <Image source={{ uri: getMediaUrl(me.avatarUrl) }} style={styles.storyAvatar} contentFit="cover" />
                          : <View style={[styles.storyAvatar, { backgroundColor: getAvatarColor(me?.id || 0), alignItems: "center", justifyContent: "center" }]}>
                              <Text style={{ color: "#fff", fontFamily: "Inter_700Bold", fontSize: 18 }}>
                                {(me?.firstName || "?")[0].toUpperCase()}
                              </Text>
                            </View>
                        }
                      </View>
                    </LinearGradient>
                  ) : (
                    <View style={[styles.storyRing, { borderColor: myGroup ? colors.separator : "transparent" }]}>
                      <View style={[styles.addStoryCircle, { backgroundColor: colors.inputBg }]}>
                        {me?.avatarUrl
                          ? <Image source={{ uri: getMediaUrl(me.avatarUrl) }} style={styles.storyAvatar} contentFit="cover" />
                          : <View style={[styles.storyAvatar, { backgroundColor: getAvatarColor(me?.id || 0), alignItems: "center", justifyContent: "center" }]}>
                              <Text style={{ color: "#fff", fontFamily: "Inter_700Bold", fontSize: 18 }}>
                                {(me?.firstName || "?")[0].toUpperCase()}
                              </Text>
                            </View>
                        }
                      </View>
                    </View>
                  )}
                </Reanimated.View>
                {!myGroup && !isUploading && (
                  <View style={[styles.addBadge, { backgroundColor: colors.primary }]}>
                    <Ionicons name="add" size={12} color="#fff" />
                  </View>
                )}
                {isUploading && (
                  <UploadRingArc
                    progressAnim={uploadProgressAnim}
                    backgroundColor={colors.background}
                  />
                )}
              </View>
            </Animated.View>
            <Animated.Text
              style={[styles.storyName, { color: colors.textSecondary }, nameOpacityAnim ? { opacity: nameOpacityAnim as any } : undefined]}
              numberOfLines={1}
            >
              {myGroup ? "Моя история" : "Добавить"}
            </Animated.Text>
          </View>
        </GestureDetector>

        {/* Contact stories */}
        {otherGroups.map((group) => {
          const groupIdx = viewerGroups.indexOf(group);
          const allViewed = group.stories.every(s => s.viewed);
          const displayName = group.user.firstName + (group.user.lastName ? ` ${group.user.lastName}` : "");
          return (
            <Pressable
              key={group.userId}
              onPress={() => openViewer(groupIdx)}
              onLongPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                handleHideUser(group.userId, displayName);
              }}
              delayLongPress={400}
              style={styles.storyItem}
            >
              <Animated.View style={avatarScaleAnim ? { transform: [{ scale: avatarScaleAnim as any }] } : undefined}>
                <Reanimated.View style={animatedRingStyle}>
                  {!allViewed ? (
                    <LinearGradient
                      colors={["#D946EF", "#8B5CF6", "#4338CA"]}
                      start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
                      style={styles.gradientRing}
                    >
                      <View style={[styles.gradientRingInner, { backgroundColor: colors.background }]}>
                        {group.user.avatarUrl
                          ? <Image source={{ uri: group.user.avatarUrl }} style={styles.storyAvatar} contentFit="cover" />
                          : <View style={[styles.storyAvatar, { backgroundColor: getAvatarColor(group.user.id), alignItems: "center", justifyContent: "center" }]}>
                              <Text style={{ color: "#fff", fontFamily: "Inter_700Bold", fontSize: 18 }}>
                                {(group.user.firstName || "?")[0].toUpperCase()}
                              </Text>
                            </View>
                        }
                      </View>
                    </LinearGradient>
                  ) : (
                    <View style={[styles.storyRing, { borderColor: colors.separator }]}>
                      {group.user.avatarUrl
                        ? <Image source={{ uri: group.user.avatarUrl }} style={styles.storyAvatar} contentFit="cover" />
                        : <View style={[styles.storyAvatar, { backgroundColor: getAvatarColor(group.user.id), alignItems: "center", justifyContent: "center" }]}>
                            <Text style={{ color: "#fff", fontFamily: "Inter_700Bold", fontSize: 18 }}>
                              {(group.user.firstName || "?")[0].toUpperCase()}
                            </Text>
                          </View>
                      }
                    </View>
                  )}
                </Reanimated.View>
              </Animated.View>
              <Animated.Text
                style={[styles.storyName, { color: colors.text }, nameOpacityAnim ? { opacity: nameOpacityAnim as any } : undefined]}
                numberOfLines={1}
              >
                {displayName.length > 10 ? displayName.slice(0, 9) + "…" : displayName}
              </Animated.Text>
            </Pressable>
          );
        })}
      </ScrollView>
      </GestureDetector>

      {/* Story Viewer Modal */}
      {viewerOpen && viewerGroups.length > 0 && (
        <StoryViewer
          groups={viewerGroups}
          initialGroupIndex={viewerGroupIndex}
          initialStoryIndex={viewerStoryIndex}
          onClose={() => { setViewerOpen(false); fetchStories(); }}
          currentUserId={me?.id || 0}
          onStoryDeleted={handleStoryDeleted}
          onHideUser={async (userId, name) => {
            setViewerOpen(false);
            await handleHideUser(userId, name);
          }}
        />
      )}

    </>
  );
}

// ─── Story Viewer ─────────────────────────────────────────────────────────────

function StoryViewer({
  groups,
  initialGroupIndex,
  initialStoryIndex,
  onClose,
  currentUserId,
  onHideUser,
  onStoryDeleted,
}: {
  groups: ApiUserStories[];
  initialGroupIndex: number;
  initialStoryIndex: number;
  onClose: () => void;
  currentUserId: number;
  onHideUser: (userId: number, name: string) => void;
  onStoryDeleted: (storyId: number) => void;
}) {
  "use no memo"; // disable React Compiler — it caches stale closure values here
  const insets = useSafeAreaInsets();
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? "light"];
  const router = useRouter();

  const safeInitialGroup = Math.max(0, Math.min(initialGroupIndex, groups.length - 1));
  const [groupIdx, setGroupIdx] = useState(safeInitialGroup);
  const [storyIdx, setStoryIdx] = useState(initialStoryIndex);
  const [paused, setPaused] = useState(false);
  const [mediaLoaded, setMediaLoaded] = useState(false);
  const [menuVisible, _setMenuVisible] = useState(false);
  const setMenuVisible = (v: boolean) => { menuVisibleRef.current = v; _setMenuVisible(v); };
  const [viewersOpen, setViewersOpen] = useState(false);
  const [viewers, setViewers] = useState<Array<{
    id: number; firstName: string; lastName?: string;
    username?: string; avatarUrl?: string | null; viewedAt: string;
  }>>([]);
  const [viewersLoading, setViewersLoading] = useState(false);
  const viewersSlide = useRef(new Animated.Value(400)).current;

  // ── Delete confirm Liquid Glass menu ───────────────────────────────────────
  const [deleteMenuOpen, setDeleteMenuOpen] = useState(false);
  const deleteMenuAnim = useRef(new Animated.Value(0)).current;
  const deleteMenuVisibleRef = useRef(false);
  const swipeX = useRef(new Animated.Value(0)).current;
  const swipeScale = swipeX.interpolate({ inputRange: [-SW, 0, SW], outputRange: [0.88, 1, 0.88], extrapolate: "clamp" });
  const swipeRadius = swipeX.interpolate({ inputRange: [-SW, 0, SW], outputRange: [24, 0, 24], extrapolate: "clamp" });
  // Vertical swipe-to-dismiss (Telegram media-viewer style)
  const swipeY = useRef(new Animated.Value(0)).current;
  const dismissScale = swipeY.interpolate({ inputRange: [-SH, 0, SH], outputRange: [0.7, 1, 0.7], extrapolate: "clamp" });
  const dismissBackdropOpacity = swipeY.interpolate({ inputRange: [-SH * 0.5, 0, SH * 0.5], outputRange: [0, 1, 0], extrapolate: "clamp" });
  const dismissControlsOpacity = swipeY.interpolate({ inputRange: [-80, 0, 80], outputRange: [0, 1, 0], extrapolate: "clamp" });
  const menuVisibleRef = useRef(false);
  const [incomingGroupIdx, setIncomingGroupIdx] = useState<number | null>(null);
  const [deleteHovered, setDeleteHovered] = useState<"delete" | "cancel" | null>(null);
  const deleteHoveredRef = useRef<"delete" | "cancel" | null>(null);
  const deletePanMoveRef    = useRef((_y: number) => {});
  const deletePanReleaseRef = useRef(() => {});
  const deletePanTermRef    = useRef(() => {});
  const progressAnim = useRef(new Animated.Value(0)).current;
  const progressAnimRef = useRef<Animated.CompositeAnimation | null>(null);
  const loadTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const videoReadyRef = useRef(false);
  const blurhashOpacity = useRef(new Animated.Value(1)).current;

  const currentGroup = groups[groupIdx];
  const currentStory = currentGroup?.stories[storyIdx];
  const totalGroups = groups.length;
  const totalStories = currentGroup?.stories.length || 0;

  // --- Stable refs updated every render — bypasses React Compiler memoization ---
  const goNextRef = useRef<() => void>(() => {});
  const goPrevRef = useRef<() => void>(() => {});
  const groupIdxRef = useRef(groupIdx);
  groupIdxRef.current = groupIdx;
  const totalGroupsRef = useRef(totalGroups);
  totalGroupsRef.current = totalGroups;
  const touchStartTimeRef = useRef(0);
  const isScrubRef = useRef(false);
  const scrubStartPosRef = useRef(0);
  const videoDurationRef = useRef(0);
  const videoPositionRef = useRef(0);
  const videoRef = useRef<Video>(null);
  const lastSeekRef = useRef(0);
  const seekingRef = useRef(false);
  const currentStoryTypeRef = useRef(currentStory?.type);
  currentStoryTypeRef.current = currentStory?.type;

  goNextRef.current = () => {
    progressAnimRef.current?.stop();
    if (storyIdx + 1 < totalStories) {
      setMediaLoaded(false);
      setStoryIdx(s => s + 1);
    } else if (groupIdx + 1 < totalGroups) {
      setMediaLoaded(false);
      setGroupIdx(g => g + 1);
      setStoryIdx(0);
    } else {
      onClose();
    }
  };

  goPrevRef.current = () => {
    progressAnimRef.current?.stop();
    if (storyIdx > 0) {
      setMediaLoaded(false);
      setStoryIdx(s => s - 1);
    } else if (groupIdx > 0) {
      setMediaLoaded(false);
      setGroupIdx(g => g - 1);
      setStoryIdx(0);
    }
  };

  // Convenience wrappers called from JSX — always execute the latest ref
  const goNext = () => goNextRef.current();
  const goPrev = () => goPrevRef.current();

  // Skip to first story of next / previous group
  const goNextGroupRef = useRef<() => void>(() => {});
  const goPrevGroupRef = useRef<() => void>(() => {});

  goNextGroupRef.current = () => {
    progressAnimRef.current?.stop();
    if (groupIdx + 1 < totalGroups) {
      setMediaLoaded(false);
      setGroupIdx(g => g + 1);
      setStoryIdx(0);
    } else {
      onClose();
    }
  };

  goPrevGroupRef.current = () => {
    progressAnimRef.current?.stop();
    if (groupIdx > 0) {
      setMediaLoaded(false);
      setGroupIdx(g => g - 1);
      setStoryIdx(0);
    }
  };

  const markMediaLoaded = () => {
    if (loadTimeoutRef.current) { clearTimeout(loadTimeoutRef.current); loadTimeoutRef.current = null; }
    blurhashOpacity.setValue(0);
    setMediaLoaded(true);
  };

  useEffect(() => {
    setMediaLoaded(false);
    blurhashOpacity.setValue(1);
    videoReadyRef.current = false;
    progressAnim.setValue(0);
    if (currentStory?.type === "image") {
      setMediaLoaded(true);
    } else {
      const t = setTimeout(() => markMediaLoaded(), 3000);
      loadTimeoutRef.current = t;
      return () => { clearTimeout(t); loadTimeoutRef.current = null; };
    }
  }, [currentStory?.id]);

  // Prefetch the next story in background so it opens instantly
  useEffect(() => {
    const nextStory =
      currentGroup?.stories[storyIdx + 1] ??
      groups[groupIdx + 1]?.stories[0];
    if (nextStory?.type === "image") Image.prefetch(nextStory.mediaUrl);
  }, [storyIdx, groupIdx]);

  // Mark as viewed
  useEffect(() => {
    if (!currentStory) return;
    api.post(`/stories/${currentStory.id}/view`, {}).catch(() => {});
  }, [currentStory?.id]);

  // Animation — IMAGES use timed animation; VIDEOS use timed animation from current position
  const storyType = currentStory?.type;
  useEffect(() => {
    if (storyType === "video") {
      if (!paused && mediaLoaded && !menuVisible) {
        const dur = videoDurationRef.current || STORY_VIDEO_MAX_DURATION;
        const pos = videoPositionRef.current;
        const remaining = Math.max(dur - pos, 500);
        const startVal = dur > 0 ? pos / dur : 0;
        progressAnim.setValue(startVal);
        const anim = Animated.timing(progressAnim, { toValue: 1, duration: remaining, useNativeDriver: false });
        progressAnimRef.current = anim;
        anim.start(({ finished }) => { if (finished) goNextRef.current(); });
      } else {
        progressAnimRef.current?.stop();
      }
      return () => { progressAnimRef.current?.stop(); };
    }
    // IMAGE: use timed animation
    if (!paused && mediaLoaded && !menuVisible) {
      progressAnim.setValue(0);
      const anim = Animated.timing(progressAnim, { toValue: 1, duration: STORY_IMAGE_DURATION, useNativeDriver: false });
      progressAnimRef.current = anim;
      anim.start(({ finished }) => { if (finished) goNextRef.current(); });
    } else {
      progressAnimRef.current?.stop();
    }
    return () => { progressAnimRef.current?.stop(); };
  }, [storyIdx, groupIdx, paused, mediaLoaded, menuVisible, storyType]);

  const doDeleteStory = async () => {
    if (!currentStory || currentGroup?.userId !== currentUserId) return;
    try {
      await api.delete(`/stories/${currentStory.id}`);
      onStoryDeleted(currentStory.id);
      if (totalStories > 1) { setStoryIdx(Math.max(0, storyIdx - 1)); }
      else { onClose(); }
    } catch { }
  };

  const openDeleteMenu = () => {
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

  const DM_ITEM_H = 50;
  deletePanMoveRef.current = (pageY: number) => {
    const relY = SH - pageY - (insets.bottom + 60);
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

  // Horizontal swipe → group transition (quick swipe) OR video seek (long press + drag)
  const swipePan = useRef(PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, gs) =>
      !deleteMenuVisibleRef.current &&
      Math.abs(gs.dx) > 12 &&
      Math.abs(gs.dx) > Math.abs(gs.dy) * 1.5,
    onPanResponderGrant: () => {
      (swipeX as any).stopAnimation();
      swipeX.setValue(0);
      const holdDuration = Date.now() - touchStartTimeRef.current;
      if (holdDuration >= 200 && currentStoryTypeRef.current === "video" && videoDurationRef.current > 0) {
        isScrubRef.current = true;
        scrubStartPosRef.current = videoPositionRef.current;
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      } else {
        isScrubRef.current = false;
        setPaused(true);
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
      } else {
        swipeX.setValue(gs.dx);
        if (gs.dx < -5) {
          setIncomingGroupIdx(prev => {
            const next = groupIdxRef.current + 1;
            return prev === next ? prev : next < totalGroupsRef.current ? next : null;
          });
        } else if (gs.dx > 5) {
          setIncomingGroupIdx(prev => {
            const next = groupIdxRef.current - 1;
            return prev === next ? prev : next >= 0 ? next : null;
          });
        }
      }
    },
    onPanResponderRelease: (_, gs) => {
      if (isScrubRef.current) {
        isScrubRef.current = false;
        setPaused(false);
        return;
      }
      const dx = gs.dx;
      const vx = gs.vx;
      if (dx < -60 || (dx < -20 && vx < -0.8)) {
        Animated.timing(swipeX, { toValue: -SW * 1.1, duration: 200, useNativeDriver: false })
          .start(() => { swipeX.setValue(0); setIncomingGroupIdx(null); goNextGroupRef.current(); });
      } else if (dx > 60 || (dx > 20 && vx > 0.8)) {
        Animated.timing(swipeX, { toValue: SW * 1.1, duration: 200, useNativeDriver: false })
          .start(() => { swipeX.setValue(0); setIncomingGroupIdx(null); goPrevGroupRef.current(); });
      } else {
        Animated.spring(swipeX, { toValue: 0, useNativeDriver: false, bounciness: 6, speed: 14 })
          .start(() => { setIncomingGroupIdx(null); setPaused(false); });
      }
    },
    onPanResponderTerminate: () => {
      if (isScrubRef.current) {
        isScrubRef.current = false;
        setPaused(false);
        return;
      }
      Animated.spring(swipeX, { toValue: 0, useNativeDriver: false, bounciness: 6 })
        .start(() => { setIncomingGroupIdx(null); setPaused(false); });
    },
  })).current;

  // Vertical swipe-down (or up) → dismiss story viewer (matches chat media viewer)
  const dismissPan = useRef(PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, gs) =>
      !deleteMenuVisibleRef.current &&
      !menuVisibleRef.current &&
      Math.abs(gs.dy) > 14 &&
      Math.abs(gs.dy) > Math.abs(gs.dx) * 1.5,
    onPanResponderGrant: () => {
      (swipeY as any).stopAnimation();
      swipeY.setValue(0);
      setPaused(true);
    },
    onPanResponderMove: (_, gs) => {
      swipeY.setValue(gs.dy);
    },
    onPanResponderRelease: (_, gs) => {
      const shouldClose = Math.abs(gs.dy) > 120 || Math.abs(gs.vy) > 0.9;
      if (shouldClose) {
        const dir = gs.dy >= 0 ? 1 : -1;
        Animated.timing(swipeY, { toValue: dir * SH, duration: 220, useNativeDriver: false })
          .start(() => onClose());
      } else {
        Animated.spring(swipeY, { toValue: 0, useNativeDriver: false, bounciness: 4, speed: 16 })
          .start(() => setPaused(false));
      }
    },
    onPanResponderTerminate: () => {
      Animated.spring(swipeY, { toValue: 0, useNativeDriver: false, bounciness: 4, speed: 16 })
        .start(() => setPaused(false));
    },
  })).current;

  const openViewers = async () => {
    if (!currentStory) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setPaused(true);
    setViewersOpen(true);
    setViewersLoading(true);
    viewersSlide.setValue(400);
    Animated.spring(viewersSlide, { toValue: 0, useNativeDriver: true, damping: 22, stiffness: 200 }).start();
    try {
      const data = await api.get<any[]>(`/stories/${currentStory.id}/viewers`);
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

  if (!currentGroup || !currentStory) return null;

  const userName = currentGroup.user.firstName + (currentGroup.user.lastName ? ` ${currentGroup.user.lastName}` : "");
  const isOwn = currentGroup.userId === currentUserId;

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={StyleSheet.absoluteFill}>
        {/* Animated black backdrop — fades out as you drag to dismiss */}
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: "#000", opacity: dismissBackdropOpacity }]} pointerEvents="none" />

        {/* Incoming group background — revealed as current story slides away */}
        {incomingGroupIdx !== null && groups[incomingGroupIdx]?.stories[0] && (
          <View style={[StyleSheet.absoluteFill, { backgroundColor: "#000" }]}>
            <Image
              source={{ uri: groups[incomingGroupIdx].stories[0].mediaUrl }}
              style={StyleSheet.absoluteFill}
              contentFit="contain"
              cachePolicy="memory-disk"
            />
          </View>
        )}

        <Animated.View
          {...dismissPan.panHandlers}
          style={[StyleSheet.absoluteFill, { transform: [{ translateX: swipeX }, { translateY: swipeY }, { scale: Animated.multiply(swipeScale, dismissScale) as any }], borderRadius: swipeRadius, overflow: "hidden" }]}
        >

        {/* Media */}
        {currentStory.type === "video" ? (
          <>
            <Video
              ref={videoRef}
              key={currentStory.id}
              source={{ uri: currentStory.mediaUrl }}
              style={StyleSheet.absoluteFill}
              resizeMode={ResizeMode.CONTAIN}
              shouldPlay={!paused && !menuVisible && !isScrubRef.current}
              isMuted={false}
              isLooping={false}
              onError={markMediaLoaded}
              onReadyForDisplay={() => {
                if (!videoReadyRef.current) {
                  videoReadyRef.current = true;
                  markMediaLoaded();
                }
              }}
              onPlaybackStatusUpdate={(s) => {
                if (!s.isLoaded) return;
                if (!videoReadyRef.current && (s.positionMillis ?? 0) > 0) {
                  videoReadyRef.current = true;
                  markMediaLoaded();
                }
                if (s.durationMillis && s.durationMillis > 0) {
                  videoDurationRef.current = Math.min(s.durationMillis, STORY_VIDEO_MAX_DURATION);
                  videoPositionRef.current = s.positionMillis ?? 0;
                  if (isScrubRef.current) {
                    const capped = videoDurationRef.current;
                    const pos = Math.min(s.positionMillis ?? 0, capped);
                    progressAnim.setValue(pos / capped);
                  }
                }
                if (s.didJustFinish) goNextRef.current();
              }}
            />
            {/* Thumbnail / Blurhash on TOP of video — fades out when video is ready, hides the black pre-roll */}
            {(currentStory.thumbData || currentStory.blurhash) && !mediaLoaded && (
              <Animated.View style={[StyleSheet.absoluteFill, { opacity: blurhashOpacity }]} pointerEvents="none">
                <Image
                  source={
                    currentStory.thumbData
                      ? { uri: currentStory.thumbData }
                      : { blurhash: currentStory.blurhash!, width: 200, height: 400 }
                  }
                  style={StyleSheet.absoluteFill}
                  contentFit="cover"
                />
              </Animated.View>
            )}
          </>
        ) : (
          <Image
            key={currentStory.id}
            source={{ uri: currentStory.mediaUrl }}
            style={StyleSheet.absoluteFill}
            contentFit="contain"
            cachePolicy="memory-disk"
            placeholder={
              currentStory.thumbData
                ? { uri: currentStory.thumbData }
                : currentStory.blurhash
                  ? { blurhash: currentStory.blurhash }
                  : { color: "#111" }
            }
            transition={0}
            onLoad={markMediaLoaded}
            onError={markMediaLoaded}
          />
        )}

        {/* Loading spinner — only when no thumbnail or blurhash placeholder available */}
        {!mediaLoaded && currentStory.type === "video" && !currentStory.thumbData && !currentStory.blurhash && (
          <View style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center" }]}>
            <ActivityIndicator size="large" color="#fff" />
          </View>
        )}

        {/* Top gradient — behind progress bars + header */}
        <LinearGradient
          colors={["rgba(0,0,0,0.55)", "rgba(0,0,0,0.0)"]}
          style={{ position: "absolute", top: 0, left: 0, right: 0, height: 180, zIndex: 5 }}
          pointerEvents="none"
        />

        {/* Bottom gradient — behind caption + view count */}
        <LinearGradient
          colors={["rgba(0,0,0,0.0)", "rgba(0,0,0,0.55)"]}
          style={{ position: "absolute", bottom: 0, left: 0, right: 0, height: 160, zIndex: 5 }}
          pointerEvents="none"
        />

        {/* Progress bars */}
        <View style={[styles.progressBars, { top: insets.top + 8 }]}>
          {currentGroup.stories.map((_, i) => (
            <View key={i} style={[styles.progressBarBg, { flex: 1 }]}>
              <Animated.View
                style={[
                  styles.progressBarFill,
                  {
                    width: i < storyIdx
                      ? "100%"
                      : i === storyIdx
                        ? progressAnim.interpolate({ inputRange: [0, 1], outputRange: ["0%", "100%"] })
                        : "0%",
                  }
                ]}
              />
            </View>
          ))}
        </View>

        {/* Header */}
        <View style={[styles.storyHeader, { top: insets.top + 24 }]}>
          <Pressable
            style={({ pressed }) => [
              styles.storyHeaderProfile,
              pressed && !isOwn && { opacity: 0.75 },
            ]}
            onPress={() => {
              if (!isOwn) {
                onClose();
                router.push({ pathname: "/user-profile", params: { userId: String(currentGroup.user.id), name: currentGroup.user.firstName } } as any);
              }
            }}
            disabled={isOwn}
          >
            {currentGroup.user.avatarUrl ? (
              <Image source={{ uri: currentGroup.user.avatarUrl }} style={styles.storyHeaderAvatar} contentFit="cover" />
            ) : (
              <View style={[styles.storyHeaderAvatar, { backgroundColor: getAvatarColor(currentGroup.user.id), alignItems: "center", justifyContent: "center" }]}>
                <Text style={{ color: "#fff", fontFamily: "Inter_700Bold", fontSize: 14 }}>{(currentGroup.user.firstName || "?")[0]}</Text>
              </View>
            )}
            <View style={{ flex: 1, marginLeft: 8 }}>
              <Text style={styles.storyHeaderName}>{userName}</Text>
              <Text style={styles.storyHeaderTime}>
                {new Date(currentStory.createdAt).toLocaleTimeString("ru", { hour: "2-digit", minute: "2-digit" })}
              </Text>
            </View>
          </Pressable>
          {isOwn && (
            <Pressable onPress={openDeleteMenu} style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: "rgba(0,0,0,0.38)", alignItems: "center", justifyContent: "center", marginRight: 8 }}>
              <Ionicons name="trash-outline" size={20} color="#fff" />
            </Pressable>
          )}
          <Pressable onPress={onClose} style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: "rgba(0,0,0,0.38)", alignItems: "center", justifyContent: "center" }}>
            <Ionicons name="close" size={24} color="#fff" />
          </Pressable>
        </View>

        {/* Caption */}
        {currentStory.caption ? (
          <View style={[styles.storyCaption, { bottom: insets.bottom + 60 }]}>
            <Text style={styles.storyCaptionText}>{currentStory.caption}</Text>
          </View>
        ) : null}

        {/* View count for own stories — tappable to show viewers list. Hidden while the viewers sheet is open so it doesn't overlap the list. */}
        {isOwn && !viewersOpen && (
          <Pressable
            onPress={openViewers}
            style={({ pressed }) => [styles.viewCount, { bottom: insets.bottom + 20, opacity: pressed ? 0.7 : 1 }]}
            hitSlop={12}
          >
            <Ionicons name="eye-outline" size={16} color="rgba(255,255,255,0.8)" />
            <Text style={styles.viewCountText}>{currentStory.viewCount}</Text>
            {currentStory.viewCount > 0 && (
              <Ionicons name="chevron-up" size={13} color="rgba(255,255,255,0.6)" style={{ marginLeft: 2 }} />
            )}
          </Pressable>
        )}

        {/* Context menu for others' stories (long press) */}
        {menuVisible && !isOwn && (
          <Pressable
            style={[StyleSheet.absoluteFill, styles.menuOverlay]}
            onPress={() => { setMenuVisible(false); setPaused(false); }}
          >
            <View style={[styles.menuContainer, { bottom: insets.bottom + 30 }]}>
              <Pressable
                style={styles.menuItem}
                onPress={() => {
                  setMenuVisible(false);
                  onHideUser(currentGroup.userId, userName);
                }}
              >
                <Ionicons name="eye-off-outline" size={20} color="#fff" style={{ marginRight: 10 }} />
                <Text style={styles.menuItemText}>Скрыть истории</Text>
              </Pressable>
            </View>
          </Pressable>
        )}

        {/* Touch zones + swipe-between-groups */}
        {!menuVisible && (
          <View style={StyleSheet.absoluteFill} {...swipePan.panHandlers}>
            {/* Left: go prev — hold to pause */}
            <Pressable
              style={{ position: "absolute", left: 0, top: 0, width: SW / 3, bottom: 0 }}
              onPress={goPrev}
              onPressIn={() => { touchStartTimeRef.current = Date.now(); setPaused(true); }}
              onPressOut={() => { if (!isScrubRef.current) setPaused(false); }}
            />
            {/* Center: hold to pause / long press → context menu (others) */}
            {isOwn ? (
              <Pressable
                style={{ position: "absolute", left: SW / 3, top: 0, width: SW / 3, bottom: 0 }}
                onPress={goNext}
                onPressIn={() => { touchStartTimeRef.current = Date.now(); setPaused(true); }}
                onPressOut={() => { if (!isScrubRef.current) setPaused(false); }}
              />
            ) : (
              <Pressable
                style={{ position: "absolute", left: SW / 3, top: 0, width: SW / 3, bottom: 0 }}
                onPress={goNext}
                onPressIn={() => { touchStartTimeRef.current = Date.now(); setPaused(true); }}
                onPressOut={() => { if (!isScrubRef.current) setPaused(false); }}
                onLongPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                  setPaused(true);
                  setMenuVisible(true);
                }}
                delayLongPress={400}
              />
            )}
            {/* Right: go next — hold to pause */}
            <Pressable
              style={{ position: "absolute", right: 0, top: 0, width: SW / 3, bottom: 0 }}
              onPress={goNext}
              onPressIn={() => { touchStartTimeRef.current = Date.now(); setPaused(true); }}
              onPressOut={() => { if (!isScrubRef.current) setPaused(false); }}
            />
          </View>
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
                        <Text style={[styles.viewerTime, { color: colors.textSecondary }]}>
                          {(() => {
                            const d = new Date(item.viewedAt);
                            const diffMs = Date.now() - d.getTime();
                            if (diffMs < 60000) return "только что";
                            if (diffMs < 3600000) return `${Math.floor(diffMs / 60000)} мин.`;
                            return d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
                          })()}
                        </Text>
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
            <Animated.View
              style={[StyleSheet.absoluteFill, { opacity: deleteMenuAnim }]}
              pointerEvents="none"
            >
              <BlurView intensity={22} tint="dark" style={StyleSheet.absoluteFill} />
              <View style={[StyleSheet.absoluteFill, { backgroundColor: "rgba(0,0,0,0.42)" }]} />
            </Animated.View>

            <View style={StyleSheet.absoluteFill}>
              <Pressable style={StyleSheet.absoluteFill} onPress={() => closeDeleteMenu()} />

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

                  <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: "rgba(255,255,255,0.12)", marginHorizontal: 16 }} />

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
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  storiesRow: {
    paddingHorizontal: 12,
    paddingVertical: 16,
    gap: 4,
    flexDirection: "row",
    alignItems: "flex-start",
  },
  storyItem: {
    alignItems: "center",
    width: STORY_AVATAR_SIZE + 8,
    marginHorizontal: 4,
  },
  storyRing: {
    width: STORY_AVATAR_SIZE + 4,
    height: STORY_AVATAR_SIZE + 4,
    borderRadius: (STORY_AVATAR_SIZE + 4) / 2,
    borderWidth: 2.5,
    padding: 2,
    alignItems: "center",
    justifyContent: "center",
  },
  gradientRing: {
    width: STORY_AVATAR_SIZE + 8,
    height: STORY_AVATAR_SIZE + 8,
    borderRadius: (STORY_AVATAR_SIZE + 8) / 2,
    padding: 3,
    alignItems: "center",
    justifyContent: "center",
  },
  gradientRingInner: {
    width: STORY_AVATAR_SIZE + 2,
    height: STORY_AVATAR_SIZE + 2,
    borderRadius: (STORY_AVATAR_SIZE + 2) / 2,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
  addStoryCircle: {
    width: STORY_AVATAR_SIZE,
    height: STORY_AVATAR_SIZE,
    borderRadius: STORY_AVATAR_SIZE / 2,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
  storyAvatar: {
    width: STORY_AVATAR_SIZE,
    height: STORY_AVATAR_SIZE,
    borderRadius: STORY_AVATAR_SIZE / 2,
  },
  addBadge: {
    position: "absolute",
    bottom: 0,
    right: 0,
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 2,
    borderColor: "#fff",
  },
  storyName: {
    fontSize: 11,
    fontFamily: "Inter_400Regular",
    marginTop: 4,
    textAlign: "center",
  },
  // Viewer
  progressBars: {
    position: "absolute",
    left: 12,
    right: 12,
    flexDirection: "row",
    gap: 4,
    zIndex: 20,
  },
  progressBarBg: {
    height: 2.5,
    backgroundColor: "rgba(255,255,255,0.35)",
    borderRadius: 2,
    overflow: "hidden",
  },
  progressBarFill: {
    height: "100%",
    backgroundColor: "#fff",
    borderRadius: 2,
  },
  storyHeader: {
    position: "absolute",
    left: 12,
    right: 12,
    flexDirection: "row",
    alignItems: "center",
    zIndex: 20,
  },
  storyHeaderProfile: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
  },
  storyHeaderAvatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
  },
  storyHeaderName: {
    color: "#fff",
    fontFamily: "Inter_600SemiBold",
    fontSize: 14,
    textShadowColor: "rgba(0,0,0,0.6)",
    textShadowRadius: 4,
  },
  storyHeaderTime: {
    color: "rgba(255,255,255,0.7)",
    fontSize: 11,
    fontFamily: "Inter_400Regular",
    textShadowColor: "rgba(0,0,0,0.5)",
    textShadowRadius: 3,
  },
  storyCaption: {
    position: "absolute",
    left: 16,
    right: 16,
    alignItems: "center",
    zIndex: 10,
  },
  storyCaptionText: {
    color: "#fff",
    fontFamily: "Inter_500Medium",
    fontSize: 15,
    textAlign: "center",
    textShadowColor: "rgba(0,0,0,0.5)",
    textShadowRadius: 4,
  },
  viewCount: {
    position: "absolute",
    left: 0,
    right: 0,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    zIndex: 10,
  },
  viewCountText: {
    color: "rgba(255,255,255,0.8)",
    fontSize: 13,
    fontFamily: "Inter_400Regular",
  },
  menuOverlay: {
    backgroundColor: "rgba(0,0,0,0.5)",
    justifyContent: "flex-end",
    zIndex: 30,
  },
  menuContainer: {
    position: "absolute",
    left: 20,
    right: 20,
    backgroundColor: "rgba(30,30,30,0.95)",
    borderRadius: 14,
    overflow: "hidden",
  },
  menuItem: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 18,
    paddingVertical: 16,
  },
  menuItemText: {
    color: "#ff4444",
    fontSize: 16,
    fontFamily: "Inter_500Medium",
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
});
