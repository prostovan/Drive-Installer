import React, { useEffect, useState, useCallback } from "react";
import {
  View, Text, StyleSheet, Pressable, FlatList,
  ActivityIndicator, useColorScheme, Alert, Image,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import Colors from "@/constants/colors";
import { api, getMediaUrl } from "@/lib/api";
import { getAvatarColor } from "@/lib/utils";

type JoinRequest = {
  id: number;
  user_id: number;
  status: string;
  created_at: string;
  first_name?: string;
  last_name?: string;
  username?: string;
  avatar_url?: string;
};

function RequestAvatar({ req, colors }: { req: JoinRequest; colors: any }) {
  const avatarUrl = req.avatar_url ? getMediaUrl(req.avatar_url) : null;
  const color = getAvatarColor(req.user_id);
  const initials = ((req.first_name || "?")[0] + (req.last_name ? req.last_name[0] : "")).toUpperCase();
  if (avatarUrl) {
    return <Image source={{ uri: avatarUrl }} style={styles.avatar} />;
  }
  return (
    <View style={[styles.avatar, { backgroundColor: color, alignItems: "center", justifyContent: "center" }]}>
      <Text style={{ color: "#fff", fontSize: 16, fontFamily: "Inter_600SemiBold" }}>{initials}</Text>
    </View>
  );
}

export default function ChannelJoinRequestsScreen() {
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? "light"];
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { chatId } = useLocalSearchParams<{ chatId: string }>();

  const [requests, setRequests] = useState<JoinRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.get<{ requests: JoinRequest[] }>(`/chats/${chatId}/join-requests`);
      setRequests(data.requests || []);
    } catch (e: any) {
      Alert.alert("Ошибка", e.message || "Не удалось загрузить заявки");
    } finally {
      setLoading(false);
    }
  }, [chatId]);

  useEffect(() => { load(); }, [load]);

  const handleAccept = async (userId: number) => {
    setActionLoading(userId);
    try {
      await api.post(`/chats/${chatId}/join-requests/${userId}/accept`, {});
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setRequests(prev => prev.filter(r => r.user_id !== userId));
    } catch (e: any) {
      Alert.alert("Ошибка", e.message || "Не удалось принять заявку");
    } finally {
      setActionLoading(null);
    }
  };

  const handleReject = async (userId: number) => {
    setActionLoading(userId);
    try {
      await api.post(`/chats/${chatId}/join-requests/${userId}/reject`, {});
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      setRequests(prev => prev.filter(r => r.user_id !== userId));
    } catch (e: any) {
      Alert.alert("Ошибка", e.message || "Не удалось отклонить заявку");
    } finally {
      setActionLoading(null);
    }
  };

  const renderItem = ({ item }: { item: JoinRequest }) => {
    const name = [item.first_name, item.last_name].filter(Boolean).join(" ") || "Пользователь";
    const isLoading = actionLoading === item.user_id;

    return (
      <View style={[styles.row, { backgroundColor: colors.surface, borderBottomColor: colors.separator }]}>
        <RequestAvatar req={item} colors={colors} />
        <View style={{ flex: 1, marginLeft: 12 }}>
          <Text style={[styles.name, { color: colors.text }]} numberOfLines={1}>{name}</Text>
          {item.username ? (
            <Text style={[styles.sub, { color: colors.textSecondary }]}>@{item.username}</Text>
          ) : null}
        </View>
        {isLoading ? (
          <ActivityIndicator color={colors.primary} />
        ) : (
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Pressable
              style={[styles.actionBtn, { backgroundColor: "#FF3B30" }]}
              onPress={() => handleReject(item.user_id)}
            >
              <Ionicons name="close" size={18} color="#fff" />
            </Pressable>
            <Pressable
              style={[styles.actionBtn, { backgroundColor: "#34C759" }]}
              onPress={() => handleAccept(item.user_id)}
            >
              <Ionicons name="checkmark" size={18} color="#fff" />
            </Pressable>
          </View>
        )}
      </View>
    );
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={[styles.header, { paddingTop: insets.top, backgroundColor: colors.surface, borderBottomColor: colors.separator }]}>
        <Pressable onPress={() => router.back()} style={styles.backBtn}>
          <Ionicons name="chevron-back" size={24} color={colors.primary} />
        </Pressable>
        <Text style={[styles.title, { color: colors.text }]}>Заявки на вступление</Text>
        <View style={{ width: 40 }} />
      </View>

      {loading ? (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : requests.length === 0 ? (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 12 }}>
          <Ionicons name="person-add-outline" size={56} color={colors.textSecondary} />
          <Text style={{ fontSize: 18, fontFamily: "Inter_600SemiBold", color: colors.text }}>Заявок нет</Text>
          <Text style={{ fontSize: 14, fontFamily: "Inter_400Regular", color: colors.textSecondary }}>
            Новые заявки будут появляться здесь
          </Text>
        </View>
      ) : (
        <FlatList
          data={requests}
          keyExtractor={(item) => String(item.id)}
          renderItem={renderItem}
          contentContainerStyle={{ paddingBottom: insets.bottom + 20 }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    paddingHorizontal: 16, paddingBottom: 12, borderBottomWidth: 0.5,
  },
  backBtn: { width: 40, alignItems: "flex-start" },
  title: { fontSize: 18, fontFamily: "Inter_600SemiBold" },
  row: {
    flexDirection: "row", alignItems: "center",
    paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 0.5,
  },
  avatar: { width: 46, height: 46, borderRadius: 23 },
  name: { fontSize: 16, fontFamily: "Inter_500Medium" },
  sub: { fontSize: 13, fontFamily: "Inter_400Regular", marginTop: 2 },
  actionBtn: {
    width: 36, height: 36, borderRadius: 18,
    alignItems: "center", justifyContent: "center",
  },
});
