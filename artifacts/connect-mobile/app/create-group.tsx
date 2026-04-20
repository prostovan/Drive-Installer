import React, { useState, useCallback, useEffect } from "react";
import {
  View, Text, StyleSheet, FlatList, TextInput, Pressable,
  useColorScheme, ActivityIndicator, Alert, Image,
} from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons, Feather } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import Colors from "@/constants/colors";
import { api, ApiUser, getMediaUrl } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { getAvatarColor } from "@/lib/utils";

export default function CreateGroupScreen() {
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? "light"];
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { user } = useAuth();

  const [step, setStep] = useState<"select" | "name">("select");
  const [contacts, setContacts] = useState<ApiUser[]>([]);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [loading, setLoading] = useState(true);
  const [groupName, setGroupName] = useState("");
  const [creating, setCreating] = useState(false);
  const [search, setSearch] = useState("");

  useEffect(() => {
    api.get<any[]>("/contacts").then(data => {
      setContacts(data.map((c: any) => c.user));
      setLoading(false);
    }).catch(() => setLoading(false));
  }, []);

  const toggleSelect = useCallback((uid: number) => {
    Haptics.selectionAsync();
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(uid)) next.delete(uid);
      else next.add(uid);
      return next;
    });
  }, []);

  const handleNext = () => {
    if (selected.size === 0) {
      Alert.alert("Выберите участников", "Добавьте хотя бы одного участника");
      return;
    }
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setStep("name");
  };

  const handleCreate = async () => {
    const name = groupName.trim();
    if (!name) { Alert.alert("Введите название группы"); return; }
    setCreating(true);
    try {
      const chat = await api.post<any>("/chats", {
        type: "group",
        name,
        memberIds: Array.from(selected),
      });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      router.replace({ pathname: "/chat/[id]", params: { id: String(chat.id), name: chat.name } });
    } catch (e: any) {
      Alert.alert("Ошибка", e.message || "Не удалось создать группу");
    } finally {
      setCreating(false);
    }
  };

  const filtered = search.trim()
    ? contacts.filter(u =>
        `${u.firstName} ${u.lastName || ""}`.toLowerCase().includes(search.toLowerCase()) ||
        (u.username || "").toLowerCase().includes(search.toLowerCase())
      )
    : contacts;

  if (step === "name") {
    return (
      <View style={[styles.container, { backgroundColor: colors.background, paddingTop: insets.top }]}>
        <View style={[styles.header, { backgroundColor: colors.surface, borderBottomColor: colors.separator }]}>
          <Pressable onPress={() => setStep("select")} style={styles.backBtn}>
            <Ionicons name="chevron-back" size={24} color={colors.primary} />
          </Pressable>
          <Text style={[styles.title, { color: colors.text }]}>Название группы</Text>
          <View style={{ width: 40 }} />
        </View>

        <View style={[styles.nameSection, { backgroundColor: colors.surface }]}>
          <View style={[styles.groupIconPlaceholder, { backgroundColor: colors.inputBg }]}>
            <Ionicons name="people" size={36} color={colors.primary} />
          </View>
          <TextInput
            style={[styles.nameInput, { color: colors.text, borderBottomColor: colors.primary }]}
            placeholder="Название группы"
            placeholderTextColor={colors.placeholder}
            value={groupName}
            onChangeText={setGroupName}
            autoFocus
            maxLength={64}
          />
          <Text style={[styles.memberCount, { color: colors.textSecondary }]}>
            {selected.size + 1} участник{selected.size === 0 ? "" : selected.size < 4 ? "а" : "ов"}
          </Text>
        </View>

        <Pressable
          style={[styles.createBtn, { backgroundColor: colors.primary, opacity: creating ? 0.7 : 1 }]}
          onPress={handleCreate}
          disabled={creating}
        >
          {creating
            ? <ActivityIndicator color="#fff" />
            : <Text style={styles.createBtnText}>Создать группу</Text>
          }
        </Pressable>
      </View>
    );
  }

  return (
    <View style={[styles.container, { backgroundColor: colors.background, paddingTop: insets.top }]}>
      <View style={[styles.header, { backgroundColor: colors.surface, borderBottomColor: colors.separator }]}>
        <Pressable onPress={() => router.back()} style={styles.backBtn}>
          <Ionicons name="chevron-back" size={24} color={colors.primary} />
        </Pressable>
        <Text style={[styles.title, { color: colors.text }]}>Новая группа</Text>
        <Pressable onPress={handleNext} style={styles.nextBtn}>
          <Text style={[styles.nextText, { color: colors.primary }]}>Далее</Text>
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

      {selected.size > 0 && (
        <View style={[styles.selectedBar, { backgroundColor: colors.surface, borderBottomColor: colors.separator }]}>
          <Text style={[styles.selectedLabel, { color: colors.textSecondary }]}>
            Выбрано: {selected.size}
          </Text>
        </View>
      )}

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
                <View style={styles.avatarWrap}>
                  {avatarUrl ? (
                    <Image source={{ uri: avatarUrl }} style={[styles.avatar, { borderRadius: 22 }]} />
                  ) : (
                    <View style={[styles.avatar, { backgroundColor: avatarColor, borderRadius: 22, alignItems: "center", justifyContent: "center" }]}>
                      <Text style={styles.avatarInitial}>
                        {item.firstName[0].toUpperCase()}
                      </Text>
                    </View>
                  )}
                </View>
                <View style={styles.contactInfo}>
                  <Text style={[styles.contactName, { color: colors.text }]}>
                    {item.firstName} {item.lastName || ""}
                  </Text>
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
                {search ? "Контакты не найдены" : "Нет контактов"}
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
  nextBtn: { width: 60, alignItems: "flex-end" },
  nextText: { fontSize: 16, fontFamily: "Inter_500Medium" },
  title: { fontSize: 18, fontFamily: "Inter_600SemiBold" },
  searchContainer: { paddingHorizontal: 16, paddingVertical: 8, borderBottomWidth: 0.5 },
  searchBar: { flexDirection: "row", alignItems: "center", borderRadius: 10, paddingHorizontal: 10, gap: 8, height: 36 },
  searchInput: { flex: 1, fontSize: 15, fontFamily: "Inter_400Regular" },
  selectedBar: { paddingHorizontal: 16, paddingVertical: 8, borderBottomWidth: 0.5 },
  selectedLabel: { fontSize: 13, fontFamily: "Inter_400Regular" },
  loading: { flex: 1, alignItems: "center", justifyContent: "center" },
  contactRow: {
    flexDirection: "row", alignItems: "center",
    paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 0.5, gap: 12,
  },
  avatarWrap: {},
  avatar: { width: 44, height: 44 },
  avatarInitial: { color: "#fff", fontSize: 18, fontFamily: "Inter_600SemiBold" },
  contactInfo: { flex: 1 },
  contactName: { fontSize: 16, fontFamily: "Inter_500Medium" },
  contactSub: { fontSize: 13, fontFamily: "Inter_400Regular", marginTop: 2 },
  checkCircle: {
    width: 24, height: 24, borderRadius: 12, borderWidth: 2,
    alignItems: "center", justifyContent: "center",
  },
  empty: { alignItems: "center", justifyContent: "center", paddingTop: 80, gap: 12 },
  emptyText: { fontSize: 16, fontFamily: "Inter_400Regular" },
  nameSection: {
    alignItems: "center", paddingVertical: 40, paddingHorizontal: 32, gap: 16,
  },
  groupIconPlaceholder: {
    width: 88, height: 88, borderRadius: 44,
    alignItems: "center", justifyContent: "center",
  },
  nameInput: {
    width: "100%", fontSize: 18, fontFamily: "Inter_400Regular",
    borderBottomWidth: 2, paddingBottom: 8, textAlign: "center",
  },
  memberCount: { fontSize: 13, fontFamily: "Inter_400Regular" },
  createBtn: {
    margin: 24, borderRadius: 14, paddingVertical: 16,
    alignItems: "center", justifyContent: "center",
  },
  createBtnText: { color: "#fff", fontSize: 17, fontFamily: "Inter_600SemiBold" },
});
