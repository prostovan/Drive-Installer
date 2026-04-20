import React, { useEffect, useState, useCallback } from "react";
import {
  View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator,
  Alert, useColorScheme, Platform, TextInput, Image, Switch,
  ActionSheetIOS, Share, TouchableOpacity,
} from "react-native";
import * as Clipboard from "expo-clipboard";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons, Feather, MaterialIcons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import * as ImagePicker from "expo-image-picker";
import Colors from "@/constants/colors";
import { getAvatarColor } from "@/lib/utils";
import { api, ApiChat, getMediaUrl, uploadFile } from "@/lib/api";
import { useAuth } from "@/lib/auth";

type SettingsRow = {
  icon: string;
  iconLib?: "ion" | "feather" | "material";
  iconBg: string;
  label: string;
  value?: string;
  badge?: string;
  toggle?: boolean;
  toggleValue?: boolean;
  onToggle?: (v: boolean) => void;
  onPress?: () => void;
  disabled?: boolean;
  destructive?: boolean;
  infoText?: string;
};

function RowIcon({ icon, iconLib = "ion", size = 20 }: { icon: string; iconLib?: string; size?: number }) {
  if (iconLib === "feather") return <Feather name={icon as any} size={size} color="#fff" />;
  if (iconLib === "material") return <MaterialIcons name={icon as any} size={size} color="#fff" />;
  return <Ionicons name={icon as any} size={size} color="#fff" />;
}

function SettingsSection({ rows, colors }: { rows: SettingsRow[]; colors: any }) {
  return (
    <View style={[styles.section, { backgroundColor: colors.surface }]}>
      {rows.map((row, idx) => (
        <Pressable
          key={idx}
          style={({ pressed }) => [
            styles.settingsRow,
            idx > 0 && { borderTopWidth: 0.5, borderTopColor: colors.separator },
            { backgroundColor: pressed && !row.toggle && !row.disabled ? colors.inputBg : "transparent" },
            row.disabled && { opacity: 0.5 },
          ]}
          onPress={row.onPress}
          disabled={row.disabled || (!row.onPress && !row.toggle)}
        >
          <View style={[styles.settingsIcon, { backgroundColor: row.iconBg }]}>
            <RowIcon icon={row.icon} iconLib={row.iconLib} />
          </View>
          <View style={styles.settingsLabelWrap}>
            <Text style={[styles.settingsLabel, { color: row.destructive ? "#FF3B30" : colors.text }]}>
              {row.label}
            </Text>
            {row.badge && (
              <View style={styles.badge}>
                <Text style={styles.badgeText}>{row.badge}</Text>
              </View>
            )}
          </View>
          {row.toggle !== undefined ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
              {row.infoText && (
                <TouchableOpacity
                  hitSlop={12}
                  onPress={() => { Haptics.selectionAsync(); Alert.alert("", row.infoText!); }}
                >
                  <Ionicons name="information-circle-outline" size={22} color={colors.textSecondary} />
                </TouchableOpacity>
              )}
              <Switch
                value={row.toggleValue}
                onValueChange={row.onToggle}
                trackColor={{ false: "#767577", true: colors.primary }}
                thumbColor="#fff"
              />
            </View>
          ) : (
            <>
              {row.value && (
                <Text style={[styles.settingsValue, { color: colors.textSecondary }]}>{row.value}</Text>
              )}
              {row.onPress && (
                <Ionicons name="chevron-forward" size={16} color={colors.textSecondary} style={{ marginLeft: 4 }} />
              )}
            </>
          )}
        </Pressable>
      ))}
    </View>
  );
}

export default function ChannelSettingsScreen() {
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? "light"];
  const isDark = colorScheme === "dark";
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { user } = useAuth();
  const { chatId } = useLocalSearchParams<{ chatId: string }>();

  const [chat, setChat] = useState<ApiChat | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);

  const [editName, setEditName] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [editUsername, setEditUsername] = useState("");

  const [designToggle, setDesignToggle] = useState(true);
  const [translateToggle, setTranslateToggle] = useState(false);
  const [channelMsgsToggle, setChannelMsgsToggle] = useState(false);
  const [discussionToggle, setDiscussionToggle] = useState(false);
  const [isPrivateChannel, setIsPrivateChannel] = useState(false);
  const [inviteHash, setInviteHash] = useState<string | null>(null);
  const [joinRequestsCount, setJoinRequestsCount] = useState(0);
  const [regenerating, setRegenerating] = useState(false);

  const numId = parseInt(chatId || "0");

  const load = useCallback(async () => {
    try {
      const data = await api.get<ApiChat>(`/chats/${chatId}`);
      setChat(data);
      setEditName(data.name || "");
      setEditDesc(data.description || "");
      setEditUsername(data.username || "");
      setIsPrivateChannel(data.isPrivate ?? false);
      setInviteHash(data.inviteHash ?? null);
      setDiscussionToggle(data.discussionEnabled ?? false);
    } catch {}
    setLoading(false);
  }, [chatId]);

  const loadJoinRequests = useCallback(async () => {
    try {
      const data = await api.get<{ count: number }>(`/chats/${chatId}/join-requests`);
      setJoinRequestsCount(data.count || 0);
    } catch {}
  }, [chatId]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (isPrivateChannel) loadJoinRequests(); }, [isPrivateChannel, loadJoinRequests]);

  const avatarColor = getAvatarColor(numId);
  const avatarUrl = chat?.avatarUrl ? getMediaUrl(chat.avatarUrl) : null;
  const memberCount = chat?.subscriberCount ?? chat?.members?.length ?? 0;
  const adminCount = chat?.members?.filter(m => m.role === "admin" || m.role === "owner").length || 0;
  const isPublic = !!(editUsername || chat?.username);

  const handlePickAvatar = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: true, aspect: [1, 1], quality: 0.8, 
    });
    if (result.canceled || !result.assets[0]) return;
    setUploadingAvatar(true);
    try {
      const asset = result.assets[0];
      const uploaded = await uploadFile(asset.uri, asset.mimeType || "image/jpeg", `channel_avatar_${Date.now()}.jpg`);
      await api.put(`/chats/${chatId}`, { avatarUrl: uploaded.objectPath });
      await load();
    } catch (e: any) {
      Alert.alert("Ошибка", e.message || "Не удалось загрузить фото");
    } finally { setUploadingAvatar(false); }
  };

  const handleSave = async () => {
    const name = editName.trim();
    if (!name) { Alert.alert("Введите название канала"); return; }
    const uname = editUsername.trim().replace(/^@/, "");
    if (uname && !/^[a-zA-Z0-9_]{3,32}$/.test(uname)) {
      Alert.alert("Ошибка", "Юзернейм: только буквы, цифры и _ (3-32 символа)"); return;
    }
    setSaving(true);
    try {
      await api.put(`/chats/${chatId}`, { name, description: editDesc.trim() || null, username: uname || null });
      await load();
      router.back();
    } catch (e: any) {
      Alert.alert("Ошибка", e.message || "Не удалось сохранить");
    } finally { setSaving(false); }
  };

  const doTogglePrivacy = async (makePrivate: boolean) => {
    try {
      await api.put(`/chats/${chatId}`, { isPrivate: makePrivate });
      setIsPrivateChannel(makePrivate);
      if (makePrivate) {
        setEditUsername("");
        loadJoinRequests();
      }
      await load();
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (e: any) {
      Alert.alert("Ошибка", e.message || "Не удалось изменить тип канала");
    }
  };

  const handleChannelType = () => {
    if (Platform.OS === "ios") {
      ActionSheetIOS.showActionSheetWithOptions(
        {
          title: "Тип канала",
          message: "Публичный канал находится в поиске. Приватный — только по инвайт-ссылке.",
          options: ["Публичный", "Приватный", "Отмена"],
          cancelButtonIndex: 2,
        },
        (idx) => {
          if (idx === 0 && isPrivateChannel) doTogglePrivacy(false);
          else if (idx === 1 && !isPrivateChannel) doTogglePrivacy(true);
        }
      );
    } else {
      Alert.alert(
        "Тип канала",
        "Публичный канал находится в поиске. Приватный — только по инвайт-ссылке.",
        [
          { text: "Публичный", onPress: () => { if (isPrivateChannel) doTogglePrivacy(false); } },
          { text: "Приватный", onPress: () => { if (!isPrivateChannel) doTogglePrivacy(true); } },
          { text: "Отмена", style: "cancel" },
        ]
      );
    }
  };

  const handleCopyInviteLink = async () => {
    if (!inviteHash) return;
    const link = `https://connect.app/invite/${inviteHash}`;
    await Clipboard.setStringAsync(link);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    Alert.alert("Скопировано", "Инвайт-ссылка скопирована в буфер обмена");
  };

  const handleShareInviteLink = async () => {
    if (!inviteHash) return;
    const link = `https://connect.app/invite/${inviteHash}`;
    await Share.share({ message: link, title: "Присоединяйся к каналу" });
  };

  const handleRegenerateInvite = () => {
    Alert.alert(
      "Сбросить ссылку?",
      "Старая ссылка станет недействительной. Все, кто её получили, не смогут войти.",
      [
        { text: "Отмена", style: "cancel" },
        {
          text: "Сбросить", style: "destructive", onPress: async () => {
            setRegenerating(true);
            try {
              const data = await api.post<{ inviteHash: string }>(`/chats/${chatId}/regenerate-invite`, {});
              setInviteHash(data.inviteHash);
              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            } catch (e: any) {
              Alert.alert("Ошибка", e.message || "Не удалось сбросить ссылку");
            } finally { setRegenerating(false); }
          }
        },
      ]
    );
  };

  const handleDeleteChannel = () => {
    Alert.alert(
      "Удалить канал?",
      "Это действие нельзя отменить. Все сообщения и подписчики будут удалены.",
      [
        { text: "Отмена", style: "cancel" },
        {
          text: "Удалить", style: "destructive", onPress: async () => {
            try {
              await api.delete(`/chats/${chatId}`);
              router.replace("/(tabs)" as any);
            } catch { Alert.alert("Ошибка", "Не удалось удалить канал"); }
          }
        },
      ]
    );
  };

  if (loading) {
    return (
      <View style={[styles.container, { backgroundColor: colors.background, justifyContent: "center", alignItems: "center" }]}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }

  const settingsRows: SettingsRow[] = [
    {
      icon: "megaphone", iconBg: "#0A84FF",
      label: "Тип канала",
      value: isPrivateChannel ? "Приватный" : "Публичный",
      onPress: handleChannelType,
    },
    {
      icon: "chatbubble-ellipses", iconBg: "#34C759",
      label: "Обсуждение",
      toggle: true,
      toggleValue: discussionToggle,
      onToggle: async (v) => {
        Haptics.selectionAsync();
        setDiscussionToggle(v);
        try { await api.put(`/chats/${chatId}`, { discussionEnabled: v }); }
        catch (e: any) {
          setDiscussionToggle(!v);
          Alert.alert("Ошибка", e.message || "Не удалось сохранить");
        }
      },
      infoText: "Включите ползунок, чтобы подписчики смогли комментировать ваши публикации",
    },
    {
      icon: "heart", iconBg: "#FF2D55",
      label: "Реакции",
      value: "Все реакции",
      onPress: () => Alert.alert("Реакции", "Выбор реакций будет доступен в следующей версии"),
    },
  ];

  const managementRows: SettingsRow[] = [
    ...(isPrivateChannel ? [{
      icon: "person-add", iconBg: "#5856D6",
      label: "Заявки на вступление",
      value: joinRequestsCount > 0 ? String(joinRequestsCount) : "Нет",
      badge: joinRequestsCount > 0 ? String(joinRequestsCount) : undefined,
      onPress: () => router.push({ pathname: "/channel-join-requests", params: { chatId } } as any),
    } as SettingsRow] : []),
    {
      icon: "shield-checkmark", iconBg: "#30D158",
      label: "Администраторы",
      value: String(adminCount),
      onPress: () => router.push({ pathname: "/channel-admins", params: { chatId } } as any),
    },
    {
      icon: "people", iconBg: "#0A84FF",
      label: "Подписчики",
      value: memberCount.toString().replace(/\B(?=(\d{3})+(?!\d))/g, "\u00a0"),
      onPress: () => router.push({ pathname: "/channel-subscribers", params: { chatId } } as any),
    },
    {
      icon: "bar-chart", iconBg: "#0A84FF",
      label: "Статистика",
      onPress: () => Alert.alert("Статистика", "Статистика канала появится в следующей версии"),
    },
    {
      icon: "remove-circle", iconBg: "#FF3B30",
      label: "Чёрный список",
      onPress: () => Alert.alert("Чёрный список", "Управление заблокированными пользователями появится в следующей версии"),
    },
    {
      icon: "eye", iconBg: "#FF9500",
      label: "Недавние действия",
      onPress: () => router.push({ pathname: "/channel-recent-actions", params: { chatId } } as any),
    },
  ];

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={[styles.header, { paddingTop: insets.top, backgroundColor: colors.surface, borderBottomColor: colors.separator }]}>
        <Pressable onPress={() => router.back()} style={styles.headerBtn}>
          <Text style={[styles.headerBtnText, { color: colors.primary }]}>Отмена</Text>
        </Pressable>
        <Text style={[styles.headerTitle, { color: colors.text }]}>Настройки канала</Text>
        <Pressable onPress={handleSave} disabled={saving} style={styles.headerBtn}>
          {saving
            ? <ActivityIndicator size="small" color={colors.primary} />
            : <Text style={[styles.headerBtnTextBold, { color: colors.primary }]}>Готово</Text>
          }
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 40 }} showsVerticalScrollIndicator={false}>
        {/* Avatar + Name + Description */}
        <View style={styles.avatarSection}>
          <Pressable onPress={handlePickAvatar} style={styles.avatarWrap}>
            {uploadingAvatar ? (
              <View style={[styles.avatar, { backgroundColor: avatarColor, alignItems: "center", justifyContent: "center" }]}>
                <ActivityIndicator color="#fff" />
              </View>
            ) : avatarUrl ? (
              <Image source={{ uri: avatarUrl }} style={styles.avatar} />
            ) : (
              <View style={[styles.avatar, { backgroundColor: avatarColor, alignItems: "center", justifyContent: "center" }]}>
                <Ionicons name="megaphone" size={40} color="#fff" />
              </View>
            )}
            <View style={[styles.avatarCameraBtn, { backgroundColor: isDark ? "#3A3A3C" : "#E5E5EA" }]}>
              <Ionicons name="camera" size={14} color={isDark ? "#fff" : "#333"} />
            </View>
          </Pressable>
          <Pressable onPress={handlePickAvatar}>
            <Text style={[styles.avatarLabel, { color: colors.primary }]}>Выбрать фотографию</Text>
          </Pressable>
        </View>

        <View style={[styles.section, { backgroundColor: colors.surface }]}>
          <TextInput
            style={[styles.input, { color: colors.text, borderBottomWidth: 0.5, borderBottomColor: colors.separator }]}
            placeholder="Название канала"
            placeholderTextColor={colors.placeholder}
            value={editName}
            onChangeText={setEditName}
            maxLength={64}
          />
          <TextInput
            style={[styles.input, { color: colors.text, borderBottomWidth: 0.5, borderBottomColor: colors.separator, minHeight: 60 }]}
            placeholder="Описание (необязательно)"
            placeholderTextColor={colors.placeholder}
            value={editDesc}
            onChangeText={setEditDesc}
            multiline
            maxLength={256}
          />
          <TextInput
            style={[styles.input, { color: colors.text }]}
            placeholder="@юзернейм (необязательно)"
            placeholderTextColor={colors.placeholder}
            value={editUsername ? `@${editUsername.replace(/^@/, "")}` : ""}
            onChangeText={t => setEditUsername(t.replace(/^@+/, ""))}
            autoCapitalize="none"
            autoCorrect={false}
            maxLength={32}
          />
        </View>
        <Text style={[styles.hint, { color: colors.textSecondary }]}>
          Юзернейм позволяет другим найти канал в поиске и перейти по ссылке
        </Text>

        <SettingsSection rows={settingsRows} colors={colors} />

        {isPrivateChannel && inviteHash && (
          <View style={[styles.section, { backgroundColor: colors.surface, marginTop: 20 }]}>
            <View style={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 8 }}>
              <Text style={{ fontSize: 13, fontFamily: "Inter_500Medium", color: colors.textSecondary, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 10 }}>
                Инвайт-ссылка
              </Text>
              <Pressable onPress={() => router.push({ pathname: "/channel-invite", params: { hash: inviteHash } } as any)}>
                <Text style={{ fontSize: 15, fontFamily: "Inter_400Regular", color: colors.primary, marginBottom: 12 }} numberOfLines={1}>
                  {`connect.app/invite/${inviteHash}`}
                </Text>
              </Pressable>
              <View style={{ flexDirection: "row", gap: 8, marginBottom: 8 }}>
                <TouchableOpacity
                  style={[styles.inviteBtn, { backgroundColor: colors.primary }]}
                  onPress={handleCopyInviteLink}
                >
                  <Ionicons name="copy-outline" size={15} color="#fff" />
                  <Text style={styles.inviteBtnText}>Скопировать</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.inviteBtn, { backgroundColor: "#34C759" }]}
                  onPress={handleShareInviteLink}
                >
                  <Ionicons name="share-outline" size={15} color="#fff" />
                  <Text style={styles.inviteBtnText}>Поделиться</Text>
                </TouchableOpacity>
              </View>
            </View>
            <Pressable
              style={({ pressed }) => [styles.settingsRow, { borderTopWidth: 0.5, borderTopColor: colors.separator, backgroundColor: pressed ? colors.inputBg : "transparent" }]}
              onPress={handleRegenerateInvite}
              disabled={regenerating}
            >
              {regenerating
                ? <ActivityIndicator size="small" color="#FF3B30" style={{ marginRight: 8 }} />
                : <Ionicons name="refresh" size={18} color="#FF3B30" style={{ marginRight: 8 }} />
              }
              <Text style={{ fontSize: 16, fontFamily: "Inter_400Regular", color: "#FF3B30" }}>Сбросить ссылку</Text>
            </Pressable>
          </View>
        )}

        <SettingsSection rows={managementRows} colors={colors} />

        <View style={[styles.section, { backgroundColor: colors.surface, marginTop: 20 }]}>
          <Pressable
            style={({ pressed }) => [styles.settingsRow, { backgroundColor: pressed ? colors.inputBg : "transparent" }]}
            onPress={handleDeleteChannel}
          >
            <Text style={[styles.settingsLabel, { color: "#FF3B30" }]}>Удалить канал</Text>
          </Pressable>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    paddingHorizontal: 16, paddingBottom: 12,
    borderBottomWidth: 0.5,
  },
  headerBtn: { minWidth: 60 },
  headerBtnText: { fontSize: 17 },
  headerBtnTextBold: { fontSize: 17, fontWeight: "600" },
  headerTitle: { fontSize: 17, fontWeight: "600" },
  avatarSection: { alignItems: "center", paddingVertical: 24, gap: 8 },
  avatarWrap: { position: "relative" },
  avatar: { width: 88, height: 88, borderRadius: 44 },
  avatarCameraBtn: {
    position: "absolute", bottom: 0, right: 0,
    width: 26, height: 26, borderRadius: 13,
    alignItems: "center", justifyContent: "center",
  },
  avatarLabel: { fontSize: 15 },
  section: {
    marginHorizontal: 16, borderRadius: 12, overflow: "hidden", marginTop: 20,
  },
  input: {
    fontSize: 17, paddingHorizontal: 16, paddingVertical: 14,
  },
  hint: {
    fontSize: 13, paddingHorizontal: 28, paddingTop: 8, lineHeight: 18,
  },
  settingsRow: {
    flexDirection: "row", alignItems: "center",
    paddingHorizontal: 16, paddingVertical: 12, gap: 12, minHeight: 50,
  },
  settingsIcon: {
    width: 32, height: 32, borderRadius: 8,
    alignItems: "center", justifyContent: "center",
  },
  settingsLabelWrap: { flex: 1, flexDirection: "row", alignItems: "center", gap: 8 },
  settingsLabel: { fontSize: 16 },
  settingsValue: { fontSize: 16 },
  badge: {
    backgroundColor: "#0A84FF", borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2,
  },
  badgeText: { color: "#fff", fontSize: 10, fontWeight: "700", letterSpacing: 0.5 },
  inviteBtn: {
    flexDirection: "row", alignItems: "center", gap: 6,
    paddingHorizontal: 14, paddingVertical: 8, borderRadius: 8,
  },
  inviteBtnText: { color: "#fff", fontSize: 14, fontFamily: "Inter_500Medium" },
});
