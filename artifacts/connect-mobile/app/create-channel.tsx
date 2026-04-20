import React, { useState } from "react";
import {
  View, Text, StyleSheet, TextInput, Pressable,
  useColorScheme, ActivityIndicator, Alert, Switch, ScrollView,
} from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import Colors from "@/constants/colors";
import { api } from "@/lib/api";

export default function CreateChannelScreen() {
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? "light"];
  const insets = useSafeAreaInsets();
  const router = useRouter();

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [isPublic, setIsPublic] = useState(true);
  const [username, setUsername] = useState("");
  const [usernameError, setUsernameError] = useState("");
  const [creating, setCreating] = useState(false);

  const validateUsername = (v: string) => {
    if (!v) { setUsernameError(""); return; }
    if (!/^[a-z0-9_]{3,32}$/.test(v)) {
      setUsernameError("Только буквы, цифры и _ (3-32 символа)");
    } else {
      setUsernameError("");
    }
  };

  const handleCreate = async () => {
    const trimName = name.trim();
    if (!trimName) { Alert.alert("Введите название канала"); return; }
    if (isPublic && username && usernameError) { Alert.alert("Исправьте юзернейм"); return; }
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setCreating(true);
    try {
      const chat = await api.post<any>("/chats", {
        type: "channel",
        name: trimName,
        description: description.trim() || undefined,
        isPrivate: !isPublic,
        username: isPublic ? (username.trim() || undefined) : undefined,
      });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      router.replace({ pathname: "/chat/[id]", params: { id: String(chat.id), name: chat.name } });
    } catch (e: any) {
      Alert.alert("Ошибка", e.message || "Не удалось создать канал");
    } finally {
      setCreating(false);
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background, paddingTop: insets.top }]}>
      <View style={[styles.header, { backgroundColor: colors.surface, borderBottomColor: colors.separator }]}>
        <Pressable onPress={() => router.back()} style={styles.backBtn}>
          <Ionicons name="chevron-back" size={24} color={colors.primary} />
        </Pressable>
        <Text style={[styles.title, { color: colors.text }]}>Новый канал</Text>
        <View style={{ width: 40 }} />
      </View>

      <ScrollView contentContainerStyle={{ paddingBottom: 40 }}>
        <View style={[styles.iconSection, { backgroundColor: colors.surface }]}>
          <View style={[styles.channelIcon, { backgroundColor: colors.primary + "18" }]}>
            <Ionicons name="megaphone" size={44} color={colors.primary} />
          </View>
          <Text style={[styles.iconHint, { color: colors.textSecondary }]}>
            Канал — место для вещания сообщений подписчикам
          </Text>
        </View>

        <View style={[styles.section, { backgroundColor: colors.surface, marginTop: 20 }]}>
          <View style={styles.fieldWrap}>
            <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Название канала</Text>
            <TextInput
              style={[styles.fieldInput, { color: colors.text, borderBottomColor: colors.separator }]}
              placeholder="Название..."
              placeholderTextColor={colors.placeholder}
              value={name}
              onChangeText={setName}
              maxLength={64}
              autoFocus
            />
          </View>
          <View style={[styles.fieldWrap, { borderTopWidth: 0.5, borderTopColor: colors.separator }]}>
            <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Описание</Text>
            <TextInput
              style={[styles.fieldInput, { color: colors.text, borderBottomColor: "transparent", minHeight: 60 }]}
              placeholder="Описание канала (необязательно)..."
              placeholderTextColor={colors.placeholder}
              value={description}
              onChangeText={setDescription}
              maxLength={256}
              multiline
            />
          </View>
        </View>

        {isPublic && (
          <View style={[styles.section, { backgroundColor: colors.surface, marginTop: 16 }]}>
            <View style={styles.fieldWrap}>
              <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Юзернейм канала</Text>
              <View style={{ flexDirection: "row", alignItems: "center" }}>
                <Text style={[styles.fieldAt, { color: colors.textSecondary }]}>@</Text>
                <TextInput
                  style={[styles.fieldInput, { color: colors.text, borderBottomColor: usernameError ? "#FF3B30" : colors.separator, flex: 1 }]}
                  placeholder="username (необязательно)"
                  placeholderTextColor={colors.placeholder}
                  value={username}
                  onChangeText={(v) => {
                    const clean = v.toLowerCase().replace(/[^a-z0-9_]/g, "");
                    setUsername(clean);
                    validateUsername(clean);
                  }}
                  maxLength={32}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
              </View>
              {usernameError ? (
                <Text style={{ color: "#FF3B30", fontSize: 12, fontFamily: "Inter_400Regular", marginTop: 4 }}>{usernameError}</Text>
              ) : (
                <Text style={{ color: colors.textSecondary, fontSize: 12, fontFamily: "Inter_400Regular", marginTop: 4 }}>
                  Публичный юзернейм позволяет другим найти канал в поиске
                </Text>
              )}
            </View>
          </View>
        )}

        <View style={[styles.section, { backgroundColor: colors.surface, marginTop: 16 }]}>
          <View style={styles.switchRow}>
            <View style={styles.switchInfo}>
              <Ionicons name={isPublic ? "earth" : "lock-closed"} size={22} color={colors.primary} />
              <View style={{ flex: 1 }}>
                <Text style={[styles.switchLabel, { color: colors.text }]}>
                  {isPublic ? "Публичный канал" : "Приватный канал"}
                </Text>
                <Text style={[styles.switchSub, { color: colors.textSecondary }]}>
                  {isPublic
                    ? "Любой может найти и подписаться на канал"
                    : "Только приглашённые могут просматривать канал"
                  }
                </Text>
              </View>
            </View>
            <Switch
              value={isPublic}
              onValueChange={setIsPublic}
              trackColor={{ false: colors.inputBg, true: colors.primary }}
              thumbColor="#fff"
            />
          </View>
        </View>

        <View style={[styles.section, { backgroundColor: colors.surface, marginTop: 16 }]}>
          <View style={[styles.infoRow, { gap: 10 }]}>
            <Ionicons name="information-circle-outline" size={20} color={colors.textSecondary} />
            <Text style={[styles.infoText, { color: colors.textSecondary }]}>
              Только администраторы могут отправлять сообщения в канал. Подписчики могут только читать.
            </Text>
          </View>
        </View>

        <Pressable
          style={[styles.createBtn, { backgroundColor: colors.primary, opacity: creating || !name.trim() ? 0.6 : 1 }]}
          onPress={handleCreate}
          disabled={creating || !name.trim()}
        >
          {creating
            ? <ActivityIndicator color="#fff" />
            : <Text style={styles.createBtnText}>Создать канал</Text>
          }
        </Pressable>
      </ScrollView>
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
  title: { fontSize: 18, fontFamily: "Inter_600SemiBold" },
  iconSection: { alignItems: "center", paddingVertical: 32, gap: 12 },
  channelIcon: {
    width: 96, height: 96, borderRadius: 48,
    alignItems: "center", justifyContent: "center",
  },
  iconHint: { fontSize: 14, fontFamily: "Inter_400Regular", textAlign: "center", paddingHorizontal: 32, lineHeight: 20 },
  section: { overflow: "hidden" },
  fieldWrap: { paddingHorizontal: 20, paddingTop: 12 },
  fieldLabel: { fontSize: 12, fontFamily: "Inter_500Medium", marginBottom: 4, textTransform: "uppercase", letterSpacing: 0.5 },
  fieldInput: { fontSize: 16, fontFamily: "Inter_400Regular", paddingVertical: 8, borderBottomWidth: 0.5 },
  switchRow: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 14, gap: 12 },
  switchInfo: { flex: 1, flexDirection: "row", alignItems: "flex-start", gap: 12 },
  switchLabel: { fontSize: 16, fontFamily: "Inter_500Medium" },
  switchSub: { fontSize: 13, fontFamily: "Inter_400Regular", marginTop: 2, lineHeight: 18 },
  fieldAt: { fontSize: 16, fontFamily: "Inter_400Regular", marginRight: 2 },
  infoRow: { flexDirection: "row", alignItems: "flex-start", paddingHorizontal: 16, paddingVertical: 14 },
  infoText: { flex: 1, fontSize: 13, fontFamily: "Inter_400Regular", lineHeight: 18 },
  createBtn: {
    margin: 24, borderRadius: 14, paddingVertical: 16,
    alignItems: "center", justifyContent: "center",
  },
  createBtnText: { color: "#fff", fontSize: 17, fontFamily: "Inter_600SemiBold" },
});
