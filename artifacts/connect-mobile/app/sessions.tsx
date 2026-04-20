import React, { useState, useCallback, useEffect } from "react";
import {
  View, Text, StyleSheet, ScrollView, Pressable,
  useColorScheme, Alert, ActivityIndicator,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Feather, Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import Colors from "@/constants/colors";
import { api } from "@/lib/api";

type Session = {
  id: number;
  deviceName: string;
  platform: string;
  osVersion: string | null;
  appVersion: string | null;
  ip: string | null;
  country: string | null;
  city: string | null;
  lastSeen: string;
  isCurrent: boolean;
};

export default function SessionsScreen() {
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? "light"];
  const insets = useSafeAreaInsets();
  const router = useRouter();

  const [sessions, setSessions] = useState<Session[]>([]);
  const [loading, setLoading] = useState(true);

  const loadSessions = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.get<Session[]>("/sessions");
      setSessions(data);
    } catch {
      setSessions([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadSessions(); }, [loadSessions]);

  const terminateSession = useCallback((id: number, name: string) => {
    Alert.alert("Завершить сеанс", `Выйти с устройства «${name}»?`, [
      { text: "Отмена", style: "cancel" },
      {
        text: "Завершить", style: "destructive",
        onPress: async () => {
          try {
            await api.delete(`/sessions/${id}`);
            setSessions(prev => prev.filter(s => s.id !== id));
          } catch {
            Alert.alert("Ошибка", "Не удалось завершить сеанс");
          }
        },
      },
    ]);
  }, []);

  const terminateAll = useCallback(() => {
    Alert.alert(
      "Завершить другие сеансы?",
      "Выйти на всех устройствах, кроме текущего?",
      [
        { text: "Отмена", style: "cancel" },
        {
          text: "Завершить", style: "destructive",
          onPress: async () => {
            try {
              await api.delete("/sessions");
              setSessions(prev => prev.filter(s => s.isCurrent));
            } catch {
              Alert.alert("Ошибка", "Не удалось завершить сеансы");
            }
          },
        },
      ]
    );
  }, []);

  const isMobile = (platform: string) => {
    const p = platform.toLowerCase();
    return p.includes("ios") || p.includes("android") || p.includes("ipad");
  };

  const formatLastSeen = (dateStr: string) => {
    const d = new Date(dateStr);
    const diffDays = Math.floor((Date.now() - d.getTime()) / 86400000);
    if (diffDays === 0) return `сегодня в ${d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}`;
    if (diffDays === 1) return `вчера в ${d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}`;
    return d.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", year: "2-digit" });
  };

  const DeviceIcon = ({ platform }: { platform: string }) => (
    <View style={s.devIconWrap}>
      <Feather name={isMobile(platform) ? "smartphone" : "monitor"} size={20} color="#fff" />
    </View>
  );

  const current = sessions.find(ss => ss.isCurrent);
  const others  = sessions.filter(ss => !ss.isCurrent);

  return (
    <View style={[s.screen, { backgroundColor: colors.background }]}>

      {/* Header */}
      <View style={[s.header, { borderBottomColor: colors.separator, paddingTop: insets.top + 4 }]}>
        <Pressable onPress={() => router.back()} style={s.headerBtn} hitSlop={10}>
          <Feather name="chevron-left" size={26} color={colors.primary} />
        </Pressable>
        <Text style={[s.headerTitle, { color: colors.text }]}>Устройства</Text>
        <View style={s.headerBtn} />
      </View>

      {loading ? (
        <ActivityIndicator style={{ marginTop: 60 }} color={colors.primary} />
      ) : (
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingBottom: insets.bottom + 28 }}
        >
          {/* Illustration */}
          <View style={s.illustrationWrap}>
            <Text style={s.illustrationEmoji}>💻</Text>
          </View>
          <Text style={[s.illustrationText, { color: colors.textSecondary }]}>
            Вы можете подключить{" "}
            <Text style={{ color: colors.primary }}>компьютер</Text>
            {" "}или{" "}
            <Text style={{ color: colors.primary }}>браузер</Text>
            {" "}с помощью QR-кода.
          </Text>

          {/* Connect button */}
          <Pressable
            style={({ pressed }) => [s.connectBtn, { backgroundColor: colors.primary, opacity: pressed ? 0.85 : 1 }]}
            onPress={() => router.push("/qr-scanner" as any)}
          >
            <Ionicons name="qr-code-outline" size={20} color="#fff" style={{ marginRight: 8 }} />
            <Text style={s.connectBtnText}>Подключить устройство</Text>
          </Pressable>

          {/* THIS DEVICE */}
          {current && (
            <View style={{ marginTop: 24, paddingHorizontal: 16 }}>
              <Text style={[s.sectionLabel, { color: colors.textSecondary }]}>ЭТО УСТРОЙСТВО</Text>
              <View style={[s.card, { backgroundColor: colors.surface }]}>
                <View style={s.devRow}>
                  <DeviceIcon platform={current.platform} />
                  <View style={{ flex: 1, marginLeft: 14 }}>
                    <Text style={[s.devName, { color: colors.text }]}>{current.deviceName}</Text>
                    <Text style={[s.devSub, { color: colors.textSecondary }]}>
                      {current.platform}{current.osVersion ? ` ${current.osVersion}` : ""}
                    </Text>
                    <Text style={[s.devSub, { color: colors.primary }]}>в сети</Text>
                  </View>
                </View>
                {others.length > 0 && (
                  <>
                    <View style={[s.cardSep, { backgroundColor: colors.separator }]} />
                    <Pressable
                      style={({ pressed }) => [s.terminateRow, pressed && { backgroundColor: colors.inputBg }]}
                      onPress={terminateAll}
                    >
                      <Text style={s.terminateText}>🤚  Завершить другие сеансы</Text>
                    </Pressable>
                  </>
                )}
              </View>
              {others.length > 0 && (
                <Text style={[s.cardHint, { color: colors.textSecondary }]}>
                  Выйти на всех устройствах, кроме текущего.
                </Text>
              )}
            </View>
          )}

          {/* ACTIVE SESSIONS */}
          {others.length > 0 && (
            <View style={{ marginTop: 24, paddingHorizontal: 16 }}>
              <Text style={[s.sectionLabel, { color: colors.textSecondary }]}>АКТИВНЫЕ СЕАНСЫ</Text>
              <View style={[s.card, { backgroundColor: colors.surface }]}>
                {others.map((item, i) => (
                  <React.Fragment key={item.id}>
                    {i > 0 && <View style={[s.cardSep, { backgroundColor: colors.separator, marginLeft: 62 }]} />}
                    <Pressable
                      style={({ pressed }) => [s.devRow, { paddingVertical: 12, paddingHorizontal: 14 }, pressed && { backgroundColor: colors.inputBg }]}
                      onLongPress={() => terminateSession(item.id, item.deviceName)}
                      onPress={() => terminateSession(item.id, item.deviceName)}
                    >
                      <DeviceIcon platform={item.platform} />
                      <View style={{ flex: 1, marginLeft: 14 }}>
                        <Text style={[s.devName, { color: colors.text }]}>{item.deviceName}</Text>
                        <Text style={[s.devSub, { color: colors.textSecondary }]}>
                          {item.platform}{item.osVersion ? ` ${item.osVersion}` : ""}
                        </Text>
                        <Text style={[s.devSub, { color: colors.textSecondary }]}>
                          {[item.city, item.country].filter(Boolean).join(", ")}
                          {(item.city || item.country) && item.ip ? " • " : ""}
                          {item.ip ? `${item.ip} • ` : ""}
                          {formatLastSeen(item.lastSeen)}
                        </Text>
                      </View>
                      <Feather name="chevron-right" size={16} color={colors.textSecondary} style={{ opacity: 0.5 }} />
                    </Pressable>
                  </React.Fragment>
                ))}
              </View>
            </View>
          )}

          {!loading && sessions.length === 0 && (
            <View style={{ alignItems: "center", marginTop: 40 }}>
              <Text style={{ color: colors.textSecondary, fontSize: 15 }}>Нет активных сеансов</Text>
            </View>
          )}
        </ScrollView>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1 },
  header: {
    flexDirection: "row", alignItems: "center",
    paddingHorizontal: 8, paddingBottom: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerBtn: { width: 56, justifyContent: "center" },
  headerTitle: { flex: 1, textAlign: "center", fontSize: 17, fontFamily: "Inter_600SemiBold" },

  illustrationWrap: { alignItems: "center", paddingTop: 28, paddingBottom: 12 },
  illustrationEmoji: { fontSize: 72 },
  illustrationText: {
    textAlign: "center", fontSize: 14, fontFamily: "Inter_400Regular",
    lineHeight: 20, paddingHorizontal: 32, marginBottom: 20,
  },

  connectBtn: {
    flexDirection: "row", alignItems: "center", justifyContent: "center",
    marginHorizontal: 20, borderRadius: 14, paddingVertical: 14,
  },
  connectBtnText: { color: "#fff", fontSize: 16, fontFamily: "Inter_600SemiBold" },

  sectionLabel: {
    fontSize: 12, fontFamily: "Inter_600SemiBold",
    letterSpacing: 0.5, marginBottom: 6, marginLeft: 4,
  },

  card: { borderRadius: 14, overflow: "hidden" },
  cardSep: { height: StyleSheet.hairlineWidth },
  cardHint: { fontSize: 13, fontFamily: "Inter_400Regular", marginTop: 6, marginLeft: 4, lineHeight: 18 },

  devRow: {
    flexDirection: "row", alignItems: "center",
    paddingVertical: 12, paddingHorizontal: 14,
  },
  devIconWrap: {
    width: 42, height: 42, borderRadius: 10,
    backgroundColor: "#2AABEE",
    alignItems: "center", justifyContent: "center",
  },
  devName: { fontSize: 15, fontFamily: "Inter_600SemiBold" },
  devSub:  { fontSize: 13, fontFamily: "Inter_400Regular", marginTop: 1 },

  terminateRow: { paddingVertical: 14, paddingHorizontal: 14 },
  terminateText: { color: "#FF3B30", fontSize: 15, fontFamily: "Inter_500Medium" },
});
