import React, { useEffect, useState, useRef } from "react";
import {
  View, Text, StyleSheet, ScrollView, Pressable,
  useColorScheme, RefreshControl, Alert, Animated, Dimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import { api } from "@/lib/api";

interface Stats {
  totalUsers: number;
  onlineUsers: number;
  todayRegistrations: number;
  weekRegistrations: number;
  totalMessages: number;
  totalAdmins: number;
  pendingReports?: number;
}

const { width: SW } = Dimensions.get("window");

function AnimatedCard({ children, delay = 0, style }: { children: React.ReactNode; delay?: number; style?: any }) {
  const anim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(anim, { toValue: 1, duration: 400, delay, useNativeDriver: true }).start();
  }, []);
  return (
    <Animated.View style={[{ opacity: anim, transform: [{ translateY: anim.interpolate({ inputRange: [0, 1], outputRange: [20, 0] }) }] }, style]}>
      {children}
    </Animated.View>
  );
}

export default function AdminPanelScreen() {
  const colorScheme = useColorScheme();
  const dark = colorScheme === "dark";
  const insets = useSafeAreaInsets();
  const [stats, setStats] = useState<Stats | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const fetchStats = async () => {
    try {
      const data = await api.get<Stats>("/admin/stats");
      setStats(data);
    } catch (e: any) {
      Alert.alert("Ошибка", e?.message || "Не удалось загрузить статистику");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => { fetchStats(); }, []);

  const bg = dark ? "#0A0A0F" : "#F2F2F7";
  const card = dark ? "#1C1C28" : "#FFFFFF";
  const text = dark ? "#FFFFFF" : "#000000";
  const textSub = dark ? "rgba(255,255,255,0.5)" : "rgba(0,0,0,0.45)";
  const border = dark ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.07)";

  const statItems = [
    { label: "Пользователей", value: stats?.totalUsers ?? 0, icon: "people", color: "#2AABEE", grad: ["#2AABEE30", "#2AABEE08"] as [string,string], onPress: () => router.push("/admin/users") },
    { label: "Онлайн", value: stats?.onlineUsers ?? 0, icon: "radio-button-on", color: "#34C759", grad: ["#34C75930", "#34C75908"] as [string,string], onPress: () => router.push({ pathname: "/admin/users", params: { filter: "online" } }) },
    { label: "За сегодня", value: stats?.todayRegistrations ?? 0, icon: "person-add", color: "#FF9500", grad: ["#FF950030", "#FF950008"] as [string,string], onPress: () => router.push({ pathname: "/admin/users", params: { filter: "today" } }) },
    { label: "За неделю", value: stats?.weekRegistrations ?? 0, icon: "trending-up", color: "#AF52DE", grad: ["#AF52DE30", "#AF52DE08"] as [string,string], onPress: () => router.push({ pathname: "/admin/users", params: { filter: "week" } }) },
    { label: "Сообщений", value: stats?.totalMessages ?? 0, icon: "chatbubbles", color: "#5856D6", grad: ["#5856D630", "#5856D608"] as [string,string], onPress: () => router.push("/admin/chats") },
    { label: "Администраторов", value: stats?.totalAdmins ?? 0, icon: "shield-checkmark", color: "#FF3B30", grad: ["#FF3B3030", "#FF3B3008"] as [string,string], onPress: () => router.push({ pathname: "/admin/users", params: { filter: "admin" } }) },
  ];

  const menuItems = [
    { label: "Пользователи", sub: "Управление аккаунтами", icon: "people-circle", color: "#2AABEE", onPress: () => router.push("/admin/users") },
    { label: "Чаты и каналы", sub: "Мониторинг переписок", icon: "megaphone", color: "#FF9500", onPress: () => router.push("/admin/chats") },
    { label: "Жалобы", sub: stats?.pendingReports ? `${stats.pendingReports} ожидают` : "Нет новых", icon: "flag", color: "#FF3B30", onPress: () => router.push("/admin/reports"), badge: stats?.pendingReports },
    { label: "Накрутка", sub: "Буст метрик", icon: "trending-up", color: "#FF2D55", onPress: () => router.push("/admin/boost") },
  ];

  return (
    <View style={{ flex: 1, backgroundColor: bg }}>
      {/* Header with gradient */}
      <LinearGradient
        colors={dark ? ["#1A1A2E", "#0A0A0F"] : ["#2AABEE", "#1A8FD1"]}
        style={{ paddingTop: insets.top + 4, paddingBottom: 20, paddingHorizontal: 20 }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", marginBottom: 4 }}>
          <Pressable onPress={() => router.back()} style={{ marginRight: 12, padding: 4 }}>
            <Ionicons name="chevron-back" size={26} color="#fff" />
          </Pressable>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 22, fontWeight: "800", color: "#fff", letterSpacing: -0.5 }}>Admin Panel</Text>
            <Text style={{ fontSize: 13, color: "rgba(255,255,255,0.7)", marginTop: 1 }}>Connect Messenger</Text>
          </View>
          <View style={{ backgroundColor: "rgba(255,255,255,0.2)", borderRadius: 20, paddingHorizontal: 12, paddingVertical: 4, borderWidth: 1, borderColor: "rgba(255,255,255,0.3)" }}>
            <Text style={{ color: "#fff", fontSize: 12, fontWeight: "700", letterSpacing: 0.5 }}>ADMIN</Text>
          </View>
        </View>
      </LinearGradient>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); fetchStats(); }} tintColor="#2AABEE" />
        }
      >
        {/* Stats grid */}
        <View style={{ paddingHorizontal: 16, paddingTop: 20 }}>
          <Text style={{ fontSize: 12, fontWeight: "700", color: textSub, textTransform: "uppercase", letterSpacing: 1, marginBottom: 12 }}>
            Статистика
          </Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
            {statItems.map((item, i) => (
              <AnimatedCard key={item.label} delay={i * 60} style={{ width: (SW - 42) / 2 }}>
                <Pressable
                  onPress={item.onPress}
                  style={({ pressed }) => ({ opacity: pressed ? 0.75 : 1, transform: [{ scale: pressed ? 0.97 : 1 }] })}
                >
                  <LinearGradient
                    colors={dark ? [item.color + "20", item.color + "08"] : ["#fff", "#f8f8ff"]}
                    style={{
                      borderRadius: 18, padding: 16,
                      borderWidth: 1,
                      borderColor: dark ? item.color + "30" : "rgba(0,0,0,0.06)",
                      shadowColor: item.color,
                      shadowOffset: { width: 0, height: 4 },
                      shadowOpacity: dark ? 0.25 : 0.10,
                      shadowRadius: 12,
                      elevation: 4,
                    }}
                  >
                    <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: item.color + "22", alignItems: "center", justifyContent: "center", marginBottom: 10 }}>
                      <Ionicons name={item.icon as any} size={20} color={item.color} />
                    </View>
                    <Text style={{ fontSize: 28, fontWeight: "800", color: loading ? textSub : text, letterSpacing: -1 }}>
                      {loading ? "—" : item.value >= 1000000 ? `${(item.value/1000000).toFixed(1)}M` : item.value >= 1000 ? `${(item.value/1000).toFixed(1)}K` : item.value.toLocaleString()}
                    </Text>
                    <Text style={{ fontSize: 12, color: textSub, marginTop: 3, fontWeight: "500" }}>{item.label}</Text>
                    <View style={{ position: "absolute", top: 12, right: 12 }}>
                      <Ionicons name="chevron-forward" size={14} color={item.color + "80"} />
                    </View>
                  </LinearGradient>
                </Pressable>
              </AnimatedCard>
            ))}
          </View>
        </View>

        {/* Menu */}
        <View style={{ paddingHorizontal: 16, marginTop: 24 }}>
          <Text style={{ fontSize: 12, fontWeight: "700", color: textSub, textTransform: "uppercase", letterSpacing: 1, marginBottom: 12 }}>
            Управление
          </Text>
          <View style={{ backgroundColor: card, borderRadius: 20, overflow: "hidden", borderWidth: 1, borderColor: border, shadowColor: "#000", shadowOpacity: 0.06, shadowRadius: 16, shadowOffset: { width: 0, height: 4 }, elevation: 3 }}>
            {menuItems.map((item, i) => (
              <AnimatedCard key={item.label} delay={300 + i * 60}>
                <Pressable
                  onPress={item.onPress}
                  style={({ pressed }) => [
                    {
                      flexDirection: "row", alignItems: "center",
                      paddingVertical: 15, paddingHorizontal: 16,
                      borderBottomWidth: i < menuItems.length - 1 ? StyleSheet.hairlineWidth : 0,
                      borderBottomColor: border,
                      backgroundColor: pressed ? (dark ? "rgba(255,255,255,0.04)" : "rgba(0,0,0,0.03)") : "transparent",
                    }
                  ]}
                >
                  <View style={{ width: 42, height: 42, borderRadius: 13, backgroundColor: item.color + "18", alignItems: "center", justifyContent: "center", marginRight: 14, borderWidth: 1, borderColor: item.color + "30" }}>
                    <Ionicons name={item.icon as any} size={20} color={item.color} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 16, fontWeight: "600", color: text }}>{item.label}</Text>
                    <Text style={{ fontSize: 12, color: textSub, marginTop: 1 }}>{item.sub}</Text>
                  </View>
                  {item.badge ? (
                    <View style={{ backgroundColor: "#FF3B30", borderRadius: 12, minWidth: 24, height: 22, alignItems: "center", justifyContent: "center", paddingHorizontal: 7, marginRight: 8 }}>
                      <Text style={{ color: "#fff", fontSize: 11, fontWeight: "700" }}>{item.badge}</Text>
                    </View>
                  ) : null}
                  <Ionicons name="chevron-forward" size={16} color={textSub} />
                </Pressable>
              </AnimatedCard>
            ))}
          </View>
        </View>

        {/* Footer version */}
        <View style={{ alignItems: "center", marginTop: 32 }}>
          <Text style={{ fontSize: 12, color: textSub, fontWeight: "500" }}>Connect Admin · v2.0</Text>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({});
