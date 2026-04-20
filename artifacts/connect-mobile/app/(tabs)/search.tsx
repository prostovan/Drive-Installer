import React, { useState, useCallback } from "react";
import {
  View, Text, StyleSheet, TextInput, Pressable,
  useColorScheme, Platform, ActivityIndicator, SectionList,
} from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Feather, Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import Colors from "@/constants/colors";
import { Avatar } from "@/components/Avatar";
import { api, ApiUser, ApiChat, getMediaUrl } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { getAvatarColor } from "@/lib/utils";
import { Image } from "expo-image";

type SearchResults = {
  users: ApiUser[];
  chats: ApiChat[];
};

export default function SearchScreen() {
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? "light"];
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { user } = useAuth();
  const [search, setSearch] = useState("");
  const [results, setResults] = useState<SearchResults>({ users: [], chats: [] });
  const [loading, setLoading] = useState(false);
  const isWeb = Platform.OS === "web";

  const doSearch = useCallback(async (q: string) => {
    if (!q.trim()) { setResults({ users: [], chats: [] }); return; }
    setLoading(true);
    try {
      const [users, chats] = await Promise.all([
        api.get<ApiUser[]>(`/users/search?q=${encodeURIComponent(q.trim())}`),
        api.get<ApiChat[]>(`/chats/search?q=${encodeURIComponent(q.trim())}`),
      ]);
      setResults({ users: users.filter(u => u.id !== user?.id), chats });
    } catch {
      setResults({ users: [], chats: [] });
    } finally {
      setLoading(false);
    }
  }, [user]);

  const onChangeSearch = (text: string) => {
    setSearch(text);
    doSearch(text);
  };

  const openUserChat = async (targetUser: ApiUser) => {
    Haptics.selectionAsync();
    try {
      const chat = await api.post<{ id: number }>("/chats", { type: "direct", userId: targetUser.id });
      router.push({ pathname: "/chat/[id]", params: { id: String(chat.id), name: `${targetUser.firstName} ${targetUser.lastName || ""}`.trim() } });
    } catch {}
  };

  const openGroupOrChannel = async (chat: ApiChat) => {
    Haptics.selectionAsync();
    if (chat.type !== "channel" && !chat.isMember) {
      try {
        await api.post(`/chats/${chat.id}/join`, {});
      } catch {}
    }
    router.push({ pathname: "/chat/[id]", params: { id: String(chat.id), name: chat.name || "", chatType: chat.type, isMember: chat.isMember ? "1" : "0" } });
  };

  const hasResults = results.users.length > 0 || results.chats.length > 0;

  const sections = [];
  if (results.users.length > 0) sections.push({ title: "Люди", data: results.users, kind: "user" as const });
  if (results.chats.length > 0) sections.push({ title: "Группы и каналы", data: results.chats, kind: "chat" as const });

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={[styles.header, { paddingTop: isWeb ? 67 : insets.top + 8, backgroundColor: colors.surface, borderBottomColor: colors.separator }]}>
        <Text style={[styles.title, { color: colors.text }]}>Поиск</Text>
      </View>

      <View style={[styles.searchContainer, { backgroundColor: colors.surface, borderBottomColor: colors.separator }]}>
        <View style={[styles.searchBar, { backgroundColor: colors.inputBg }]}>
          <Feather name="search" size={16} color={colors.placeholder} />
          <TextInput
            style={[styles.searchInput, { color: colors.text, fontFamily: "Inter_400Regular" }]}
            placeholder="@юзернейм, название группы/канала..."
            placeholderTextColor={colors.placeholder}
            value={search}
            onChangeText={onChangeSearch}
            autoFocus={false}
            autoCapitalize="none"
            autoCorrect={false}
          />
          {loading && <ActivityIndicator size="small" color={colors.primary} />}
          {search.length > 0 && !loading && (
            <Pressable onPress={() => { setSearch(""); setResults({ users: [], chats: [] }); }}>
              <Ionicons name="close-circle" size={16} color={colors.placeholder} />
            </Pressable>
          )}
        </View>
      </View>

      <SectionList
        sections={sections as any}
        keyExtractor={(item: any) => `${item.type ?? "user"}-${item.id}`}
        style={{ backgroundColor: colors.surface }}
        contentInsetAdjustmentBehavior="automatic"
        stickySectionHeadersEnabled={false}
        renderSectionHeader={({ section }: any) => (
          <View style={[styles.sectionHeader, { backgroundColor: colors.background }]}>
            <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>{section.title.toUpperCase()}</Text>
          </View>
        )}
        renderItem={({ item, section }: any) => {
          if ((section as any).kind === "user") {
            const u = item as ApiUser;
            return (
              <Pressable
                style={({ pressed }) => [styles.resultRow, { backgroundColor: pressed ? colors.inputBg : colors.surface }]}
                onPress={() => openUserChat(u)}
              >
                <Avatar user={u} size={46} showOnline={u.isOnline} />
                <View style={styles.resultContent}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                    <Text style={[styles.resultName, { color: colors.text }]}>{u.firstName} {u.lastName || ""}</Text>
                    {u.isVerified && <Ionicons name="checkmark-circle" size={15} color="#2AABEE" />}
                    {u.isScam && (
                      <View style={{ backgroundColor: "#FF3B3022", borderRadius: 4, paddingHorizontal: 4, paddingVertical: 1 }}>
                        <Text style={{ fontSize: 10, fontWeight: "700", color: "#FF3B30" }}>SCAM</Text>
                      </View>
                    )}
                  </View>
                  {u.username && <Text style={[styles.resultUsername, { color: colors.primary }]}>@{u.username}</Text>}
                  {u.bio && !u.username && <Text style={[styles.resultBio, { color: colors.textSecondary }]} numberOfLines={1}>{u.bio}</Text>}
                </View>
                <View style={[styles.actionBtn, { backgroundColor: colors.inputBg }]}>
                  <Ionicons name="chatbubble-outline" size={18} color={colors.primary} />
                </View>
              </Pressable>
            );
          } else {
            const c = item as ApiChat;
            const avatarUrl = c.avatarUrl ? getMediaUrl(c.avatarUrl) : null;
            const avatarColor = getAvatarColor(c.id);
            const memberCount = c.subscriberCount ?? c.members?.length ?? 0;
            return (
              <Pressable
                style={({ pressed }) => [styles.resultRow, { backgroundColor: pressed ? colors.inputBg : colors.surface }]}
                onPress={() => openGroupOrChannel(c)}
              >
                {avatarUrl ? (
                  <Image source={{ uri: avatarUrl }} style={[styles.groupAvatar, { borderRadius: 23 }]} contentFit="cover" cachePolicy="memory-disk" />
                ) : (
                  <View style={[styles.groupAvatar, { backgroundColor: avatarColor, borderRadius: 23, alignItems: "center", justifyContent: "center" }]}>
                    <Ionicons
                      name={c.type === "channel" ? "megaphone-outline" : "people-outline"}
                      size={22} color="#fff"
                    />
                  </View>
                )}
                <View style={styles.resultContent}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                    <Text style={[styles.resultName, { color: colors.text }]} numberOfLines={1}>{c.name}</Text>
                    {c.isVerified && (
                      <Ionicons name="checkmark-circle" size={16} color="#2AABEE" />
                    )}
                    {c.type === "channel" && !c.isVerified && (
                      <View style={[styles.badge, { backgroundColor: colors.primary + "22" }]}>
                        <Text style={[styles.badgeText, { color: colors.primary }]}>Канал</Text>
                      </View>
                    )}
                  </View>
                  {c.username
                    ? <Text style={[styles.resultUsername, { color: colors.primary }]}>@{c.username}</Text>
                    : memberCount > 0
                      ? <Text style={[styles.resultBio, { color: colors.textSecondary }]}>{memberCount} {c.type === "channel" ? "подписчиков" : "участников"}</Text>
                      : null
                  }
                  {c.description && <Text style={[styles.resultBio, { color: colors.textSecondary }]} numberOfLines={1}>{c.description}</Text>}
                </View>
                <View style={[styles.actionBtn, { backgroundColor: c.isMember ? colors.inputBg : colors.primary }]}>
                  {c.isMember
                    ? <Ionicons name="arrow-forward" size={18} color={colors.primary} />
                    : <Text style={{ color: "#fff", fontSize: 12, fontFamily: "Inter_600SemiBold" }}>Войти</Text>
                  }
                </View>
              </Pressable>
            );
          }
        }}
        ItemSeparatorComponent={() => <View style={[styles.separator, { backgroundColor: colors.separator, marginLeft: 74 }]} />}
        ListEmptyComponent={
          <View style={styles.empty}>
            {search.length === 0 ? (
              <>
                <Feather name="search" size={60} color={colors.textSecondary} />
                <Text style={[styles.emptyTitle, { color: colors.text }]}>Найдите людей и каналы</Text>
                <Text style={[styles.emptyText, { color: colors.textSecondary }]}>
                  Люди ищутся только по @юзернейму. Группы и каналы — по названию или @юзернейму
                </Text>
              </>
            ) : !loading ? (
              <>
                <Feather name="frown" size={60} color={colors.textSecondary} />
                <Text style={[styles.emptyTitle, { color: colors.text }]}>Ничего не найдено</Text>
                <Text style={[styles.emptyText, { color: colors.textSecondary }]}>Попробуйте другой запрос</Text>
              </>
            ) : null}
          </View>
        }
        contentContainerStyle={{ paddingBottom: isWeb ? 34 : 0 }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between", paddingHorizontal: 16, paddingBottom: 12, borderBottomWidth: 0.5 },
  title: { fontSize: 28, fontFamily: "Inter_700Bold" },
  searchContainer: { paddingHorizontal: 16, paddingVertical: 8, borderBottomWidth: 0.5 },
  searchBar: { flexDirection: "row", alignItems: "center", borderRadius: 10, paddingHorizontal: 10, gap: 8, height: 36 },
  searchInput: { flex: 1, fontSize: 15 },
  sectionHeader: { paddingHorizontal: 16, paddingVertical: 6 },
  sectionTitle: { fontSize: 12, fontFamily: "Inter_600SemiBold", letterSpacing: 0.5 },
  resultRow: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 10, gap: 12 },
  groupAvatar: { width: 46, height: 46 },
  resultContent: { flex: 1 },
  resultName: { fontSize: 16, fontFamily: "Inter_600SemiBold", marginBottom: 2 },
  resultUsername: { fontSize: 13, fontFamily: "Inter_500Medium", marginBottom: 1 },
  resultBio: { fontSize: 12, fontFamily: "Inter_400Regular" },
  actionBtn: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
  badge: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4 },
  badgeText: { fontSize: 11, fontFamily: "Inter_600SemiBold" },
  separator: { height: 0.5 },
  empty: { alignItems: "center", justifyContent: "center", paddingTop: 80, paddingHorizontal: 40, gap: 12 },
  emptyTitle: { fontSize: 18, fontFamily: "Inter_600SemiBold" },
  emptyText: { fontSize: 14, fontFamily: "Inter_400Regular", textAlign: "center", lineHeight: 20 },
});
