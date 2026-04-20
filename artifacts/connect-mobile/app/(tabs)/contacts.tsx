import React, { useState, useCallback, useEffect, useMemo } from "react";
import {
  View, Text, StyleSheet, TextInput, Pressable,
  useColorScheme, Platform, ActivityIndicator, RefreshControl,
  Alert, Modal,
} from "react-native";
import { FlashList } from "@shopify/flash-list";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Feather, Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import Colors from "@/constants/colors";
import { Avatar } from "@/components/Avatar";
import { api, ApiUser } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatLastSeen } from "@/lib/utils";
import { getCachedMessages, setCachedMessages } from "@/lib/messageCache";
import { setCachedUser } from "@/lib/userCache";

type Contact = { id: number; userId: number; contactUserId: number; user: ApiUser; createdAt: string };

export default function ContactsScreen() {
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? "light"];
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { user } = useAuth();
  const [search, setSearch] = useState("");
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const isWeb = Platform.OS === "web";

  const [addModalVisible, setAddModalVisible] = useState(false);
  const [addSearch, setAddSearch] = useState("");
  const [addResults, setAddResults] = useState<ApiUser[]>([]);
  const [addLoading, setAddLoading] = useState(false);
  const [adding, setAdding] = useState<number | null>(null);

  const loadContacts = useCallback(async () => {
    try {
      const data = await api.get<Contact[]>("/contacts");
      setContacts(data);
    } catch {
      setContacts([]);
    }
  }, []);

  useEffect(() => {
    loadContacts().finally(() => setLoading(false));
  }, []);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await loadContacts();
    setRefreshing(false);
  }, [loadContacts]);

  const filtered = useMemo(
    () => search.trim()
      ? contacts.filter(c =>
          `${c.user.firstName} ${c.user.lastName || ""}`.toLowerCase().includes(search.toLowerCase()) ||
          (c.user.username || "").toLowerCase().includes(search.toLowerCase())
        )
      : contacts,
    [contacts, search],
  );

  const openChat = useCallback(async (contact: Contact) => {
    Haptics.selectionAsync();
    // Cache user data so profile opens instantly if navigated to
    setCachedUser(contact.user);
    try {
      const chat = await api.post<{ id: number }>("/chats", { type: "direct", userId: contact.contactUserId });
      const chatId = chat.id;
      // Preload messages while navigation happens
      if (getCachedMessages(chatId).length === 0) {
        api.get<any[]>(`/chats/${chatId}/messages`).then(msgs => setCachedMessages(chatId, msgs)).catch(() => {});
      }
      router.push({ pathname: "/chat/[id]", params: { id: String(chatId), name: `${contact.user.firstName} ${contact.user.lastName || ""}`.trim() } });
    } catch {}
  }, [router]);

  const deleteContact = useCallback(async (contact: Contact) => {
    Alert.alert(
      "Удалить контакт",
      `Удалить ${contact.user.firstName} из контактов?`,
      [
        { text: "Отмена", style: "cancel" },
        {
          text: "Удалить", style: "destructive",
          onPress: async () => {
            try {
              await api.delete(`/contacts/${contact.contactUserId}`);
              setContacts(prev => prev.filter(c => c.id !== contact.id));
              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            } catch {
              Alert.alert("Ошибка", "Не удалось удалить контакт");
            }
          },
        },
      ]
    );
  }, []);

  const searchAddContact = useCallback(async (q: string) => {
    setAddSearch(q);
    if (!q.trim()) { setAddResults([]); return; }
    setAddLoading(true);
    try {
      const data = await api.get<ApiUser[]>(`/users/search?q=${encodeURIComponent(q.trim())}`);
      const contactIds = new Set(contacts.map(c => c.contactUserId));
      setAddResults(data.filter(u => u.id !== user?.id && !contactIds.has(u.id)));
    } catch {
      setAddResults([]);
    } finally {
      setAddLoading(false);
    }
  }, [contacts, user?.id]);

  const addContact = useCallback(async (u: ApiUser) => {
    setAdding(u.id);
    try {
      const contact = await api.post<Contact>("/contacts", { userId: u.id });
      setContacts(prev => [...prev, contact]);
      setAddResults(prev => prev.filter(r => r.id !== u.id));
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch {
      Alert.alert("Ошибка", "Не удалось добавить контакт");
    } finally {
      setAdding(null);
    }
  }, []);

  const statusText = useCallback((u: ApiUser) => {
    if (u.isOnline) return "в сети";
    if (u.lastSeen) return formatLastSeen(u.lastSeen);
    return u.bio || "";
  }, []);

  const ContactSeparator = useCallback(
    () => <View style={[styles.separator, { backgroundColor: colors.separator, marginLeft: 80 }]} />,
    [colors.separator],
  );
  const AddSeparator = useCallback(
    () => <View style={[styles.separator, { backgroundColor: colors.separator, marginLeft: 74 }]} />,
    [colors.separator],
  );

  const renderContact = useCallback(({ item }: { item: Contact }) => (
    <Pressable
      style={({ pressed }) => [styles.contactRow, { backgroundColor: pressed ? colors.inputBg : colors.surface }]}
      onPressIn={() => { if (Platform.OS !== "web") Haptics.selectionAsync(); }}
      onPress={() => openChat(item)}
      onLongPress={() => { deleteContact(item); }}
      delayLongPress={200}
    >
      <Avatar user={item.user} size={46} showOnline={item.user.isOnline} />
      <View style={styles.contactInfo}>
        <Text style={[styles.contactName, { color: colors.text }]}>
          {item.user.firstName} {item.user.lastName || ""}
        </Text>
        <Text style={[styles.contactStatus, { color: item.user.isOnline ? colors.online : colors.textSecondary }]} numberOfLines={1}>
          {statusText(item.user)}
        </Text>
      </View>
      <Pressable
        style={[styles.callBtn, { backgroundColor: colors.inputBg }]}
        onPress={() => {
          Haptics.selectionAsync();
          deleteContact(item);
        }}
      >
        <Feather name="user-minus" size={18} color={colors.textSecondary} />
      </Pressable>
    </Pressable>
  ), [colors, openChat, deleteContact, statusText]);

  const renderAddResult = useCallback(({ item: u }: { item: ApiUser }) => (
    <View style={[styles.contactRow, { backgroundColor: colors.surface }]}>
      <Avatar user={u} size={46} showOnline={u.isOnline} />
      <View style={styles.contactInfo}>
        <Text style={[styles.contactName, { color: colors.text }]}>{u.firstName} {u.lastName || ""}</Text>
        {u.username
          ? <Text style={[styles.contactStatus, { color: colors.primary }]}>@{u.username}</Text>
          : <Text style={[styles.contactStatus, { color: u.isOnline ? colors.online : colors.textSecondary }]}>{statusText(u)}</Text>
        }
      </View>
      <Pressable
        style={[styles.callBtn, { backgroundColor: colors.primary }]}
        onPress={() => addContact(u)}
        disabled={adding === u.id}
      >
        {adding === u.id
          ? <ActivityIndicator size="small" color="#fff" />
          : <Ionicons name="person-add" size={18} color="#fff" />
        }
      </Pressable>
    </View>
  ), [colors, addContact, adding, statusText]);

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={[styles.header, { paddingTop: isWeb ? 67 : insets.top + 8, backgroundColor: colors.surface, borderBottomColor: colors.separator }]}>
        <Text style={[styles.title, { color: colors.text }]}>Контакты</Text>
        <Pressable style={[styles.iconBtn, { backgroundColor: colors.inputBg }]} onPress={() => setAddModalVisible(true)}>
          <Ionicons name="person-add-outline" size={18} color={colors.primary} />
        </Pressable>
      </View>

      <View style={[styles.searchContainer, { backgroundColor: colors.surface, borderBottomColor: colors.separator }]}>
        <View style={[styles.searchBar, { backgroundColor: colors.inputBg }]}>
          <Feather name="search" size={16} color={colors.placeholder} />
          <TextInput
            style={[styles.searchInput, { color: colors.text, fontFamily: "Inter_400Regular" }]}
            placeholder="Поиск контактов..."
            placeholderTextColor={colors.placeholder}
            value={search}
            onChangeText={setSearch}
          />
          {search.length > 0 && (
            <Pressable onPress={() => setSearch("")}>
              <Ionicons name="close-circle" size={16} color={colors.placeholder} />
            </Pressable>
          )}
        </View>
      </View>

      {loading ? (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      ) : (
        <FlashList
          data={filtered}
          keyExtractor={(item) => String(item.id)}
          style={{ backgroundColor: colors.surface }}
          contentInsetAdjustmentBehavior="automatic"
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
          ListHeaderComponent={filtered.length > 0 ? (
            <View style={[styles.sectionHeader, { backgroundColor: colors.background }]}>
              <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>КОНТАКТЫ В CONNECT — {filtered.length}</Text>
            </View>
          ) : null}
          ItemSeparatorComponent={ContactSeparator}
          renderItem={renderContact}
          ListEmptyComponent={
            <View style={styles.empty}>
              <Ionicons name="people-outline" size={60} color={colors.textSecondary} />
              <Text style={[styles.emptyTitle, { color: colors.text }]}>Нет контактов</Text>
              <Text style={[styles.emptyText, { color: colors.textSecondary }]}>
                Нажмите + чтобы добавить контакт
              </Text>
            </View>
          }
          ListFooterComponent={
            <View>
              <View style={[styles.sectionHeader, { backgroundColor: colors.background }]}>
                <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>ПРИГЛАСИТЬ ДРУЗЕЙ</Text>
              </View>
              <Pressable style={[styles.inviteRow, { backgroundColor: colors.surface }]}>
                <View style={[styles.inviteIcon, { backgroundColor: colors.primary }]}>
                  <Feather name="share" size={20} color="#fff" />
                </View>
                <View style={styles.contactInfo}>
                  <Text style={[styles.contactName, { color: colors.text }]}>Пригласить в Connect</Text>
                  <Text style={[styles.contactStatus, { color: colors.textSecondary }]}>Поделитесь ссылкой с друзьями</Text>
                </View>
                <Feather name="chevron-right" size={18} color={colors.textSecondary} />
              </Pressable>
            </View>
          }
          contentContainerStyle={{ paddingBottom: isWeb ? 34 : 0 }}
        />
      )}

      <Modal
        visible={addModalVisible}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setAddModalVisible(false)}
      >
        <View style={[styles.modalContainer, { backgroundColor: colors.background }]}>
          <View style={[styles.modalHeader, { backgroundColor: colors.surface, borderBottomColor: colors.separator }]}>
            <Pressable onPress={() => { setAddModalVisible(false); setAddSearch(""); setAddResults([]); }}>
              <Text style={[styles.modalCancel, { color: colors.primary }]}>Отмена</Text>
            </Pressable>
            <Text style={[styles.modalTitle, { color: colors.text }]}>Добавить контакт</Text>
            <View style={{ width: 60 }} />
          </View>
          <View style={[styles.searchContainer, { backgroundColor: colors.surface, borderBottomColor: colors.separator }]}>
            <View style={[styles.searchBar, { backgroundColor: colors.inputBg }]}>
              <Feather name="search" size={16} color={colors.placeholder} />
              <TextInput
                style={[styles.searchInput, { color: colors.text, fontFamily: "Inter_400Regular" }]}
                placeholder="Имя, юзернейм или телефон..."
                placeholderTextColor={colors.placeholder}
                value={addSearch}
                onChangeText={searchAddContact}
                autoFocus
                autoCapitalize="none"
                autoCorrect={false}
              />
              {addLoading && <ActivityIndicator size="small" color={colors.primary} />}
            </View>
          </View>
          <FlashList
            data={addResults}
            keyExtractor={u => String(u.id)}
            style={{ backgroundColor: colors.surface }}
            renderItem={renderAddResult}
            ItemSeparatorComponent={AddSeparator}
            ListEmptyComponent={
              addSearch.length > 0 && !addLoading ? (
                <View style={styles.empty}>
                  <Text style={[styles.emptyTitle, { color: colors.text }]}>Никого не найдено</Text>
                </View>
              ) : addSearch.length === 0 ? (
                <View style={styles.empty}>
                  <Text style={[styles.emptyText, { color: colors.textSecondary }]}>Введите имя или юзернейм</Text>
                </View>
              ) : null
            }
          />
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between", paddingHorizontal: 16, paddingBottom: 12, borderBottomWidth: 0.5 },
  title: { fontSize: 28, fontFamily: "Inter_700Bold" },
  iconBtn: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
  searchContainer: { paddingHorizontal: 16, paddingVertical: 8, borderBottomWidth: 0.5 },
  searchBar: { flexDirection: "row", alignItems: "center", borderRadius: 10, paddingHorizontal: 10, gap: 8, height: 36 },
  searchInput: { flex: 1, fontSize: 15 },
  sectionHeader: { paddingHorizontal: 16, paddingVertical: 6 },
  sectionTitle: { fontSize: 12, fontFamily: "Inter_600SemiBold", letterSpacing: 0.5 },
  contactRow: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 10, gap: 12 },
  contactInfo: { flex: 1, gap: 2 },
  contactName: { fontSize: 16, fontFamily: "Inter_600SemiBold" },
  contactStatus: { fontSize: 13, fontFamily: "Inter_400Regular" },
  separator: { height: 0.5 },
  callBtn: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
  inviteRow: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 10, gap: 12 },
  inviteIcon: { width: 46, height: 46, borderRadius: 23, alignItems: "center", justifyContent: "center" },
  empty: { alignItems: "center", justifyContent: "center", paddingTop: 80, paddingHorizontal: 40, gap: 12 },
  emptyTitle: { fontSize: 18, fontFamily: "Inter_600SemiBold" },
  emptyText: { fontSize: 14, fontFamily: "Inter_400Regular", textAlign: "center", lineHeight: 20 },
  modalContainer: { flex: 1 },
  modalHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: 0.5 },
  modalTitle: { fontSize: 17, fontFamily: "Inter_600SemiBold" },
  modalCancel: { fontSize: 16, fontFamily: "Inter_400Regular" },
});
