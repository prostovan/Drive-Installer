import React, { useEffect, useState, useCallback } from "react";
import {
  View, Text, StyleSheet, FlatList, Pressable,
  useColorScheme, ActivityIndicator, Alert,
} from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import Colors from "@/constants/colors";
import { api, ApiUser, getMediaUrl } from "@/lib/api";
import { Avatar } from "@/components/Avatar";
import { getAvatarColor } from "@/lib/utils";

export default function BlockedUsersScreen() {
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? "light"];
  const isDark = colorScheme === "dark";
  const insets = useSafeAreaInsets();
  const router = useRouter();

  const [blocked, setBlocked] = useState<ApiUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [unblocking, setUnblocking] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await api.get<ApiUser[]>("/blocks");
      setBlocked(data);
    } catch {
      Alert.alert("Ошибка", "Не удалось загрузить список");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const handleUnblock = (user: ApiUser) => {
    Alert.alert(
      "Разблокировать",
      `Разблокировать ${user.firstName}${user.lastName ? " " + user.lastName : ""}?`,
      [
        { text: "Отмена", style: "cancel" },
        {
          text: "Разблокировать",
          style: "destructive",
          onPress: async () => {
            setUnblocking(user.id);
            try {
              await api.delete(`/blocks/${user.id}`);
              setBlocked(prev => prev.filter(u => u.id !== user.id));
            } catch {
              Alert.alert("Ошибка", "Не удалось разблокировать");
            } finally {
              setUnblocking(null);
            }
          },
        },
      ]
    );
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={[styles.header, { paddingTop: insets.top + 12, backgroundColor: colors.surface, borderBottomColor: colors.separator }]}>
        <Pressable onPress={() => router.back()} style={styles.backBtn} hitSlop={10}>
          <Ionicons name="chevron-back" size={24} color={colors.primary} />
        </Pressable>
        <Text style={[styles.title, { color: colors.text }]}>Заблокированные</Text>
        <View style={{ width: 36 }} />
      </View>

      {loading ? (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      ) : blocked.length === 0 ? (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 10 }}>
          <Ionicons name="shield-checkmark-outline" size={56} color={colors.textSecondary} />
          <Text style={{ color: colors.textSecondary, fontSize: 16, fontFamily: "Inter_500Medium" }}>
            Нет заблокированных
          </Text>
        </View>
      ) : (
        <FlatList
          data={blocked}
          keyExtractor={u => String(u.id)}
          contentContainerStyle={{ paddingTop: 10, paddingBottom: insets.bottom + 20 }}
          ItemSeparatorComponent={() => (
            <View style={{ height: 1, backgroundColor: colors.separator, marginLeft: 76 }} />
          )}
          renderItem={({ item }) => {
            const fullName = `${item.firstName}${item.lastName ? " " + item.lastName : ""}`;
            return (
              <View style={[styles.row, { backgroundColor: colors.surface }]}>
                <Avatar
                  user={{ id: item.id, firstName: item.firstName, lastName: item.lastName, avatarUrl: item.avatarUrl, isOnline: false }}
                  size={48}
                  showOnline={false}
                />
                <View style={styles.rowInfo}>
                  <Text style={[styles.rowName, { color: colors.text }]} numberOfLines={1}>{fullName}</Text>
                  {item.username ? (
                    <Text style={[styles.rowSub, { color: colors.textSecondary }]}>@{item.username}</Text>
                  ) : null}
                </View>
                <Pressable
                  onPress={() => handleUnblock(item)}
                  disabled={unblocking === item.id}
                  style={[styles.unblockBtn, { backgroundColor: colors.destructive + "18" }]}
                >
                  {unblocking === item.id ? (
                    <ActivityIndicator size="small" color={colors.destructive} />
                  ) : (
                    <Text style={{ color: colors.destructive, fontSize: 13, fontFamily: "Inter_600SemiBold" }}>Разбл.</Text>
                  )}
                </Pressable>
              </View>
            );
          }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: "row", alignItems: "center",
    paddingHorizontal: 16, paddingBottom: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  backBtn: { width: 36, height: 36, alignItems: "center", justifyContent: "center" },
  title: { flex: 1, textAlign: "center", fontSize: 17, fontFamily: "Inter_700Bold" },
  row: {
    flexDirection: "row", alignItems: "center",
    paddingHorizontal: 16, paddingVertical: 10, gap: 12,
  },
  rowInfo: { flex: 1, gap: 2 },
  rowName: { fontSize: 16, fontFamily: "Inter_600SemiBold" },
  rowSub: { fontSize: 13, fontFamily: "Inter_400Regular" },
  unblockBtn: {
    paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8,
  },
});
