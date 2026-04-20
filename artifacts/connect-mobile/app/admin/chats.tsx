import React, { useEffect, useState, useCallback, useRef } from "react";
import {
  View, Text, FlatList, Pressable, TextInput,
  useColorScheme, ActivityIndicator, RefreshControl, Animated,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { router, useLocalSearchParams } from "expo-router";
import { Image as ExpoImage } from "expo-image";
import { api, getMediaUrl } from "@/lib/api";
import { getAvatarColor } from "@/lib/utils";

interface AdminChat {
  id: number; name: string | null; username: string | null;
  type: "group" | "channel"; avatarUrl: string | null; description: string | null;
  isVerified: boolean; isScam: boolean; memberCount: number; createdAt: string;
}

type Filter = "all" | "verified" | "scam" | "group" | "channel";

const FILTERS: { key: Filter; label: string; icon: string; color: string }[] = [
  { key: "all", label: "Все", icon: "apps", color: "#2AABEE" },
  { key: "channel", label: "Каналы", icon: "megaphone", color: "#FF9500" },
  { key: "group", label: "Группы", icon: "people", color: "#34C759" },
  { key: "verified", label: "Верифицированные", icon: "checkmark-circle", color: "#2AABEE" },
  { key: "scam", label: "SCAM", icon: "warning", color: "#FF3B30" },
];

function ChatRow({ item, dark }: { item: AdminChat; dark: boolean }) {
  const card = dark ? "#1C1C28" : "#FFFFFF";
  const text = dark ? "#fff" : "#000";
  const textSub = dark ? "rgba(255,255,255,0.5)" : "rgba(0,0,0,0.45)";
  const border = dark ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.06)";
  const anim = useRef(new Animated.Value(1)).current;
  const avatarUrl = item.avatarUrl ? getMediaUrl(item.avatarUrl) : null;
  const avatarColor = getAvatarColor(item.id);
  const label = item.name || item.username || `#${item.id}`;
  const isChannel = item.type === "channel";

  const onPressIn = () => Animated.spring(anim, { toValue: 0.97, useNativeDriver: true, speed: 30 }).start();
  const onPressOut = () => Animated.spring(anim, { toValue: 1, useNativeDriver: true, speed: 30 }).start();

  return (
    <Animated.View style={{ transform: [{ scale: anim }], marginHorizontal: 12, marginBottom: 8 }}>
      <Pressable
        onPress={() => router.push({ pathname: "/admin/chat/[id]", params: { id: String(item.id) } })}
        onPressIn={onPressIn}
        onPressOut={onPressOut}
        style={{
          flexDirection: "row", alignItems: "center",
          backgroundColor: card, borderRadius: 16, padding: 12,
          borderWidth: 1, borderColor: border,
          shadowColor: "#000", shadowOpacity: dark ? 0.18 : 0.05,
          shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 2,
        }}
      >
        {/* Avatar */}
        {avatarUrl ? (
          <ExpoImage
            source={{ uri: avatarUrl }}
            style={{ width: 50, height: 50, borderRadius: 15, marginRight: 12 }}
            contentFit="cover"
            cachePolicy="memory-disk"
            transition={200}
          />
        ) : (
          <View style={{ width: 50, height: 50, borderRadius: 15, backgroundColor: avatarColor, alignItems: "center", justifyContent: "center", marginRight: 12 }}>
            <Ionicons name={isChannel ? "megaphone" : "people"} size={22} color="#fff" />
          </View>
        )}

        {/* Info */}
        <View style={{ flex: 1, minWidth: 0 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
            <Text style={{ flex: 1, fontSize: 15, fontWeight: "700", color: text }} numberOfLines={1}>
              {label}
            </Text>
            {item.isVerified && (
              <View style={{ width: 16, height: 16, borderRadius: 8, backgroundColor: "#2AABEE", alignItems: "center", justifyContent: "center" }}>
                <Ionicons name="checkmark" size={10} color="#fff" />
              </View>
            )}
          </View>
          <Text style={{ fontSize: 12, color: textSub, marginTop: 2 }}>
            {isChannel ? "Канал" : "Группа"} · {item.memberCount.toLocaleString("ru-RU")} участников
          </Text>
          {item.isScam && (
            <View style={{ marginTop: 4, flexDirection: "row" }}>
              <View style={{ backgroundColor: "#FF3B3018", borderRadius: 6, paddingHorizontal: 7, paddingVertical: 2, borderWidth: 1, borderColor: "#FF3B3030" }}>
                <Text style={{ fontSize: 9, fontWeight: "800", color: "#FF3B30" }}>SCAM</Text>
              </View>
            </View>
          )}
        </View>

        {/* Type pill */}
        <View style={{ backgroundColor: (isChannel ? "#FF9500" : "#34C759") + "18", borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4, marginLeft: 8 }}>
          <Text style={{ fontSize: 10, fontWeight: "700", color: isChannel ? "#FF9500" : "#34C759" }}>
            {isChannel ? "КАНАЛ" : "ГРУППА"}
          </Text>
        </View>
        <Ionicons name="chevron-forward" size={15} color={textSub} style={{ marginLeft: 6 }} />
      </Pressable>
    </Animated.View>
  );
}

export default function AdminChatsScreen() {
  const colorScheme = useColorScheme();
  const dark = colorScheme === "dark";
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ focus?: string }>();
  const inputRef = useRef<TextInput>(null);

  const [chats, setChats] = useState<AdminChat[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("all");

  const bg = dark ? "#0A0A0F" : "#F2F2F7";
  const textSub = dark ? "rgba(255,255,255,0.5)" : "rgba(0,0,0,0.45)";
  const card = dark ? "#1C1C28" : "#FFFFFF";
  const border = dark ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.07)";

  const fetchChats = useCallback(async (q = search, f = filter) => {
    try {
      const p: Record<string, string> = {};
      if (q) p.q = q;
      if (f === "verified") p.verified = "true";
      if (f === "scam") p.scam = "true";
      if (f === "group" || f === "channel") p.type = f;
      const qs = new URLSearchParams(p).toString();
      const result = await api.get<AdminChat[]>(`/admin/chats${qs ? "?" + qs : ""}`);
      setChats(result);
    } catch {}
    finally { setLoading(false); setRefreshing(false); }
  }, [search, filter]);

  useEffect(() => { fetchChats(); }, []);
  useEffect(() => { if (params.focus === "1") setTimeout(() => inputRef.current?.focus(), 300); }, []);

  const onSearch = (text: string) => { setSearch(text); fetchChats(text, filter); };
  const onFilter = (f: Filter) => { setFilter(f); fetchChats(search, f); };

  return (
    <View style={{ flex: 1, backgroundColor: bg }}>
      {/* Header gradient */}
      <LinearGradient
        colors={dark ? ["#1A1A2E", "#0A0A0F"] : ["#FF9500", "#E8890A"]}
        style={{ paddingTop: insets.top + 4, paddingBottom: 16, paddingHorizontal: 16 }}
      >
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          <Pressable onPress={() => router.back()} style={{ marginRight: 10, padding: 4 }}>
            <Ionicons name="chevron-back" size={26} color="#fff" />
          </Pressable>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 20, fontWeight: "800", color: "#fff" }}>Чаты и каналы</Text>
            {!loading && (
              <Text style={{ fontSize: 12, color: "rgba(255,255,255,0.7)", marginTop: 1 }}>{chats.length} результатов</Text>
            )}
          </View>
        </View>

        {/* Search */}
        <View style={{ flexDirection: "row", alignItems: "center", backgroundColor: "rgba(255,255,255,0.18)", borderRadius: 14, paddingHorizontal: 12, marginTop: 14, height: 44, borderWidth: 1, borderColor: "rgba(255,255,255,0.25)" }}>
          <Ionicons name="search" size={18} color="rgba(255,255,255,0.8)" style={{ marginRight: 8 }} />
          <TextInput
            ref={inputRef}
            style={{ flex: 1, color: "#fff", fontSize: 15, height: "100%" }}
            placeholder="Поиск по названию..."
            placeholderTextColor="rgba(255,255,255,0.55)"
            value={search}
            onChangeText={onSearch}
            autoCorrect={false}
          />
          {search.length > 0 && (
            <Pressable onPress={() => { setSearch(""); fetchChats("", filter); }}>
              <Ionicons name="close-circle" size={18} color="rgba(255,255,255,0.7)" />
            </Pressable>
          )}
        </View>
      </LinearGradient>

      {/* Filter chips */}
      <View style={{ paddingHorizontal: 12, paddingVertical: 10 }}>
        <FlatList
          data={FILTERS}
          keyExtractor={f => f.key}
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 8 }}
          renderItem={({ item: f }) => (
            <Pressable
              onPress={() => onFilter(f.key)}
              style={{
                flexDirection: "row", alignItems: "center", gap: 5,
                borderRadius: 20, paddingHorizontal: 12, paddingVertical: 7,
                backgroundColor: filter === f.key ? f.color + "20" : card,
                borderWidth: 1, borderColor: filter === f.key ? f.color + "50" : border,
              }}
            >
              <Ionicons name={f.icon as any} size={13} color={filter === f.key ? f.color : textSub} />
              <Text style={{ fontSize: 12, fontWeight: "600", color: filter === f.key ? f.color : textSub }}>{f.label}</Text>
            </Pressable>
          )}
        />
      </View>

      {loading ? (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 12 }}>
          <ActivityIndicator size="large" color="#FF9500" />
          <Text style={{ color: textSub, fontSize: 14 }}>Загрузка...</Text>
        </View>
      ) : (
        <FlatList
          data={chats}
          keyExtractor={item => String(item.id)}
          renderItem={({ item }) => <ChatRow item={item} dark={dark} />}
          contentContainerStyle={{ paddingTop: 4, paddingBottom: insets.bottom + 20 }}
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); fetchChats(); }} tintColor="#FF9500" />}
          initialNumToRender={15}
          maxToRenderPerBatch={12}
          windowSize={7}
          removeClippedSubviews={true}
          ListEmptyComponent={
            <View style={{ alignItems: "center", paddingTop: 80, gap: 10 }}>
              <Ionicons name="chatbubbles-outline" size={48} color={textSub} />
              <Text style={{ color: textSub, fontSize: 16, fontWeight: "600" }}>Ничего не найдено</Text>
              <Text style={{ color: textSub, fontSize: 13 }}>Попробуйте изменить фильтр</Text>
            </View>
          }
        />
      )}
    </View>
  );
}
