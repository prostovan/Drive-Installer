import React, { useState, useCallback, useRef } from "react";
import {
  View, Text, StyleSheet, FlatList, Pressable, TextInput,
  useColorScheme, ActivityIndicator, Alert, Animated, ScrollView,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { Image as ExpoImage } from "expo-image";
import { api } from "@/lib/api";
import { getMediaUrl } from "@/lib/api";

interface AdminUser {
  id: number;
  firstName: string;
  lastName?: string;
  username?: string;
  phone: string;
  avatarUrl?: string;
  isVerified: boolean;
  isScam: boolean;
  isAdmin: boolean;
  isSuperAdmin?: boolean;
  isOnline: boolean;
  isBanned?: boolean;
  createdAt: string;
}

function Avatar({ user, size = 48 }: { user: AdminUser; size?: number }) {
  const initials = (user.firstName[0] ?? "") + (user.lastName?.[0] ?? "");
  const colors = [
    "#2AABEE", "#34C759", "#FF9500", "#AF52DE",
    "#FF3B30", "#5856D6", "#FF2D55", "#00C7BE",
  ];
  const bgColor = colors[user.id % colors.length];

  if (user.avatarUrl) {
    return (
      <ExpoImage
        source={{ uri: getMediaUrl(user.avatarUrl) }}
        style={{ width: size, height: size, borderRadius: size / 2 }}
        contentFit="cover"
        cachePolicy="memory-disk"
        transition={200}
      />
    );
  }
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: bgColor, alignItems: "center", justifyContent: "center" }}>
      <Text style={{ fontSize: size * 0.38, fontWeight: "700", color: "#fff" }}>{initials.toUpperCase() || "?"}</Text>
    </View>
  );
}

function UserRow({ item, dark }: { item: AdminUser; dark: boolean }) {
  const card = dark ? "#1C1C28" : "#FFFFFF";
  const text = dark ? "#FFFFFF" : "#000000";
  const textSub = dark ? "rgba(255,255,255,0.5)" : "rgba(0,0,0,0.45)";
  const border = dark ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.06)";
  const anim = useRef(new Animated.Value(1)).current;

  const onPressIn = () => Animated.spring(anim, { toValue: 0.97, useNativeDriver: true, speed: 30 }).start();
  const onPressOut = () => Animated.spring(anim, { toValue: 1, useNativeDriver: true, speed: 30 }).start();

  return (
    <Animated.View style={{ transform: [{ scale: anim }], marginHorizontal: 12, marginBottom: 8 }}>
      <Pressable
        onPress={() => router.push({ pathname: "/admin/user/[id]", params: { id: String(item.id) } })}
        onPressIn={onPressIn}
        onPressOut={onPressOut}
        style={{
          flexDirection: "row", alignItems: "center",
          backgroundColor: card,
          borderRadius: 16, padding: 12,
          borderWidth: 1, borderColor: border,
          shadowColor: "#000", shadowOpacity: dark ? 0.2 : 0.05,
          shadowRadius: 8, shadowOffset: { width: 0, height: 2 },
          elevation: 2,
        }}
      >
        {/* Avatar + online dot */}
        <View style={{ marginRight: 12 }}>
          <Avatar user={item} size={48} />
          <View style={{
            position: "absolute", bottom: 1, right: 1,
            width: 12, height: 12, borderRadius: 6,
            backgroundColor: item.isOnline ? "#34C759" : (dark ? "#333" : "#D1D1D6"),
            borderWidth: 2, borderColor: card,
          }} />
        </View>

        {/* User info */}
        <View style={{ flex: 1, minWidth: 0 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "nowrap" }}>
            <Text style={{ fontSize: 15, fontWeight: "700", color: text }} numberOfLines={1}>
              {item.firstName}{item.lastName ? " " + item.lastName : ""}
            </Text>
            {item.isSuperAdmin && (
              <Text style={{ fontSize: 14 }}>👑</Text>
            )}
            {item.isVerified && !item.isSuperAdmin && (
              <View style={{ width: 16, height: 16, borderRadius: 8, backgroundColor: "#2AABEE", alignItems: "center", justifyContent: "center" }}>
                <Ionicons name="checkmark" size={10} color="#fff" />
              </View>
            )}
            {item.isScam && (
              <View style={{ backgroundColor: "#FF3B3018", borderRadius: 6, paddingHorizontal: 5, paddingVertical: 1 }}>
                <Text style={{ fontSize: 9, fontWeight: "800", color: "#FF3B30", letterSpacing: 0.3 }}>SCAM</Text>
              </View>
            )}
          </View>

          <Text style={{ fontSize: 12, color: textSub, marginTop: 2 }} numberOfLines={1}>
            {item.username ? `@${item.username}` : item.phone} · ID {item.id}
          </Text>

          {/* Badges row */}
          {(item.isAdmin || item.isBanned) && (
            <View style={{ flexDirection: "row", gap: 5, marginTop: 5, flexWrap: "wrap" }}>
              {item.isAdmin && !item.isSuperAdmin && (
                <View style={{ flexDirection: "row", alignItems: "center", gap: 3, backgroundColor: "#AF52DE18", borderRadius: 8, paddingHorizontal: 7, paddingVertical: 3 }}>
                  <Ionicons name="shield-checkmark" size={10} color="#AF52DE" />
                  <Text style={{ fontSize: 10, fontWeight: "700", color: "#AF52DE" }}>Админ</Text>
                </View>
              )}
              {item.isBanned && (
                <View style={{ flexDirection: "row", alignItems: "center", gap: 3, backgroundColor: "#FF3B3018", borderRadius: 8, paddingHorizontal: 7, paddingVertical: 3 }}>
                  <Ionicons name="ban" size={10} color="#FF3B30" />
                  <Text style={{ fontSize: 10, fontWeight: "700", color: "#FF3B30" }}>Заблокирован</Text>
                </View>
              )}
            </View>
          )}
        </View>

        <Ionicons name="chevron-forward" size={16} color={textSub} style={{ marginLeft: 6 }} />
      </Pressable>
    </Animated.View>
  );
}

const FILTER_LABELS: Record<string, string> = {
  online: "Онлайн",
  today: "За сегодня",
  week: "За неделю",
  admin: "Администраторы",
};

export default function AdminUsersScreen() {
  const colorScheme = useColorScheme();
  const dark = colorScheme === "dark";
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ filter?: string }>();
  const initialFilter = params.filter || "";

  const [users, setUsers] = useState<AdminUser[]>([]);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [filterScam, setFilterScam] = useState(false);
  const [filterVerified, setFilterVerified] = useState(false);
  const [filterAdmin, setFilterAdmin] = useState(initialFilter === "admin");
  const [filterOnline, setFilterOnline] = useState(initialFilter === "online");
  const [filterToday, setFilterToday] = useState(initialFilter === "today");
  const [filterWeek, setFilterWeek] = useState(initialFilter === "week");
  const searchTimer = useRef<any>(null);

  const bg = dark ? "#0A0A0F" : "#F2F2F7";
  const card = dark ? "#1C1C28" : "#FFFFFF";
  const textColor = dark ? "#FFFFFF" : "#000000";
  const textSub = dark ? "rgba(255,255,255,0.5)" : "rgba(0,0,0,0.45)";
  const border = dark ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.07)";

  const screenTitle = initialFilter && FILTER_LABELS[initialFilter]
    ? FILTER_LABELS[initialFilter]
    : "Пользователи";

  const fetchUsers = useCallback(async (
    q = query,
    scam = filterScam,
    verified = filterVerified,
    admin = filterAdmin,
    online = filterOnline,
    today = filterToday,
    week = filterWeek,
  ) => {
    setLoading(true);
    try {
      const p = new URLSearchParams({ q, limit: "50" });
      if (scam) p.set("scam", "true");
      if (verified) p.set("verified", "true");
      if (admin) p.set("admin", "true");
      if (online) p.set("online", "true");
      if (today) p.set("today", "true");
      if (week) p.set("week", "true");
      const data = await api.get<AdminUser[]>(`/admin/users?${p}`);
      setUsers(data);
    } catch (e: any) {
      Alert.alert("Ошибка", e?.message || "Не удалось загрузить");
    } finally {
      setLoading(false);
    }
  }, [query, filterScam, filterVerified, filterAdmin, filterOnline, filterToday, filterWeek]);

  useFocusEffect(useCallback(() => {
    fetchUsers(
      query,
      filterScam,
      filterVerified,
      initialFilter === "admin",
      initialFilter === "online",
      initialFilter === "today",
      initialFilter === "week",
    );
  }, []));

  const onQueryChange = (text: string) => {
    setQuery(text);
    clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => fetchUsers(text), 400);
  };

  const toggleFilter = (type: "scam" | "verified" | "admin" | "online" | "today" | "week") => {
    const ns = type === "scam" ? !filterScam : filterScam;
    const nv = type === "verified" ? !filterVerified : filterVerified;
    const na = type === "admin" ? !filterAdmin : filterAdmin;
    const no = type === "online" ? !filterOnline : filterOnline;
    const nt = type === "today" ? !filterToday : filterToday;
    const nw = type === "week" ? !filterWeek : filterWeek;
    setFilterScam(ns); setFilterVerified(nv); setFilterAdmin(na);
    setFilterOnline(no); setFilterToday(nt); setFilterWeek(nw);
    fetchUsers(query, ns, nv, na, no, nt, nw);
  };

  const filters = [
    { key: "online" as const, label: "Онлайн", icon: "radio-button-on", active: filterOnline, color: "#34C759" },
    { key: "today" as const, label: "Сегодня", icon: "today", active: filterToday, color: "#FF9500" },
    { key: "week" as const, label: "За неделю", icon: "calendar", active: filterWeek, color: "#AF52DE" },
    { key: "admin" as const, label: "Админы", icon: "shield-checkmark", active: filterAdmin, color: "#FF3B30" },
    { key: "verified" as const, label: "Верифицированные", icon: "checkmark-circle", active: filterVerified, color: "#2AABEE" },
    { key: "scam" as const, label: "SCAM", icon: "warning", active: filterScam, color: "#FF3B30" },
  ];

  return (
    <View style={{ flex: 1, backgroundColor: bg }}>
      {/* Header */}
      <LinearGradient
        colors={dark ? ["#1A1A2E", "#0A0A0F"] : ["#2AABEE", "#1A8FD1"]}
        style={{ paddingTop: insets.top + 4, paddingBottom: 16, paddingHorizontal: 16 }}
      >
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          <Pressable onPress={() => router.back()} style={{ marginRight: 10, padding: 4 }}>
            <Ionicons name="chevron-back" size={26} color="#fff" />
          </Pressable>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 20, fontWeight: "800", color: "#fff" }}>{screenTitle}</Text>
            {!loading && (
              <Text style={{ fontSize: 12, color: "rgba(255,255,255,0.7)", marginTop: 1 }}>
                {users.length} результатов
              </Text>
            )}
          </View>
        </View>

        {/* Search */}
        <View style={{ flexDirection: "row", alignItems: "center", backgroundColor: "rgba(255,255,255,0.18)", borderRadius: 14, paddingHorizontal: 12, marginTop: 14, height: 44, borderWidth: 1, borderColor: "rgba(255,255,255,0.25)" }}>
          <Ionicons name="search" size={18} color="rgba(255,255,255,0.8)" style={{ marginRight: 8 }} />
          <TextInput
            style={{ flex: 1, color: "#fff", fontSize: 15, height: "100%" }}
            placeholder="Имя, @юзернейм, телефон..."
            placeholderTextColor="rgba(255,255,255,0.55)"
            value={query}
            onChangeText={onQueryChange}
          />
          {query.length > 0 && (
            <Pressable onPress={() => { setQuery(""); fetchUsers(""); }}>
              <Ionicons name="close-circle" size={18} color="rgba(255,255,255,0.7)" />
            </Pressable>
          )}
        </View>
      </LinearGradient>

      {/* Filter chips */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: 12, paddingVertical: 10, gap: 8, flexDirection: "row" }}
      >
        {filters.map(f => (
          <Pressable
            key={f.key}
            onPress={() => toggleFilter(f.key)}
            style={{
              flexDirection: "row", alignItems: "center", gap: 5,
              borderRadius: 20, paddingHorizontal: 12, paddingVertical: 7,
              backgroundColor: f.active ? f.color + "20" : card,
              borderWidth: 1, borderColor: f.active ? f.color + "50" : border,
            }}
          >
            <Ionicons name={f.icon as any} size={13} color={f.active ? f.color : textSub} />
            <Text style={{ fontSize: 12, fontWeight: "600", color: f.active ? f.color : textSub }}>{f.label}</Text>
          </Pressable>
        ))}
      </ScrollView>

      {loading ? (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 12 }}>
          <ActivityIndicator size="large" color="#2AABEE" />
          <Text style={{ color: textSub, fontSize: 14 }}>Загрузка...</Text>
        </View>
      ) : (
        <FlatList
          data={users}
          keyExtractor={u => String(u.id)}
          renderItem={({ item }) => <UserRow item={item} dark={dark} />}
          contentContainerStyle={{ paddingTop: 6, paddingBottom: insets.bottom + 20 }}
          showsVerticalScrollIndicator={false}
          ListEmptyComponent={
            <View style={{ flex: 1, alignItems: "center", justifyContent: "center", paddingTop: 80, gap: 10 }}>
              <Ionicons name="search-outline" size={48} color={textSub} />
              <Text style={{ color: textSub, fontSize: 16, fontWeight: "600" }}>Пользователи не найдены</Text>
              <Text style={{ color: textSub, fontSize: 13 }}>Попробуйте изменить запрос</Text>
            </View>
          }
          initialNumToRender={15}
          maxToRenderPerBatch={15}
          windowSize={7}
          removeClippedSubviews={true}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({});
