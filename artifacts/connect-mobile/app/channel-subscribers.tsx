import React, { useEffect, useState, useCallback, useRef } from "react";
import {
  View, Text, StyleSheet, FlatList, Pressable, ActivityIndicator,
  Alert, useColorScheme, Platform, Animated,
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

const SWIPE_THRESHOLD = -80;
const DELETE_BTN_WIDTH = 80;

function SwipeRow({ item, onDelete, onPress, colors }: {
  item: Member;
  onDelete: () => void;
  onPress: () => void;
  colors: any;
}) {
  const translateX = useRef(new Animated.Value(0)).current;
  const [open, setOpen] = useState(false);

  const handleSwipe = (dx: number) => {
    const toValue = dx < SWIPE_THRESHOLD ? -DELETE_BTN_WIDTH : 0;
    Animated.spring(translateX, { toValue, useNativeDriver: true }).start();
    setOpen(toValue < 0);
  };

  const close = () => {
    Animated.spring(translateX, { toValue: 0, useNativeDriver: true }).start();
    setOpen(false);
  };

  const name = item.user ? `${item.user.firstName}${item.user.lastName ? " " + item.user.lastName : ""}` : `#${item.userId}`;
  const sub = item.user?.username ? `@${item.user.username}` : item.user?.isOnline ? "в сети" : "был недавно";

  return (
    <View style={{ overflow: "hidden" }}>
      <View style={[styles.deleteBtn, { backgroundColor: "#FF3B30", width: DELETE_BTN_WIDTH }]}>
        <Pressable
          style={{ flex: 1, alignItems: "center", justifyContent: "center" }}
          onPress={() => { close(); onDelete(); }}
        >
          <Ionicons name="trash" size={22} color="#fff" />
          <Text style={{ color: "#fff", fontSize: 12, marginTop: 2 }}>Удалить</Text>
        </Pressable>
      </View>
      <Animated.View style={{ transform: [{ translateX }], backgroundColor: colors.surface }}>
        <Pressable
          style={({ pressed }) => [
            styles.row,
            { backgroundColor: pressed ? colors.inputBg : "transparent", borderBottomWidth: 0.5, borderBottomColor: colors.separator },
          ]}
          onPress={() => { if (open) { close(); return; } onPress(); }}
          delayLongPress={200}
          onResponderEnd={(e: any) => {
            const dx = e.nativeEvent.pageX - e.nativeEvent.locationX;
          }}
        >
          <Avatar user={item.user!} size={44} showOnline={item.user?.isOnline} />
          <View style={styles.rowInfo}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Text style={[styles.rowName, { color: colors.text }]}>{name}</Text>
              {(item.role === "admin" || item.role === "owner") && (
                <View style={[styles.roleBadge, { backgroundColor: item.role === "owner" ? colors.primary + "22" : "#30D158" + "22" }]}>
                  <Text style={[styles.roleBadgeText, { color: item.role === "owner" ? colors.primary : "#30D158" }]}>
                    {item.role === "owner" ? "Владелец" : "Админ"}
                  </Text>
                </View>
              )}
            </View>
            <Text style={[styles.rowSub, { color: item.user?.isOnline ? "#30D158" : colors.textSecondary }]}>{sub}</Text>
          </View>
          <Pressable
            hitSlop={16}
            onPress={() => {
              Haptics.selectionAsync();
              if (open) { close(); } else { handleSwipe(-DELETE_BTN_WIDTH - 1); }
            }}
          >
            <Ionicons name="ellipsis-horizontal" size={20} color={colors.textSecondary} />
          </Pressable>
        </Pressable>
      </Animated.View>
    </View>
  );
}

export default function ChannelSubscribersScreen() {
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? "light"];
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { user } = useAuth();
  const { chatId } = useLocalSearchParams<{ chatId: string }>();

  const [members, setMembers] = useState<Member[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const data = await api.get<Member[]>(`/chats/${chatId}/admin-members`);
      setMembers(data);
    } catch {}
    setLoading(false);
  }, [chatId]);

  useEffect(() => { load(); }, [load]);

  const handleKick = (item: Member) => {
    const name = item.user ? `${item.user.firstName}${item.user.lastName ? " " + item.user.lastName : ""}` : `#${item.userId}`;
    Alert.alert(
      "Удалить подписчика",
      `Удалить ${name} из канала?`,
      [
        { text: "Отмена", style: "cancel" },
        {
          text: "Удалить", style: "destructive", onPress: async () => {
            try {
              await api.delete(`/chats/${chatId}/members/${item.userId}`);
              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
              setMembers(prev => prev.filter(m => m.userId !== item.userId));
            } catch (e: any) {
              Alert.alert("Ошибка", e?.message || "Не удалось удалить");
            }
          }
        },
      ]
    );
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={[styles.header, { paddingTop: insets.top, backgroundColor: colors.surface, borderBottomColor: colors.separator }]}>
        <Pressable onPress={() => router.back()} hitSlop={12} style={styles.backBtn}>
          <Ionicons name={Platform.OS === "ios" ? "chevron-back" : "arrow-back"} size={24} color={colors.primary} />
        </Pressable>
        <Text style={[styles.headerTitle, { color: colors.text }]}>Подписчики</Text>
        <View style={{ width: 40 }} />
      </View>

      {loading ? (
        <ActivityIndicator style={{ flex: 1 }} color={colors.primary} />
      ) : (
        <FlatList
          data={members}
          keyExtractor={item => String(item.userId)}
          renderItem={({ item }) => {
            const isMe = item.userId === user?.id;
            const canKick = item.role !== "owner" && !isMe;
            return (
              <SwipeRow
                item={item}
                colors={colors}
                onPress={() => {
                  if (isMe || !item.user) return;
                  router.push({ pathname: "/user-profile", params: { userId: String(item.userId), name: item.user.firstName, chatId } } as any);
                }}
                onDelete={canKick ? () => handleKick(item) : () => {}}
              />
            );
          }}
          contentContainerStyle={{ paddingBottom: insets.bottom + 20 }}
          ListEmptyComponent={<Text style={[styles.empty, { color: colors.textSecondary }]}>Нет подписчиков</Text>}
          ListHeaderComponent={
            <Text style={[styles.sectionHeader, { color: colors.textSecondary }]}>
              ПОДПИСЧИКИ — {members.length}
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
  roleBadge: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 8 },
  roleBadgeText: { fontSize: 11, fontWeight: "600" },
  deleteBtn: {
    position: "absolute", right: 0, top: 0, bottom: 0,
    alignItems: "center", justifyContent: "center",
  },
  empty: { textAlign: "center", marginTop: 40, fontSize: 15 },
});
