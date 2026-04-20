"use no memo";
import React, { useRef, useState, useCallback } from "react";
import {
  View, Text, StyleSheet, Pressable, PanResponder,
  Dimensions, ActivityIndicator,
} from "react-native";
import { Image } from "expo-image";
import * as ImageManipulator from "expo-image-manipulator";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";

const { width: SW, height: SH } = Dimensions.get("window");

// Padding so handles are always reachable
const IMG_PAD_H   = 48;
const IMG_PAD_TOP = 80;
const IMG_PAD_BOT = 96;

const HANDLE_HIT = 36;
const CORNER_LEN = 22;
const CORNER_W   = 3;

interface CropRect { x: number; y: number; w: number; h: number }

interface Props {
  uri: string;
  imgWidth: number;
  imgHeight: number;
  onConfirm: (croppedUri: string) => void;
  onCancel: () => void;
}

const RATIOS = [
  { label: "Своб.",  ratio: null },
  { label: "1:1",    ratio: 1 },
  { label: "4:3",    ratio: 4 / 3 },
  { label: "16:9",   ratio: 16 / 9 },
  { label: "9:16",   ratio: 9 / 16 },
];

export default function ImageCropper({ uri, imgWidth, imgHeight, onConfirm, onCancel }: Props) {
  const insets = useSafeAreaInsets();

  const availW = SW - IMG_PAD_H * 2;
  const availH = SH - (insets.top + IMG_PAD_TOP) - (insets.bottom + IMG_PAD_BOT);
  const scale  = Math.min(availW / imgWidth, availH / imgHeight);
  const dispW  = imgWidth  * scale;
  const dispH  = imgHeight * scale;
  const imgLeft = (SW - dispW) / 2;
  const imgTop  = insets.top + IMG_PAD_TOP + (availH - dispH) / 2;

  const [crop, setCrop]       = useState<CropRect>({ x: 0, y: 0, w: 1, h: 1 });
  const cropRef               = useRef<CropRect>({ x: 0, y: 0, w: 1, h: 1 });
  const ratioRef              = useRef<number | null>(null);
  const [ratioIdx, setRatioIdx] = useState(0);
  const [applying, setApplying] = useState(false);

  const toScreen = (c: CropRect) => ({
    left:   imgLeft + c.x * dispW,
    top:    imgTop  + c.y * dispH,
    width:  c.w * dispW,
    height: c.h * dispH,
  });

  const clamp = (c: CropRect, ratio: number | null): CropRect => {
    let { x, y, w, h } = c;
    w = Math.max(0.05, Math.min(1 - x, w));
    h = Math.max(0.05, Math.min(1 - y, h));
    x = Math.max(0, Math.min(1 - w, x));
    y = Math.max(0, Math.min(1 - h, y));
    if (ratio !== null) {
      const cur = (imgWidth * w) / (imgHeight * h);
      if (cur > ratio) { w = Math.min((h * imgHeight * ratio) / imgWidth, 1 - x); }
      else              { h = Math.min((w * imgWidth) / (imgHeight * ratio), 1 - y); }
    }
    return { x, y, w, h };
  };

  const applyRatio = (ratio: number | null) => {
    ratioRef.current = ratio;
    if (ratio === null) {
      const next = { x: 0, y: 0, w: 1, h: 1 };
      cropRef.current = next; setCrop(next); return;
    }
    const imgAspect = imgWidth / imgHeight;
    let w: number, h: number;
    if (ratio > imgAspect) { w = 1; h = imgAspect / ratio; }
    else                    { h = 1; w = ratio / imgAspect; }
    const next = { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
    cropRef.current = next; setCrop(next);
  };

  // ── All PanResponder refs at top level ────────────────────────────────────
  const baseTL   = useRef<CropRect>({ x: 0, y: 0, w: 1, h: 1 });
  const baseTR   = useRef<CropRect>({ x: 0, y: 0, w: 1, h: 1 });
  const baseBL   = useRef<CropRect>({ x: 0, y: 0, w: 1, h: 1 });
  const baseBR   = useRef<CropRect>({ x: 0, y: 0, w: 1, h: 1 });
  const baseBody = useRef<CropRect>({ x: 0, y: 0, w: 1, h: 1 });

  // dispW / dispH captured at the time each gesture starts via a ref
  const dispWRef = useRef(dispW);
  const dispHRef = useRef(dispH);
  dispWRef.current = dispW;
  dispHRef.current = dispH;

  const panTL = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder:  () => true,
    onPanResponderGrant: () => { baseTL.current = { ...cropRef.current }; },
    onPanResponderMove: (_, gs) => {
      const b = baseTL.current;
      const dx = gs.dx / dispWRef.current; const dy = gs.dy / dispHRef.current;
      const next = clamp({ x: b.x + dx, y: b.y + dy, w: b.w - dx, h: b.h - dy }, ratioRef.current);
      cropRef.current = next; setCrop({ ...next });
    },
  })).current;

  const panTR = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder:  () => true,
    onPanResponderGrant: () => { baseTR.current = { ...cropRef.current }; },
    onPanResponderMove: (_, gs) => {
      const b = baseTR.current;
      const dx = gs.dx / dispWRef.current; const dy = gs.dy / dispHRef.current;
      const next = clamp({ x: b.x, y: b.y + dy, w: b.w + dx, h: b.h - dy }, ratioRef.current);
      cropRef.current = next; setCrop({ ...next });
    },
  })).current;

  const panBL = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder:  () => true,
    onPanResponderGrant: () => { baseBL.current = { ...cropRef.current }; },
    onPanResponderMove: (_, gs) => {
      const b = baseBL.current;
      const dx = gs.dx / dispWRef.current; const dy = gs.dy / dispHRef.current;
      const next = clamp({ x: b.x + dx, y: b.y, w: b.w - dx, h: b.h + dy }, ratioRef.current);
      cropRef.current = next; setCrop({ ...next });
    },
  })).current;

  const panBR = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder:  () => true,
    onPanResponderGrant: () => { baseBR.current = { ...cropRef.current }; },
    onPanResponderMove: (_, gs) => {
      const b = baseBR.current;
      const dx = gs.dx / dispWRef.current; const dy = gs.dy / dispHRef.current;
      const next = clamp({ x: b.x, y: b.y, w: b.w + dx, h: b.h + dy }, ratioRef.current);
      cropRef.current = next; setCrop({ ...next });
    },
  })).current;

  const bodyPan = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder:  () => true,
    onPanResponderGrant: () => { baseBody.current = { ...cropRef.current }; },
    onPanResponderMove: (_, gs) => {
      const b  = baseBody.current;
      const dx = gs.dx / dispWRef.current;
      const dy = gs.dy / dispHRef.current;
      const x  = Math.max(0, Math.min(1 - b.w, b.x + dx));
      const y  = Math.max(0, Math.min(1 - b.h, b.y + dy));
      const next = { ...b, x, y };
      cropRef.current = next; setCrop({ ...next });
    },
  })).current;

  // ── Apply crop ──────────────────────────────────────────────────────────────
  const applyCrop = useCallback(async () => {
    setApplying(true);
    try {
      const c = cropRef.current;
      const result = await ImageManipulator.manipulateAsync(
        uri,
        [{
          crop: {
            originX: Math.round(c.x * imgWidth),
            originY: Math.round(c.y * imgHeight),
            width:   Math.max(1, Math.round(c.w * imgWidth)),
            height:  Math.max(1, Math.round(c.h * imgHeight)),
          },
        }],
        { compress: 0.92, format: ImageManipulator.SaveFormat.JPEG },
      );
      onConfirm(result.uri);
    } catch (e) {
      console.warn("Crop failed:", e);
      onCancel();
    } finally {
      setApplying(false);
    }
  }, [uri, imgWidth, imgHeight, onConfirm, onCancel]);

  const sc = toScreen(crop);

  return (
    <View style={styles.root}>
      {/* Image — displayed in padded area so handles are reachable */}
      <View style={{ position: "absolute", left: imgLeft, top: imgTop, width: dispW, height: dispH }}>
        <Image source={{ uri }} style={StyleSheet.absoluteFill} contentFit="fill" />
      </View>

      {/* Dark overlay around crop rect (4 rectangles) */}
      <View pointerEvents="none" style={[styles.dim, { top: imgTop, left: imgLeft, width: dispW, height: sc.top - imgTop }]} />
      <View pointerEvents="none" style={[styles.dim, { top: sc.top + sc.height, left: imgLeft, width: dispW, height: (imgTop + dispH) - (sc.top + sc.height) }]} />
      <View pointerEvents="none" style={[styles.dim, { top: sc.top, left: imgLeft, width: sc.left - imgLeft, height: sc.height }]} />
      <View pointerEvents="none" style={[styles.dim, { top: sc.top, left: sc.left + sc.width, width: (imgLeft + dispW) - (sc.left + sc.width), height: sc.height }]} />

      {/* Crop border + rule-of-thirds grid */}
      <View pointerEvents="none" style={[styles.cropBorder, { left: sc.left, top: sc.top, width: sc.width, height: sc.height }]}>
        <View style={[styles.grid, { top: "33.3%",  left: 0, right: 0, height: StyleSheet.hairlineWidth }]} />
        <View style={[styles.grid, { top: "66.6%",  left: 0, right: 0, height: StyleSheet.hairlineWidth }]} />
        <View style={[styles.grid, { left: "33.3%", top: 0, bottom: 0, width:  StyleSheet.hairlineWidth }]} />
        <View style={[styles.grid, { left: "66.6%", top: 0, bottom: 0, width:  StyleSheet.hairlineWidth }]} />
      </View>

      {/* Body move pan */}
      <View
        {...bodyPan.panHandlers}
        style={{
          position: "absolute",
          left:   sc.left   + HANDLE_HIT / 2,
          top:    sc.top    + HANDLE_HIT / 2,
          width:  Math.max(1, sc.width  - HANDLE_HIT),
          height: Math.max(1, sc.height - HANDLE_HIT),
        }}
      />

      {/* Corner handles */}
      <CornerHandle pan={panTL} left={sc.left - HANDLE_HIT / 2}              top={sc.top - HANDLE_HIT / 2}               corner="tl" />
      <CornerHandle pan={panTR} left={sc.left + sc.width - HANDLE_HIT / 2}   top={sc.top - HANDLE_HIT / 2}               corner="tr" />
      <CornerHandle pan={panBL} left={sc.left - HANDLE_HIT / 2}              top={sc.top + sc.height - HANDLE_HIT / 2}   corner="bl" />
      <CornerHandle pan={panBR} left={sc.left + sc.width - HANDLE_HIT / 2}   top={sc.top + sc.height - HANDLE_HIT / 2}   corner="br" />

      {/* Top bar */}
      <View style={[styles.topBar, { paddingTop: insets.top + 12 }]}>
        <Pressable onPress={onCancel} style={styles.closeBtn} hitSlop={12}>
          <Ionicons name="close" size={22} color="#fff" />
        </Pressable>
        <Text style={styles.title}>Обрезка</Text>
        <Pressable onPress={applyCrop} disabled={applying} style={styles.applyBtn} hitSlop={8}>
          {applying
            ? <ActivityIndicator size="small" color="#000" />
            : <Text style={styles.applyText}>Готово</Text>}
        </Pressable>
      </View>

      {/* Ratio row */}
      <View style={[styles.ratioRow, { paddingBottom: insets.bottom + 14 }]}>
        {RATIOS.map((r, i) => (
          <Pressable
            key={r.label}
            onPress={() => { setRatioIdx(i); applyRatio(r.ratio); }}
            style={[styles.ratioBtn, ratioIdx === i && styles.ratioBtnActive]}
          >
            <Text style={[styles.ratioText, ratioIdx === i && styles.ratioTextActive]}>{r.label}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

function CornerHandle({ pan, left, top, corner }: {
  pan: ReturnType<typeof PanResponder.create>;
  left: number; top: number;
  corner: "tl" | "tr" | "bl" | "br";
}) {
  const isRight  = corner === "tr" || corner === "br";
  const isBottom = corner === "bl" || corner === "br";
  return (
    <View {...pan.panHandlers} style={{ position: "absolute", left, top, width: HANDLE_HIT, height: HANDLE_HIT }}>
      <View style={{
        position: "absolute",
        top:   isBottom ? HANDLE_HIT - CORNER_W : 0,
        left:  isRight  ? 0 : HANDLE_HIT - CORNER_LEN,
        right: isRight  ? HANDLE_HIT - CORNER_LEN : 0,
        height: CORNER_W, backgroundColor: "#fff",
      }} />
      <View style={{
        position: "absolute",
        top:    isBottom ? HANDLE_HIT - CORNER_LEN : 0,
        bottom: isBottom ? 0 : HANDLE_HIT - CORNER_LEN,
        left:   isRight  ? 0 : HANDLE_HIT - CORNER_W,
        right:  isRight  ? HANDLE_HIT - CORNER_W : 0,
        width:  CORNER_W, backgroundColor: "#fff",
      }} />
    </View>
  );
}

const styles = StyleSheet.create({
  root:      { ...StyleSheet.absoluteFillObject, backgroundColor: "#111", zIndex: 100 },
  dim:       { position: "absolute", backgroundColor: "rgba(0,0,0,0.62)" },
  cropBorder: { position: "absolute", borderWidth: 1, borderColor: "#fff" },
  grid:       { position: "absolute", backgroundColor: "rgba(255,255,255,0.25)" },
  topBar: {
    position: "absolute", top: 0, left: 0, right: 0,
    flexDirection: "row", alignItems: "center",
    paddingHorizontal: 16, gap: 12,
  },
  closeBtn: {
    width: 36, height: 36, borderRadius: 18,
    backgroundColor: "rgba(255,255,255,0.15)",
    alignItems: "center", justifyContent: "center",
  },
  title:    { flex: 1, color: "#fff", fontSize: 16, fontFamily: "Inter_600SemiBold", textAlign: "center" },
  applyBtn: {
    backgroundColor: "#fff", borderRadius: 20,
    paddingHorizontal: 18, paddingVertical: 8,
    minWidth: 74, alignItems: "center",
  },
  applyText: { color: "#000", fontSize: 15, fontFamily: "Inter_700Bold" },
  ratioRow: {
    position: "absolute", bottom: 0, left: 0, right: 0,
    flexDirection: "row", justifyContent: "center", gap: 8,
    paddingTop: 14, backgroundColor: "rgba(0,0,0,0.55)",
  },
  ratioBtn:       { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20, borderWidth: 1.5, borderColor: "rgba(255,255,255,0.35)" },
  ratioBtnActive: { backgroundColor: "#fff", borderColor: "#fff" },
  ratioText:       { color: "rgba(255,255,255,0.85)", fontSize: 13, fontFamily: "Inter_600SemiBold" },
  ratioTextActive: { color: "#000" },
});
