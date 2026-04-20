"use no memo";
import React, { useRef, useState, useEffect, useCallback } from "react";
import {
  View, Text, StyleSheet, Pressable, PanResponder,
  Dimensions, StatusBar, ScrollView,
} from "react-native";
import { Image } from "expo-image";
import { Video, ResizeMode, AVPlaybackStatus } from "expo-av";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as Haptics from "expo-haptics";

const { width: SW, height: SH } = Dimensions.get("window");

const TIMELINE_H    = 52;
const HANDLE_W      = 9;
const HANDLE_HIT    = 44;
const SPROCKET_H    = 10;
const MIN_TRIM_SEC  = 1.0;        // Telegram's hard floor for clip length
const DEFAULT_MAX_SEC = 60;
const HANDLE_COLOR  = "#fff";
const PX_PER_SEC    = 24;
const MIN_STRIP_W   = SW - HANDLE_W * 2;
const SIDE_PAD      = HANDLE_W;

interface Props {
  uri: string;
  duration: number;
  thumbs: (string | null)[];
  /**
   * Maximum allowed selection length in seconds. When the full video is longer
   * than this, dragging one handle past the cap will "anchor" — the opposite
   * handle slides along, mirroring Telegram's behavior on long videos.
   * Pass a large value (e.g. 3600) or Infinity to effectively disable the cap.
   */
  maxDuration?: number;
  onConfirm: (startTime: number, endTime: number) => void;
  onCancel: () => void;
}

export default function VideoTrimmer({ uri, duration, thumbs, maxDuration, onConfirm, onCancel }: Props) {
  const insets = useSafeAreaInsets();
  const videoRef = useRef<Video>(null);
  const scrollRef = useRef<ScrollView>(null);

  const MAX_SEC = Math.max(MIN_TRIM_SEC + 0.1, maxDuration ?? DEFAULT_MAX_SEC);
  const clampedDuration = Math.min(Math.max(duration, 1), 3600);
  const initialEnd = Math.min(clampedDuration, MAX_SEC);
  const showMaxHint = clampedDuration > MAX_SEC && Number.isFinite(MAX_SEC);

  const STRIP_W = Math.max(MIN_STRIP_W, Math.round(clampedDuration * PX_PER_SEC));
  const NUM_FRAMES = thumbs.length;

  const [startSec,   setStartSec]  = useState(0);
  const [endSec,     setEndSec]    = useState(initialEnd);
  const [playing,    setPlaying]   = useState(true);
  const [currentSec, setCurrentSec] = useState(0);

  const startRef   = useRef(0);
  const endRef     = useRef(initialEnd);
  const durRef     = useRef(clampedDuration);
  const stripWRef  = useRef(STRIP_W);
  const currentRef = useRef(0);
  const playingRef = useRef(true);
  const lastCurrentUpdateRef = useRef(0);

  const isDraggingRef = useRef(false);

  stripWRef.current = STRIP_W;
  durRef.current = clampedDuration;

  const secToPx = useCallback((s: number) => (s / durRef.current) * stripWRef.current, []);
  const pxToSec = useCallback((px: number) => (px / stripWRef.current) * durRef.current, []);

  const pendingSeekRef = useRef<number | null>(null);
  const seekingRef = useRef(false);

  // Big tolerances → seek snaps to nearest keyframe in ~5–20 ms instead of
  // doing a precise frame seek (which is the 200–500 ms per call that caused
  // the "updates once per second" feel).
  const FAST_TOL = { toleranceMillisBefore: 800, toleranceMillisAfter: 800 };

  // Latest-wins seek scheduler driven by requestAnimationFrame. We never
  // queue or await — every drag tick just updates the *target* position, and
  // a single drain loop fires the most recent target as soon as the player
  // is free. This keeps the preview pinned to the finger and avoids the
  // setState/seek render storm that made the picture lag behind by seconds.
  const targetSeekRef = useRef<number | null>(null);
  const drainingRef = useRef(false);
  const drainSeek = useCallback(() => {
    if (drainingRef.current) return;
    drainingRef.current = true;
    const tick = () => {
      const target = targetSeekRef.current;
      if (target === null) {
        drainingRef.current = false;
        return;
      }
      targetSeekRef.current = null;
      videoRef.current
        ?.setPositionAsync(Math.floor(target * 1000), FAST_TOL)
        .catch(() => {})
        .finally(() => {
          // If the user kept dragging while we were seeking, drain again.
          if (targetSeekRef.current !== null) requestAnimationFrame(tick);
          else drainingRef.current = false;
        });
    };
    tick();
  }, []);

  const doSeek = useCallback((sec: number) => {
    currentRef.current = sec;
    targetSeekRef.current = sec;
    drainSeek();
  }, [drainSeek]);

  const forceSeek = useCallback(async (sec: number) => {
    // On release / loop: clear any pending drag seek and snap precisely to
    // the requested position so playback resumes exactly from the trim start.
    targetSeekRef.current = null;
    drainingRef.current = false;
    currentRef.current = sec;
    setCurrentSec(sec);
    try {
      await videoRef.current?.setPositionAsync(Math.floor(sec * 1000), {
        toleranceMillisBefore: 0,
        toleranceMillisAfter: 0,
      });
    } catch {}
  }, []);

  const onPlaybackStatus = useCallback((status: AVPlaybackStatus) => {
    if (!status.isLoaded) return;
    if (isDraggingRef.current) return;

    const posSec = (status.positionMillis ?? 0) / 1000;
    currentRef.current = posSec;

    // Loop on end OR snap forward if playback is somehow behind the trim
    // start (e.g. the user just dragged the left handle past the playhead).
    if (posSec >= endRef.current - 0.15 || posSec < startRef.current - 0.05) {
      forceSeek(startRef.current);
      return;
    }

    const now = Date.now();
    if (now - lastCurrentUpdateRef.current > 200) {
      lastCurrentUpdateRef.current = now;
      setCurrentSec(posSec);
    }
  }, [forceSeek]);

  useEffect(() => {
    playingRef.current = playing;
    if (playing) {
      videoRef.current?.playAsync().catch(() => {});
      forceSeek(startRef.current);
    } else {
      videoRef.current?.pauseAsync().catch(() => {});
    }
  }, [playing, forceSeek]);

  useEffect(() => {
    if (STRIP_W > SW) {
      setTimeout(() => {
        scrollRef.current?.scrollTo({ x: 0, animated: false });
      }, 100);
    }
  }, []);

  const wasPlayingHandle = useRef(false);
  const [scrollLocked, setScrollLocked] = useState(false);

  // Refs that change every render must be read inside PanResponder via refs,
  // since PanResponder is created once.
  const maxSecRef = useRef(MAX_SEC);
  maxSecRef.current = MAX_SEC;
  const atLimitHapticRef = useRef(false);

  const tickHaptic = useCallback((atEdge: boolean) => {
    // Fire one light tap when we *enter* the edge, not continuously.
    if (atEdge && !atLimitHapticRef.current) {
      atLimitHapticRef.current = true;
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    } else if (!atEdge) {
      atLimitHapticRef.current = false;
    }
  }, []);

  const leftBase = useRef(0);
  const rightBaseAtLeftDrag = useRef(0);
  const leftPan = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder:  () => true,
    onPanResponderGrant: () => {
      leftBase.current = startRef.current;
      rightBaseAtLeftDrag.current = endRef.current;
      wasPlayingHandle.current = playingRef.current;
      isDraggingRef.current = true;
      atLimitHapticRef.current = false;
      if (playingRef.current) videoRef.current?.pauseAsync().catch(() => {});
      setScrollLocked(true);
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    },
    onPanResponderMove: (_, gs) => {
      const dur = durRef.current;
      const cap = maxSecRef.current;
      let newStart = Math.max(0, Math.min(leftBase.current + pxToSec(gs.dx), dur - MIN_TRIM_SEC));
      let newEnd = rightBaseAtLeftDrag.current;

      // Anchor behavior: if pulling left makes the window wider than the cap,
      // drag the right edge along to keep the window exactly `cap` long
      // (Telegram pans the whole selection as a single window in this case).
      if (newEnd - newStart > cap) {
        newEnd = Math.min(dur, newStart + cap);
        // If the right edge hit the end of the video, pin it and pull left back.
        if (newEnd >= dur) {
          newEnd = dur;
          newStart = Math.max(0, newEnd - cap);
        }
      }
      // Enforce minimum length
      if (newEnd - newStart < MIN_TRIM_SEC) newStart = newEnd - MIN_TRIM_SEC;

      const atEdge = newStart <= 0.001 || (newEnd - newStart >= cap - 0.01);
      tickHaptic(atEdge);

      startRef.current = newStart;
      endRef.current = newEnd;
      setStartSec(newStart);
      setEndSec(newEnd);
      doSeek(newStart);
    },
    onPanResponderRelease: () => {
      isDraggingRef.current = false;
      setScrollLocked(false);
      atLimitHapticRef.current = false;
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      forceSeek(startRef.current).then(() => {
        if (wasPlayingHandle.current) {
          videoRef.current?.playAsync().catch(() => {});
        }
      });
    },
    onPanResponderTerminate: () => {
      isDraggingRef.current = false;
      setScrollLocked(false);
    },
  })).current;

  const rightBase = useRef(0);
  const leftBaseAtRightDrag = useRef(0);
  const rightPan = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder:  () => true,
    onPanResponderGrant: () => {
      rightBase.current = endRef.current;
      leftBaseAtRightDrag.current = startRef.current;
      wasPlayingHandle.current = playingRef.current;
      isDraggingRef.current = true;
      atLimitHapticRef.current = false;
      if (playingRef.current) videoRef.current?.pauseAsync().catch(() => {});
      setScrollLocked(true);
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    },
    onPanResponderMove: (_, gs) => {
      const dur = durRef.current;
      const cap = maxSecRef.current;
      let newEnd = Math.min(dur, Math.max(MIN_TRIM_SEC, rightBase.current + pxToSec(gs.dx)));
      let newStart = leftBaseAtRightDrag.current;

      // Anchor: pulling right past the cap drags the left edge along.
      if (newEnd - newStart > cap) {
        newStart = Math.max(0, newEnd - cap);
        if (newStart <= 0) {
          newStart = 0;
          newEnd = Math.min(dur, newStart + cap);
        }
      }
      if (newEnd - newStart < MIN_TRIM_SEC) newEnd = newStart + MIN_TRIM_SEC;

      const atEdge = newEnd >= dur - 0.001 || (newEnd - newStart >= cap - 0.01);
      tickHaptic(atEdge);

      startRef.current = newStart;
      endRef.current = newEnd;
      setStartSec(newStart);
      setEndSec(newEnd);
      doSeek(newEnd);
    },
    onPanResponderRelease: () => {
      isDraggingRef.current = false;
      setScrollLocked(false);
      atLimitHapticRef.current = false;
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      forceSeek(startRef.current).then(() => {
        if (wasPlayingHandle.current) {
          videoRef.current?.playAsync().catch(() => {});
        }
      });
    },
    onPanResponderTerminate: () => {
      isDraggingRef.current = false;
      setScrollLocked(false);
    },
  })).current;

  // Slide-window gesture: tapping inside the selection (not on a handle) and
  // dragging shifts BOTH bounds together while preserving selection length.
  // This is the key Telegram move when total video length exceeds the cap.
  const windowStartBase = useRef(0);
  const windowEndBase = useRef(0);
  const windowPan = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder:  (_, gs) => Math.abs(gs.dx) > 4 && Math.abs(gs.dx) > Math.abs(gs.dy),
    onPanResponderGrant: () => {
      windowStartBase.current = startRef.current;
      windowEndBase.current = endRef.current;
      wasPlayingHandle.current = playingRef.current;
      isDraggingRef.current = true;
      atLimitHapticRef.current = false;
      if (playingRef.current) videoRef.current?.pauseAsync().catch(() => {});
      setScrollLocked(true);
    },
    onPanResponderMove: (_, gs) => {
      const dur = durRef.current;
      const len = windowEndBase.current - windowStartBase.current;
      const dSec = pxToSec(gs.dx);
      let newStart = windowStartBase.current + dSec;
      // Clamp the whole window inside [0, dur] without changing its length.
      if (newStart < 0) newStart = 0;
      if (newStart + len > dur) newStart = dur - len;
      const newEnd = newStart + len;

      const atEdge = newStart <= 0.001 || newEnd >= dur - 0.001;
      tickHaptic(atEdge);

      startRef.current = newStart;
      endRef.current = newEnd;
      setStartSec(newStart);
      setEndSec(newEnd);
      doSeek(newStart);
    },
    onPanResponderRelease: () => {
      isDraggingRef.current = false;
      setScrollLocked(false);
      atLimitHapticRef.current = false;
      forceSeek(startRef.current).then(() => {
        if (wasPlayingHandle.current) videoRef.current?.playAsync().catch(() => {});
      });
    },
    onPanResponderTerminate: () => {
      isDraggingRef.current = false;
      setScrollLocked(false);
    },
  })).current;

  const fmt = (s: number) => {
    const m   = Math.floor(s / 60);
    const sec = Math.floor(s % 60);
    return `${m}:${sec.toString().padStart(2, "0")}`;
  };

  const selectedDur = endSec - startSec;
  const frameW   = STRIP_W / NUM_FRAMES;
  const selLeft  = secToPx(startSec);
  const selRight = secToPx(endSec);
  const selWidth = selRight - selLeft;
  const cursorX  = Math.min(secToPx(currentSec), STRIP_W - 3);

  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" />

      <Video
        ref={videoRef}
        source={{ uri }}
        style={StyleSheet.absoluteFill}
        resizeMode={ResizeMode.CONTAIN}
        shouldPlay={playing}
        isLooping={false}
        isMuted={false}
        progressUpdateIntervalMillis={200}
        onPlaybackStatusUpdate={onPlaybackStatus}
      />

      <View style={[styles.topBar, { paddingTop: insets.top + 10 }]}>
        <Pressable onPress={onCancel} style={styles.closeBtn} hitSlop={16}>
          <Ionicons name="close" size={22} color="#fff" />
        </Pressable>
        <View style={styles.durationPill}>
          <Text style={styles.durationText}>{fmt(selectedDur)}</Text>
        </View>
        <Pressable style={styles.nextBtn} onPress={() => onConfirm(startSec, endSec)} hitSlop={8}>
          <Text style={styles.nextTxt}>Далее</Text>
          <Ionicons name="chevron-forward" size={15} color="#000" style={{ marginLeft: 2 }} />
        </Pressable>
      </View>

      <Pressable style={styles.playBtn} onPress={() => setPlaying(p => !p)} hitSlop={24}>
        <Ionicons name={playing ? "pause" : "play"} size={28} color="rgba(255,255,255,0.92)" />
      </Pressable>

      <View style={[styles.timelineWrap, { paddingBottom: Math.max(insets.bottom + 16, 32) }]}>

        <View style={styles.labelRow}>
          <Text style={styles.labelTxt}>{fmt(startSec)}</Text>
          {showMaxHint
            ? <Text style={styles.hintTxt}>макс. {Math.round(MAX_SEC)} сек</Text>
            : <Text style={styles.centerLabelTxt}>{fmt(selectedDur)}</Text>
          }
          <Text style={styles.labelTxt}>{fmt(endSec)}</Text>
        </View>

        <ScrollView
          ref={scrollRef}
          horizontal
          showsHorizontalScrollIndicator={false}
          scrollEnabled={STRIP_W > SW && !scrollLocked}
          contentContainerStyle={{ width: STRIP_W + SIDE_PAD * 2 }}
          style={styles.scrollView}
          bounces={false}
          decelerationRate="fast"
        >
          <View style={[styles.strip, { width: STRIP_W, marginHorizontal: SIDE_PAD }]}>

            <View style={styles.filmStrip} pointerEvents="none">
              <View style={styles.sprocketRow}>
                {Array.from({ length: NUM_FRAMES }).map((_, i) => (
                  <View key={i} style={[styles.sprocketWrap, { width: frameW }]}>
                    <View style={styles.sprocket} />
                  </View>
                ))}
              </View>

              <View style={styles.framesRow}>
                {Array.from({ length: NUM_FRAMES }).map((_, i) => (
                  <View key={i} style={[styles.frameCell, { width: frameW }]}>
                    {thumbs[i]
                      ? <Image
                          source={{ uri: thumbs[i]! }}
                          style={StyleSheet.absoluteFill}
                          contentFit="cover"
                        />
                      : <View style={[StyleSheet.absoluteFill, styles.framePlaceholder]} />
                    }
                  </View>
                ))}
              </View>

              <View style={styles.sprocketRow}>
                {Array.from({ length: NUM_FRAMES }).map((_, i) => (
                  <View key={i} style={[styles.sprocketWrap, { width: frameW }]}>
                    <View style={styles.sprocket} />
                  </View>
                ))}
              </View>
            </View>

            <View style={[styles.dim, { left: 0, width: selLeft }]} pointerEvents="none" />
            <View style={[styles.dim, { left: selRight, width: STRIP_W - selRight }]} pointerEvents="none" />

            {/* Window-slide hit area: inside the white frame, inset to leave
                room for the left/right handles. Drag here to move both
                bounds together (Telegram-style). */}
            <View
              {...windowPan.panHandlers}
              style={[
                styles.windowHit,
                { left: selLeft + HANDLE_W, width: Math.max(0, selWidth - HANDLE_W * 2) },
              ]}
            />

            <View style={[styles.selectionBorder, { left: selLeft, width: selWidth }]} pointerEvents="none" />

            {/* Playhead — visual only inside trim view, like Telegram */}
            <View pointerEvents="none" style={[styles.cursor, { left: cursorX }]} />

            <View {...leftPan.panHandlers} style={[styles.handleHit, { left: selLeft - (HANDLE_HIT - HANDLE_W) / 2 }]}>
              <View style={[styles.handle, styles.handleL]}>
                <View style={styles.handleBar} />
              </View>
            </View>

            <View {...rightPan.panHandlers} style={[styles.handleHit, { left: selRight - HANDLE_W - (HANDLE_HIT - HANDLE_W) / 2 }]}>
              <View style={[styles.handle, styles.handleR]}>
                <View style={styles.handleBar} />
              </View>
            </View>

          </View>
        </ScrollView>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { ...StyleSheet.absoluteFillObject, backgroundColor: "#000" },

  topBar: {
    position: "absolute", top: 0, left: 0, right: 0,
    flexDirection: "row", alignItems: "center",
    paddingHorizontal: 16, gap: 10, zIndex: 10,
  },
  closeBtn: {
    width: 36, height: 36, borderRadius: 18,
    backgroundColor: "rgba(0,0,0,0.45)",
    alignItems: "center", justifyContent: "center",
  },
  durationPill: { flex: 1, alignItems: "center" },
  durationText: {
    color: "#fff", fontSize: 18, fontFamily: "Inter_600SemiBold",
    textShadowColor: "rgba(0,0,0,0.7)", textShadowRadius: 6,
  },
  nextBtn: {
    flexDirection: "row", alignItems: "center",
    backgroundColor: "#fff",
    paddingHorizontal: 16, paddingVertical: 8,
    borderRadius: 20, gap: 2,
  },
  nextTxt: { color: "#000", fontSize: 15, fontFamily: "Inter_700Bold" },

  playBtn: {
    position: "absolute",
    top: SH / 2 - 28, left: SW / 2 - 28,
    width: 56, height: 56, borderRadius: 28,
    backgroundColor: "rgba(0,0,0,0.42)",
    alignItems: "center", justifyContent: "center", zIndex: 10,
  },

  timelineWrap: {
    position: "absolute", bottom: 0, left: 0, right: 0,
    backgroundColor: "rgba(0,0,0,0.82)",
    paddingTop: 14, zIndex: 10,
  },
  labelRow: {
    flexDirection: "row", justifyContent: "space-between", alignItems: "center",
    marginBottom: 8, paddingHorizontal: HANDLE_W + 4,
  },
  labelTxt:       { color: "#fff", fontSize: 12, fontFamily: "Inter_600SemiBold" },
  centerLabelTxt: { color: "rgba(255,255,255,0.6)", fontSize: 12, fontFamily: "Inter_400Regular" },
  hintTxt:        { color: "rgba(255,255,255,0.5)", fontSize: 11, fontFamily: "Inter_400Regular" },

  scrollView: { height: TIMELINE_H + 10 },

  strip: { height: TIMELINE_H, position: "relative" },

  filmStrip: { ...StyleSheet.absoluteFillObject, backgroundColor: "#111", overflow: "hidden" },

  sprocketRow: {
    height: SPROCKET_H, flexDirection: "row",
    backgroundColor: "#1a1a1a", alignItems: "center",
  },
  sprocketWrap: { alignItems: "center", justifyContent: "center" },
  sprocket: {
    width: 6, height: 6, borderRadius: 1.5,
    backgroundColor: "#000", borderWidth: 0.5, borderColor: "#333",
  },

  framesRow: { flex: 1, flexDirection: "row", backgroundColor: "#0d0d12" },
  frameCell: {
    borderRightWidth: 0.5, borderColor: "#1e1e28",
    overflow: "hidden", position: "relative",
  },
  framePlaceholder: { backgroundColor: "#1a1f2e" },

  dim: { position: "absolute", top: 0, bottom: 0, backgroundColor: "rgba(0,0,0,0.58)" },

  selectionBorder: {
    position: "absolute", top: 0, bottom: 0,
    borderTopWidth: 3, borderBottomWidth: 3, borderColor: HANDLE_COLOR,
  },

  windowHit: { position: "absolute", top: 0, bottom: 0, zIndex: 15 },
  cursor: {
    position: "absolute", top: -3, bottom: -3, width: 3,
    backgroundColor: "#fff", borderRadius: 2, zIndex: 25,
    shadowColor: "#000", shadowOpacity: 0.5, shadowRadius: 3, shadowOffset: { width: 0, height: 0 },
  },

  handleHit: {
    position: "absolute", top: -8, bottom: -8, width: HANDLE_HIT,
    alignItems: "center", justifyContent: "center", zIndex: 20,
  },
  handle: {
    width: HANDLE_W, height: "100%",
    backgroundColor: HANDLE_COLOR, alignItems: "center", justifyContent: "center",
  },
  handleL: { borderTopLeftRadius: 6, borderBottomLeftRadius: 6 },
  handleR: { borderTopRightRadius: 6, borderBottomRightRadius: 6 },
  handleBar: { width: 2, height: 20, backgroundColor: "rgba(0,0,0,0.35)", borderRadius: 1.5 },
});
