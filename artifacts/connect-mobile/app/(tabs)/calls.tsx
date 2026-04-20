import React, { useState, useCallback } from "react";
import {
  View, Text, StyleSheet, Pressable,
  useColorScheme, Platform, RefreshControl,
} from "react-native";
import { FlashList } from "@shopify/flash-list";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useFocusEffect, useRouter } from "expo-router";
import { Ionicons, Feather } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import Colors from "@/constants/colors";
import { Avatar } from "@/components/Avatar";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { getMediaUrl } from "@/lib/api";

type ApiCall = {
  id: number;
  callerId: number;
  receiverId: number;
  caller: { id: number; firstName: string; lastName?: string; avatarUrl?: string } | null;
  receiver: { id: number; firstName: string; lastName?: string; avatarUrl?: string } | null;
  type: "audio" | "video";
  status: "missed" | "completed" | "declined";
  duration: number | null;
  startedAt: string | null;
  createdAt: string;
};

function formatDuration(seconds: number | null): string {
  if (!seconds) return "";
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  if (m === 0) return `${s} сек`;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function formatDate(dateStr: string): string {
  const d = new Date(dateStr);
  const now = new Date();
  const diff = now.getTime() - d.getTime();
  const oneDay = 86400000;
  if (diff < oneDay && d.getDate() === now.getDate()) {
    return d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  }
  if (diff < 7 * oneDay) {
    return d.toLocaleDateString("ru-RU", { weekday: "short" });
  }
  return d.toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
}

export default function CallsScreen() {
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? "light"];
  const insets = useSafeAreaInsets();
  const isWeb = Platform.OS === "web";
  const router = useRouter();
  const { user } = useAuth();

  const [calls, setCalls] = useState<ApiCall[]>([]);
  const [refreshing, setRefreshing] = useState(false);

  const loadCalls = useCallback(async () => {
    try {
      const data = await api.get<ApiCall[]>("/calls");
      setCalls(data);
    } catch {}
  }, []);

  useFocusEffect(useCallback(() => { loadCalls(); }, [loadCalls]));

  const onRefresh = async () => {
    setRefreshing(true);
    await loadCalls();
    setRefreshing(false);
  };

  const getOtherUser = useCallback((call: ApiCall) => {
    if (call.callerId === user?.id) return call.receiver;
    return call.caller;
  }, [user?.id]);

  const isOutgoing = useCallback((call: ApiCall) => call.callerId === user?.id, [user?.id]);
  const isMissed = useCallback((call: ApiCall) => call.status === "missed", []);

  const handleCallBack = useCallback((call: ApiCall) => {
    if (Platform.OS !== "web") Haptics.selectionAsync();
    const other = getOtherUser(call);
    if (!other) return;
    const chatId = call.callerId === user?.id ? call.receiverId : call.callerId;
    router.push({
      pathname: "/call",
      params: {
        chatId: String(chatId),
        callerId: String(other.id),
        callerName: `${other.firstName}${other.lastName ? " " + other.lastName : ""}`,
        callerAvatar: other.avatarUrl ? getMediaUrl(other.avatarUrl) : "",
        callType: call.type,
        outgoing: "true",
      },
    });
  }, [getOtherUser, user?.id, router]);

  const renderItem = useCallback(({ item }: { item: ApiCall }) => {
    const other = getOtherUser(item);
    if (!other) return null;
    const name = `${other.firstName}${other.lastName ? " " + other.lastName : ""}`;
    const outgoing = isOutgoing(item);
    const missed = isMissed(item);
    const arrowColor = missed ? "#FF3B30" : outgoing ? colors.textSecondary : "#34C759";
    const nameColor = missed ? "#FF3B30" : colors.text;

    return (
      <Pressable
        style={[styles.callItem, { borderBottomColor: colors.separator }]}
        onPress={() => handleCallBack(item)}
        android_ripple={{ color: colors.inputBg }}
      >
        <Avatar
          user={{ id: other.id, firstName: other.firstName, avatarUrl: other.avatarUrl }}
          size={48}
        />
        <View style={styles.callInfo}>
          <Text style={[styles.callName, { color: nameColor }]} numberOfLines={1}>{name}</Text>
          <View style={styles.callMeta}>
            <Ionicons
              name={outgoing ? "arrow-up" : "arrow-down"}
              size={12}
              color={arrowColor}
              style={{ marginRight: 4 }}
            />
            <Ionicons
              name={item.type === "video" ? "videocam" : "call"}
              size={12}
              color={colors.textSecondary}
              style={{ marginRight: 4 }}
            />
            <Text style={[styles.callStatus, { color: colors.textSecondary }]}>
              {missed ? "Пропущен" : outgoing ? "Исходящий" : "Входящий"}
              {item.duration ? ` · ${formatDuration(item.duration)}` : ""}
            </Text>
          </View>
        </View>
        <View style={styles.callRight}>
          <Text style={[styles.callTime, { color: colors.textSecondary }]}>
            {formatDate(item.createdAt)}
          </Text>
          <Pressable
            style={[styles.callBackBtn, { backgroundColor: colors.inputBg }]}
            onPress={() => handleCallBack(item)}
            hitSlop={8}
          >
            <Ionicons
              name={item.type === "video" ? "videocam-outline" : "call-outline"}
              size={16}
              color={colors.primary}
            />
          </Pressable>
        </View>
      </Pressable>
    );
  }, [getOtherUser, isOutgoing, isMissed, handleCallBack, colors]);

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={[styles.header, {
        paddingTop: isWeb ? 67 : insets.top + 8,
        backgroundColor: colors.surface,
        borderBottomColor: colors.separator,
      }]}>
        <Text style={[styles.title, { color: colors.text }]}>Звонки</Text>
        <Pressable
          style={[styles.iconBtn, { backgroundColor: colors.inputBg }]}
          onPress={() => Haptics.selectionAsync()}
        >
          <Ionicons name="call-outline" size={18} color={colors.primary} />
        </Pressable>
      </View>

      <FlashList
        data={calls}
        keyExtractor={(item) => String(item.id)}
        style={{ backgroundColor: colors.surface }}
        contentInsetAdjustmentBehavior="automatic"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Feather name="phone-missed" size={60} color={colors.textSecondary} />
            <Text style={[styles.emptyTitle, { color: colors.text }]}>Нет звонков</Text>
            <Text style={[styles.emptyText, { color: colors.textSecondary }]}>
              История звонков появится здесь
            </Text>
          </View>
        }
        contentContainerStyle={calls.length === 0 ? { flex: 1 } : { paddingBottom: isWeb ? 34 : 0 }}
        renderItem={renderItem}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  title: { fontSize: 28, fontFamily: "Inter_700Bold" },
  iconBtn: {
    width: 34, height: 34, borderRadius: 17,
    alignItems: "center", justifyContent: "center",
  },
  callItem: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 12,
  },
  callInfo: { flex: 1, minWidth: 0 },
  callName: { fontSize: 16, fontFamily: "Inter_500Medium", marginBottom: 3 },
  callMeta: { flexDirection: "row", alignItems: "center" },
  callStatus: { fontSize: 13, fontFamily: "Inter_400Regular" },
  callRight: { alignItems: "flex-end", gap: 8 },
  callTime: { fontSize: 12, fontFamily: "Inter_400Regular" },
  callBackBtn: {
    width: 32, height: 32, borderRadius: 16,
    alignItems: "center", justifyContent: "center",
  },
  empty: {
    flex: 1, alignItems: "center", justifyContent: "center", gap: 12, padding: 40,
  },
  emptyTitle: { fontSize: 20, fontFamily: "Inter_600SemiBold" },
  emptyText: { fontSize: 14, fontFamily: "Inter_400Regular", textAlign: "center" },
});
