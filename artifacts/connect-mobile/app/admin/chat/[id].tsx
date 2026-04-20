import React, { useEffect, useState, useCallback } from "react";
import {
  View, Text, StyleSheet, ScrollView, Pressable, TextInput,
  useColorScheme, ActivityIndicator, Alert, Switch
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import { Image as ExpoImage } from "expo-image";
import Colors from "@/constants/colors";
import { api, getMediaUrl } from "@/lib/api";
import { getAvatarColor } from "@/lib/utils";

interface AdminChatDetail {
  chat: {
    id: number; name: string | null; username: string | null; type: "group" | "channel";
    avatarUrl: string | null; description: string | null; isVerified: boolean; isScam: boolean;
    createdAt: string;
  };
  stats: { memberCount: number; messageCount: number };
}

export default function AdminChatDetailScreen() {
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? "light"];
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();

  const [data, setData] = useState<AdminChatDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savingBadges, setSavingBadges] = useState(false);
  const [editMode, setEditMode] = useState(false);

  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [description, setDescription] = useState("");

  const [isVerified, setIsVerified] = useState(false);
  const [isScam, setIsScam] = useState(false);
  const [badgesChanged, setBadgesChanged] = useState(false);

  const fetchChat = useCallback(async () => {
    setLoading(true);
    try {
      const result = await api.get<AdminChatDetail>(`/admin/chats/${id}`);
      setData(result);
      const c = result.chat;
      setName(c.name ?? ""); setUsername(c.username ?? ""); setDescription(c.description ?? "");
      setIsVerified(c.isVerified); setIsScam(c.isScam);
      setBadgesChanged(false);
    } catch (e: any) {
      Alert.alert("Ошибка", e?.message || "Не удалось загрузить");
    } finally { setLoading(false); }
  }, [id]);

  useEffect(() => { fetchChat(); }, [fetchChat]);

  const saveInfo = async () => {
    setSaving(true);
    try {
      await api.put(`/admin/chats/${id}`, { name, username, description });
      Alert.alert("Сохранено", "Информация обновлена");
      setEditMode(false);
      fetchChat();
    } catch (e: any) {
      Alert.alert("Ошибка", e?.message || "Не удалось сохранить");
    } finally { setSaving(false); }
  };

  const saveBadges = async () => {
    setSavingBadges(true);
    try {
      await api.put(`/admin/chats/${id}/badges`, { isVerified, isScam });
      Alert.alert("Сохранено", "Статусы обновлены");
      setBadgesChanged(false);
      fetchChat();
    } catch (e: any) {
      Alert.alert("Ошибка", e?.message || "Не удалось сохранить");
    } finally { setSavingBadges(false); }
  };

  const s = StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.background },
    header: {
      flexDirection: "row", alignItems: "center", paddingHorizontal: 16,
      paddingTop: insets.top + 12, paddingBottom: 12,
      borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border,
    },
    backBtn: { padding: 8, marginRight: 4 },
    title: { fontSize: 18, fontWeight: "700", color: colors.text, flex: 1 },
    headerBtn: { padding: 8 },
    avatarRow: { alignItems: "center", paddingVertical: 20 },
    avatar: { width: 80, height: 80, borderRadius: 20 },
    avatarFallback: { width: 80, height: 80, borderRadius: 20, alignItems: "center", justifyContent: "center" },
    chatName: { fontSize: 20, fontWeight: "700", color: colors.text, marginTop: 8 },
    chatMeta: { fontSize: 14, color: colors.textSecondary, marginTop: 2 },
    badgesRow: { flexDirection: "row", gap: 8, marginTop: 8, flexWrap: "wrap", justifyContent: "center" },
    badge: { borderRadius: 12, paddingHorizontal: 10, paddingVertical: 4 },
    badgeText: { fontSize: 12, fontWeight: "700" },
    statsRow: { flexDirection: "row", gap: 12, paddingHorizontal: 16, paddingBottom: 16 },
    statBox: { flex: 1, backgroundColor: colors.card, borderRadius: 12, padding: 14, alignItems: "center" },
    statNum: { fontSize: 24, fontWeight: "800", color: colors.text },
    statLabel: { fontSize: 12, color: colors.textSecondary, marginTop: 2 },
    section: { paddingHorizontal: 16, paddingBottom: 16 },
    sectionHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 8 },
    sectionTitle: { fontSize: 13, fontWeight: "600", color: colors.textSecondary, textTransform: "uppercase", letterSpacing: 0.5 },
    applyBtn: { flexDirection: "row", alignItems: "center", gap: 4, borderRadius: 10, paddingVertical: 6, paddingHorizontal: 12 },
    editBtnSmall: { flexDirection: "row", alignItems: "center", gap: 4, borderRadius: 8, paddingVertical: 4, paddingHorizontal: 10 },
    card: { backgroundColor: colors.card, borderRadius: 14, overflow: "hidden", marginBottom: 12 },
    row: { flexDirection: "row", alignItems: "center", padding: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
    rowLast: { borderBottomWidth: 0 },
    rowLabel: { fontSize: 15, color: colors.textSecondary, width: 110 },
    rowValue: { fontSize: 15, color: colors.text, flex: 1 },
    input: { fontSize: 15, color: colors.text, flex: 1, padding: 0 },
    btnRow: { flexDirection: "row", gap: 12, marginBottom: 16 },
    btn: { flex: 1, borderRadius: 12, paddingVertical: 13, alignItems: "center" },
    btnPrimary: { backgroundColor: colors.primary },
    btnSuccess: { backgroundColor: "#34C759" },
    btnSecondary: { backgroundColor: colors.card },
    btnText: { fontSize: 15, fontWeight: "700", color: "#fff" },
    btnTextSecondary: { fontSize: 15, fontWeight: "700", color: colors.text },
  });

  if (loading) {
    return (
      <View style={[s.root, { alignItems: "center", justifyContent: "center" }]}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  const chat = data?.chat;
  const avatarUrl = chat?.avatarUrl ? getMediaUrl(chat.avatarUrl) : null;
  const avatarColor = getAvatarColor(chat?.id ?? 0);
  const displayName = chat?.name || chat?.username || `#${id}`;

  return (
    <View style={s.root}>
      <View style={s.header}>
        <Pressable style={s.backBtn} onPress={() => router.back()}>
          <Ionicons name="chevron-back" size={24} color={colors.primary} />
        </Pressable>
        <Text style={s.title}>{chat?.type === "channel" ? "Канал" : "Группа"} #{id}</Text>
        <Pressable style={s.headerBtn} onPress={() => { setEditMode(!editMode); if (editMode) fetchChat(); }}>
          <Ionicons name={editMode ? "close" : "pencil"} size={22} color={colors.primary} />
        </Pressable>
      </View>

      <ScrollView>
        <View style={s.avatarRow}>
          {avatarUrl
            ? <ExpoImage source={{ uri: avatarUrl }} style={s.avatar} contentFit="cover" />
            : (
              <View style={[s.avatarFallback, { backgroundColor: avatarColor }]}>
                <Ionicons name={chat?.type === "channel" ? "megaphone" : "people"} size={36} color="#fff" />
              </View>
            )
          }
          <Text style={s.chatName}>{displayName}</Text>
          <Text style={s.chatMeta}>
            {chat?.type === "channel" ? "Канал" : "Группа"}
            {chat?.username ? ` · @${chat.username}` : ""}
          </Text>
          <View style={s.badgesRow}>
            {isVerified && <View style={[s.badge, { backgroundColor: "#2AABEE22" }]}><Text style={[s.badgeText, { color: "#2AABEE" }]}>✓ Верифицирован</Text></View>}
            {isScam && <View style={[s.badge, { backgroundColor: "#FF3B3022" }]}><Text style={[s.badgeText, { color: "#FF3B30" }]}>⚠ SCAM</Text></View>}
          </View>
        </View>

        <View style={s.statsRow}>
          <View style={s.statBox}>
            <Text style={s.statNum}>{data?.stats.memberCount ?? 0}</Text>
            <Text style={s.statLabel}>Участников</Text>
          </View>
          <View style={s.statBox}>
            <Text style={s.statNum}>{data?.stats.messageCount ?? 0}</Text>
            <Text style={s.statLabel}>Сообщений</Text>
          </View>
          <View style={s.statBox}>
            <Text style={s.statNum}>{chat?.id}</Text>
            <Text style={s.statLabel}>ID</Text>
          </View>
        </View>

        <View style={s.section}>
          {/* Статусы */}
          <View style={s.sectionHeader}>
            <Text style={s.sectionTitle}>Статусы и метки</Text>
            {badgesChanged && (
              <Pressable style={[s.applyBtn, { backgroundColor: "#34C75920" }]} onPress={saveBadges} disabled={savingBadges}>
                {savingBadges
                  ? <ActivityIndicator size="small" color="#34C759" />
                  : <>
                    <Ionicons name="checkmark" size={15} color="#34C759" />
                    <Text style={{ fontSize: 13, fontWeight: "700", color: "#34C759" }}>Применить</Text>
                  </>
                }
              </Pressable>
            )}
          </View>
          <View style={s.card}>
            {[
              { label: "✓ Синяя галочка", value: isVerified, setter: (v: boolean) => { setIsVerified(v); setBadgesChanged(true); }, color: "#2AABEE" },
              { label: "⚠ Метка SCAM", value: isScam, setter: (v: boolean) => { setIsScam(v); setBadgesChanged(true); }, color: "#FF3B30" },
            ].map((row, i, arr) => (
              <View key={row.label} style={[s.row, i === arr.length - 1 && s.rowLast]}>
                <Text style={[s.rowLabel, { flex: 1, color: colors.text, fontSize: 15 }]}>{row.label}</Text>
                <Switch
                  value={row.value}
                  onValueChange={row.setter}
                  trackColor={{ false: colors.border, true: row.color }}
                  thumbColor="#fff"
                  ios_backgroundColor={colors.border}
                />
              </View>
            ))}
          </View>

          {badgesChanged && (
            <View style={s.btnRow}>
              <Pressable style={[s.btn, s.btnSecondary]} onPress={() => {
                const c = data?.chat;
                if (c) { setIsVerified(c.isVerified); setIsScam(c.isScam); }
                setBadgesChanged(false);
              }}>
                <Text style={s.btnTextSecondary}>Отмена</Text>
              </Pressable>
              <Pressable style={[s.btn, s.btnSuccess]} onPress={saveBadges} disabled={savingBadges}>
                {savingBadges ? <ActivityIndicator color="#fff" /> : <Text style={s.btnText}>Применить статусы</Text>}
              </Pressable>
            </View>
          )}

          {/* Информация */}
          <View style={s.sectionHeader}>
            <Text style={s.sectionTitle}>Информация</Text>
            {!editMode && (
              <Pressable style={[s.editBtnSmall, { backgroundColor: colors.primary + "20" }]} onPress={() => setEditMode(true)}>
                <Ionicons name="pencil" size={14} color={colors.primary} />
                <Text style={{ fontSize: 13, fontWeight: "600", color: colors.primary }}>Редактировать</Text>
              </Pressable>
            )}
          </View>
          <View style={s.card}>
            {[
              { label: "Название", value: name, setter: setName, editable: true },
              { label: "Username", value: username, setter: setUsername, editable: true },
              { label: "Описание", value: description, setter: setDescription, editable: true },
              { label: "Тип", value: chat?.type === "channel" ? "Канал" : "Группа", setter: null, editable: false },
              { label: "Создан", value: chat?.createdAt ? new Date(chat.createdAt).toLocaleDateString("ru-RU") : "—", setter: null, editable: false },
            ].map((row, i, arr) => (
              <View key={row.label} style={[s.row, i === arr.length - 1 && s.rowLast]}>
                <Text style={s.rowLabel}>{row.label}</Text>
                {editMode && row.editable && row.setter
                  ? <TextInput style={s.input} value={row.value} onChangeText={row.setter} placeholderTextColor={colors.textSecondary} />
                  : <Text style={s.rowValue}>{row.value || "—"}</Text>
                }
              </View>
            ))}
          </View>

          {editMode && (
            <View style={s.btnRow}>
              <Pressable style={[s.btn, s.btnSecondary]} onPress={() => { setEditMode(false); fetchChat(); }}>
                <Text style={s.btnTextSecondary}>Отмена</Text>
              </Pressable>
              <Pressable style={[s.btn, s.btnPrimary]} onPress={saveInfo} disabled={saving}>
                {saving ? <ActivityIndicator color="#fff" /> : <Text style={s.btnText}>Сохранить</Text>}
              </Pressable>
            </View>
          )}
        </View>
      </ScrollView>
    </View>
  );
}
