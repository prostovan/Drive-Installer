import React, { useState, useCallback } from "react";
import {
  View, Text, StyleSheet, ScrollView, Pressable, Switch,
  Modal, Alert, FlatList, Dimensions, useColorScheme,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Feather } from "@expo/vector-icons";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { useRouter } from "expo-router";
import * as Haptics from "expo-haptics";
import * as ImagePicker from "expo-image-picker";
import Colors from "@/constants/colors";
import { useChatWallpaper, WALLPAPERS, type Wallpaper } from "@/lib/chatWallpaperContext";
import { useChatBubble, BUBBLE_THEMES, type BubbleStyle } from "@/lib/chatBubbleContext";
import { useFontSize } from "@/lib/fontSizeContext";
import { PatternBackground } from "@/components/PatternBackground";
import type { PatternKey } from "@/components/PatternBackground";

const { width: SW } = Dimensions.get("window");
const ITEM_SIZE = (SW - 16 * 2 - 8 * 2) / 3;

// ─── Categories ───────────────────────────────────────────────────────────────
const CATEGORIES = ["Все", ...Array.from(new Set(WALLPAPERS.map(w => w.category)))];

// ─── Preset themes ────────────────────────────────────────────────────────────
type AppTheme = {
  id: string; bgColors: string[]; mineColor: string; theirColor: string;
  emoji: string; wallpaperId: string; bubbleId: string;
};

const APP_THEMES: AppTheme[] = [
  { id: "tg_classic", bgColors: ["#6B72E0","#A855F7"], mineColor: "#2AABEE", theirColor: "#fff", emoji: "🏠", wallpaperId: "w_purple1",  bubbleId: "standard" },
  { id: "tg_nature",  bgColors: ["#134E5E","#71B280"], mineColor: "#27AE60", theirColor: "#fff", emoji: "🐥", wallpaperId: "w_nature1",  bubbleId: "forest"   },
  { id: "tg_winter",  bgColors: ["#8EC5FC","#E0C3FC"], mineColor: "#1ABC9C", theirColor: "#fff", emoji: "⛄", wallpaperId: "w_nature8",  bubbleId: "teal"     },
  { id: "tg_night",   bgColors: ["#0F0C29","#302B63"], mineColor: "#8E44AD", theirColor: "#2C3E50", emoji: "💎", wallpaperId: "w_night1", bubbleId: "violet"  },
  { id: "tg_sunset",  bgColors: ["#FF6B6B","#FFD93D"], mineColor: "#E74C3C", theirColor: "#fff", emoji: "🌅", wallpaperId: "w_sunset1", bubbleId: "sunset"   },
  { id: "tg_ocean",   bgColors: ["#2193B0","#6DD5FA"], mineColor: "#0066CC", theirColor: "#fff", emoji: "🌊", wallpaperId: "w_ocean1",  bubbleId: "ocean"    },
];

// ─── WallpaperBg: renders gradient / image / pattern / gallery photo ──────────
function WallpaperBg({ wallpaper, style, children, previewW, previewH }: {
  wallpaper: Wallpaper; style?: any; children?: React.ReactNode;
  previewW?: number; previewH?: number;
}) {
  if (wallpaper.customUri) {
    return (
      <View style={[{ overflow: "hidden" }, style]}>
        <Image source={{ uri: wallpaper.customUri }} style={StyleSheet.absoluteFillObject} contentFit="cover" />
        {children}
      </View>
    );
  }
  if (wallpaper.image) {
    return (
      <View style={[{ overflow: "hidden" }, style]}>
        <Image source={wallpaper.image} style={StyleSheet.absoluteFillObject} contentFit="cover" cachePolicy="memory-disk" />
        {children}
      </View>
    );
  }
  if (wallpaper.patternKey) {
    return (
      <View style={[{ overflow: "hidden" }, style, { backgroundColor: wallpaper.patternBg ?? "#111" }]}>
        <PatternBackground
          patternKey={wallpaper.patternKey as PatternKey}
          width={previewW ?? SW}
          height={previewH ?? 300}
          style={StyleSheet.absoluteFillObject}
        />
        {children}
      </View>
    );
  }
  return (
    <LinearGradient
      colors={wallpaper.colors.length >= 2 ? (wallpaper.colors as any) : [wallpaper.colors[0], wallpaper.colors[0]]}
      start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
      style={[{ overflow: "hidden" }, style]}
    >
      {children}
    </LinearGradient>
  );
}

// ─── Mini chat preview ────────────────────────────────────────────────────────
function ChatPreview({ wallpaper, mineColor, theirColor, bubbleStyle: bs }: {
  wallpaper: Wallpaper; mineColor: string; theirColor: string; bubbleStyle: BubbleStyle;
}) {
  const r = bs === "sharp" ? 4 : bs === "pill" ? 18 : 12;
  const isDarkBg = wallpaper.patternKey != null ||
    wallpaper.colors[0]?.startsWith("#0") || wallpaper.colors[0]?.startsWith("#1");
  const timeColor = isDarkBg ? "rgba(255,255,255,0.5)" : "rgba(0,0,0,0.35)";
  return (
    <WallpaperBg wallpaper={wallpaper} style={s.chatPreview} previewW={SW} previewH={180}>
      <View style={{ alignSelf: "flex-start", maxWidth: "75%", marginBottom: 6 }}>
        <View style={{ backgroundColor: theirColor, borderRadius: r, paddingHorizontal: 12, paddingVertical: 7, flexDirection: "row", alignItems: "flex-end", gap: 6 }}>
          <Text style={{ fontSize: 14, color: "#000", fontFamily: "Inter_400Regular" }}>Привет! Как дела? 👋</Text>
          <Text style={{ fontSize: 10, color: timeColor }}>21:20</Text>
        </View>
      </View>
      <View style={{ alignSelf: "flex-start", maxWidth: "75%", marginBottom: 6 }}>
        <View style={{ backgroundColor: theirColor, borderRadius: r, paddingHorizontal: 12, paddingVertical: 7, flexDirection: "row", alignItems: "flex-end", gap: 6 }}>
          <Text style={{ fontSize: 14, color: "#000", fontFamily: "Inter_400Regular" }}>Знаешь, который час?</Text>
          <Text style={{ fontSize: 10, color: timeColor }}>21:20</Text>
        </View>
      </View>
      <View style={{ alignSelf: "flex-end", maxWidth: "75%" }}>
        <View style={{ backgroundColor: mineColor, borderRadius: r, paddingHorizontal: 12, paddingVertical: 7, flexDirection: "row", alignItems: "flex-end", gap: 6 }}>
          <Text style={{ fontSize: 14, color: "#fff", fontFamily: "Inter_400Regular" }}>В Токио утро 😎</Text>
          <Text style={{ fontSize: 10, color: "rgba(255,255,255,0.65)" }}>21:20 ✓✓</Text>
        </View>
      </View>
    </WallpaperBg>
  );
}

// ─── Theme thumbnail card ──────────────────────────────────────────────────────
function ThemeCard({ theme, selected, onPress }: { theme: AppTheme; selected: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={[s.themeCard, selected && s.themeCardSel]}>
      <LinearGradient colors={theme.bgColors as any} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFillObject} />
      <View style={[s.themeBubL, { backgroundColor: theme.theirColor }]} />
      <View style={[s.themeBubR, { backgroundColor: theme.mineColor }]} />
      <Text style={s.themeEmoji}>{theme.emoji}</Text>
      {selected && <View style={s.themeCheck}><Feather name="check" size={10} color="#fff" /></View>}
    </Pressable>
  );
}

// ─── Settings row ─────────────────────────────────────────────────────────────
function Row({ label, value, onPress, toggle, isOn, onToggle, last = false, disabled = false, colors }: {
  label: string; value?: string; onPress?: () => void;
  toggle?: boolean; isOn?: boolean; onToggle?: (v: boolean) => void;
  last?: boolean; disabled?: boolean; colors: any;
}) {
  const content = (
    <View style={[s.row, { borderBottomWidth: last ? 0 : StyleSheet.hairlineWidth, borderBottomColor: colors.separator }]}>
      <Text style={[s.rowLabel, { color: disabled ? colors.textSecondary : colors.text }]}>{label}</Text>
      {toggle ? (
        <Switch value={isOn} onValueChange={v => { Haptics.selectionAsync(); onToggle?.(v); }}
          trackColor={{ false: colors.separator, true: "#34C759" }} thumbColor="#fff" disabled={disabled} />
      ) : (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          {value ? <Text style={[s.rowVal, { color: colors.textSecondary }]}>{value}</Text> : null}
          <Feather name="chevron-right" size={16} color={colors.separator} />
        </View>
      )}
    </View>
  );
  if (toggle) return <View>{content}</View>;
  return <Pressable onPress={onPress} style={({ pressed }) => pressed && { backgroundColor: colors.inputBg }}>{content}</Pressable>;
}

// ─── Wallpaper grid item ──────────────────────────────────────────────────────
function WallpaperItem({ item, selected, onPress }: { item: Wallpaper; selected: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={[s.wpItem, { width: ITEM_SIZE, height: ITEM_SIZE * 1.35 }]}>
      {/* Background layer */}
      {item.customUri ? (
        <Image source={{ uri: item.customUri }} style={StyleSheet.absoluteFillObject} contentFit="cover" />
      ) : item.image ? (
        <Image source={item.image} style={StyleSheet.absoluteFillObject} contentFit="cover" cachePolicy="memory-disk" />
      ) : item.patternKey ? (
        <PatternBackground
          patternKey={item.patternKey as PatternKey}
          width={ITEM_SIZE}
          height={ITEM_SIZE * 1.35}
          style={StyleSheet.absoluteFillObject}
        />
      ) : (
        <LinearGradient
          colors={item.colors.length >= 2 ? (item.colors as any) : [item.colors[0], item.colors[0]]}
          start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
          style={StyleSheet.absoluteFillObject}
        />
      )}

      {/* Label with shadow for readability */}
      <View style={s.wpLabelWrap}>
        <Text style={s.wpLabel} numberOfLines={1}>{item.label}</Text>
      </View>

      {/* Selected checkmark */}
      {selected && (
        <View style={s.wpCheck}>
          <Feather name="check" size={16} color="#fff" />
        </View>
      )}
    </Pressable>
  );
}

// ─── Wallpaper preview (fullscreen) ──────────────────────────────────────────
function WallpaperPreview({ wallpaper, mineColor, theirColor, insets, onBack, onApply }: {
  wallpaper: Wallpaper; mineColor: string; theirColor: string; insets: any;
  onBack: () => void; onApply: () => void;
}) {
  return (
    <WallpaperBg wallpaper={wallpaper} style={{ flex: 1 }} previewW={SW} previewH={800}>
      {/* Header bar */}
      <View style={[s.previewHeader, { paddingTop: insets.top + 8 }]}>
        <Pressable onPress={onBack} style={s.previewBack} hitSlop={12}>
          <Feather name="arrow-left" size={22} color="#fff" />
        </Pressable>
        <Text style={s.previewTitle}>Предпросмотр</Text>
        <Pressable onPress={onApply} style={s.applyBtn}>
          <Text style={s.applyBtnText}>Применить</Text>
        </Pressable>
      </View>
      {/* Sample messages */}
      <View style={{ flex: 1, justifyContent: "flex-end", padding: 16, gap: 8, paddingBottom: insets.bottom + 24 }}>
        <View style={{ alignSelf: "flex-start", backgroundColor: theirColor, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 10 }}>
          <Text style={{ color: "#000", fontFamily: "Inter_400Regular", fontSize: 15 }}>Привет! Как дела? 👋</Text>
        </View>
        <View style={{ alignSelf: "flex-end", backgroundColor: mineColor, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 10 }}>
          <Text style={{ color: "#fff", fontFamily: "Inter_400Regular", fontSize: 15 }}>Отлично! Смотри какой фон 😎</Text>
        </View>
        <View style={{ alignSelf: "flex-start", backgroundColor: theirColor, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 10 }}>
          <Text style={{ color: "#000", fontFamily: "Inter_400Regular", fontSize: 15 }}>Красиво! 🔥</Text>
        </View>
      </View>
    </WallpaperBg>
  );
}

// ─── Corner radius options ────────────────────────────────────────────────────
const CORNER_OPTIONS: { label: string; value: BubbleStyle; preview: number }[] = [
  { label: "Острые", value: "sharp", preview: 4 },
  { label: "Скруглённые", value: "rounded", preview: 14 },
  { label: "Pill", value: "pill", preview: 20 },
];

const FONT_OPTIONS = [
  { label: "Маленький", value: "small" as const },
  { label: "Средний (системный)", value: "medium" as const },
  { label: "Большой", value: "large" as const },
];

// ─── Main Screen ──────────────────────────────────────────────────────────────
export default function AppearanceScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const scheme = useColorScheme();
  const isDark = scheme === "dark";
  const colors = isDark ? Colors.dark : Colors.light;

  const { wallpaper, setWallpaper, setCustomWallpaper } = useChatWallpaper();
  const { bubbleTheme, setBubbleTheme, bubbleStyle, setBubbleStyle } = useChatBubble();
  const { fontSize, setFontSize } = useFontSize();

  const [personalColors, setPersonalColors] = useState(false);
  const [nightMode, setNightMode]           = useState(false);
  const [animations, setAnimations]         = useState(true);

  const [wallpaperModal, setWallpaperModal] = useState(false);
  const [themesModal, setThemesModal]       = useState(false);
  const [cornersModal, setCornersModal]     = useState(false);
  const [fontModal, setFontModal]           = useState(false);

  const [wpCategory, setWpCategory]         = useState("Паттерны");
  const [pending, setPending]               = useState<Wallpaper | null>(null);
  const [previewMode, setPreviewMode]       = useState(false);

  const activeThemeId = APP_THEMES.find(t =>
    t.wallpaperId === wallpaper.id && t.bubbleId === bubbleTheme.id
  )?.id ?? null;

  const applyTheme = useCallback((theme: AppTheme) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const w = WALLPAPERS.find(w => w.id === theme.wallpaperId);
    if (w) setWallpaper(w);
    const b = BUBBLE_THEMES.find(b => b.id === theme.bubbleId);
    if (b) setBubbleTheme(b);
  }, [setWallpaper, setBubbleTheme]);

  const openGallery = useCallback(async () => {
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) { Alert.alert("Нет доступа", "Разрешите доступ к галерее в настройках."); return; }
      const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.9 });
      if (!result.canceled && result.assets[0]) {
        const uri = result.assets[0].uri;
        setPending({ id: "w_custom", label: "Из галереи", colors: ["#1a1a1a","#2d2d2d"], category: "Мои", customUri: uri });
        setPreviewMode(true);
      }
    } catch { Alert.alert("Ошибка", "Не удалось открыть галерею"); }
  }, []);

  const applyPending = useCallback(() => {
    if (!pending) return;
    if (pending.customUri) setCustomWallpaper(pending.customUri);
    else setWallpaper(pending);
    setPending(null); setPreviewMode(false); setWallpaperModal(false);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  }, [pending, setWallpaper, setCustomWallpaper]);

  const filtered = wpCategory === "Все" ? WALLPAPERS : WALLPAPERS.filter(w => w.category === wpCategory);
  const fontLabel = { small: "Маленький", medium: "Системный", large: "Большой" }[fontSize];
  const cornerLabel = CORNER_OPTIONS.find(o => o.value === bubbleStyle)?.label ?? "Скруглённые";
  const theirColor = isDark ? "#2C2C2E" : "#fff";

  return (
    <View style={[s.root, { backgroundColor: colors.background }]}>
      {/* Header */}
      <View style={[s.header, { paddingTop: insets.top + 8, backgroundColor: colors.surface, borderBottomColor: colors.separator }]}>
        <Pressable onPress={() => router.back()} style={s.backBtn} hitSlop={12}>
          <Feather name="chevron-left" size={28} color={colors.primary} />
        </Pressable>
        <Text style={[s.headerTitle, { color: colors.text }]}>Оформление</Text>
        <View style={{ width: 44 }} />
      </View>

      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: insets.bottom + 40 }}>

        {/* Chat preview */}
        <ChatPreview wallpaper={wallpaper} mineColor={bubbleTheme.mine} theirColor={theirColor} bubbleStyle={bubbleStyle} />

        {/* Theme strips */}
        <View style={{ paddingVertical: 14 }}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 16, gap: 10 }}>
            {APP_THEMES.map(t => (
              <ThemeCard key={t.id} theme={t} selected={activeThemeId === t.id} onPress={() => applyTheme(t)} />
            ))}
          </ScrollView>
        </View>

        {/* Section 1 */}
        <View style={[s.card, { backgroundColor: colors.surface }]}>
          <Row colors={colors} label="Темы для чатов" onPress={() => setThemesModal(true)} />
          <Row colors={colors} label="Обои для чатов" onPress={() => { setPreviewMode(false); setPending(null); setWpCategory("Паттерны"); setWallpaperModal(true); }} />
          <Row colors={colors} label="Персональные цвета" last toggle isOn={personalColors}
            onToggle={v => { setPersonalColors(v); if (v) setBubbleTheme(BUBBLE_THEMES[0]); }} />
        </View>

        {/* Section 2 */}
        <View style={[s.card, { backgroundColor: colors.surface, marginTop: 28 }]}>
          <Row colors={colors} label="Ночной режим" toggle isOn={nightMode} onToggle={setNightMode} disabled />
          <Row colors={colors} label="Ночная тема" value="Системная" last onPress={() => Alert.alert("Ночная тема", "Тема переключается автоматически согласно системным настройкам.")} />
        </View>

        {/* Section 3 */}
        <View style={[s.card, { backgroundColor: colors.surface, marginTop: 28 }]}>
          <Row colors={colors} label="Размер текста" value={fontLabel} onPress={() => setFontModal(true)} />
          <Row colors={colors} label="Углы блоков с сообщениями" value={cornerLabel} onPress={() => setCornersModal(true)} />
          <Row colors={colors} label="Анимации" toggle isOn={animations} onToggle={setAnimations} />
          <Row colors={colors} label="Стикеры и эмодзи" last onPress={() => Alert.alert("Стикеры и эмодзи", "Скоро появится!")} />
        </View>

      </ScrollView>

      {/* ════════════════ WALLPAPER MODAL ════════════════ */}
      <Modal visible={wallpaperModal} animationType="slide" presentationStyle="fullScreen" onRequestClose={() => setWallpaperModal(false)}>
        <View style={{ flex: 1, backgroundColor: "#17212B" }}>
          {previewMode && pending ? (
            <WallpaperPreview
              wallpaper={pending}
              mineColor={bubbleTheme.mine}
              theirColor={theirColor}
              insets={insets}
              onBack={() => { setPreviewMode(false); setPending(null); }}
              onApply={applyPending}
            />
          ) : (
            <>
              {/* Picker header */}
              <View style={[s.wpHeader, { paddingTop: insets.top + 10 }]}>
                <Pressable onPress={() => setWallpaperModal(false)} hitSlop={12} style={s.wpBack}>
                  <Feather name="chevron-left" size={24} color="#2AABEE" />
                </Pressable>
                <Text style={s.wpTitle}>Обои для чатов</Text>
                <View style={{ width: 60 }} />
              </View>

              {/* Gallery button */}
              <Pressable style={s.galleryBtn} onPress={openGallery}>
                <View style={s.galleryIcon}>
                  <Feather name="image" size={20} color="#fff" />
                </View>
                <Text style={s.galleryLabel}>Выбрать из галереи</Text>
                <Feather name="chevron-right" size={18} color="rgba(255,255,255,0.4)" />
              </Pressable>

              {/* Category chips */}
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={s.chipsRow}
                contentContainerStyle={{ paddingHorizontal: 14, gap: 8, alignItems: "center" }}
              >
                {CATEGORIES.map(cat => {
                  const active = wpCategory === cat;
                  return (
                    <Pressable
                      key={cat}
                      style={[s.chip, active ? s.chipActive : s.chipInactive]}
                      onPress={() => { Haptics.selectionAsync(); setWpCategory(cat); }}
                    >
                      <Text style={[s.chipText, { color: active ? "#fff" : "rgba(255,255,255,0.7)" }]}>{cat}</Text>
                    </Pressable>
                  );
                })}
              </ScrollView>

              {/* Grid */}
              <FlatList
                data={filtered}
                keyExtractor={item => item.id}
                numColumns={3}
                contentContainerStyle={{ padding: 16, gap: 8 }}
                columnWrapperStyle={{ gap: 8 }}
                initialNumToRender={12}
                renderItem={({ item }) => (
                  <WallpaperItem
                    item={item}
                    selected={wallpaper.id === item.id}
                    onPress={() => {
                      Haptics.selectionAsync();
                      setPending(item);
                      setPreviewMode(true);
                    }}
                  />
                )}
              />
            </>
          )}
        </View>
      </Modal>

      {/* ════════════════ THEMES MODAL ════════════════ */}
      <Modal visible={themesModal} animationType="slide" presentationStyle="formSheet" onRequestClose={() => setThemesModal(false)}>
        <View style={[s.root, { backgroundColor: colors.background }]}>
          <View style={[s.wpHeader, { paddingTop: 16, backgroundColor: colors.surface, borderBottomColor: colors.separator, borderBottomWidth: StyleSheet.hairlineWidth }]}>
            <Pressable onPress={() => setThemesModal(false)} hitSlop={12}>
              <Text style={{ color: colors.primary, fontSize: 16, fontFamily: "Inter_500Medium" }}>Закрыть</Text>
            </Pressable>
            <Text style={[s.headerTitle, { color: colors.text }]}>Темы</Text>
            <View style={{ width: 60 }} />
          </View>
          <FlatList
            data={APP_THEMES}
            keyExtractor={t => t.id}
            numColumns={2}
            contentContainerStyle={{ padding: 16, gap: 12 }}
            columnWrapperStyle={{ gap: 12 }}
            renderItem={({ item }) => (
              <Pressable
                onPress={() => { applyTheme(item); setThemesModal(false); }}
                style={{ flex: 1, height: 120, borderRadius: 16, overflow: "hidden", borderWidth: activeThemeId === item.id ? 2 : 0, borderColor: "#2AABEE" }}
              >
                <LinearGradient colors={item.bgColors as any} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFillObject} />
                <View style={{ flex: 1, justifyContent: "center", alignItems: "center", gap: 6 }}>
                  <Text style={{ fontSize: 36 }}>{item.emoji}</Text>
                </View>
                {activeThemeId === item.id && (
                  <View style={{ position: "absolute", top: 8, right: 8, backgroundColor: "#2AABEE", borderRadius: 12, width: 22, height: 22, justifyContent: "center", alignItems: "center" }}>
                    <Feather name="check" size={13} color="#fff" />
                  </View>
                )}
              </Pressable>
            )}
          />
        </View>
      </Modal>

      {/* ════════════════ CORNERS MODAL ════════════════ */}
      <Modal visible={cornersModal} animationType="slide" presentationStyle="formSheet" onRequestClose={() => setCornersModal(false)}>
        <View style={[s.root, { backgroundColor: colors.background }]}>
          <View style={[s.wpHeader, { paddingTop: 16, backgroundColor: colors.surface, borderBottomColor: colors.separator, borderBottomWidth: StyleSheet.hairlineWidth }]}>
            <Pressable onPress={() => setCornersModal(false)} hitSlop={12}>
              <Text style={{ color: colors.primary, fontSize: 16, fontFamily: "Inter_500Medium" }}>Готово</Text>
            </Pressable>
            <Text style={[s.headerTitle, { color: colors.text }]}>Углы блоков</Text>
            <View style={{ width: 60 }} />
          </View>
          <View style={{ padding: 24, gap: 16 }}>
            {CORNER_OPTIONS.map(opt => (
              <Pressable
                key={opt.value}
                onPress={() => { Haptics.selectionAsync(); setBubbleStyle(opt.value); }}
                style={[s.cornerOpt, { backgroundColor: colors.surface, borderColor: bubbleStyle === opt.value ? colors.primary : "transparent", borderWidth: 2 }]}
              >
                <View style={{ backgroundColor: colors.primary, borderRadius: opt.preview, paddingHorizontal: 16, paddingVertical: 10 }}>
                  <Text style={{ color: "#fff", fontFamily: "Inter_500Medium" }}>Привет!</Text>
                </View>
                <Text style={{ color: colors.text, fontFamily: "Inter_500Medium" }}>{opt.label}</Text>
                {bubbleStyle === opt.value && <Feather name="check-circle" size={20} color={colors.primary} />}
              </Pressable>
            ))}
          </View>
        </View>
      </Modal>

      {/* ════════════════ FONT SIZE MODAL ════════════════ */}
      <Modal visible={fontModal} animationType="slide" presentationStyle="formSheet" onRequestClose={() => setFontModal(false)}>
        <View style={[s.root, { backgroundColor: colors.background }]}>
          <View style={[s.wpHeader, { paddingTop: 16, backgroundColor: colors.surface, borderBottomColor: colors.separator, borderBottomWidth: StyleSheet.hairlineWidth }]}>
            <Pressable onPress={() => setFontModal(false)} hitSlop={12}>
              <Text style={{ color: colors.primary, fontSize: 16, fontFamily: "Inter_500Medium" }}>Готово</Text>
            </Pressable>
            <Text style={[s.headerTitle, { color: colors.text }]}>Размер текста</Text>
            <View style={{ width: 60 }} />
          </View>
          <View style={{ padding: 24, gap: 12 }}>
            {FONT_OPTIONS.map(opt => (
              <Pressable
                key={opt.value}
                onPress={() => { Haptics.selectionAsync(); setFontSize(opt.value); }}
                style={[s.cornerOpt, { backgroundColor: colors.surface, borderColor: fontSize === opt.value ? colors.primary : "transparent", borderWidth: 2 }]}
              >
                <Text style={{ color: colors.text, fontFamily: "Inter_400Regular", fontSize: opt.value === "small" ? 13 : opt.value === "large" ? 18 : 15 }}>
                  Аа — {opt.label}
                </Text>
                {fontSize === opt.value && <Feather name="check-circle" size={20} color={colors.primary} />}
              </Pressable>
            ))}
          </View>
        </View>
      </Modal>
    </View>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────
const s = StyleSheet.create({
  root: { flex: 1 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 12, paddingBottom: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  backBtn: { width: 44, alignItems: "flex-start" },
  headerTitle: { fontSize: 17, fontFamily: "Inter_600SemiBold" },
  card: { marginHorizontal: 16, borderRadius: 14, overflow: "hidden" },

  // Chat preview
  chatPreview: { margin: 16, borderRadius: 16, padding: 16, minHeight: 160, justifyContent: "flex-end", gap: 4 },

  // Theme cards
  themeCard: { width: 72, height: 80, borderRadius: 14, overflow: "hidden", justifyContent: "flex-end", padding: 6 },
  themeCardSel: { borderWidth: 2.5, borderColor: "#2AABEE" },
  themeBubL: { height: 10, borderRadius: 5, marginBottom: 3, width: "60%" },
  themeBubR: { height: 10, borderRadius: 5, width: "50%", alignSelf: "flex-end" },
  themeEmoji: { position: "absolute", top: 6, left: 6, fontSize: 18 },
  themeCheck: { position: "absolute", top: 5, right: 5, width: 16, height: 16, borderRadius: 8, backgroundColor: "#2AABEE", justifyContent: "center", alignItems: "center" },

  // Settings rows
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingVertical: 14 },
  rowLabel: { fontSize: 16, fontFamily: "Inter_400Regular", flex: 1 },
  rowVal: { fontSize: 15, fontFamily: "Inter_400Regular" },

  // Wallpaper picker
  wpHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingBottom: 12 },
  wpBack: { width: 44, alignItems: "flex-start" },
  wpTitle: { fontSize: 17, fontFamily: "Inter_600SemiBold", color: "#fff" },

  galleryBtn: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 14, backgroundColor: "rgba(255,255,255,0.06)", marginHorizontal: 16, borderRadius: 12, marginBottom: 4 },
  galleryIcon: { width: 40, height: 40, borderRadius: 10, backgroundColor: "#2AABEE", justifyContent: "center", alignItems: "center" },
  galleryLabel: { flex: 1, fontSize: 16, fontFamily: "Inter_500Medium", color: "#fff" },

  chipsRow: { maxHeight: 48, flexGrow: 0, marginVertical: 6 },
  chip: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 20 },
  chipActive: { backgroundColor: "#2AABEE" },
  chipInactive: { backgroundColor: "rgba(255,255,255,0.12)" },
  chipText: { fontSize: 14, fontFamily: "Inter_500Medium" },

  // Wallpaper grid item
  wpItem: { borderRadius: 12, overflow: "hidden", position: "relative" },
  wpLabelWrap: { position: "absolute", bottom: 0, left: 0, right: 0, paddingHorizontal: 6, paddingVertical: 5, backgroundColor: "rgba(0,0,0,0.45)" },
  wpLabel: { fontSize: 11, fontFamily: "Inter_500Medium", color: "#fff", textAlign: "center" },
  wpCheck: { position: "absolute", top: 6, right: 6, width: 22, height: 22, borderRadius: 11, backgroundColor: "#2AABEE", justifyContent: "center", alignItems: "center" },

  // Preview header
  previewHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 12, paddingBottom: 12, backgroundColor: "rgba(0,0,0,0.3)" },
  previewBack: { width: 44 },
  previewTitle: { fontSize: 17, fontFamily: "Inter_600SemiBold", color: "#fff" },
  applyBtn: { backgroundColor: "#2AABEE", paddingHorizontal: 14, paddingVertical: 7, borderRadius: 18 },
  applyBtnText: { color: "#fff", fontFamily: "Inter_600SemiBold", fontSize: 14 },

  // Corner / font options
  cornerOpt: { flexDirection: "row", alignItems: "center", gap: 14, padding: 14, borderRadius: 12 },
});
