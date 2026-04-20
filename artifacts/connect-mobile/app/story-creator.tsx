import React, { useState, useRef, useCallback, useEffect } from "react";
import {
  View, Text, StyleSheet, Pressable, TextInput, Modal,
  Dimensions, ActivityIndicator, Alert, PanResponder,
  ScrollView, KeyboardAvoidingView, Platform, Animated,
  Keyboard, Easing,
} from "react-native";
import ViewShot from "react-native-view-shot";
import * as VideoThumbnails from "expo-video-thumbnails";
import { Image } from "expo-image";
import { Video, ResizeMode } from "expo-av";
import { Ionicons } from "@expo/vector-icons";
import Svg, { Path } from "react-native-svg";
import * as Haptics from "expo-haptics";
import * as ImagePicker from "expo-image-picker";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { useStoryUpload } from "@/lib/storyUploadContext";
import VideoTrimmer from "@/components/VideoTrimmer";
import ImageCropper from "@/components/ImageCropper";

const { width: SW, height: SH } = Dimensions.get("window");

// ─── Types ────────────────────────────────────────────────────────────────────
type DrawPath = { d: string; color: string; width: number };
type TextItem = { id: string; text: string; x: number; y: number; color: string; fontSize: number };
type StickerItem = { id: string; emoji: string; x: number; y: number; scale: number };
type Tool = "none" | "draw" | "text" | "sticker" | "filter";

const DRAW_COLORS = ["#fff", "#FF3B30", "#FF9500", "#FFCC00", "#34C759", "#007AFF", "#AF52DE", "#FF2D55", "#000"];
const DRAW_WIDTHS = [3, 6, 10];
const STICKERS = ["🔥","❤️","😂","👍","🎉","✨","💫","⭐","🌟","💥","🙏","😍","🥰","😎","🤩",
  "💯","🎶","🌈","🦋","🌸","🍕","🎂","🏆","🐶","🐱","🦊","🐻","🦄","🌺","💎"];
const FILTERS = [
  { name: "Нет",    color: "transparent", opacity: 0 },
  { name: "Закат",  color: "#FF6B35",     opacity: 0.25 },
  { name: "Ночь",   color: "#1A1A4E",     opacity: 0.45 },
  { name: "Розовый",color: "#FF007F",     opacity: 0.2 },
  { name: "Зелёный",color: "#00C853",     opacity: 0.2 },
  { name: "Синий",  color: "#2196F3",     opacity: 0.3 },
  { name: "Плёнка", color: "#8B6914",     opacity: 0.25 },
  { name: "Холод",  color: "#00BCD4",     opacity: 0.22 },
];

// ─── DraggableText ────────────────────────────────────────────────────────────
function DraggableText({ item, onMove, onTap }: {
  item: TextItem;
  onMove: (id: string, x: number, y: number) => void;
  onTap: (id: string) => void;
}) {
  const offsetX = useRef(0);
  const offsetY = useRef(0);
  const startX = useRef(item.x);
  const startY = useRef(item.y);
  const isDrag = useRef(false);

  const pan = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: (_, gs) => Math.abs(gs.dx) > 3 || Math.abs(gs.dy) > 3,
    onPanResponderGrant: () => {
      isDrag.current = false;
      offsetX.current = startX.current;
      offsetY.current = startY.current;
    },
    onPanResponderMove: (_, gs) => {
      isDrag.current = true;
      const nx = offsetX.current + gs.dx;
      const ny = offsetY.current + gs.dy;
      startX.current = nx;
      startY.current = ny;
      onMove(item.id, nx, ny);
    },
    onPanResponderRelease: () => {
      if (!isDrag.current) onTap(item.id);
    },
  })).current;

  return (
    <View {...pan.panHandlers} style={{ position: "absolute", left: item.x, top: item.y }}>
      <View style={{ backgroundColor: "rgba(0,0,0,0.4)", borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6 }}>
        <Text style={{ color: item.color, fontSize: item.fontSize, fontFamily: "Inter_700Bold", textShadowColor: "rgba(0,0,0,0.6)", textShadowRadius: 4 }}>
          {item.text}
        </Text>
      </View>
    </View>
  );
}

// ─── DraggableSticker ─────────────────────────────────────────────────────────
function DraggableSticker({ item, onMove }: {
  item: StickerItem;
  onMove: (id: string, x: number, y: number) => void;
}) {
  const offsetX = useRef(0);
  const offsetY = useRef(0);
  const startX = useRef(item.x);
  const startY = useRef(item.y);

  const pan = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderGrant: () => {
      offsetX.current = startX.current;
      offsetY.current = startY.current;
    },
    onPanResponderMove: (_, gs) => {
      const nx = offsetX.current + gs.dx;
      const ny = offsetY.current + gs.dy;
      startX.current = nx;
      startY.current = ny;
      onMove(item.id, nx, ny);
    },
    onPanResponderRelease: () => {},
  })).current;

  return (
    <View {...pan.panHandlers} style={{ position: "absolute", left: item.x, top: item.y }}>
      <Text style={{ fontSize: 48 * item.scale }}>{item.emoji}</Text>
    </View>
  );
}

// ─── Main Screen ──────────────────────────────────────────────────────────────
export default function StoryCreatorScreen() {
  "use no memo";
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { startUpload } = useStoryUpload();

  // ── Step machine: loading → thumbnailing → trimmer (video only) → editor ───
  const [step, setStep] = useState<"loading" | "thumbnailing" | "trimmer" | "editor">("loading");
  const [mediaUri, setMediaUri] = useState<string | null>(null);
  const [mediaType, setMediaType] = useState<"image" | "video">("image");
  const [videoDuration, setVideoDuration] = useState(0); // seconds
  const [videoThumbs, setVideoThumbs] = useState<(string | null)[]>(Array(10).fill(null));
  const [showTrimmer, setShowTrimmer] = useState(false);
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(0);
  const [activeTool, setActiveTool] = useState<Tool>("none");

  // Draw
  const [drawColor, setDrawColor] = useState("#fff");
  const [drawWidth, setDrawWidth] = useState(6);
  const [drawPaths, setDrawPaths] = useState<DrawPath[]>([]);
  const currentPathRef = useRef<string>("");
  const isDrawingRef = useRef(false);
  const drawColorRef = useRef(drawColor);
  const drawWidthRef = useRef(drawWidth);
  useEffect(() => { drawColorRef.current = drawColor; }, [drawColor]);
  useEffect(() => { drawWidthRef.current = drawWidth; }, [drawWidth]);

  // Text
  const [textItems, setTextItems] = useState<TextItem[]>([]);
  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  const [textDraft, setTextDraft] = useState("");
  const [textColor, setTextColor] = useState("#fff");
  const [textFontSize, setTextFontSize] = useState(22);

  // Stickers
  const [stickerItems, setStickerItems] = useState<StickerItem[]>([]);
  const [stickerPanel, setStickerPanel] = useState(false);

  // Filter
  const [filterIndex, setFilterIndex] = useState(0);
  const [filterPanel, setFilterPanel] = useState(false);

  // Crop
  const [cropOpen, setCropOpen] = useState(false);
  const [imgDims, setImgDims] = useState({ w: 1080, h: 1920 });

  // ViewShot — capture composited image before posting
  const viewShotRef = useRef<ViewShot>(null);
  const previewVideoRef = useRef<Video | null>(null);

  // Caption
  const [caption, setCaption] = useState("");

  // Keyboard-lift animation — bottom bar rises exactly with keyboard
  const keyboardY = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const onShow = Keyboard.addListener(
      Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow",
      (e) => {
        Animated.timing(keyboardY, {
          toValue: -e.endCoordinates.height,
          duration: Platform.OS === "ios" ? e.duration : 180,
          easing: Platform.OS === "ios"
            ? Easing.bezier(0.36, 0.66, 0.04, 1)   // matches iOS spring curve
            : Easing.out(Easing.quad),
          useNativeDriver: true,
        }).start();
      },
    );
    const onHide = Keyboard.addListener(
      Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide",
      (e) => {
        Animated.timing(keyboardY, {
          toValue: 0,
          duration: Platform.OS === "ios" ? e.duration : 160,
          easing: Platform.OS === "ios"
            ? Easing.bezier(0.36, 0.66, 0.04, 1)
            : Easing.in(Easing.quad),
          useNativeDriver: true,
        }).start();
      },
    );
    return () => { onShow.remove(); onHide.remove(); };
  }, [keyboardY]);

  // Caption ref for programmatic focus
  const captionRef = useRef<TextInput>(null);

  // Cancel ref — kills in-flight thumbnail generation when a new pick starts or screen unmounts
  const thumbCancelRef = useRef(false);

  // Open picker on mount; cancel thumbnailing on unmount
  useEffect(() => {
    openPicker();
    return () => { thumbCancelRef.current = true; };
  }, []);

  const openPicker = useCallback(async () => {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== "granted") { Alert.alert("Нет доступа", "Разрешите доступ к галерее"); router.back(); return; }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images", "videos"] as any,
      quality: 0.9,
      allowsEditing: false,
    });
    if (result.canceled || !result.assets[0]) { router.back(); return; }
    const asset = result.assets[0];
    console.log("[StoryCreator] picked asset:", JSON.stringify({
      type: asset.type,
      mimeType: (asset as any).mimeType,
      duration: asset.duration,
      uri: asset.uri?.slice(-30),
    }));
    const isVideo = asset.type === "video" || asset.type === "pairedVideo"
      || ((asset as any).mimeType && (asset as any).mimeType.startsWith("video/"))
      || (asset.duration != null && asset.duration > 0);

    if (isVideo) {
      // expo-image-picker v17 returns duration in milliseconds on iOS
      const rawDur = asset.duration ?? 60000;
      const dur = rawDur > 1000 ? rawDur / 1000 : rawDur; // handle both ms and s
      console.log("[StoryCreator] video dur:", dur, "rawDur:", rawDur);
      setMediaUri(asset.uri);
      setMediaType("video");
      setVideoDuration(dur);
      setTrimStart(0);
      setTrimEnd(Math.min(dur, 60));
      setShowTrimmer(true);

      // ── Generate thumbnails BEFORE mounting VideoTrimmer (no AV player running yet)
      // Cancel any previous in-flight generation first
      thumbCancelRef.current = true;
      setStep("thumbnailing");
      const clampedDur = Math.min(Math.max(dur, 1), 600);
      const stripW = Math.max(SW - 28, Math.round(clampedDur * 24));
      const NUM = Math.max(8, Math.min(20, Math.round(stripW / 40)));
      const initial: (string | null)[] = Array(NUM).fill(null);
      setVideoThumbs(initial);
      const thisUri = asset.uri;

      (async () => {
        // Reset cancel flag for this run
        thumbCancelRef.current = false;

        // ⏳ Wait for any previously-mounted expo-av Video to fully release
        // its native AV session (screen exit animation + native cleanup)
        await new Promise(r => setTimeout(r, 700));
        if (thumbCancelRef.current) return;

        for (let i = 0; i < NUM; i++) {
          if (thumbCancelRef.current) return;
          const timeSec = (clampedDur / NUM) * i + clampedDur / NUM / 2;
          try {
            const result = await VideoThumbnails.getThumbnailAsync(thisUri, {
              time: Math.floor(timeSec * 1000),
              quality: 0.35,
            });
            if (thumbCancelRef.current) return;
            setVideoThumbs(prev => {
              const next = [...prev];
              next[i] = result.uri;
              return next;
            });
          } catch { /* keep null */ }
        }
        if (thumbCancelRef.current) return;
        // Only NOW mount VideoTrimmer (AV player)
        setStep("trimmer");
      })();

    } else {
      setMediaUri(asset.uri);
      setMediaType("image");
      setImgDims({ w: asset.width ?? 1080, h: asset.height ?? 1920 });
      setShowTrimmer(false);
      setStep("editor");
    }
  }, [router]);

  // ─── Draw PanResponder ──────────────────────────────────────────────────────
  const drawPan = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => isDrawingRef.current,
    onMoveShouldSetPanResponder: () => isDrawingRef.current,
    onPanResponderGrant: (evt) => {
      const x = evt.nativeEvent.locationX;
      const y = evt.nativeEvent.locationY;
      currentPathRef.current = `M${x.toFixed(1)},${y.toFixed(1)}`;
    },
    onPanResponderMove: (evt) => {
      const x = evt.nativeEvent.locationX;
      const y = evt.nativeEvent.locationY;
      currentPathRef.current += ` L${x.toFixed(1)},${y.toFixed(1)}`;
      const d = currentPathRef.current;
      setDrawPaths(prev => {
        if (prev.length > 0 && prev[prev.length-1].d.startsWith(d.substring(0, 10))) {
          return [...prev.slice(0,-1), { d, color: drawColorRef.current, width: drawWidthRef.current }];
        }
        return [...prev, { d, color: drawColorRef.current, width: drawWidthRef.current }];
      });
    },
    onPanResponderRelease: () => { currentPathRef.current = ""; },
  })).current;

  // ─── Handlers ──────────────────────────────────────────────────────────────
  const selectTool = (tool: Tool) => {
    Haptics.selectionAsync();
    if (tool === activeTool && tool !== "text" && tool !== "sticker" && tool !== "filter") {
      setActiveTool("none"); isDrawingRef.current = false; return;
    }
    setActiveTool(tool);
    isDrawingRef.current = tool === "draw";
    if (tool === "text") openNewText();
    if (tool === "sticker") { setStickerPanel(true); }
    if (tool === "filter") { setFilterPanel(true); }
  };

  const openNewText = () => {
    setEditingTextId("__new__");
    setTextDraft("");
  };

  const openEditText = (id: string) => {
    const item = textItems.find(t => t.id === id);
    if (!item) return;
    setTextDraft(item.text);
    setTextColor(item.color);
    setTextFontSize(item.fontSize);
    setEditingTextId(id);
  };

  const confirmText = () => {
    const draft = textDraft.trim();
    if (editingTextId === "__new__") {
      if (draft) {
        setTextItems(prev => [...prev, {
          id: Date.now().toString(),
          text: draft,
          x: SW / 2 - 80,
          y: SH * 0.38,
          color: textColor,
          fontSize: textFontSize,
        }]);
      }
    } else if (editingTextId) {
      setTextItems(prev => prev.map(t =>
        t.id === editingTextId ? { ...t, text: draft || t.text, color: textColor, fontSize: textFontSize } : t
      ));
    }
    setEditingTextId(null);
    setTextDraft("");
    setActiveTool("none");
  };

  const deleteText = (id: string) => {
    setTextItems(prev => prev.filter(t => t.id !== id));
    setEditingTextId(null);
    setActiveTool("none");
  };

  const moveText = (id: string, x: number, y: number) => {
    setTextItems(prev => prev.map(t => t.id === id ? { ...t, x, y } : t));
  };

  const placeSticker = (emoji: string) => {
    Haptics.selectionAsync();
    setStickerItems(prev => [...prev, {
      id: Date.now().toString(), emoji,
      x: SW / 2 - 24 + (Math.random() - 0.5) * 80,
      y: SH * 0.3 + (Math.random() - 0.5) * 100,
      scale: 1,
    }]);
    setStickerPanel(false);
    setActiveTool("none");
  };

  const moveSticker = (id: string, x: number, y: number) => {
    setStickerItems(prev => prev.map(s => s.id === id ? { ...s, x, y } : s));
  };

  const handlePost = async () => {
    if (!mediaUri) return;
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);

    const isVideo = mediaType === "video";

    // For images: capture the editor composit (drawings, text, stickers) as a flat JPEG
    // This must happen before navigating away since ViewShot needs the component mounted
    let uploadUri = mediaUri;
    if (!isVideo && viewShotRef.current) {
      try {
        uploadUri = await (viewShotRef.current as any).capture();
      } catch (captureErr) {
        console.warn("ViewShot capture failed, falling back to raw uri:", captureErr);
      }
    }

    const extraParams: Record<string, string | number> = {};
    if (isVideo && trimEnd > trimStart) {
      extraParams.startTime = trimStart;
      extraParams.endTime   = trimEnd;
    }

    // Kick off background upload via global context, then immediately go back to chats
    startUpload({
      uri: uploadUri,
      mimeType: isVideo ? "video/mp4" : "image/jpeg",
      fileName: isVideo ? `story_${Date.now()}.mp4` : `story_${Date.now()}.jpg`,
      type: isVideo ? "story" : undefined,
      extraParams: Object.keys(extraParams).length > 0 ? extraParams : undefined,
      caption,
      mediaType,
    });

    router.back();
  };

  const handleBack = () => {
    if (activeTool !== "none") { setActiveTool("none"); isDrawingRef.current = false; return; }
    router.back();
  };

  const undoLastDraw = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setDrawPaths(prev => prev.slice(0, -1));
  };

  const currentFilter = FILTERS[filterIndex];
  const isEditing = editingTextId !== null;

  // ── Loading step ──────────────────────────────────────────────────────────
  if (step === "loading" || !mediaUri) {
    return (
      <View style={[StyleSheet.absoluteFill, { backgroundColor: "#000", alignItems: "center", justifyContent: "center" }]}>
        <ActivityIndicator size="large" color="#fff" />
      </View>
    );
  }

  // ── Thumbnailing step — generate frames BEFORE mounting AV player ──────────
  if (step === "thumbnailing") {
    const loaded = videoThumbs.filter(Boolean).length;
    return (
      <View style={[StyleSheet.absoluteFill, { backgroundColor: "#000", alignItems: "center", justifyContent: "center", gap: 20 }]}>
        <ActivityIndicator size="large" color="#fff" />
        <Text style={{ color: "rgba(255,255,255,0.7)", fontSize: 15, fontFamily: "Inter_400Regular" }}>
          Подготовка видео… {loaded}/{videoThumbs.length}
        </Text>
        {/* Preview the frames that loaded already */}
        {loaded > 0 && (
          <View style={{ flexDirection: "row", gap: 3, marginTop: 4, flexWrap: "wrap", justifyContent: "center", paddingHorizontal: 24 }}>
            {videoThumbs.map((t, i) => (
              <View key={i} style={{ width: 24, height: 18, borderRadius: 3, backgroundColor: "#222", overflow: "hidden" }}>
                {t && <Image source={{ uri: t }} style={StyleSheet.absoluteFill} contentFit="cover" />}
              </View>
            ))}
          </View>
        )}
      </View>
    );
  }

  // ── Trimmer step (video only) — AV player mounts only here ────────────────
  if (step === "trimmer" && mediaType === "video") {
    return (
      <VideoTrimmer
        uri={mediaUri}
        duration={videoDuration}
        thumbs={videoThumbs}
        onCancel={() => router.back()}
        onConfirm={(start, end) => {
          setTrimStart(start);
          setTrimEnd(end);
          setStep("editor");
        }}
      />
    );
  }

  return (
    <View style={StyleSheet.absoluteFill}>
      {/* ─── ViewShot wrapper: captures media + overlays as flat image ─── */}
      <ViewShot ref={viewShotRef} style={StyleSheet.absoluteFill} options={{ format: "jpg", quality: 0.92 }}>

        {/* ─── Media ─── */}
        {mediaType === "video"
          ? <Video
              ref={previewVideoRef}
              source={{ uri: mediaUri }}
              style={StyleSheet.absoluteFill}
              resizeMode={ResizeMode.CONTAIN}
              shouldPlay
              isLooping={!(trimEnd > trimStart)}
              isMuted={false}
              progressUpdateIntervalMillis={100}
              positionMillis={Math.floor((trimStart || 0) * 1000)}
              onPlaybackStatusUpdate={(status: any) => {
                if (!status?.isLoaded) return;
                if (!(trimEnd > trimStart)) return;
                const posSec = (status.positionMillis ?? 0) / 1000;
                if (posSec >= trimEnd - 0.1 || posSec < trimStart - 0.1) {
                  previewVideoRef.current?.setPositionAsync(Math.floor(trimStart * 1000), {
                    toleranceMillisBefore: 0,
                    toleranceMillisAfter: 0,
                  }).catch(() => {});
                }
              }}
            />
          : <Image source={{ uri: mediaUri }} style={StyleSheet.absoluteFill} contentFit="contain" />
        }

        {/* ─── Filter ─── */}
        {currentFilter.opacity > 0 && (
          <View style={[StyleSheet.absoluteFill, { backgroundColor: currentFilter.color, opacity: currentFilter.opacity }]} pointerEvents="none" />
        )}

        {/* ─── Draw layer ─── */}
        <View style={StyleSheet.absoluteFill} pointerEvents={activeTool === "draw" ? "box-only" : "none"} {...(activeTool === "draw" ? drawPan.panHandlers : {})}>
          <Svg width={SW} height={SH} style={StyleSheet.absoluteFill}>
            {drawPaths.map((p, i) => (
              <Path key={i} d={p.d} stroke={p.color} strokeWidth={p.width} strokeLinecap="round" strokeLinejoin="round" fill="none" />
            ))}
          </Svg>
        </View>

        {/* ─── Text overlays (draggable) ─── */}
        {textItems.map(item => (
          <DraggableText key={item.id} item={item} onMove={moveText} onTap={openEditText} />
        ))}

        {/* ─── Sticker overlays (draggable) ─── */}
        {stickerItems.map(item => (
          <DraggableSticker key={item.id} item={item} onMove={moveSticker} />
        ))}

      </ViewShot>

      {/* ─── Top bar ─── */}
      {!isEditing && !filterPanel && !stickerPanel && (
        <View style={[s.topBar, { paddingTop: insets.top + 8 }]}>
          <Pressable onPress={handleBack} style={s.circleBtn}>
            <Ionicons name="chevron-back" size={22} color="#fff" />
          </Pressable>
          <View style={{ flex: 1 }} />
          {activeTool === "draw" && drawPaths.length > 0 && (
            <Pressable onPress={undoLastDraw} style={[s.circleBtn, { marginRight: 8 }]}>
              <Ionicons name="arrow-undo" size={18} color="#fff" />
            </Pressable>
          )}
        </View>
      )}

      {/* ─── Draw color/width bar ─── */}
      {activeTool === "draw" && !isEditing && (
        <View style={[s.colorBar, { top: insets.top + 60 }]}>
          <View style={s.widthRow}>
            {DRAW_WIDTHS.map(w => (
              <Pressable key={w} onPress={() => { Haptics.selectionAsync(); setDrawWidth(w); }}
                style={[s.widthDot, { width: w * 3.5, height: w * 3.5, borderRadius: w * 1.75, backgroundColor: drawWidth === w ? drawColor : "rgba(255,255,255,0.5)" }]} />
            ))}
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.colorRow}>
            {DRAW_COLORS.map(c => (
              <Pressable key={c} onPress={() => { Haptics.selectionAsync(); setDrawColor(c); }}
                style={[s.colorDot, { backgroundColor: c, borderColor: drawColor === c ? "#fff" : "rgba(255,255,255,0.3)", borderWidth: drawColor === c ? 3 : 1.5 }]} />
            ))}
          </ScrollView>
        </View>
      )}

      {/* ─── Text editor (modal style) ─── */}
      <Modal visible={isEditing} transparent animationType="fade">
        <KeyboardAvoidingView style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.7)" }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
          {/* Color picker */}
          <ScrollView horizontal showsHorizontalScrollIndicator={false}
            style={{ position: "absolute", top: insets.top + 12, left: 0, right: 0 }}
            contentContainerStyle={{ paddingHorizontal: 16, gap: 10, flexDirection: "row", alignItems: "center" }}>
            {DRAW_COLORS.map(c => (
              <Pressable key={c} onPress={() => setTextColor(c)}
                style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: c, borderWidth: textColor === c ? 3 : 1.5, borderColor: textColor === c ? "#fff" : "rgba(255,255,255,0.3)" }} />
            ))}
          </ScrollView>

          {/* Font size */}
          <View style={{ position: "absolute", top: insets.top + 52, right: 16, gap: 8 }}>
            {[16, 22, 30, 40].map(sz => (
              <Pressable key={sz} onPress={() => setTextFontSize(sz)}
                style={{ backgroundColor: textFontSize === sz ? "rgba(255,255,255,0.25)" : "rgba(0,0,0,0.3)", borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4 }}>
                <Text style={{ color: "#fff", fontSize: sz * 0.55, fontFamily: "Inter_700Bold" }}>A</Text>
              </Pressable>
            ))}
          </View>

          {/* Text input area */}
          <View style={{ flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 24 }}>
            <TextInput
              value={textDraft}
              onChangeText={setTextDraft}
              placeholder="Введите текст..."
              placeholderTextColor="rgba(255,255,255,0.4)"
              autoFocus multiline maxLength={150}
              style={{ color: textColor, fontSize: textFontSize, fontFamily: "Inter_700Bold", textAlign: "center", minWidth: "70%", textShadowColor: "rgba(0,0,0,0.5)", textShadowRadius: 4 }}
            />
          </View>

          {/* Actions */}
          <View style={{ flexDirection: "row", justifyContent: "space-between", paddingHorizontal: 24, paddingBottom: insets.bottom + 16, gap: 12 }}>
            {editingTextId && editingTextId !== "__new__" && (
              <Pressable onPress={() => deleteText(editingTextId)} style={[s.textBtn, { backgroundColor: "rgba(255,0,0,0.25)" }]}>
                <Ionicons name="trash-outline" size={20} color="#ff4444" />
              </Pressable>
            )}
            <Pressable onPress={() => { setEditingTextId(null); setTextDraft(""); setActiveTool("none"); }} style={s.textBtn}>
              <Text style={s.textBtnLabel}>Отмена</Text>
            </Pressable>
            <Pressable onPress={confirmText} style={[s.textBtn, { backgroundColor: "rgba(255,255,255,0.2)", flex: 1 }]}>
              <Text style={[s.textBtnLabel, { fontFamily: "Inter_700Bold", textAlign: "center" }]}>
                {editingTextId === "__new__" ? "Добавить" : "Сохранить"}
              </Text>
            </Pressable>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* ─── Sticker panel ─── */}
      <Modal visible={stickerPanel} transparent animationType="slide" onRequestClose={() => { setStickerPanel(false); setActiveTool("none"); }}>
        <Pressable style={{ flex: 1 }} onPress={() => { setStickerPanel(false); setActiveTool("none"); }}>
          <View style={[s.bottomPanel, { paddingBottom: insets.bottom + 16 }]}>
            <Text style={s.panelTitle}>Стикеры</Text>
            <ScrollView>
              <View style={s.stickerGrid}>
                {STICKERS.map((emoji) => (
                  <Pressable key={emoji} onPress={() => placeSticker(emoji)} style={s.stickerCell}>
                    <Text style={{ fontSize: 36 }}>{emoji}</Text>
                  </Pressable>
                ))}
              </View>
            </ScrollView>
          </View>
        </Pressable>
      </Modal>

      {/* ─── Filter panel ─── */}
      <Modal visible={filterPanel} transparent animationType="slide" onRequestClose={() => { setFilterPanel(false); setActiveTool("none"); }}>
        <Pressable style={{ flex: 1 }} onPress={() => { setFilterPanel(false); setActiveTool("none"); }}>
          <View style={[s.bottomPanel, { paddingBottom: insets.bottom + 20, paddingTop: 16 }]}>
            <Text style={s.panelTitle}>Фильтры</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 16, gap: 12 }}>
              {FILTERS.map((f, i) => (
                <Pressable key={f.name} onPress={() => { Haptics.selectionAsync(); setFilterIndex(i); setFilterPanel(false); setActiveTool("none"); }}
                  style={[s.filterCell, filterIndex === i && { borderColor: "#007AFF", borderWidth: 2 }]}>
                  <View style={[s.filterPreview, { backgroundColor: f.color === "transparent" ? "#666" : f.color }]} />
                  <Text style={s.filterLabel}>{f.name}</Text>
                  {filterIndex === i && <Ionicons name="checkmark-circle" size={16} color="#007AFF" style={{ marginTop: 2 }} />}
                </Pressable>
              ))}
            </ScrollView>
          </View>
        </Pressable>
      </Modal>

      {/* ─── Bottom toolbar ─── */}
      {!isEditing && !stickerPanel && !filterPanel && (
        <Animated.View style={[s.bottomBar, { paddingBottom: insets.bottom + 8, transform: [{ translateY: keyboardY }] }]}>

          {/* Caption row */}
          <View style={s.captionRow}>
            <Pressable style={s.captionInput} onPress={() => captionRef.current?.focus()}>
              <TextInput
                ref={captionRef}
                value={caption}
                onChangeText={setCaption}
                placeholder="Добавить подпись..."
                placeholderTextColor="rgba(255,255,255,0.45)"
                style={s.captionText}
                maxLength={200}
                returnKeyType="done"
                onSubmitEditing={() => Keyboard.dismiss()}
                blurOnSubmit
              />
            </Pressable>
          </View>

          {/* Tools row */}
          <View style={s.toolRow}>

            {/* Back */}
            <Pressable onPress={handleBack} hitSlop={6} style={s.toolBtn}>
              <View style={s.toolCircle}>
                <Ionicons name="chevron-back" size={22} color="#fff" />
              </View>
            </Pressable>

            {/* Draw — compass pen */}
            <Pressable onPress={() => selectTool("draw")} hitSlop={6} style={s.toolBtn}>
              <View style={[s.toolCircle, activeTool === "draw" && { borderColor: drawColor }]}>
                <Ionicons name="brush-outline" size={22} color={activeTool === "draw" ? drawColor : "#fff"} />
              </View>
            </Pressable>

            {/* Text */}
            <Pressable onPress={() => selectTool("text")} hitSlop={6} style={s.toolBtn}>
              <View style={[s.toolCircle, activeTool === "text" && s.toolCircleActive]}>
                <Ionicons name="text-outline" size={20} color="#fff" />
                <View style={s.plusBadge}><Text style={s.plusText}>+</Text></View>
              </View>
            </Pressable>

            {/* Sticker */}
            <Pressable onPress={() => selectTool("sticker")} hitSlop={6} style={s.toolBtn}>
              <View style={[s.toolCircle, activeTool === "sticker" && s.toolCircleActive]}>
                <Ionicons name="happy-outline" size={22} color="#fff" />
                <View style={s.plusBadge}><Text style={s.plusText}>+</Text></View>
              </View>
            </Pressable>

            {/* Crop */}
            <Pressable
              onPress={() => { if (mediaType === "image") { Haptics.selectionAsync(); setCropOpen(true); } }}
              hitSlop={6} style={s.toolBtn}
            >
              <View style={[s.toolCircle, mediaType !== "image" && { opacity: 0.35 }]}>
                <Ionicons name="crop-outline" size={22} color="#fff" />
              </View>
            </Pressable>

            {/* ДАЛЕЕ */}
            <Pressable onPress={handlePost} style={s.dalyeBtn}>
              <>
                <Text style={s.dalyeText}>ДАЛЕЕ</Text>
                <Ionicons name="chevron-forward" size={16} color="#fff" style={{ marginLeft: 1 }} />
              </>
            </Pressable>

          </View>
        </Animated.View>
      )}
      {/* ─── Crop overlay ─── */}
      {cropOpen && mediaType === "image" && mediaUri && (
        <ImageCropper
          uri={mediaUri}
          imgWidth={imgDims.w}
          imgHeight={imgDims.h}
          onConfirm={(croppedUri) => {
            setMediaUri(croppedUri);
            setCropOpen(false);
          }}
          onCancel={() => setCropOpen(false)}
        />
      )}

    </View>
  );
}

const s = StyleSheet.create({
  topBar: { position: "absolute", top: 0, left: 0, right: 0, flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingBottom: 18, zIndex: 20, backgroundColor: "rgba(0,0,0,0.22)" },
  circleBtn: { width: 36, height: 36, borderRadius: 18, borderWidth: 2, borderColor: "rgba(255,255,255,0.8)", backgroundColor: "rgba(0,0,0,0.38)", alignItems: "center", justifyContent: "center" },
  colorBar: { position: "absolute", left: 0, right: 0, zIndex: 20, paddingHorizontal: 16, gap: 8 },
  widthRow: { flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 4 },
  widthDot: {},
  colorRow: { flexDirection: "row", gap: 10, paddingVertical: 4 },
  colorDot: { width: 30, height: 30, borderRadius: 15 },

  // ─── Bottom bar ───────────────────────────────────────────────────────────
  bottomBar: { position: "absolute", bottom: 0, left: 0, right: 0, zIndex: 20, paddingHorizontal: 14, gap: 10, paddingTop: 24, backgroundColor: "rgba(0,0,0,0.28)" },

  // Caption row
  captionRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  captionInput: {
    flex: 1,
    backgroundColor: "rgba(30,30,35,0.82)",
    borderRadius: 24,
    paddingHorizontal: 18, paddingVertical: 11,
  },
  captionText: { color: "#fff", fontSize: 15, fontFamily: "Inter_400Regular" },
  timerCircle: {
    width: 42, height: 42, borderRadius: 21,
    borderWidth: 1.5, borderColor: "rgba(255,255,255,0.75)",
    borderStyle: "dashed",
    alignItems: "center", justifyContent: "center",
  },
  timerText: { color: "#fff", fontSize: 13, fontFamily: "Inter_700Bold" },
  recordCircle: {
    width: 42, height: 42, borderRadius: 21,
    borderWidth: 2, borderColor: "rgba(255,255,255,0.75)",
  },

  // Tools row
  toolRow: { flexDirection: "row", alignItems: "center", gap: 0 },
  toolBtn: { flex: 1, alignItems: "center", justifyContent: "center", paddingVertical: 4 },
  toolCircle: {
    width: 48, height: 48, borderRadius: 24,
    borderWidth: 1.5, borderColor: "rgba(255,255,255,0.8)",
    backgroundColor: "rgba(0,0,0,0.38)",
    alignItems: "center", justifyContent: "center",
  },
  toolCircleActive: { backgroundColor: "rgba(255,255,255,0.18)" },

  // "+" badge on text/sticker icons
  plusBadge: {
    position: "absolute", bottom: 6, right: 6,
    width: 13, height: 13, borderRadius: 6.5,
    backgroundColor: "#fff",
    alignItems: "center", justifyContent: "center",
  },
  plusText: { color: "#000", fontSize: 9, fontFamily: "Inter_700Bold", lineHeight: 13 },

  // ДАЛЕЕ button
  dalyeBtn: {
    flex: 2.2,
    backgroundColor: "#007AFF",
    borderRadius: 26, paddingVertical: 13,
    flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 2,
  },
  dalyeText: { color: "#fff", fontSize: 15, fontFamily: "Inter_700Bold", letterSpacing: 0.5 },

  // Text editing modal
  textBtn: { paddingHorizontal: 16, paddingVertical: 12, borderRadius: 14 },
  textBtnLabel: { color: "#fff", fontSize: 16, fontFamily: "Inter_400Regular" },

  // Panels
  bottomPanel: { position: "absolute", bottom: 0, left: 0, right: 0, backgroundColor: "rgba(20,20,30,0.97)", borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingTop: 16, maxHeight: SH * 0.5 },
  panelTitle: { color: "#fff", fontFamily: "Inter_700Bold", fontSize: 16, textAlign: "center", marginBottom: 12 },
  stickerGrid: { flexDirection: "row", flexWrap: "wrap", paddingHorizontal: 12, gap: 4 },
  stickerCell: { width: (SW - 32) / 6, height: (SW - 32) / 6, alignItems: "center", justifyContent: "center" },
  filterCell: { alignItems: "center", gap: 6, borderRadius: 12, padding: 8, borderWidth: 1.5, borderColor: "transparent", minWidth: 72 },
  filterPreview: { width: 52, height: 52, borderRadius: 10, opacity: 0.8 },
  filterLabel: { color: "#fff", fontSize: 11, fontFamily: "Inter_500Medium" },
});
