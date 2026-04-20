"use no memo";
import React, { useState, useRef, useCallback, useEffect } from "react";
import {
  View, Text, StyleSheet, Pressable, Modal, ScrollView,
  TextInput, Platform, KeyboardAvoidingView, Dimensions,
  ActivityIndicator,
} from "react-native";
import { Image as ExpoImage } from "expo-image";
import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Video, ResizeMode } from "expo-av";
import Svg, { Path as SvgPath } from "react-native-svg";
import * as ImagePicker from "expo-image-picker";
import * as VideoThumbnails from "expo-video-thumbnails";
// react-native-view-shot: dynamic import — not available in Expo Go, gracefully skip
let _captureRef: ((ref: any, opts: any) => Promise<string>) | null = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  _captureRef = require("react-native-view-shot").captureRef;
} catch {}
const captureRef = _captureRef;
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Reanimated, {
  useSharedValue, useAnimatedStyle, runOnJS,
} from "react-native-reanimated";
import ImageCropper from "./ImageCropper";
import VideoTrimmer from "./VideoTrimmer";

const { width: SW, height: SH } = Dimensions.get("window");
const MEDIA_H = SH * 0.72;

// ─── Types ────────────────────────────────────────────────────────────────────

type DrawMode = "none" | "draw" | "text";

type PenType = "pencil" | "marker" | "neon" | "eraser";
const PEN_CONFIGS: Record<PenType, { width: number; opacity: number }> = {
  pencil: { width: 3,  opacity: 0.95 },
  marker: { width: 16, opacity: 0.55 },
  neon:   { width: 6,  opacity: 1.0  },
  eraser: { width: 22, opacity: 1.0  },
};
const DRAW_COLORS = [
  "#FF3B30", "#FF9500", "#FFCC00", "#34C759",
  "#00C7BE", "#007AFF", "#AF52DE", "#FF2D55",
  "#FFFFFF", "#1C1C1E",
];

type DrawPath = { d: string; color: string; width: number; opacity: number };
type TextItem  = {
  id: string; text: string; color: string; size: number;
  align: "left"|"center"|"right";
  x: number; y: number; scale: number; // position offset from center, scale
};

export type TimerOption = "view_once" | "3" | "10" | "30" | "never";
const TIMER_OPTIONS: { key: TimerOption; label: string }[] = [
  { key: "view_once", label: "Один просмотр" },
  { key: "3",         label: "3 секунды"     },
  { key: "10",        label: "10 секунд"     },
  { key: "30",        label: "30 секунд"     },
  { key: "never",     label: "Никогда"       },
];

interface Props {
  assets: ImagePicker.ImagePickerAsset[];
  visible: boolean;
  caption: string;
  onCaptionChange: (v: string) => void;
  onClose: () => void;
  onSend: (assets: ImagePicker.ImagePickerAsset[], timer: TimerOption, hd: boolean) => void;
}

// ─── Draggable text item ──────────────────────────────────────────────────────

function DraggableTextItem({ item, onUpdate }: {
  item: TextItem;
  onUpdate: (id: string, x: number, y: number, scale: number) => void;
}) {
  const tx = useSharedValue(item.x);
  const ty = useSharedValue(item.y);
  const sc = useSharedValue(item.scale);
  const startX = useSharedValue(item.x);
  const startY = useSharedValue(item.y);
  const startSc = useSharedValue(item.scale);

  const pan = Gesture.Pan()
    .onStart(() => { startX.value = tx.value; startY.value = ty.value; })
    .onUpdate((e) => { tx.value = startX.value + e.translationX; ty.value = startY.value + e.translationY; })
    .onEnd(() => { runOnJS(onUpdate)(item.id, tx.value, ty.value, sc.value); });

  const pinch = Gesture.Pinch()
    .onStart(() => { startSc.value = sc.value; })
    .onUpdate((e) => { sc.value = Math.max(0.3, Math.min(5, startSc.value * e.scale)); })
    .onEnd(() => { runOnJS(onUpdate)(item.id, tx.value, ty.value, sc.value); });

  const composed = Gesture.Simultaneous(pan, pinch);

  const animStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: tx.value }, { translateY: ty.value }, { scale: sc.value }],
  }));

  return (
    <GestureDetector gesture={composed}>
      <Reanimated.View style={[styles.textItemWrap, animStyle]} pointerEvents="auto">
        <Text style={[styles.textItemText, { color: item.color, textAlign: item.align }]}>
          {item.text}
        </Text>
      </Reanimated.View>
    </GestureDetector>
  );
}

// ─── Main component ───────────────────────────────────────────────────────────

export default function MediaEditorModal({ assets, visible, caption, onCaptionChange, onClose, onSend }: Props) {
  const insets = useSafeAreaInsets();

  // Navigation
  const [pageIdx, setPageIdx] = useState(0);
  const pageIdxRef = useRef(0);

  // Edit mode
  const [drawMode, setDrawMode] = useState<DrawMode>("none");
  const drawModeRef = useRef<DrawMode>("none");

  // Drawing (per asset)
  const [drawPaths, setDrawPaths] = useState<DrawPath[][]>(() => assets.map(() => []));
  const [currentDraw, setCurrentDraw] = useState<DrawPath | null>(null);
  const currentDrawRef = useRef<DrawPath | null>(null);
  const [penType, setPenType] = useState<PenType>("pencil");
  const penTypeRef = useRef<PenType>("pencil");
  const [penColor, setPenColor] = useState(DRAW_COLORS[0]);
  const penColorRef = useRef(DRAW_COLORS[0]);

  // Text overlays (per asset)
  const [textItems, setTextItems] = useState<TextItem[][]>(() => assets.map(() => []));
  const [editingText, setEditingText] = useState("");
  const [textColor, setTextColor] = useState("#FFFFFF");
  const [textAlign, setTextAlign] = useState<"left"|"center"|"right">("center");
  const textInputRef = useRef<TextInput>(null);

  // Timer / HD
  const [timerOption, setTimerOption] = useState<TimerOption>("never");
  const [hdMode, setHdMode] = useState(false);
  const [showTimerSheet, setShowTimerSheet] = useState(false);

  // Crop state
  const [showCropper, setShowCropper] = useState(false);

  // Video trim state
  const [showTrimmer, setShowTrimmer] = useState(false);
  const [trimStep, setTrimStep] = useState<"none"|"thumbnailing"|"ready">("none");
  const [videoThumbs, setVideoThumbs] = useState<(string|null)[]>(Array(10).fill(null));
  const thumbCancelRef = useRef(false);

  // Edited assets (updated by crop)
  const [editedAssets, setEditedAssets] = useState<ImagePicker.ImagePickerAsset[]>([]);

  // ViewShot refs — one per page for capturing
  const viewRefs = useRef<(View | null)[]>([]);
  const videoRefs = useRef<(any | null)[]>([]);
  const [sending, setSending] = useState(false);

  // Sync refs
  useEffect(() => { drawModeRef.current = drawMode; }, [drawMode]);
  useEffect(() => { penTypeRef.current = penType; }, [penType]);
  useEffect(() => { penColorRef.current = penColor; }, [penColor]);

  // Reset on open
  useEffect(() => {
    if (visible) {
      setPageIdx(0);
      pageIdxRef.current = 0;
      setDrawMode("none");
      setDrawPaths(assets.map(() => []));
      setCurrentDraw(null);
      currentDrawRef.current = null;
      setTextItems(assets.map(() => []));
      setTimerOption("never");
      setHdMode(false);
      setShowCropper(false);
      setShowTrimmer(false);
      setTrimStep("none");
      setSending(false);
      setEditedAssets([...assets]);
      viewRefs.current = assets.map(() => null);
    }
  }, [visible]);

  // ── Drawing handlers ──────────────────────────────────────────────────────
  const handleTouchStart = useCallback((x: number, y: number) => {
    if (drawModeRef.current !== "draw") return;
    const pt = penTypeRef.current;
    const cfg = PEN_CONFIGS[pt];
    const isEraser = pt === "eraser";
    const path: DrawPath = {
      d: `M${x.toFixed(1)},${y.toFixed(1)}`,
      color: isEraser ? "#00000000" : penColorRef.current,
      width: cfg.width,
      opacity: isEraser ? 0 : cfg.opacity,
    };
    currentDrawRef.current = path;
    setCurrentDraw({ ...path });
  }, []);

  const handleTouchMove = useCallback((x: number, y: number) => {
    if (!currentDrawRef.current || drawModeRef.current !== "draw") return;
    currentDrawRef.current = {
      ...currentDrawRef.current,
      d: currentDrawRef.current.d + ` L${x.toFixed(1)},${y.toFixed(1)}`,
    };
    setCurrentDraw({ ...currentDrawRef.current });
  }, []);

  const handleTouchEnd = useCallback(() => {
    if (!currentDrawRef.current) return;
    const finished = currentDrawRef.current;
    if (penTypeRef.current === "eraser") {
      // Eraser — pop last real path instead
      const idx = pageIdxRef.current;
      setDrawPaths(prev => {
        const next = [...prev];
        next[idx] = (next[idx] || []).slice(0, -1);
        return next;
      });
    } else {
      const idx = pageIdxRef.current;
      setDrawPaths(prev => {
        const next = [...prev];
        next[idx] = [...(next[idx] || []), finished];
        return next;
      });
    }
    currentDrawRef.current = null;
    setCurrentDraw(null);
  }, []);

  const undoLastPath = useCallback(() => {
    const idx = pageIdxRef.current;
    setDrawPaths(prev => {
      const next = [...prev];
      next[idx] = (next[idx] || []).slice(0, -1);
      return next;
    });
  }, []);

  // ── Crop / Trim ───────────────────────────────────────────────────────────
  const openTrim = async () => {
    const asset = editedAssets[pageIdx];
    if (asset?.type !== "video") return;
    thumbCancelRef.current = true;
    setTrimStep("thumbnailing");
    setShowTrimmer(true);
    const dur = asset.duration ? asset.duration / 1000 : 30;
    const clampedDur = Math.min(Math.max(dur, 1), 600);
    const NUM = Math.max(8, Math.min(30, Math.round(clampedDur * 12 / 40)));
    setVideoThumbs(Array(NUM).fill(null));
    thumbCancelRef.current = false;
    await new Promise(r => setTimeout(r, 400));
    for (let i = 0; i < NUM; i++) {
      if (thumbCancelRef.current) return;
      const timeSec = (clampedDur / NUM) * i + clampedDur / NUM / 2;
      try {
        const res = await VideoThumbnails.getThumbnailAsync(asset.uri, {
          time: Math.floor(timeSec * 1000), quality: 0.35,
        });
        if (thumbCancelRef.current) return;
        setVideoThumbs(prev => { const n = [...prev]; n[i] = res.uri; return n; });
      } catch {}
    }
    if (!thumbCancelRef.current) setTrimStep("ready");
  };

  const handleCropButton = () => {
    const asset = editedAssets[pageIdx];
    if (asset?.type === "video") openTrim();
    else setShowCropper(true);
  };

  // ── Text overlay ──────────────────────────────────────────────────────────
  const confirmText = useCallback(() => {
    if (!editingText.trim()) { setDrawMode("none"); return; }
    const item: TextItem = {
      id: Date.now().toString(),
      text: editingText.trim(),
      color: textColor,
      size: 26,
      align: textAlign,
      x: 0,
      y: 0,
      scale: 1,
    };
    const idx = pageIdxRef.current;
    setTextItems(prev => {
      const next = [...prev];
      next[idx] = [...(next[idx] || []), item];
      return next;
    });
    setEditingText("");
    setDrawMode("none");
  }, [editingText, textColor, textAlign]);

  const updateTextItem = useCallback((id: string, x: number, y: number, scale: number) => {
    const idx = pageIdxRef.current;
    setTextItems(prev => {
      const next = [...prev];
      next[idx] = (next[idx] || []).map(t => t.id === id ? { ...t, x, y, scale } : t);
      return next;
    });
  }, []);

  // ── Send — capture views if edited, then send ─────────────────────────────
  const handleSend = async () => {
    if (sending) return;
    setSending(true);
    try {
      const finalAssets = await Promise.all(editedAssets.map(async (asset, i) => {
        const hasDrawing = (drawPaths[i] || []).length > 0;
        const hasText = (textItems[i] || []).length > 0;
        if (!hasDrawing && !hasText) return asset;
        // Capture this page view as image
        const ref = viewRefs.current[i];
        if (!ref || !captureRef) return asset;
        try {
          const captured = await captureRef(ref, { format: "jpg", quality: 0.92, result: "tmpfile" });
          return { ...asset, uri: captured };
        } catch (e) {
          console.warn("[MediaEditor] captureRef failed, sending original:", e);
          return asset;
        }
      }));
      onSend(finalAssets, timerOption, hdMode);
    } finally {
      setSending(false);
    }
  };

  // ── Render guards ─────────────────────────────────────────────────────────
  if (!visible || editedAssets.length === 0) return null;

  const asset = editedAssets[pageIdx];
  const isVideo = asset?.type === "video";
  const timerLabel = timerOption === "never" ? undefined : timerOption === "view_once" ? "1" : timerOption;

  return (
    <Modal visible animationType="fade" transparent={false} onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.root}>

        {/* ── Image Cropper ── */}
        {showCropper && asset?.type !== "video" && (
          <ImageCropper
            uri={asset.uri}
            imgWidth={asset.width ?? 1080}
            imgHeight={asset.height ?? 1920}
            onConfirm={(croppedUri) => {
              setEditedAssets(prev => {
                const next = [...prev];
                next[pageIdx] = { ...next[pageIdx], uri: croppedUri };
                return next;
              });
              setShowCropper(false);
            }}
            onCancel={() => setShowCropper(false)}
          />
        )}

        {/* ── Video Trimmer ── */}
        {showTrimmer && asset?.type === "video" && (
          <View style={StyleSheet.absoluteFill}>
            {trimStep === "thumbnailing" && (
              <View style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center", backgroundColor: "#000" }]}>
                <ActivityIndicator size="large" color="#fff" />
                <Text style={{ color: "#fff", marginTop: 12, fontSize: 14 }}>Загрузка кадров…</Text>
              </View>
            )}
            {trimStep === "ready" && (
              <VideoTrimmer
                uri={asset.uri}
                duration={asset.duration ? asset.duration / 1000 : 30}
                thumbs={videoThumbs}
                // No artificial cap for chat videos — Telegram does not impose a
                // duration limit when sending a video to a chat.
                maxDuration={Infinity}
                onConfirm={(start, end) => {
                  // Persist the trim selection on the asset so the chat send
                  // pipeline can pick it up downstream (start/end in seconds).
                  setEditedAssets(prev => {
                    const next = [...prev];
                    const a: any = { ...next[pageIdx] };
                    a._trimStart = start;
                    a._trimEnd = end;
                    next[pageIdx] = a;
                    return next;
                  });
                  setShowTrimmer(false);
                  setTrimStep("none");
                }}
                onCancel={() => { thumbCancelRef.current = true; setShowTrimmer(false); setTrimStep("none"); }}
              />
            )}
          </View>
        )}

        {/* ── Timer sheet ── */}
        {showTimerSheet && (
          <Pressable style={styles.sheetOverlay} onPress={() => setShowTimerSheet(false)}>
            <Pressable style={[styles.timerSheet, { paddingBottom: insets.bottom + 12 }]}>
              <Text style={styles.timerTitle}>Выберите, через какое время{"\n"}после открытия медиафайл исчезнет.</Text>
              {TIMER_OPTIONS.map(opt => (
                <Pressable key={opt.key} style={styles.timerRow} onPress={() => { setTimerOption(opt.key); setShowTimerSheet(false); }}>
                  <Text style={styles.timerRowLabel}>{opt.label}</Text>
                  {timerOption === opt.key && <Ionicons name="checkmark" size={20} color="#007AFF" />}
                </Pressable>
              ))}
            </Pressable>
          </Pressable>
        )}

        {/* ── Text mode overlay ── */}
        {drawMode === "text" && (
          <View style={[StyleSheet.absoluteFill, { zIndex: 80, backgroundColor: "rgba(0,0,0,0.55)" }]}>
            <View style={[styles.textTopBar, { paddingTop: insets.top + 6 }]}>
              <Pressable onPress={() => { setEditingText(""); setDrawMode("none"); }} style={styles.textTopBtn} hitSlop={12}>
                <Text style={styles.textTopBtnLabel}>Отмена</Text>
              </Pressable>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 16 }}>
                <Pressable
                  style={[styles.textColorCircle, { backgroundColor: textColor, borderWidth: textColor === "#FFFFFF" ? 1 : 0, borderColor: "#aaa" }]}
                  onPress={() => { const i = DRAW_COLORS.indexOf(textColor); setTextColor(DRAW_COLORS[(i + 1) % DRAW_COLORS.length]); }}
                />
                <Pressable onPress={() => setTextAlign(a => a === "left" ? "center" : a === "center" ? "right" : "left")} hitSlop={8}>
                  <Ionicons name={textAlign === "center" ? "reorder-three" : textAlign === "left" ? "reorder-two" : "reorder-four"} size={22} color="#fff" />
                </Pressable>
              </View>
              <Pressable onPress={confirmText} style={styles.textTopBtn} hitSlop={12}>
                <Text style={[styles.textTopBtnLabel, { fontFamily: "Inter_700Bold", color: "#007AFF" }]}>Готово</Text>
              </Pressable>
            </View>
            <View style={{ flex: 1, justifyContent: "center", alignItems: "center", paddingHorizontal: 24 }}>
              <TextInput
                ref={textInputRef}
                autoFocus
                value={editingText}
                onChangeText={setEditingText}
                multiline
                placeholder="Введите текст..."
                placeholderTextColor="rgba(255,255,255,0.4)"
                style={[styles.textOverlayInput, { color: textColor, textAlign }]}
                returnKeyType="done"
                onSubmitEditing={confirmText}
              />
            </View>
            <View style={[styles.drawColorRow, { paddingBottom: insets.bottom + 60 }]}>
              {DRAW_COLORS.map(c => (
                <Pressable key={c} onPress={() => setTextColor(c)} style={[styles.colorDot, {
                  backgroundColor: c,
                  borderColor: textColor === c ? "#fff" : "transparent",
                  borderWidth: textColor === c ? 2.5 : 0,
                  width: textColor === c ? 28 : 22,
                  height: textColor === c ? 28 : 22,
                  borderRadius: 14,
                }]} />
              ))}
            </View>
          </View>
        )}

        {/* ══ MAIN EDITOR ══════════════════════════════════════════════════ */}
        {!showCropper && !showTrimmer && (
          <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"} keyboardVerticalOffset={0}>

            {/* Header */}
            <View style={[styles.header, { paddingTop: insets.top + 4 }]}>
              <Pressable onPress={onClose} style={styles.headerBtn} hitSlop={12}>
                <Ionicons name="chevron-back" size={26} color="#fff" />
              </Pressable>
              {editedAssets.length > 1 && (
                <Text style={styles.counter}>{pageIdx + 1} / {editedAssets.length}</Text>
              )}
              {drawMode === "draw" ? (
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  {(drawPaths[pageIdx]?.length ?? 0) > 0 && (
                    <Pressable onPress={undoLastPath} style={styles.headerBtn} hitSlop={12}>
                      <Ionicons name="arrow-undo" size={22} color="#fff" />
                    </Pressable>
                  )}
                  <Pressable onPress={() => setDrawMode("none")} style={[styles.headerBtn, { paddingHorizontal: 8 }]} hitSlop={12}>
                    <Text style={{ color: "#fff", fontSize: 16, fontFamily: "Inter_600SemiBold" }}>Готово</Text>
                  </Pressable>
                </View>
              ) : <View style={{ width: 40 }} />}
            </View>

            {/* ── Media pager ── */}
            <View style={{ flex: 1 }}>
              <ScrollView
                horizontal pagingEnabled showsHorizontalScrollIndicator={false}
                scrollEnabled={drawMode === "none"}
                style={{ flex: 1 }}
                contentOffset={{ x: pageIdx * SW, y: 0 }}
                onMomentumScrollEnd={(e) => {
                  const idx = Math.round(e.nativeEvent.contentOffset.x / SW);
                  setPageIdx(idx);
                  pageIdxRef.current = idx;
                }}
              >
                {editedAssets.map((a, i) => (
                  <View key={i} style={{ width: SW, height: MEDIA_H }}>
                    {/* ★ ViewShot container — captures this view for upload ★ */}
                    <View
                      ref={(r) => { viewRefs.current[i] = r as View | null; }}
                      style={{ width: SW, height: MEDIA_H, overflow: "hidden" }}
                      collapsable={false}
                    >
                      {a.type === "video" ? (
                        <Video
                          ref={(r) => { videoRefs.current[i] = r as any; }}
                          source={{ uri: a.uri }}
                          style={{ width: SW, height: MEDIA_H }}
                          resizeMode={ResizeMode.CONTAIN}
                          useNativeControls={drawMode === "none"}
                          shouldPlay={i === pageIdx && drawMode === "none"}
                          isLooping={!((a as any)._trimStart >= 0 && (a as any)._trimEnd > 0)}
                          progressUpdateIntervalMillis={100}
                          positionMillis={Math.floor(((a as any)._trimStart ?? 0) * 1000)}
                          onPlaybackStatusUpdate={(status: any) => {
                            if (!status?.isLoaded) return;
                            const ts = (a as any)._trimStart;
                            const te = (a as any)._trimEnd;
                            if (typeof ts !== "number" || typeof te !== "number" || te <= ts) return;
                            const posSec = (status.positionMillis ?? 0) / 1000;
                            // Loop within [trimStart, trimEnd]: jump back to
                            // start when we reach the end, or forward if the
                            // playhead is somehow before the trimmed start.
                            if (posSec >= te - 0.1 || posSec < ts - 0.1) {
                              videoRefs.current[i]?.setPositionAsync(Math.floor(ts * 1000), {
                                toleranceMillisBefore: 0,
                                toleranceMillisAfter: 0,
                              }).catch(() => {});
                            }
                          }}
                        />
                      ) : (
                        <ExpoImage
                          source={{ uri: a.uri }}
                          style={{ width: SW, height: MEDIA_H }}
                          contentFit="contain"
                          cachePolicy="memory-disk"
                        />
                      )}

                      {/* SVG drawing layer */}
                      <View
                        style={[StyleSheet.absoluteFill, { zIndex: 50 }]}
                        pointerEvents={drawMode === "draw" ? "auto" : "none"}
                        onStartShouldSetResponder={() => drawModeRef.current === "draw"}
                        onMoveShouldSetResponder={() => drawModeRef.current === "draw"}
                        onResponderGrant={(e) => handleTouchStart(e.nativeEvent.locationX, e.nativeEvent.locationY)}
                        onResponderMove={(e) => handleTouchMove(e.nativeEvent.locationX, e.nativeEvent.locationY)}
                        onResponderRelease={() => handleTouchEnd()}
                      >
                        <Svg style={StyleSheet.absoluteFill}>
                          {(drawPaths[i] || []).map((p, pi) => (
                            <SvgPath key={pi} d={p.d} stroke={p.color} strokeWidth={p.width} strokeLinecap="round" strokeLinejoin="round" fill="none" opacity={p.opacity} />
                          ))}
                          {i === pageIdx && currentDraw && (
                            <SvgPath d={currentDraw.d} stroke={currentDraw.color} strokeWidth={currentDraw.width} strokeLinecap="round" strokeLinejoin="round" fill="none" opacity={currentDraw.opacity} />
                          )}
                        </Svg>
                      </View>

                      {/* Text overlays — draggable + pinch-scalable */}
                      {(textItems[i] || []).map(ti => (
                        <View
                          key={ti.id}
                          style={[StyleSheet.absoluteFill, { justifyContent: "center", alignItems: "center", zIndex: 60 }]}
                          pointerEvents="box-none"
                        >
                          <DraggableTextItem item={ti} onUpdate={updateTextItem} />
                        </View>
                      ))}
                    </View>
                  </View>
                ))}
              </ScrollView>

              {/* Drawing palette */}
              {drawMode === "draw" && (
                <View style={styles.drawPalette}>
                  <View style={styles.penTypeRow}>
                    {(["pencil","marker","neon","eraser"] as PenType[]).map(pt => (
                      <Pressable key={pt} onPress={() => setPenType(pt)} style={[styles.penTypeBtn, penType === pt && styles.penTypeBtnActive]}>
                        {pt === "pencil"  && <MaterialCommunityIcons name="pencil"  size={22} color={penType === pt ? "#000" : "#fff"} />}
                        {pt === "marker"  && <MaterialCommunityIcons name="marker"  size={22} color={penType === pt ? "#000" : "#fff"} />}
                        {pt === "neon"    && <MaterialCommunityIcons name="led-strip" size={22} color={penType === pt ? "#000" : penColor} />}
                        {pt === "eraser"  && <MaterialCommunityIcons name="eraser"  size={22} color={penType === pt ? "#000" : "#fff"} />}
                      </Pressable>
                    ))}
                  </View>
                  <View style={styles.drawColorRow}>
                    {DRAW_COLORS.map(c => (
                      <Pressable key={c} onPress={() => { setPenColor(c); penColorRef.current = c; }} style={[styles.colorDot, {
                        backgroundColor: c,
                        borderColor: penColor === c ? "#fff" : "transparent",
                        borderWidth: penColor === c ? 2.5 : 0,
                        width: penColor === c ? 28 : 22,
                        height: penColor === c ? 28 : 22,
                        borderRadius: 14,
                      }]} />
                    ))}
                  </View>
                </View>
              )}
            </View>

            {/* Thumbnail strip */}
            {editedAssets.length > 1 && drawMode === "none" && (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.thumbRow} contentContainerStyle={{ gap: 6, paddingHorizontal: 12 }}>
                {editedAssets.map((a, i) => (
                  <Pressable key={i} onPress={() => { setPageIdx(i); pageIdxRef.current = i; }}>
                    <ExpoImage source={{ uri: a.uri }} style={[styles.thumb, i === pageIdx && { borderColor: "#007AFF", borderWidth: 2 }]} contentFit="cover" />
                  </Pressable>
                ))}
              </ScrollView>
            )}

            {/* Caption + toolbar */}
            {drawMode === "none" && (
              <>
                <View style={[styles.captionRow, { paddingBottom: 4 }]}>
                  <View style={styles.captionInputWrap}>
                    <TextInput
                      style={styles.captionInput}
                      placeholder="Добавить подпись..."
                      placeholderTextColor="rgba(255,255,255,0.4)"
                      value={caption}
                      onChangeText={onCaptionChange}
                      multiline
                      maxLength={1024}
                    />
                  </View>
                  <Pressable onPress={() => setShowTimerSheet(true)} style={styles.timerBtn} hitSlop={8}>
                    <Ionicons name="time-outline" size={22} color="#fff" />
                    {timerLabel && (
                      <View style={styles.timerBadge}>
                        <Text style={styles.timerBadgeText}>{timerLabel}</Text>
                      </View>
                    )}
                  </Pressable>
                </View>

                <View style={[styles.editToolbar, { paddingBottom: insets.bottom + 6 }]}>
                  <Pressable onPress={handleCropButton} style={styles.editBtn} hitSlop={6}>
                    <Ionicons name={isVideo ? "cut-outline" : "crop-outline"} size={24} color="#fff" />
                  </Pressable>
                  <Pressable onPress={() => setDrawMode("draw")} style={[styles.editBtn, drawMode === "draw" && styles.editBtnActive]} hitSlop={6}>
                    <Ionicons name="pencil-outline" size={24} color="#fff" />
                  </Pressable>
                  <Pressable onPress={() => { setDrawMode("text"); setTimeout(() => textInputRef.current?.focus(), 200); }} style={[styles.editBtn, drawMode === "text" && styles.editBtnActive]} hitSlop={6}>
                    <Ionicons name="text-outline" size={24} color="#fff" />
                  </Pressable>
                  <Pressable onPress={() => setHdMode(h => !h)} style={[styles.hdBtn, hdMode && styles.hdBtnActive]} hitSlop={6}>
                    <Text style={[styles.hdText, hdMode && styles.hdTextActive]}>HD</Text>
                  </Pressable>
                  <View style={{ flex: 1 }} />
                  <Pressable onPress={handleSend} disabled={sending} style={[styles.sendBtn, sending && { opacity: 0.6 }]} hitSlop={6}>
                    {sending
                      ? <ActivityIndicator size="small" color="#fff" />
                      : <Ionicons name="arrow-up" size={22} color="#fff" />}
                  </Pressable>
                </View>
              </>
            )}

          </KeyboardAvoidingView>
        )}
      </View>
    </Modal>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────
const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#000" },

  header: {
    flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    paddingHorizontal: 8, paddingBottom: 6, zIndex: 10,
  },
  headerBtn: {
    width: 40, height: 40, borderRadius: 20,
    backgroundColor: "rgba(0,0,0,0.35)", alignItems: "center", justifyContent: "center",
  },
  counter: { color: "#fff", fontSize: 16, fontFamily: "Inter_600SemiBold" },

  drawPalette: {
    position: "absolute", bottom: 0, left: 0, right: 0,
    backgroundColor: "rgba(0,0,0,0.75)", paddingTop: 12, paddingBottom: 14, zIndex: 20,
  },
  penTypeRow: { flexDirection: "row", justifyContent: "center", gap: 14, marginBottom: 12 },
  penTypeBtn: {
    width: 46, height: 46, borderRadius: 23, alignItems: "center", justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.12)",
  },
  penTypeBtnActive: { backgroundColor: "#fff" },

  drawColorRow: {
    flexDirection: "row", justifyContent: "center", alignItems: "center", gap: 8,
    flexWrap: "wrap", paddingHorizontal: 16,
  },
  colorDot: { overflow: "hidden" },

  textTopBar: {
    flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    paddingHorizontal: 16, paddingBottom: 10, zIndex: 90,
  },
  textTopBtn: { paddingVertical: 6, paddingHorizontal: 4 },
  textTopBtnLabel: { color: "#fff", fontSize: 16, fontFamily: "Inter_400Regular" },
  textColorCircle: { width: 24, height: 24, borderRadius: 12 },
  textOverlayInput: {
    fontSize: 28, fontFamily: "Inter_700Bold",
    textShadowColor: "rgba(0,0,0,0.6)", textShadowRadius: 4,
    minWidth: 80, maxWidth: SW - 48,
  },

  // DraggableTextItem
  textItemWrap: { alignSelf: "center" },
  textItemText: {
    fontSize: 26, fontFamily: "Inter_700Bold",
    textShadowColor: "rgba(0,0,0,0.7)", textShadowRadius: 6,
    paddingHorizontal: 6,
  },

  thumbRow: { maxHeight: 72, paddingVertical: 8 },
  thumb: { width: 54, height: 54, borderRadius: 6 },

  captionRow: { flexDirection: "row", alignItems: "flex-end", paddingHorizontal: 8, gap: 8, paddingTop: 4 },
  captionInputWrap: {
    flex: 1, backgroundColor: "rgba(255,255,255,0.12)",
    borderRadius: 20, paddingHorizontal: 14, paddingVertical: 8, minHeight: 40,
  },
  captionInput: { color: "#fff", fontSize: 15, fontFamily: "Inter_400Regular", maxHeight: 80 },

  timerBtn: { width: 38, height: 38, alignItems: "center", justifyContent: "center" },
  timerBadge: {
    position: "absolute", top: 0, right: 0,
    backgroundColor: "#007AFF", borderRadius: 8, minWidth: 16, height: 16,
    alignItems: "center", justifyContent: "center", paddingHorizontal: 3,
  },
  timerBadgeText: { color: "#fff", fontSize: 10, fontFamily: "Inter_700Bold" },

  editToolbar: {
    flexDirection: "row", alignItems: "center",
    paddingHorizontal: 12, gap: 6, paddingTop: 4,
  },
  editBtn: {
    width: 44, height: 44, borderRadius: 22,
    backgroundColor: "rgba(255,255,255,0.15)",
    alignItems: "center", justifyContent: "center",
  },
  editBtnActive: { backgroundColor: "#fff" },

  hdBtn: {
    height: 36, paddingHorizontal: 10, borderRadius: 10,
    borderWidth: 1.5, borderColor: "rgba(255,255,255,0.5)",
    alignItems: "center", justifyContent: "center",
  },
  hdBtnActive: { backgroundColor: "#fff", borderColor: "#fff" },
  hdText: { color: "#fff", fontSize: 13, fontFamily: "Inter_700Bold" },
  hdTextActive: { color: "#000" },

  sendBtn: {
    width: 50, height: 50, borderRadius: 25,
    backgroundColor: "#007AFF", alignItems: "center", justifyContent: "center",
  },

  sheetOverlay: { ...StyleSheet.absoluteFillObject, backgroundColor: "rgba(0,0,0,0.5)", zIndex: 100, justifyContent: "flex-end" },
  timerSheet: {
    backgroundColor: "#1C1C1E", borderTopLeftRadius: 16, borderTopRightRadius: 16,
    paddingTop: 20, paddingHorizontal: 16,
  },
  timerTitle: {
    color: "rgba(255,255,255,0.55)", fontSize: 13, fontFamily: "Inter_400Regular",
    textAlign: "center", marginBottom: 16, lineHeight: 18,
  },
  timerRow: {
    flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: "rgba(255,255,255,0.1)",
  },
  timerRowLabel: { color: "#fff", fontSize: 17, fontFamily: "Inter_400Regular" },
});
