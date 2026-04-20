import React, { useEffect, useState, useCallback, useRef } from "react";
import {
  View, Text, StyleSheet, ScrollView, Pressable, TextInput,
  useColorScheme, ActivityIndicator, Alert, Switch, Animated,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { router, useLocalSearchParams } from "expo-router";
import { Image as ExpoImage } from "expo-image";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { getMediaUrl } from "@/lib/api";

interface AdminUser {
  id: number; firstName: string; lastName?: string; username?: string;
  phone: string; avatarUrl?: string; bio?: string;
  isVerified: boolean; isScam: boolean; isAdmin: boolean; isSuperAdmin: boolean;
  isOnline: boolean; lastSeen?: string; createdAt: string; isBanned?: boolean; banReason?: string;
}
interface Message { id: number; content: string; type: string; isDeleted: boolean; createdAt: string; chatId: number; }
interface UserDetail { user: AdminUser; messages: Message[]; stats: { totalMessages: number; deletedMessages: number }; }

const AVATAR_COLORS = ["#2AABEE","#34C759","#FF9500","#AF52DE","#FF3B30","#5856D6","#FF2D55","#00C7BE"];

function FadeIn({ children, delay = 0 }: { children: React.ReactNode; delay?: number }) {
  const anim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(anim, { toValue: 1, duration: 350, delay, useNativeDriver: true }).start();
  }, []);
  return (
    <Animated.View style={{ opacity: anim, transform: [{ translateY: anim.interpolate({ inputRange: [0, 1], outputRange: [12, 0] }) }] }}>
      {children}
    </Animated.View>
  );
}

function InfoRow({ label, value, editable, editing, onChangeText, last, dark }: {
  label: string; value: string; editable?: boolean; editing?: boolean;
  onChangeText?: (v: string) => void; last?: boolean; dark: boolean;
}) {
  const text = dark ? "#fff" : "#000";
  const textSub = dark ? "rgba(255,255,255,0.5)" : "rgba(0,0,0,0.45)";
  const border = dark ? "rgba(255,255,255,0.07)" : "rgba(0,0,0,0.07)";
  return (
    <View style={{ flexDirection: "row", alignItems: "center", paddingVertical: 13, paddingHorizontal: 16, borderBottomWidth: last ? 0 : StyleSheet.hairlineWidth, borderBottomColor: border }}>
      <Text style={{ fontSize: 13, color: textSub, width: 108, fontWeight: "500" }}>{label}</Text>
      {editing && editable && onChangeText ? (
        <TextInput
          style={{ flex: 1, fontSize: 15, color: text, padding: 0 }}
          value={value}
          onChangeText={onChangeText}
          placeholderTextColor={textSub}
        />
      ) : (
        <Text style={{ flex: 1, fontSize: 15, color: text, fontWeight: "500" }}>{value || "—"}</Text>
      )}
    </View>
  );
}

function BadgeSwitch({ label, sublabel, value, onChange, disabled, accentColor, icon, dark }: {
  label: string; sublabel?: string; value: boolean; onChange: (v: boolean) => void;
  disabled?: boolean; accentColor: string; icon: string; dark: boolean;
}) {
  const text = dark ? "#fff" : "#000";
  const textSub = dark ? "rgba(255,255,255,0.5)" : "rgba(0,0,0,0.45)";
  const border = dark ? "rgba(255,255,255,0.07)" : "rgba(0,0,0,0.07)";
  return (
    <View style={{
      flexDirection: "row", alignItems: "center",
      paddingVertical: 13, paddingHorizontal: 16,
      borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: border,
      opacity: disabled ? 0.4 : 1,
    }}>
      <View style={{ width: 36, height: 36, borderRadius: 11, backgroundColor: accentColor + "18", alignItems: "center", justifyContent: "center", marginRight: 12, borderWidth: 1, borderColor: accentColor + "35" }}>
        <Ionicons name={icon as any} size={18} color={accentColor} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 15, fontWeight: "600", color: text }}>{label}</Text>
        {sublabel ? <Text style={{ fontSize: 12, color: textSub, marginTop: 1 }}>{sublabel}</Text> : null}
      </View>
      <Switch
        value={value}
        onValueChange={disabled ? undefined : onChange}
        disabled={disabled}
        trackColor={{ false: dark ? "#333" : "#D1D1D6", true: accentColor }}
        thumbColor="#fff"
        ios_backgroundColor={dark ? "#333" : "#D1D1D6"}
      />
    </View>
  );
}

export default function AdminUserDetailScreen() {
  const colorScheme = useColorScheme();
  const dark = colorScheme === "dark";
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user: currentUser } = useAuth();

  const [data, setData] = useState<UserDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savingBadges, setSavingBadges] = useState(false);
  const [impersonating, setImpersonating] = useState(false);
  const [editMode, setEditMode] = useState(false);
  const [tab, setTab] = useState<"info" | "messages">("info");

  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [username, setUsername] = useState("");
  const [bio, setBio] = useState("");
  const [phone, setPhone] = useState("");

  const [isVerified, setIsVerified] = useState(false);
  const [isScam, setIsScam] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [badgesChanged, setBadgesChanged] = useState(false);
  const isMeSuperAdmin = currentUser?.isSuperAdmin ?? false;
  const isSelf = currentUser?.id === parseInt(id ?? "0");

  const bg = dark ? "#0A0A0F" : "#F2F2F7";
  const card = dark ? "#1C1C28" : "#FFFFFF";
  const textColor = dark ? "#FFFFFF" : "#000000";
  const textSub = dark ? "rgba(255,255,255,0.5)" : "rgba(0,0,0,0.45)";
  const border = dark ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.07)";

  const fetchUser = useCallback(async () => {
    setLoading(true);
    try {
      const result = await api.get<UserDetail>(`/admin/users/${id}`);
      setData(result);
      const u = result.user;
      setFirstName(u.firstName); setLastName(u.lastName ?? "");
      setUsername(u.username ?? ""); setBio(u.bio ?? ""); setPhone(u.phone);
      setIsVerified(u.isVerified); setIsScam(u.isScam); setIsAdmin(u.isAdmin);
      setBadgesChanged(false);
    } catch (e: any) {
      Alert.alert("Ошибка", e?.message || "Не удалось загрузить");
    } finally { setLoading(false); }
  }, [id]);

  useEffect(() => { fetchUser(); }, [fetchUser]);

  const saveProfile = async () => {
    setSaving(true);
    try {
      await api.put(`/admin/users/${id}`, { firstName, lastName, username, bio, phone });
      setEditMode(false);
      fetchUser();
    } catch (e: any) {
      Alert.alert("Ошибка", e?.message || "Не удалось сохранить");
    } finally { setSaving(false); }
  };

  const saveBadges = async () => {
    setSavingBadges(true);
    try {
      const payload = data?.user.isSuperAdmin ? { isVerified, isScam } : { isVerified, isScam, isAdmin };
      await api.put(`/admin/users/${id}/badges`, payload);
      setBadgesChanged(false);
      fetchUser();
    } catch (e: any) {
      Alert.alert("Ошибка", e?.message || "Не удалось сохранить");
    } finally { setSavingBadges(false); }
  };

  const handleBan = () => {
    Alert.prompt(
      "Блокировка пользователя",
      "Введите причину блокировки:",
      async (reason) => {
        if (!reason) return;
        try {
          await api.post(`/admin/users/${id}/ban`, { banReason: reason });
          fetchUser();
        } catch (e: any) { Alert.alert("Ошибка", e?.message); }
      },
      "plain-text"
    );
  };

  const handleUnban = () => {
    Alert.alert("Разблокировка", "Снять блокировку с этого пользователя?", [
      { text: "Отмена", style: "cancel" },
      { text: "Разблокировать", onPress: async () => {
        try {
          await api.post(`/admin/users/${id}/unban`, {});
          fetchUser();
        } catch (e: any) { Alert.alert("Ошибка", e?.message); }
      }},
    ]);
  };

  const handleImpersonate = async () => {
    Alert.alert("Войти как пользователь", `Войти в аккаунт ${data?.user.firstName}?`, [
      { text: "Отмена", style: "cancel" },
      {
        text: "Войти", style: "destructive", onPress: async () => {
          setImpersonating(true);
          try {
            const res = await api.post<{ token: string; userId: number }>(`/admin/impersonate/${id}`, {});
            const { setToken } = await import("@/lib/api");
            await setToken(res.token);
            router.replace("/(tabs)");
          } catch (e: any) { Alert.alert("Ошибка", e?.message); }
          finally { setImpersonating(false); }
        }
      }
    ]);
  };

  if (loading) {
    return (
      <View style={{ flex: 1, backgroundColor: bg, alignItems: "center", justifyContent: "center", gap: 12 }}>
        <ActivityIndicator size="large" color="#2AABEE" />
        <Text style={{ color: textSub, fontSize: 14 }}>Загрузка профиля...</Text>
      </View>
    );
  }

  const user = data?.user;
  const avatarColor = AVATAR_COLORS[(user?.id ?? 0) % AVATAR_COLORS.length];
  const initials = (user?.firstName?.[0] ?? "") + (user?.lastName?.[0] ?? "");

  return (
    <View style={{ flex: 1, backgroundColor: bg }}>
      {/* Header */}
      <LinearGradient
        colors={dark ? ["#1A1A2E", "#0A0A0F"] : ["#2AABEE", "#1A8FD1"]}
        style={{ paddingTop: insets.top + 4, paddingBottom: 20, paddingHorizontal: 16 }}
      >
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          <Pressable onPress={() => router.back()} style={{ marginRight: 10, padding: 4 }}>
            <Ionicons name="chevron-back" size={26} color="#fff" />
          </Pressable>
          <Text style={{ flex: 1, fontSize: 20, fontWeight: "800", color: "#fff" }}>
            Профиль #{id}
          </Text>
          <Pressable
            onPress={() => { setEditMode(!editMode); if (editMode) fetchUser(); }}
            style={{ width: 36, height: 36, borderRadius: 11, backgroundColor: "rgba(255,255,255,0.2)", alignItems: "center", justifyContent: "center" }}
          >
            <Ionicons name={editMode ? "close" : "pencil"} size={18} color="#fff" />
          </Pressable>
        </View>

        {/* Avatar block */}
        <View style={{ alignItems: "center", marginTop: 16 }}>
          <View style={{ position: "relative" }}>
            {user?.avatarUrl ? (
              <ExpoImage
                source={{ uri: getMediaUrl(user.avatarUrl) }}
                style={{ width: 84, height: 84, borderRadius: 42, borderWidth: 3, borderColor: "rgba(255,255,255,0.4)" }}
                contentFit="cover"
                cachePolicy="memory-disk"
                transition={250}
              />
            ) : (
              <View style={{ width: 84, height: 84, borderRadius: 42, backgroundColor: avatarColor, alignItems: "center", justifyContent: "center", borderWidth: 3, borderColor: "rgba(255,255,255,0.3)" }}>
                <Text style={{ fontSize: 32, fontWeight: "700", color: "#fff" }}>{initials.toUpperCase() || "?"}</Text>
              </View>
            )}
            {/* Online dot */}
            <View style={{ position: "absolute", bottom: 3, right: 3, width: 18, height: 18, borderRadius: 9, backgroundColor: user?.isOnline ? "#34C759" : (dark ? "#333" : "#C7C7CC"), borderWidth: 3, borderColor: dark ? "#1A1A2E" : "#2AABEE" }} />
          </View>

          <Text style={{ fontSize: 20, fontWeight: "800", color: "#fff", marginTop: 10 }}>
            {user?.firstName}{user?.lastName ? " " + user.lastName : ""}
          </Text>
          <Text style={{ fontSize: 13, color: "rgba(255,255,255,0.65)", marginTop: 3 }}>
            {user?.username ? `@${user.username}` : user?.phone}
          </Text>

          {/* Status badges */}
          <View style={{ flexDirection: "row", gap: 6, marginTop: 10, flexWrap: "wrap", justifyContent: "center" }}>
            {user?.isSuperAdmin && (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: "rgba(234,179,8,0.25)", borderRadius: 20, paddingHorizontal: 10, paddingVertical: 4, borderWidth: 1, borderColor: "rgba(234,179,8,0.4)" }}>
                <Text style={{ fontSize: 13 }}>👑</Text>
                <Text style={{ fontSize: 12, fontWeight: "700", color: "#EAB308" }}>Супер-админ</Text>
              </View>
            )}
            {isVerified && (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: "rgba(42,171,238,0.25)", borderRadius: 20, paddingHorizontal: 10, paddingVertical: 4, borderWidth: 1, borderColor: "rgba(42,171,238,0.4)" }}>
                <Ionicons name="checkmark-circle" size={13} color="#2AABEE" />
                <Text style={{ fontSize: 12, fontWeight: "700", color: "#2AABEE" }}>Верифицирован</Text>
              </View>
            )}
            {isScam && (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: "rgba(255,59,48,0.25)", borderRadius: 20, paddingHorizontal: 10, paddingVertical: 4, borderWidth: 1, borderColor: "rgba(255,59,48,0.4)" }}>
                <Ionicons name="warning" size={13} color="#FF3B30" />
                <Text style={{ fontSize: 12, fontWeight: "700", color: "#FF3B30" }}>SCAM</Text>
              </View>
            )}
            {isAdmin && !user?.isSuperAdmin && (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: "rgba(175,82,222,0.25)", borderRadius: 20, paddingHorizontal: 10, paddingVertical: 4, borderWidth: 1, borderColor: "rgba(175,82,222,0.4)" }}>
                <Ionicons name="shield-checkmark" size={13} color="#AF52DE" />
                <Text style={{ fontSize: 12, fontWeight: "700", color: "#AF52DE" }}>Администратор</Text>
              </View>
            )}
            {user?.isBanned && (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: "rgba(255,59,48,0.2)", borderRadius: 20, paddingHorizontal: 10, paddingVertical: 4, borderWidth: 1, borderColor: "rgba(255,59,48,0.4)" }}>
                <Ionicons name="ban" size={13} color="#FF3B30" />
                <Text style={{ fontSize: 12, fontWeight: "700", color: "#FF3B30" }}>Заблокирован</Text>
              </View>
            )}
          </View>
        </View>
      </LinearGradient>

      {/* Stat mini-cards */}
      <FadeIn delay={100}>
        <View style={{ flexDirection: "row", paddingHorizontal: 16, paddingVertical: 12, gap: 10 }}>
          {[
            { label: "Сообщений", value: data?.stats.totalMessages ?? 0, color: "#5856D6", icon: "chatbubbles" },
            { label: "Удалённых", value: data?.stats.deletedMessages ?? 0, color: "#FF3B30", icon: "trash" },
            { label: "ID", value: user?.id ?? 0, color: "#2AABEE", icon: "finger-print" },
          ].map((s, i) => (
            <View key={i} style={{ flex: 1, backgroundColor: card, borderRadius: 14, padding: 12, alignItems: "center", borderWidth: 1, borderColor: border, shadowColor: s.color, shadowOpacity: 0.1, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 2 }}>
              <View style={{ width: 32, height: 32, borderRadius: 10, backgroundColor: s.color + "18", alignItems: "center", justifyContent: "center", marginBottom: 6 }}>
                <Ionicons name={s.icon as any} size={15} color={s.color} />
              </View>
              <Text style={{ fontSize: 20, fontWeight: "800", color: textColor }}>{s.value.toLocaleString()}</Text>
              <Text style={{ fontSize: 11, color: textSub, marginTop: 2, textAlign: "center" }}>{s.label}</Text>
            </View>
          ))}
        </View>
      </FadeIn>

      {/* Tabs */}
      <View style={{ flexDirection: "row", marginHorizontal: 16, backgroundColor: card, borderRadius: 14, padding: 4, borderWidth: 1, borderColor: border }}>
        {(["info", "messages"] as const).map(t => (
          <Pressable
            key={t}
            onPress={() => setTab(t)}
            style={{
              flex: 1, paddingVertical: 9, borderRadius: 11, alignItems: "center",
              backgroundColor: tab === t ? "#2AABEE" : "transparent",
            }}
          >
            <Text style={{ fontSize: 14, fontWeight: "700", color: tab === t ? "#fff" : textSub }}>
              {t === "info" ? "Профиль" : "Сообщения"}
            </Text>
          </Pressable>
        ))}
      </View>

      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: insets.bottom + 30 }} showsVerticalScrollIndicator={false}>
        {tab === "info" && (
          <View style={{ paddingHorizontal: 16, paddingTop: 16 }}>

            {/* Badges & roles */}
            <FadeIn delay={50}>
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
                <Text style={{ fontSize: 12, fontWeight: "700", color: textSub, textTransform: "uppercase", letterSpacing: 0.8 }}>Статусы</Text>
                {badgesChanged && (
                  <Pressable
                    onPress={saveBadges}
                    disabled={savingBadges}
                    style={{ flexDirection: "row", alignItems: "center", gap: 5, backgroundColor: "#34C75922", borderRadius: 10, paddingHorizontal: 12, paddingVertical: 6, borderWidth: 1, borderColor: "#34C75940" }}
                  >
                    {savingBadges
                      ? <ActivityIndicator size="small" color="#34C759" />
                      : <>
                        <Ionicons name="checkmark" size={14} color="#34C759" />
                        <Text style={{ fontSize: 13, fontWeight: "700", color: "#34C759" }}>Сохранить</Text>
                      </>
                    }
                  </Pressable>
                )}
              </View>
              <View style={{ backgroundColor: card, borderRadius: 18, overflow: "hidden", borderWidth: 1, borderColor: border, shadowColor: "#000", shadowOpacity: 0.05, shadowRadius: 12, shadowOffset: { width: 0, height: 2 }, elevation: 2 }}>
                {user?.isSuperAdmin && (
                  <View style={{ flexDirection: "row", alignItems: "center", padding: 16, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: border, backgroundColor: "#EAB30810" }}>
                    <View style={{ width: 36, height: 36, borderRadius: 11, backgroundColor: "#EAB30820", alignItems: "center", justifyContent: "center", marginRight: 12 }}>
                      <Text style={{ fontSize: 18 }}>👑</Text>
                    </View>
                    <Text style={{ flex: 1, fontSize: 15, fontWeight: "600", color: "#EAB308" }}>Супер-администратор</Text>
                    <Text style={{ fontSize: 12, color: "#EAB308", fontWeight: "700", backgroundColor: "#EAB30820", paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 }}>Системный</Text>
                  </View>
                )}
                <BadgeSwitch
                  label="Синяя галочка"
                  sublabel="Верифицированный аккаунт"
                  value={isVerified}
                  onChange={(v) => { setIsVerified(v); setBadgesChanged(true); }}
                  disabled={false}
                  accentColor="#2AABEE"
                  icon="checkmark-circle"
                  dark={dark}
                />
                <BadgeSwitch
                  label="Метка SCAM"
                  sublabel="Аккаунт-мошенник"
                  value={isScam}
                  onChange={(v) => { setIsScam(v); setBadgesChanged(true); }}
                  disabled={false}
                  accentColor="#FF3B30"
                  icon="warning"
                  dark={dark}
                />
                <View style={{ borderBottomWidth: 0 }}>
                  <BadgeSwitch
                    label="Администратор"
                    sublabel={user?.isSuperAdmin ? "Нельзя изменить" : "Права администратора"}
                    value={isAdmin}
                    onChange={(v) => { setIsAdmin(v); setBadgesChanged(true); }}
                    disabled={user?.isSuperAdmin === true}
                    accentColor="#AF52DE"
                    icon="shield-checkmark"
                    dark={dark}
                  />
                </View>
              </View>

              {badgesChanged && (
                <View style={{ flexDirection: "row", gap: 10, marginTop: 10, marginBottom: 6 }}>
                  <Pressable
                    onPress={() => {
                      const u = data?.user;
                      if (u) { setIsVerified(u.isVerified); setIsScam(u.isScam); setIsAdmin(u.isAdmin); }
                      setBadgesChanged(false);
                    }}
                    style={{ flex: 1, paddingVertical: 13, borderRadius: 14, alignItems: "center", backgroundColor: card, borderWidth: 1, borderColor: border }}
                  >
                    <Text style={{ fontSize: 15, fontWeight: "600", color: textColor }}>Отмена</Text>
                  </Pressable>
                  <Pressable
                    onPress={saveBadges}
                    disabled={savingBadges}
                    style={{ flex: 2, paddingVertical: 13, borderRadius: 14, alignItems: "center", backgroundColor: "#34C759" }}
                  >
                    {savingBadges
                      ? <ActivityIndicator color="#fff" />
                      : <Text style={{ fontSize: 15, fontWeight: "700", color: "#fff" }}>Применить статусы</Text>
                    }
                  </Pressable>
                </View>
              )}
            </FadeIn>

            {/* Profile data */}
            <FadeIn delay={120}>
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 20, marginBottom: 10 }}>
                <Text style={{ fontSize: 12, fontWeight: "700", color: textSub, textTransform: "uppercase", letterSpacing: 0.8 }}>Данные профиля</Text>
                {!editMode ? (
                  <Pressable
                    onPress={() => setEditMode(true)}
                    style={{ flexDirection: "row", alignItems: "center", gap: 5, backgroundColor: "#2AABEE18", borderRadius: 10, paddingHorizontal: 12, paddingVertical: 6, borderWidth: 1, borderColor: "#2AABEE35" }}
                  >
                    <Ionicons name="pencil" size={13} color="#2AABEE" />
                    <Text style={{ fontSize: 13, fontWeight: "600", color: "#2AABEE" }}>Изменить</Text>
                  </Pressable>
                ) : null}
              </View>
              <View style={{ backgroundColor: card, borderRadius: 18, overflow: "hidden", borderWidth: 1, borderColor: border, shadowColor: "#000", shadowOpacity: 0.04, shadowRadius: 10, elevation: 2 }}>
                <InfoRow label="Имя" value={firstName} editable editing={editMode} onChangeText={setFirstName} dark={dark} />
                <InfoRow label="Фамилия" value={lastName} editable editing={editMode} onChangeText={setLastName} dark={dark} />
                <InfoRow label="Юзернейм" value={username} editable editing={editMode} onChangeText={setUsername} dark={dark} />
                <InfoRow label="Телефон" value={phone} editable editing={editMode} onChangeText={setPhone} dark={dark} />
                <InfoRow label="Био" value={bio} editable editing={editMode} onChangeText={setBio} dark={dark} />
                <InfoRow label="Регистрация" value={user?.createdAt ? new Date(user.createdAt).toLocaleDateString("ru-RU") : "—"} last dark={dark} />
              </View>

              {editMode && (
                <View style={{ flexDirection: "row", gap: 10, marginTop: 10 }}>
                  <Pressable
                    onPress={() => { setEditMode(false); fetchUser(); }}
                    style={{ flex: 1, paddingVertical: 13, borderRadius: 14, alignItems: "center", backgroundColor: card, borderWidth: 1, borderColor: border }}
                  >
                    <Text style={{ fontSize: 15, fontWeight: "600", color: textColor }}>Отмена</Text>
                  </Pressable>
                  <Pressable
                    onPress={saveProfile}
                    disabled={saving}
                    style={{ flex: 2, paddingVertical: 13, borderRadius: 14, alignItems: "center", backgroundColor: "#2AABEE" }}
                  >
                    {saving ? <ActivityIndicator color="#fff" /> : <Text style={{ fontSize: 15, fontWeight: "700", color: "#fff" }}>Сохранить</Text>}
                  </Pressable>
                </View>
              )}
            </FadeIn>

            {/* Actions */}
            <FadeIn delay={200}>
              <Text style={{ fontSize: 12, fontWeight: "700", color: textSub, textTransform: "uppercase", letterSpacing: 0.8, marginTop: 20, marginBottom: 10 }}>Действия</Text>
              <View style={{ gap: 10 }}>
                {user?.id !== currentUser?.id && (
                  <Pressable
                    onPress={handleImpersonate}
                    disabled={impersonating}
                    style={({ pressed }) => [{
                      flexDirection: "row", alignItems: "center", gap: 12,
                      backgroundColor: card, borderRadius: 16, padding: 16,
                      borderWidth: 1, borderColor: border, opacity: pressed ? 0.8 : 1,
                    }]}
                  >
                    <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: "#5856D618", alignItems: "center", justifyContent: "center" }}>
                      <Ionicons name="key" size={20} color="#5856D6" />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontSize: 15, fontWeight: "600", color: textColor }}>Войти как пользователь</Text>
                      <Text style={{ fontSize: 12, color: textSub, marginTop: 1 }}>Impersonate account</Text>
                    </View>
                    {impersonating ? <ActivityIndicator color="#5856D6" /> : <Ionicons name="chevron-forward" size={16} color={textSub} />}
                  </Pressable>
                )}

                {user?.isBanned ? (
                  <Pressable
                    onPress={handleUnban}
                    style={({ pressed }) => [{ flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: card, borderRadius: 16, padding: 16, borderWidth: 1, borderColor: "#34C75930", opacity: pressed ? 0.8 : 1 }]}
                  >
                    <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: "#34C75918", alignItems: "center", justifyContent: "center" }}>
                      <Ionicons name="checkmark-circle" size={20} color="#34C759" />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontSize: 15, fontWeight: "600", color: "#34C759" }}>Разблокировать</Text>
                      <Text style={{ fontSize: 12, color: textSub, marginTop: 1 }}>Снять ограничения</Text>
                    </View>
                    <Ionicons name="chevron-forward" size={16} color={textSub} />
                  </Pressable>
                ) : !user?.isSuperAdmin && user?.id !== currentUser?.id ? (
                  <Pressable
                    onPress={handleBan}
                    style={({ pressed }) => [{ flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: card, borderRadius: 16, padding: 16, borderWidth: 1, borderColor: "#FF3B3030", opacity: pressed ? 0.8 : 1 }]}
                  >
                    <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: "#FF3B3018", alignItems: "center", justifyContent: "center" }}>
                      <Ionicons name="ban" size={20} color="#FF3B30" />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontSize: 15, fontWeight: "600", color: "#FF3B30" }}>Заблокировать</Text>
                      <Text style={{ fontSize: 12, color: textSub, marginTop: 1 }}>Ограничить доступ к аккаунту</Text>
                    </View>
                    <Ionicons name="chevron-forward" size={16} color={textSub} />
                  </Pressable>
                ) : null}
              </View>
            </FadeIn>
          </View>
        )}

        {tab === "messages" && (
          <View style={{ paddingHorizontal: 16, paddingTop: 16 }}>
            {(data?.messages ?? []).length === 0 ? (
              <View style={{ alignItems: "center", paddingTop: 60, gap: 10 }}>
                <Ionicons name="chatbubbles-outline" size={48} color={textSub} />
                <Text style={{ color: textSub, fontSize: 16, fontWeight: "600" }}>Нет сообщений</Text>
              </View>
            ) : (data?.messages ?? []).map(msg => (
              <FadeIn key={msg.id} delay={0}>
                <View style={{
                  backgroundColor: card, borderRadius: 14, padding: 13, marginBottom: 8,
                  borderWidth: 1, borderColor: msg.isDeleted ? "#FF3B3025" : border,
                  opacity: msg.isDeleted ? 0.65 : 1,
                }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 4 }}>
                    {msg.isDeleted && (
                      <View style={{ backgroundColor: "#FF3B3018", borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 }}>
                        <Text style={{ fontSize: 9, fontWeight: "800", color: "#FF3B30" }}>УДАЛЕНО</Text>
                      </View>
                    )}
                    <Text style={{ fontSize: 11, color: textSub }}>
                      #{msg.id} · Чат {msg.chatId} · {new Date(msg.createdAt).toLocaleString("ru-RU")}
                    </Text>
                  </View>
                  <Text style={{ fontSize: 14, color: textColor, lineHeight: 20 }}>
                    {msg.isDeleted ? "[Сообщение удалено]" : (msg.content || `[${msg.type}]`)}
                  </Text>
                </View>
              </FadeIn>
            ))}
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({});
