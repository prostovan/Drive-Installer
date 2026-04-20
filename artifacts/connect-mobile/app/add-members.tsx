import React, { useState, useCallback, useEffect } from "react";
import {
  View, Text, StyleSheet, FlatList, TextInput, Pressable,
  useColorScheme, ActivityIndicator, Alert, Image,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons, Feather } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import Colors from "@/constants/colors";
import { api, ApiUser, ApiChat, getMediaUrl } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { getAvatarColor } from "@/lib/utils";

export default function AddMembersScreen() {
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? "light"];
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { user } = useAuth();
  const { chatId } = useLocalSearchParams<{ chatId: string }>();

  const [contacts, setContacts] = useState<ApiUser[]>([]);
  const [existingMemberIds, setExistingMemberIds] = useState<Set<number>>(new Set());
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState(false);
  const [search, setSearch] = useState("");

  useEffect(() => {
    Promise.all([
      api.get<any[]>("/contacts"),
      api.get<ApiChat>(`/chats/${chatId}`),
    ]).then(([contactData, chat]) => {
      setContacts(contactData.map((c: any) => c.user));
      const memberIds = new Set((chat.members || []).map((m: any) => m.userId));
      setExistingMemberIds(memberIds);
      setLoading(false);
    }).catch(() => setLoading(false));
  }, [chatId]);

  const toggleSelect = useCallback((uid: number) => {
    Haptics.selectionAsync();
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(uid)) next.delete(uid);
      else next.add(uid);
      return next;
    });
  }, []);

  const handleAdd = async () => {
    if (selected.size === 0) {
      Alert.alert("Выберите участников");
      return;
    }
    setAdding(true);
    try {
      await api.post(`/chats/${chatId}/members`, { userIds: Array.from(selected) });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      router.back();
    } catch (e: any) {
      Alert.alert("Ошибка", e.message || "Не удалось добавить участников");
    } finally {
      setAdding(false);
    }
  };

  const available = contacts.filter(u => !existingMemberIds.has(u.id) && u.id !== user?.id);

  const filtered = search.trim()
    ? available.filter(u =>
        `${u.firstName} ${u.lastName || ""}`.toLowerCase().includes(search.toLowerCase()) ||
        (u.username || "").toLowerCase().includes(search.toLowerCase())
      )
    : available;

  return (
    <View style={[styles.container, { backgroundColor: colors.background, paddingTop: insets.top }]}>
      <View style={[styles.header, { backgroundColor: colors.surface, borderBottomColor: colors.separator }]}>
        <Pressable onPress={() => router.back()} style={styles.backBtn}>
          <Ionicons name="chevron-back" size={24} color={colors.primary} />
        </Pressable>
        <Text style={[styles.title, { color: colors.text }]}>Добавить участников</Text>
        <Pressable
          onPress={handleAdd}
          disabled={adding || selected.size === 0}
          style={[styles.addBtn, { opacity: selected.size === 0 ? 0.4 : 1 }]}
        >
          {adding
            ? <ActivityIndicator size="small" color={colors.primary} />
            : <Text style={[styles.addBtnText, { color: colors.primary }]}>Добавить{selected.size > 0 ? ` (${selected.size})` : ""}</Text>
          }
        </Pressable>
      </View>

      <View style={[styles.searchContainer, { backgroundColor: colors.surface, borderBottomColor: colors.separator }]}>
        <View style={[styles.searchBar, { backgroundColor: colors.inputBg }]}>
          <Feather name="search" size={16} color={colors.placeholder} />
          <TextInput
            style={[styles.searchInput, { color: colors.text }]}
            placeholder="Поиск контактов..."
            placeholderTextColor={colors.placeholder}
            value={search}
            onChangeText={setSearch}
          />
        </View>
      </View>

      {loading ? (
        <View style={styles.loading}>
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      ) : (
        <FlatList
          data={filtered}
          keyExtractor={u => String(u.id)}
          renderItem={({ item }) => {
            const isSelected = selected.has(item.id);
            const avatarUrl = item.avatarUrl ? getMediaUrl(item.avatarUrl) : null;
            const avatarColor = getAvatarColor(item.id);
            return (
              <Pressable
                style={({ pressed }) => [styles.contactRow, { backgroundColor: pressed ? colors.inputBg : colors.surface, borderBottomColor: colors.separator }]}
                onPress={() => toggleSelect(item.id)}
              >
                <View>
                  {avatarUrl ? (
                    <Image source={{ uri: avatarUrl }} style={styles.avatar} />
                  ) : (
                    <View style={[styles.avatar, { backgroundColor: avatarColor, alignItems: "center", justifyContent: "center" }]}>
                      <Text style={styles.avatarInitial}>{item.firstName[0].toUpperCase()}</Text>
                    </View>
                  )}
                </View>
                <View style={styles.contactInfo}>
                  <Text style={[styles.contactName, { color: colors.text }]}>{item.firstName} {item.lastName || ""}</Text>
                  {item.username ? (
                    <Text style={[styles.contactSub, { color: colors.textSecondary }]}>@{item.username}</Text>
                  ) : null}
                </View>
                <View style={[
                  styles.checkCircle,
                  isSelected
                    ? { backgroundColor: colors.primary, borderColor: colors.primary }
                    : { backgroundColor: "transparent", borderColor: colors.textSecondary }
                ]}>
                  {isSelected && <Ionicons name="checkmark" size={16} color="#fff" />}
                </View>
              </Pressable>
            );
          }}
          ListEmptyComponent={
            <View style={styles.empty}>
              <Feather name="users" size={48} color={colors.textSecondary} style={{ opacity: 0.4 }} />
              <Text style={[styles.emptyText, { color: colors.textSecondary }]}>
                {search ? "Контакты не найдены" : available.length === 0 ? "Все контакты уже добавлены" : "Нет контактов"}
              </Text>
            </View>
          }
          style={{ backgroundColor: colors.surface }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 0.5,
  },
  backBtn: { width: 40, alignItems: "flex-start" },
  addBtn: { alignItems: "flex-end" },
  addBtnText: { fontSize: 16, fontFamily: "Inter_500Medium" },
  title: { fontSize: 18, fontFamily: "Inter_600SemiBold" },
  searchContainer: { paddingHorizontal: 16, paddingVertical: 8, borderBottomWidth: 0.5 },
  searchBar: { flexDirection: "row", alignItems: "center", borderRadius: 10, paddingHorizontal: 10, gap: 8, height: 36 },
  searchInput: { flex: 1, fontSize: 15, fontFamily: "Inter_400Regular" },
  loading: { flex: 1, alignItems: "center", justifyContent: "center" },
  contactRow: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 0.5, gap: 12 },
  avatar: { width: 44, height: 44, borderRadius: 22 },
  avatarInitial: { color: "#fff", fontSize: 18, fontFamily: "Inter_600SemiBold" },
  contactInfo: { flex: 1 },
  contactName: { fontSize: 16, fontFamily: "Inter_500Medium" },
  contactSub: { fontSize: 13, fontFamily: "Inter_400Regular", marginTop: 2 },
  checkCircle: { width: 24, height: 24, borderRadius: 12, borderWidth: 2, alignItems: "center", justifyContent: "center" },
  empty: { alignItems: "center", justifyContent: "center", paddingTop: 80, gap: 12 },
  emptyText: { fontSize: 16, fontFamily: "Inter_400Regular" },
});
