import React, { useEffect, useState, useCallback } from "react";
import {
  View, Text, StyleSheet, FlatList, Pressable, ActivityIndicator,
  Alert, useColorScheme, Platform,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import Colors from "@/constants/colors";
import { api, ApiUser } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { Avatar } from "@/components/Avatar";

type Member = {
  id: number;
  userId: number;
  role: "member" | "admin" | "owner";
  joinedAt: string;
  user: ApiUser | null;
};

export default function ChannelAdminsScreen() {
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? "light"];
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { user } = useAuth();
  const { chatId } = useLocalSearchParams<{ chatId: string }>();

  const [members, setMembers] = useState<Member[]>([]);
  const [loading, setLoading] = useState(true);
  const [myRole, setMyRole] = useState<"member" | "admin" | "owner">("member");

  const load = useCallback(async () => {
    try {
      const data = await api.get<Member[]>(`/chats/${chatId}/admin-members`);
      setMembers(data);
      const me = data.find(m => m.userId === user?.id);
      if (me) setMyRole(me.role);
    } catch {}
    setLoading(false);
  }, [chatId, user?.id]);

  useEffect(() => { load(); }, [load]);

  const admins = members.filter(m => m.role === "admin" || m.role === "owner");
  const isOwner = myRole === "owner";

  const handleDemote = (m: Member) => {
    const name = m.user ? `${m.user.firstName}${m.user.lastName ? " " + m.user.lastName : ""}` : "Пользователь";
    Alert.alert(
      "Снять с должности",
      `Снять ${name} с должности администратора?`,
      [
        { text: "Отмена", style: "cancel" },
        {
          text: "Снять", style: "destructive", onPress: async () => {
            try {
              await api.put(`/chats/${chatId}/members/${m.userId}/role`, { role: "member" });
              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
              load();
            } catch (e: any) {
              Alert.alert("Ошибка", e?.message || "Не удалось изменить роль");
            }
          }
        },
      ]
    );
  };

  const handleAddAdmin = () => {
    const candidates = members.filter(m => m.role === "member" && m.user);
    if (candidates.length === 0) {
      Alert.alert("Нет подписчиков", "Среди подписчиков нет кандидатов для назначения администратором");
      return;
    }
    const buttons = candidates.map(m => ({
      text: m.user ? `${m.user.firstName}${m.user.lastName ? " " + m.user.lastName : ""}${m.user.username ? " (@" + m.user.username + ")" : ""}` : `#${m.userId}`,
      onPress: async () => {
        try {
          await api.put(`/chats/${chatId}/members/${m.userId}/role`, { role: "admin" });
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          load();
        } catch (e: any) {
          Alert.alert("Ошибка", e?.message || "Не удалось назначить");
        }
      },
    }));
    Alert.alert("Добавить администратора", "Выберите подписчика", [
      ...buttons,
      { text: "Отмена", style: "cancel" as const },
    ]);
  };

  const renderAdmin = ({ item, index }: { item: Member; index: number }) => {
    const name = item.user ? `${item.user.firstName}${item.user.lastName ? " " + item.user.lastName : ""}` : `#${item.userId}`;
    const sub = item.user?.username ? `@${item.user.username}` : "Пользователь";
    const isMe = item.userId === user?.id;
    const canDemote = isOwner && item.role !== "owner" && !isMe;

    return (
      <Pressable
        style={({ pressed }) => [
          styles.row,
          { backgroundColor: pressed ? colors.inputBg : "transparent", borderBottomWidth: 0.5, borderBottomColor: colors.separator },
        ]}
        onLongPress={canDemote ? () => { Haptics.selectionAsync(); handleDemote(item); } : undefined}
        onPress={() => {
          if (isMe || !item.user) return;
          router.push({ pathname: "/user-profile", params: { userId: String(item.userId), name: item.user.firstName, chatId } } as any);
        }}
      >
        <Avatar user={item.user!} size={44} showOnline={item.user?.isOnline} />
        <View style={styles.rowInfo}>
          <Text style={[styles.rowName, { color: colors.text }]}>{name}{isMe ? " (вы)" : ""}</Text>
          <Text style={[styles.rowSub, { color: colors.textSecondary }]}>{sub}</Text>
        </View>
        <View style={[styles.roleBadge, { backgroundColor: item.role === "owner" ? colors.primary + "22" : "#30D158" + "22" }]}>
          <Text style={[styles.roleBadgeText, { color: item.role === "owner" ? colors.primary : "#30D158" }]}>
            {item.role === "owner" ? "Владелец" : "Админ"}
          </Text>
        </View>
        {canDemote && (
          <Pressable hitSlop={12} onPress={() => { Haptics.selectionAsync(); handleDemote(item); }}>
            <Ionicons name="remove-circle" size={20} color="#FF3B30" style={{ marginLeft: 8 }} />
          </Pressable>
        )}
      </Pressable>
    );
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={[styles.header, { paddingTop: insets.top, backgroundColor: colors.surface, borderBottomColor: colors.separator }]}>
        <Pressable onPress={() => router.back()} hitSlop={12} style={styles.backBtn}>
          <Ionicons name={Platform.OS === "ios" ? "chevron-back" : "arrow-back"} size={24} color={colors.primary} />
        </Pressable>
        <Text style={[styles.headerTitle, { color: colors.text }]}>Администраторы</Text>
        {isOwner ? (
          <Pressable onPress={handleAddAdmin} hitSlop={12} style={styles.addBtn}>
            <Ionicons name="add" size={26} color={colors.primary} />
          </Pressable>
        ) : <View style={{ width: 40 }} />}
      </View>

      {loading ? (
        <ActivityIndicator style={{ flex: 1 }} color={colors.primary} />
      ) : (
        <FlatList
          data={admins}
          keyExtractor={item => String(item.userId)}
          renderItem={renderAdmin}
          contentContainerStyle={{ paddingBottom: insets.bottom + 20 }}
          ListEmptyComponent={<Text style={[styles.empty, { color: colors.textSecondary }]}>Нет администраторов</Text>}
          ListHeaderComponent={
            <Text style={[styles.sectionHeader, { color: colors.textSecondary }]}>
              АДМИНИСТРАТОРЫ — {admins.length}
            </Text>
          }
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    paddingHorizontal: 12, paddingBottom: 12,
    borderBottomWidth: 0.5,
  },
  backBtn: { width: 40, alignItems: "flex-start" },
  addBtn: { width: 40, alignItems: "flex-end" },
  headerTitle: { fontSize: 17, fontWeight: "600" },
  sectionHeader: {
    fontSize: 13, fontWeight: "500", letterSpacing: 0.3,
    paddingHorizontal: 16, paddingVertical: 10,
  },
  row: {
    flexDirection: "row", alignItems: "center",
    paddingHorizontal: 16, paddingVertical: 10,
    gap: 12,
  },
  rowInfo: { flex: 1 },
  rowName: { fontSize: 16, fontWeight: "500" },
  rowSub: { fontSize: 13, marginTop: 1 },
  roleBadge: {
    paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8,
  },
  roleBadgeText: { fontSize: 12, fontWeight: "600" },
  empty: { textAlign: "center", marginTop: 40, fontSize: 15 },
});
