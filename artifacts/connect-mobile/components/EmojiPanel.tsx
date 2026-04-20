import React, { useState, useCallback, useRef, useEffect } from "react";
import {
  View, Text, StyleSheet, Pressable, FlatList, TextInput,
  useColorScheme, ActivityIndicator, ScrollView,
  Dimensions, Platform, Animated,
} from "react-native";
import { Image as ExpoImage } from "expo-image";
import { Ionicons } from "@expo/vector-icons";
import Colors from "@/constants/colors";
import { STICKER_PACKS, StickerPack } from "@/constants/stickerPacks";
import { ANIMATED_EMOJI_CATS, AnimatedEmoji, EMOJI_CHAR_TO_URL } from "@/constants/animatedEmoji";

const { width: SCREEN_W } = Dimensions.get("window");
const COL = 8;
const EMOJI_SIZE = Math.floor((SCREEN_W - 16) / COL);

const STICKER_CELL = Math.floor((SCREEN_W - 32) / 4);

function StickerItem({ url, onPress }: { url: string; onPress: () => void }) {
  const size = STICKER_CELL - 8;
  return (
    <Pressable
      onPress={onPress}
      style={{ width: STICKER_CELL, height: STICKER_CELL, alignItems: "center", justifyContent: "center" }}
      hitSlop={0}
    >
      <ExpoImage
        source={{ uri: url }}
        style={{ width: size, height: size }}
        contentFit="contain"
      />
    </Pressable>
  );
}

type StickerListItem =
  | { type: "header"; pack: StickerPack }
  | { type: "row"; stickers: string[]; packId: string; rowIndex: number };

function buildStickerFlatData(): StickerListItem[] {
  const items: StickerListItem[] = [];
  for (const pack of STICKER_PACKS) {
    items.push({ type: "header", pack });
    for (let i = 0; i < pack.stickers.length; i += 4) {
      items.push({ type: "row", stickers: pack.stickers.slice(i, i + 4), packId: pack.id, rowIndex: i / 4 });
    }
  }
  return items;
}
const STICKER_FLAT_DATA = buildStickerFlatData();

const TENOR_KEY = "LIVDSRZULELA";
const GIF_LIMIT = 20;

type GifItem = { id: string; url: string; preview: string; width: number; height: number };

let recentEmoji: string[] = [];
try {
  recentEmoji = [];
} catch {}

interface EmojiPanelProps {
  onSelectEmoji: (emoji: string) => void;
  onSelectGif?: (url: string) => void;
  onSelectSticker?: (emoji: string) => void;
}

export function EmojiPanel({ onSelectEmoji, onSelectGif, onSelectSticker }: EmojiPanelProps) {
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? "light"];
  const isDark = colorScheme === "dark";

  const [tab, setTab] = useState<"emoji" | "gif" | "sticker">("emoji");
  const [emojiCat, setEmojiCat] = useState(ANIMATED_EMOJI_CATS[0].id);
  const [gifSearch, setGifSearch] = useState("");
  const [gifs, setGifs] = useState<GifItem[]>([]);
  const [gifLoading, setGifLoading] = useState(false);
  const stickerListRef = useRef<FlatList>(null);
  const [recentList, setRecentList] = useState<string[]>(recentEmoji);
  const searchTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onSelectStickerRef = useRef(onSelectSticker);
  useEffect(() => { onSelectStickerRef.current = onSelectSticker; }, [onSelectSticker]);

  const renderStickerItem = useCallback(({ item }: { item: StickerListItem }) => {
    if (item.type === "header") {
      return (
        <View style={styles.packHeader}>
          <ExpoImage source={{ uri: item.pack.cover }} style={styles.packHeaderThumb} contentFit="contain" />
          <Text style={[styles.packHeaderName, { color: colors.textSecondary }]}>{item.pack.name}</Text>
        </View>
      );
    }
    return (
      <View style={{ flexDirection: "row" }}>
        {item.stickers.map((url) => (
          <StickerItem key={url} url={url} onPress={() => onSelectStickerRef.current?.(url)} />
        ))}
      </View>
    );
  }, [colors.textSecondary]);

  const loadGifs = useCallback(async (query: string) => {
    setGifLoading(true);
    try {
      const endpoint = query.trim()
        ? `https://tenor.googleapis.com/v2/search?q=${encodeURIComponent(query)}&key=${TENOR_KEY}&limit=${GIF_LIMIT}&media_filter=gif,tinygif`
        : `https://tenor.googleapis.com/v2/featured?key=${TENOR_KEY}&limit=${GIF_LIMIT}&media_filter=gif,tinygif`;
      const res = await fetch(endpoint);
      const data = await res.json();
      const items: GifItem[] = (data.results || []).map((r: any) => {
        const tiny = r.media_formats?.tinygif || r.media_formats?.gif;
        const full = r.media_formats?.gif;
        return {
          id: r.id,
          url: full?.url || tiny?.url || "",
          preview: tiny?.url || full?.url || "",
          width: tiny?.dims?.[0] || 200,
          height: tiny?.dims?.[1] || 150,
        };
      }).filter((g: GifItem) => g.url);
      setGifs(items);
    } catch {
      setGifs([]);
    }
    setGifLoading(false);
  }, []);

  useEffect(() => {
    if (tab === "gif") {
      loadGifs(gifSearch);
    }
  }, [tab]);

  const onGifSearchChange = (text: string) => {
    setGifSearch(text);
    if (searchTimeout.current) clearTimeout(searchTimeout.current);
    searchTimeout.current = setTimeout(() => loadGifs(text), 500);
  };

  const handleEmoji = (emoji: string) => {
    const updated = [emoji, ...recentList.filter(e => e !== emoji)].slice(0, 24);
    setRecentList(updated);
    recentEmoji = updated;
    onSelectEmoji(emoji);
  };

  const currentAnimCat = emojiCat === "recent"
    ? null
    : (ANIMATED_EMOJI_CATS.find(c => c.id === emojiCat) ?? ANIMATED_EMOJI_CATS[0]);

  useEffect(() => {
    if (tab === "emoji") {
      const cat = ANIMATED_EMOJI_CATS[0];
      cat.items.slice(0, 32).forEach(item => ExpoImage.prefetch(item.url));
    }
  }, [tab]);

  useEffect(() => {
    if (currentAnimCat) {
      currentAnimCat.items.slice(0, 32).forEach(item => ExpoImage.prefetch(item.url));
    }
  }, [emojiCat]);

  const panelBg = isDark ? "#1C1C1E" : "#F2F2F7";
  const activeBg = isDark ? "#2C2C2E" : "#fff";
  const tabBorderColor = colors.primary;

  return (
    <View style={[styles.container, { backgroundColor: panelBg }]}>
      <View style={[styles.tabs, { borderBottomColor: isDark ? "#3A3A3C" : "#E0E0E0" }]}>
        {[
          { id: "emoji" as const, icon: "😊", label: "Эмодзи" },
          { id: "gif" as const, icon: "GIF", label: "GIF" },
          { id: "sticker" as const, icon: "🎭", label: "Стикеры" },
        ].map(t => (
          <Pressable
            key={t.id}
            style={[styles.tab, tab === t.id && { borderBottomColor: tabBorderColor, borderBottomWidth: 2 }]}
            onPress={() => setTab(t.id)}
          >
            {t.id === "gif" ? (
              <Text style={[styles.gifTabText, { color: tab === "gif" ? colors.primary : colors.textSecondary }]}>GIF</Text>
            ) : (
              <Text style={styles.tabIcon}>{t.icon}</Text>
            )}
          </Pressable>
        ))}
      </View>

      {tab === "emoji" && (
        <View style={{ flex: 1 }}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={[styles.catBar, { backgroundColor: panelBg }]}>
            <Pressable
              style={[styles.catBtn, emojiCat === "recent" && { backgroundColor: activeBg, borderRadius: 8 }]}
              onPress={() => setEmojiCat("recent")}
            >
              <Ionicons name="time-outline" size={20} color={emojiCat === "recent" ? colors.primary : colors.textSecondary} />
            </Pressable>
            <View style={[styles.catDivider, { backgroundColor: isDark ? "#3A3A3C" : "#D0D0D0" }]} />
            {ANIMATED_EMOJI_CATS.map(cat => (
              <Pressable
                key={cat.id}
                style={[styles.catBtn, emojiCat === cat.id && { backgroundColor: activeBg, borderRadius: 8 }]}
                onPress={() => setEmojiCat(cat.id)}
              >
                <ExpoImage
                  source={{ uri: cat.items[0]?.url }}
                  style={[styles.catAnimIcon, { opacity: emojiCat === cat.id ? 1 : 0.6 }]}
                  contentFit="contain"
                  autoplay
                />
              </Pressable>
            ))}
          </ScrollView>

          {emojiCat === "recent" ? (
            recentList.length === 0 ? (
              <View style={styles.emptyCenter}>
                <Text style={[styles.emptyText, { color: colors.textSecondary }]}>Недавние эмодзи появятся здесь</Text>
              </View>
            ) : (
              <FlatList
                key="recent"
                data={recentList}
                keyExtractor={(item, i) => `recent-${item}-${i}`}
                numColumns={COL}
                showsVerticalScrollIndicator={false}
                contentContainerStyle={styles.emojiGrid}
                renderItem={({ item }) => {
                  const animUrl = EMOJI_CHAR_TO_URL.get(item);
                  return (
                    <Pressable style={styles.emojiBtn} onPress={() => handleEmoji(item)}>
                      {animUrl ? (
                        <ExpoImage source={{ uri: animUrl }} style={styles.animEmojiImg} contentFit="contain" autoplay />
                      ) : (
                        <Text style={styles.emojiText}>{item}</Text>
                      )}
                    </Pressable>
                  );
                }}
              />
            )
          ) : (
            <FlatList
              key={currentAnimCat!.id}
              data={currentAnimCat!.items}
              keyExtractor={(item, i) => `${item.url}-${i}`}
              numColumns={COL}
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.emojiGrid}
              renderItem={({ item }) => (
                <Pressable style={styles.emojiBtn} onPress={() => handleEmoji(item.char)}>
                  <ExpoImage
                    source={{ uri: item.url }}
                    style={styles.animEmojiImg}
                    contentFit="contain"
                    autoplay
                  />
                </Pressable>
              )}
            />
          )}
        </View>
      )}

      {tab === "gif" && (
        <View style={{ flex: 1 }}>
          <View style={[styles.searchBar, { backgroundColor: activeBg }]}>
            <Ionicons name="search" size={16} color={colors.placeholder} />
            <TextInput
              style={[styles.searchInput, { color: colors.text }]}
              placeholder="Поиск GIF..."
              placeholderTextColor={colors.placeholder}
              value={gifSearch}
              onChangeText={onGifSearchChange}
            />
            {gifSearch.length > 0 && (
              <Pressable onPress={() => { setGifSearch(""); loadGifs(""); }}>
                <Ionicons name="close-circle" size={16} color={colors.placeholder} />
              </Pressable>
            )}
          </View>
          {gifLoading ? (
            <View style={styles.emptyCenter}>
              <ActivityIndicator color={colors.primary} />
            </View>
          ) : gifs.length === 0 ? (
            <View style={styles.emptyCenter}>
              <Text style={[styles.emptyText, { color: colors.textSecondary }]}>GIF не найдены</Text>
            </View>
          ) : (
            <FlatList
              data={gifs}
              keyExtractor={item => item.id}
              numColumns={2}
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.gifGrid}
              columnWrapperStyle={{ gap: 4 }}
              renderItem={({ item }) => {
                const w = (SCREEN_W - 16 - 4) / 2;
                const ratio = item.height / Math.max(item.width, 1);
                const h = Math.min(Math.max(w * ratio, 80), 200);
                return (
                  <Pressable onPress={() => onSelectGif?.(item.url)}>
                    <ExpoImage
                      source={{ uri: item.preview }}
                      style={[styles.gifItem, { width: w, height: h }]}
                      contentFit="cover"
                    />
                  </Pressable>
                );
              }}
            />
          )}
          <Text style={[styles.tenorCredit, { color: colors.textSecondary }]}>Powered by Tenor</Text>
        </View>
      )}

      {tab === "sticker" && (
        <View style={{ flex: 1 }}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={[styles.catBar, { backgroundColor: panelBg }]}>
            {STICKER_PACKS.map((pack, packIdx) => {
              const headerIdx = STICKER_FLAT_DATA.findIndex(
                d => d.type === "header" && (d as any).pack.id === pack.id
              );
              return (
                <Pressable
                  key={pack.id}
                  style={[styles.packThumbBtn, { borderRadius: 10 }]}
                  onPress={() => stickerListRef.current?.scrollToIndex({ index: headerIdx, animated: true })}
                >
                  <ExpoImage source={{ uri: pack.cover }} style={styles.packThumbImg} contentFit="contain" autoplay />
                </Pressable>
              );
            })}
          </ScrollView>

          <FlatList
            ref={stickerListRef}
            data={STICKER_FLAT_DATA}
            keyExtractor={(item, i) => item.type === "header" ? `h-${(item as any).pack.id}` : `r-${(item as any).packId}-${(item as any).rowIndex}`}
            showsVerticalScrollIndicator={false}
            onScrollToIndexFailed={() => {}}
            initialNumToRender={12}
            windowSize={5}
            maxToRenderPerBatch={8}
            updateCellsBatchingPeriod={50}
            renderItem={renderStickerItem}
          />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { height: 340 },
  tabs: {
    flexDirection: "row",
    paddingHorizontal: 8,
    borderBottomWidth: 0.5,
  },
  tab: {
    flex: 1, alignItems: "center", justifyContent: "center",
    paddingVertical: 10,
    borderBottomWidth: 2, borderBottomColor: "transparent",
  },
  tabIcon: { fontSize: 22 },
  gifTabText: { fontSize: 15, fontFamily: "Inter_700Bold", letterSpacing: -0.5 },
  catBar: { maxHeight: 44, paddingHorizontal: 4, paddingVertical: 4 },
  catBtn: { width: 38, height: 36, alignItems: "center", justifyContent: "center", marginHorizontal: 2 },
  catIcon: { fontSize: 22 },
  catAnimIcon: { width: 24, height: 24 },
  catDivider: { width: 1, height: 24, alignSelf: "center", marginHorizontal: 4 },
  animEmojiImg: { width: Platform.OS === "ios" ? 28 : 26, height: Platform.OS === "ios" ? 28 : 26 },
  emojiGrid: { paddingHorizontal: 8, paddingBottom: 8 },
  emojiBtn: {
    width: EMOJI_SIZE, height: EMOJI_SIZE,
    alignItems: "center", justifyContent: "center",
  },
  emojiText: { fontSize: Platform.OS === "ios" ? 26 : 24 },
  emptyCenter: { flex: 1, alignItems: "center", justifyContent: "center" },
  emptyText: { fontSize: 14, fontFamily: "Inter_400Regular" },
  searchBar: {
    flexDirection: "row", alignItems: "center",
    marginHorizontal: 8, marginVertical: 6, paddingHorizontal: 10,
    borderRadius: 10, height: 36, gap: 6,
  },
  searchInput: { flex: 1, fontSize: 14, fontFamily: "Inter_400Regular" },
  gifGrid: { paddingHorizontal: 8, gap: 4, paddingBottom: 8 },
  gifItem: { borderRadius: 8, backgroundColor: "#1a1a2e" },
  tenorCredit: { textAlign: "right", fontSize: 10, fontFamily: "Inter_400Regular", paddingRight: 12, paddingBottom: 4 },
  stickerGrid: { paddingHorizontal: 8, paddingBottom: 8 },
  packThumbBtn: {
    width: 44, height: 44, alignItems: "center", justifyContent: "center",
    marginHorizontal: 2,
  },
  packThumbImg: { width: 34, height: 34 },
  packHeader: {
    flexDirection: "row", alignItems: "center", gap: 8,
    paddingHorizontal: 12, paddingTop: 10, paddingBottom: 4,
  },
  packHeaderThumb: { width: 28, height: 28 },
  packHeaderName: { fontSize: 13, fontFamily: "Inter_600SemiBold" },
});
