import React, { useState, useEffect, useCallback } from "react";
import {
  View, Text, StyleSheet, ScrollView, Pressable, Switch,
  useColorScheme, Platform, ActivityIndicator, TextInput, Modal, Alert,
  ImageBackground,
} from "react-native";
import { Image } from "expo-image";
import { Video, ResizeMode } from "expo-av";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Feather, Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import * as ImagePicker from "expo-image-picker";
import { LinearGradient } from "expo-linear-gradient";
import Colors from "@/constants/colors";
import { Avatar } from "@/components/Avatar";
import { useAuth } from "@/lib/auth";
import { api, uploadFile, getMediaUrl } from "@/lib/api";
import { compressImage } from "@/lib/utils";
import { useFontSize, FontSizeLevel } from "@/lib/fontSizeContext";
import { useChatWallpaper, WALLPAPERS, Wallpaper } from "@/lib/chatWallpaperContext";
import { useChatBubble, BUBBLE_THEMES, BubbleTheme, BubbleStyle } from "@/lib/chatBubbleContext";

type AvatarEntry = { id: number; avatarUrl: string; isMain: boolean; createdAt: string };

export default function SettingsScreen() {
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? "light"];
  const insets = useSafeAreaInsets();
  const isWeb = Platform.OS === "web";
  const router = useRouter();
  const { openEdit: openEditParam } = useLocalSearchParams<{ openEdit?: string }>();
  const { user, logout, refreshUser, savedAccounts, addAccount, addAccountViaRegister, switchAccount, removeAccount } = useAuth();
  const switchingAccountRef = React.useRef(false);
  const prevUserIdRef = React.useRef<number | undefined>(user?.id);
  const [switchingTo, setSwitchingTo] = React.useState<number | null>(null);

  React.useEffect(() => {
    if (switchingAccountRef.current && prevUserIdRef.current !== user?.id) {
      switchingAccountRef.current = false;
      setSwitchingTo(null);
      prevUserIdRef.current = user?.id;
      router.navigate("/(tabs)");
    } else {
      prevUserIdRef.current = user?.id;
    }
  }, [user?.id]);

  const openEditRef = React.useRef<(() => void) | null>(null);

  const { fontSize, setFontSize, fs } = useFontSize();
  const { wallpaper, setWallpaper } = useChatWallpaper();
  const { bubbleTheme, setBubbleTheme, bubbleStyle, setBubbleStyle } = useChatBubble();

  const [notifications, setNotifications] = useState(true);
  const [vibration, setVibration] = useState(true);
  const [preview, setPreview] = useState(true);
  const [faceId, setFaceId] = useState(false);

  const [phonePrivacy, setPhonePrivacy] = useState<string>(user?.phonePrivacy || "everyone");
  const [onlinePrivacy, setOnlinePrivacy] = useState<string>(user?.onlinePrivacy || "everyone");

  const [editModal, setEditModal] = useState(false);
  const [logoutConfirm, setLogoutConfirm] = useState(false);
  const [addAccountModal, setAddAccountModal] = useState(false);
  const [addAccountMode, setAddAccountMode] = useState<"login" | "register">("login");
  const [addStep, setAddStep] = useState(1);
  const [addLogin, setAddLogin] = useState("");
  const [addPassword, setAddPassword] = useState("");
  const [addPhone, setAddPhone] = useState("");
  const [addUsername, setAddUsername] = useState("");
  const [addRegPassword, setAddRegPassword] = useState("");
  const [addFirstName, setAddFirstName] = useState("");
  const [addLastName, setAddLastName] = useState("");
  const [addLoading, setAddLoading] = useState(false);
  const [addError, setAddError] = useState("");
  const [fontSizeModal, setFontSizeModal] = useState(false);
  const [wallpaperModal, setWallpaperModal] = useState(false);
  const [bubbleModal, setBubbleModal] = useState(false);
  const [phoneModal, setPhoneModal] = useState(false);
  const [onlineModal, setOnlineModal] = useState(false);

  const [editFirstName, setEditFirstName] = useState("");
  const [editLastName, setEditLastName] = useState("");
  const [editUsername, setEditUsername] = useState("");
  const [editBio, setEditBio] = useState("");
  const [editProfileColor, setEditProfileColor] = useState<string | null>(null);
  const [editProfileEmoji, setEditProfileEmoji] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [usernameChecking, setUsernameChecking] = useState(false);
  const [usernameTaken, setUsernameTaken] = useState(false);

  const [avatars, setAvatars] = useState<AvatarEntry[]>([]);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [avatarsLoading, setAvatarsLoading] = useState(false);
  const [uploadingVideo, setUploadingVideo] = useState(false);

  const [wallpaperCategory, setWallpaperCategory] = useState<string | null>(null);

  const privacyLabels: Record<string, string> = {
    everyone: "Все",
    contacts: "Мои контакты",
    nobody: "Никто",
  };

  const loadAvatars = useCallback(async () => {
    setAvatarsLoading(true);
    try {
      const data = await api.get<AvatarEntry[]>("/users/me/avatars");
      setAvatars(data);
    } catch {}
    setAvatarsLoading(false);
  }, []);

  useEffect(() => { loadAvatars(); }, []);
  useEffect(() => {
    if (user?.phonePrivacy) setPhonePrivacy(user.phonePrivacy);
    if (user?.onlinePrivacy) setOnlinePrivacy(user.onlinePrivacy);
  }, [user]);

  const openEdit = () => {
    setEditFirstName(user?.firstName || "");
    setEditLastName(user?.lastName || "");
    setEditUsername(user?.username || "");
    setEditBio(user?.bio || "");
    setEditProfileColor((user as any)?.profileColor || null);
    setEditProfileEmoji((user as any)?.profileEmoji || null);
    setSaveError("");
    setUsernameTaken(false);
    setEditModal(true);
    loadAvatars();
  };
  openEditRef.current = openEdit;

  React.useEffect(() => {
    if (openEditParam === "1" && user) {
      openEditRef.current?.();
    }
  }, [openEditParam, !!user]);

  const openSupportChat = async () => {
    try {
      const supportUser = await api.get<{ id: number }>("/users/by-username/support");
      const chat = await api.post<{ id: number }>("/chats", { type: "direct", userId: supportUser.id });
      router.push({ pathname: "/chat/[id]", params: { id: String(chat.id) } });
    } catch {
      Alert.alert("Ошибка", "Не удалось открыть чат с поддержкой");
    }
  };

  const openSavedMessages = async () => {
    try {
      const chat = await api.get<{ id: number }>("/chats/saved");
      router.push({ pathname: "/chat/[id]", params: { id: String(chat.id) } });
    } catch {
      Alert.alert("Ошибка", "Не удалось открыть Избранное");
    }
  };

  const checkUsername = useCallback(async (val: string) => {
    if (!val || val === user?.username) { setUsernameTaken(false); return; }
    setUsernameChecking(true);
    try {
      await api.get(`/users/search?q=@${val}`);
      setUsernameTaken(false);
    } catch {}
    setUsernameChecking(false);
  }, [user?.username]);

  const saveProfile = async () => {
    if (!editFirstName.trim()) { setSaveError("Имя не может быть пустым"); return; }
    if (usernameTaken) { setSaveError("Этот юзернейм уже занят"); return; }
    setSaveError("");
    setSaving(true);
    try {
      await api.put("/users/me", {
        firstName: editFirstName.trim(),
        lastName: editLastName.trim() || undefined,
        username: editUsername.trim() || undefined,
        bio: editBio.trim() || undefined,
        profileColor: editProfileColor || null,
        profileEmoji: editProfileEmoji || null,
      });
      await refreshUser();
      setEditModal(false);
    } catch (e: any) {
      setSaveError(e?.message || "Не удалось сохранить");
    } finally {
      setSaving(false);
    }
  };

  const savePrivacy = async (field: "phonePrivacy" | "onlinePrivacy", value: string) => {
    try {
      await api.put("/users/me", { [field]: value });
      await refreshUser();
    } catch {
      Alert.alert("Ошибка", "Не удалось сохранить настройки");
    }
  };

  const pickAndAddAvatar = async () => {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== "granted") { Alert.alert("Нет доступа", "Разрешите доступ к галерее"); return; }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsEditing: false,
      quality: 0.9,
    });
    if (result.canceled || !result.assets?.[0]) return;
    setUploadingAvatar(true);
    try {
      const asset = result.assets[0];
      const ext = asset.uri.split(".").pop()?.toLowerCase() || "jpg";
      const mime = ext === "png" ? "image/png" : "image/jpeg";
      const compressedUri = await compressImage(asset.uri);
      const uploaded = await uploadFile(compressedUri, mime, `avatar_${Date.now()}.jpg`);
      await api.post("/users/me/avatars", { avatarUrl: uploaded.objectPath });
      await refreshUser();
      await loadAvatars();
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (e: any) {
      Alert.alert("Ошибка загрузки", e.message || "Не удалось загрузить фото");
    } finally {
      setUploadingAvatar(false);
    }
  };

  const setMainAvatar = async (avatar: AvatarEntry) => {
    if (avatar.isMain) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      await api.put(`/users/me/avatars/${avatar.id}/main`, {});
      await refreshUser();
      setAvatars(prev => prev.map(a => ({ ...a, isMain: a.id === avatar.id })));
    } catch { Alert.alert("Ошибка", "Не удалось установить фото"); }
  };

  const deleteAvatar = (avatar: AvatarEntry) => {
    Alert.alert("Удалить фото", avatar.isMain ? "Это главное фото. Удалить?" : "Удалить?", [
      { text: "Отмена", style: "cancel" },
      {
        text: "Удалить", style: "destructive", onPress: async () => {
          try {
            await api.delete(`/users/me/avatars/${avatar.id}`);
            await refreshUser();
            await loadAvatars();
          } catch { Alert.alert("Ошибка", "Не удалось удалить"); }
        },
      },
    ]);
  };

  const pickAndSetVideo = async () => {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== "granted") { Alert.alert("Нет доступа", "Разрешите доступ к галерее"); return; }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["videos"],
      allowsEditing: false,
      quality: 1,
    });
    if (result.canceled || !result.assets?.[0]) return;
    setUploadingVideo(true);
    try {
      const asset = result.assets[0];
      const ext = asset.uri.split(".").pop()?.toLowerCase() || "mp4";
      const uploaded = await uploadFile(asset.uri, "video/mp4", `avatar_video_${Date.now()}.${ext}`);
      await api.put("/users/me", { avatarVideoUrl: uploaded.objectPath });
      await refreshUser();
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (e: any) {
      Alert.alert("Ошибка", e.message || "Не удалось загрузить видео");
    } finally {
      setUploadingVideo(false);
    }
  };

  const removeVideo = () => {
    Alert.alert("Удалить видео", "Удалить видео профиля?", [
      { text: "Отмена", style: "cancel" },
      {
        text: "Удалить", style: "destructive", onPress: async () => {
          try {
            await api.put("/users/me", { avatarVideoUrl: null });
            await refreshUser();
          } catch { Alert.alert("Ошибка", "Не удалось удалить видео"); }
        },
      },
    ]);
  };

  const FONT_SIZES: { label: string; value: FontSizeLevel; preview: string }[] = [
    { label: "Маленький", value: "small", preview: "Ааа" },
    { label: "Средний", value: "medium", preview: "Ааа" },
    { label: "Большой", value: "large", preview: "Ааа" },
  ];

  const categories = [...new Set(WALLPAPERS.map(w => w.category))];
  const filteredWallpapers = wallpaperCategory
    ? WALLPAPERS.filter(w => w.category === wallpaperCategory)
    : WALLPAPERS;

  const SettingRow = ({ icon, iconBg, label, sublabel, value, onPress, danger, toggle, toggleValue, onToggle }: any) => (
    <Pressable
      style={({ pressed }) => [sStyles.settingRow, { backgroundColor: pressed && !toggle ? colors.inputBg : colors.surface }]}
      onPress={() => { if (onPress) { Haptics.selectionAsync(); onPress(); } }}
      disabled={toggle && !onPress}
    >
      <View style={[sStyles.settingIcon, { backgroundColor: iconBg }]}>
        <Feather name={icon} size={16} color="#fff" />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={[sStyles.settingLabel, { color: danger ? colors.destructive : colors.text, fontSize: fs(15) }]}>{label}</Text>
        {sublabel ? <Text style={{ color: colors.textSecondary, fontSize: fs(12), marginTop: 1 }}>{sublabel}</Text> : null}
      </View>
      <View style={sStyles.settingRight}>
        {value ? <Text style={[sStyles.settingValue, { color: colors.textSecondary, fontSize: fs(13) }]}>{value}</Text> : null}
        {toggle ? (
          <Switch value={toggleValue} onValueChange={(v) => { Haptics.selectionAsync(); onToggle?.(v); }}
            trackColor={{ false: "#767577", true: colors.primary }} />
        ) : (
          <Feather name="chevron-right" size={16} color={colors.textSecondary} />
        )}
      </View>
    </Pressable>
  );

  const resetAddAccountModal = () => {
    setAddLogin(""); setAddPassword("");
    setAddPhone(""); setAddUsername(""); setAddRegPassword(""); setAddFirstName(""); setAddLastName("");
    setAddError(""); setAddStep(1); setAddAccountMode("login");
  };

  const handleAddAccountLogin = async () => {
    if (!addLogin.trim() || !addPassword.trim()) { setAddError("Заполните все поля"); return; }
    setAddLoading(true); setAddError("");
    try {
      await addAccount(addLogin.trim(), addPassword);
      setAddAccountModal(false); resetAddAccountModal();
    } catch (e: any) {
      setAddError(e?.message || "Неверный логин или пароль");
    } finally { setAddLoading(false); }
  };

  const handleRegStep1 = async () => {
    if (!addPhone.trim()) { setAddError("Введите номер телефона"); return; }
    if (!/^\+?[0-9]{7,15}$/.test(addPhone.trim().replace(/[\s\-()]/g, ""))) {
      setAddError("Введите корректный номер телефона"); return;
    }
    setAddLoading(true); setAddError("");
    try {
      const res = await api.get<{ available: boolean }>(`/auth/check-phone?phone=${encodeURIComponent(addPhone.trim())}`);
      if (!res.available) { setAddError("Этот номер уже зарегистрирован. Войдите в аккаунт."); return; }
      setAddStep(2);
    } catch { setAddStep(2); }
    finally { setAddLoading(false); }
  };

  const handleRegStep2 = async () => {
    if (!addUsername.trim()) { setAddError("Введите имя пользователя"); return; }
    if (!/^[a-zA-Z0-9_]{3,32}$/.test(addUsername.trim())) {
      setAddError("Логин: 3–32 символа, только буквы, цифры и _"); return;
    }
    if (addRegPassword.length < 6) { setAddError("Пароль должен быть не менее 6 символов"); return; }
    setAddLoading(true); setAddError("");
    try {
      const res = await api.get<{ available: boolean }>(`/auth/check-username?username=${encodeURIComponent(addUsername.trim())}`);
      if (!res.available) { setAddError("Это имя пользователя уже занято. Придумайте другое."); return; }
      setAddStep(3);
    } catch { setAddStep(3); }
    finally { setAddLoading(false); }
  };

  const handleRegStep3 = async () => {
    if (!addFirstName.trim()) { setAddError("Введите ваше имя"); return; }
    setAddLoading(true); setAddError("");
    try {
      await addAccountViaRegister({
        phone: addPhone.trim(), username: addUsername.trim(),
        firstName: addFirstName.trim(), lastName: addLastName.trim() || undefined,
        password: addRegPassword,
      });
      setAddAccountModal(false); resetAddAccountModal();
    } catch (e: any) {
      setAddError(e?.message || "Не удалось создать аккаунт");
    } finally { setAddLoading(false); }
  };

  const otherAccounts = savedAccounts.filter(a => a.user.id !== user?.id);

  return (
    <View style={[sStyles.container, { backgroundColor: colors.background }]}>
      <View style={[sStyles.header, { paddingTop: isWeb ? 67 : insets.top + 8, backgroundColor: colors.surface, borderBottomColor: colors.separator }]}>
        <Text style={[sStyles.title, { color: colors.text, fontSize: fs(28) }]}>Мой профиль</Text>
      </View>

      <ScrollView contentContainerStyle={{ paddingBottom: 40 }}>
        {/* Profile */}
        <View style={[sStyles.profile, { backgroundColor: colors.surface, borderBottomColor: colors.separator }]}>
          <Pressable
            onPress={() => user && router.push({ pathname: "/user-profile", params: { userId: String(user.id), name: user.firstName } })}
            style={{ flexDirection: "row", alignItems: "center", flex: 1 }}
          >
            <Avatar user={user || { id: 0, firstName: "?", isOnline: false }} size={70} showOnline />
            <View style={sStyles.profileInfo}>
              <Text style={[sStyles.profileName, { color: colors.text, fontSize: fs(18) }]}>{user?.firstName} {user?.lastName || ""}</Text>
              {user?.username && <Text style={[sStyles.profileUsername, { color: colors.primary, fontSize: fs(14) }]}>@{user.username}</Text>}
              {user?.bio && <Text style={[sStyles.profileBio, { color: colors.textSecondary, fontSize: fs(13) }]} numberOfLines={2}>{user.bio}</Text>}
              <Text style={{ color: colors.textSecondary, fontSize: fs(12), marginTop: 2 }}>Посмотреть профиль</Text>
            </View>
          </Pressable>
        </View>

        {/* Account Switcher */}
        <View style={{ marginTop: 28 }}>
          <Text style={[sStyles.sectionTitle, { color: colors.textSecondary, fontSize: fs(12) }]}>АККАУНТЫ</Text>
          <View style={[sStyles.sectionCard, { backgroundColor: colors.surface, paddingVertical: 12 }]}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 12, gap: 14, flexDirection: "row", alignItems: "center" }}>
              {otherAccounts.map(acc => (
                <Pressable
                  key={acc.user.id}
                  onPress={() => {
                    if (switchingTo) return;
                    switchingAccountRef.current = true;
                    setSwitchingTo(acc.user.id);
                    switchAccount(acc);
                  }}
                  onLongPress={() => {
                    Alert.alert(
                      "Удалить аккаунт",
                      `Убрать ${acc.user.firstName} из списка?`,
                      [
                        { text: "Отмена", style: "cancel" },
                        { text: "Удалить", style: "destructive", onPress: () => removeAccount(acc.user.id) },
                      ]
                    );
                  }}
                  style={({ pressed }) => ({ alignItems: "center", opacity: pressed ? 0.7 : 1 })}
                >
                  <View style={{ position: "relative" }}>
                    <Avatar user={acc.user} size={52} showOnline={false} />
                    {switchingTo === acc.user.id && (
                      <View style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, borderRadius: 26, backgroundColor: "rgba(0,0,0,0.35)", alignItems: "center", justifyContent: "center" }}>
                        <ActivityIndicator size="small" color="#fff" />
                      </View>
                    )}
                  </View>
                  <Text style={{ color: colors.text, fontSize: fs(11), fontFamily: "Inter_500Medium", marginTop: 5, maxWidth: 60, textAlign: "center" }} numberOfLines={1}>
                    {acc.user.firstName}
                  </Text>
                  {acc.user.username ? (
                    <Text style={{ color: colors.textSecondary, fontSize: fs(10), fontFamily: "Inter_400Regular", maxWidth: 60, textAlign: "center" }} numberOfLines={1}>
                      @{acc.user.username}
                    </Text>
                  ) : null}
                </Pressable>
              ))}
              <Pressable
                onPress={() => { setAddLogin(""); setAddPassword(""); setAddError(""); setAddAccountModal(true); }}
                style={({ pressed }) => ({ alignItems: "center", opacity: pressed ? 0.7 : 1 })}
              >
                <View style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: colors.inputBg, borderWidth: 1.5, borderColor: colors.separator, borderStyle: "dashed", alignItems: "center", justifyContent: "center" }}>
                  <Feather name="plus" size={22} color={colors.primary} />
                </View>
                <Text style={{ color: colors.primary, fontSize: fs(11), fontFamily: "Inter_500Medium", marginTop: 5, textAlign: "center" }}>
                  Добавить
                </Text>
                <Text style={{ color: colors.primary, fontSize: fs(10), fontFamily: "Inter_400Regular", textAlign: "center" }}>
                  аккаунт
                </Text>
              </Pressable>
            </ScrollView>
            {otherAccounts.length > 0 && (
              <Text style={{ color: colors.textSecondary, fontSize: fs(11), fontFamily: "Inter_400Regular", paddingHorizontal: 16, marginTop: 6 }}>
                Удержите для удаления аккаунта из списка
              </Text>
            )}
          </View>
        </View>

        {/* Account */}
        <View style={{ marginTop: 28 }}>
          <Text style={[sStyles.sectionTitle, { color: colors.textSecondary, fontSize: fs(12) }]}>МОЙ АККАУНТ</Text>
          <View style={[sStyles.sectionCard, { backgroundColor: colors.surface }]}>
            <SettingRow icon="user" iconBg="#2AABEE" label="Имя пользователя" value={user?.username ? "@" + user.username : "—"} onPress={openEdit} />
            <View style={[sStyles.rowSep, { backgroundColor: colors.separator, marginLeft: 56 }]} />
            <SettingRow icon="smartphone" iconBg="#34C759" label="Номер телефона" value={user?.phone || "—"} />
            <View style={[sStyles.rowSep, { backgroundColor: colors.separator, marginLeft: 56 }]} />
            <SettingRow icon="bookmark" iconBg="#8B5CF6" label="Избранное" onPress={openSavedMessages} />
            <View style={[sStyles.rowSep, { backgroundColor: colors.separator, marginLeft: 56 }]} />
            <SettingRow icon="log-out" iconBg="#FF3B30" label="Выйти из аккаунта" danger onPress={() => setLogoutConfirm(true)} />
          </View>
        </View>

        {/* Notifications */}
        <View style={{ marginTop: 28 }}>
          <Text style={[sStyles.sectionTitle, { color: colors.textSecondary, fontSize: fs(12) }]}>УВЕДОМЛЕНИЯ</Text>
          <View style={[sStyles.sectionCard, { backgroundColor: colors.surface }]}>
            <SettingRow icon="bell" iconBg="#FF2D55" label="Уведомления" toggle toggleValue={notifications} onToggle={setNotifications} />
            <View style={[sStyles.rowSep, { backgroundColor: colors.separator, marginLeft: 56 }]} />
            <SettingRow icon="activity" iconBg="#FF9500" label="Вибрация" toggle toggleValue={vibration} onToggle={setVibration} />
            <View style={[sStyles.rowSep, { backgroundColor: colors.separator, marginLeft: 56 }]} />
            <SettingRow icon="eye" iconBg="#007AFF" label="Предпросмотр сообщений" toggle toggleValue={preview} onToggle={setPreview} />
          </View>
        </View>

        {/* Privacy */}
        <View style={{ marginTop: 28 }}>
          <Text style={[sStyles.sectionTitle, { color: colors.textSecondary, fontSize: fs(12) }]}>КОНФИДЕНЦИАЛЬНОСТЬ</Text>
          <View style={[sStyles.sectionCard, { backgroundColor: colors.surface }]}>
            <SettingRow icon="shield" iconBg="#34C759" label="Face ID / Touch ID" toggle toggleValue={faceId} onToggle={setFaceId} />
            <View style={[sStyles.rowSep, { backgroundColor: colors.separator, marginLeft: 56 }]} />
            <SettingRow icon="lock" iconBg="#5856D6" label="Конфиденциальность" onPress={() => router.push("/privacy")} />
            <View style={[sStyles.rowSep, { backgroundColor: colors.separator, marginLeft: 56 }]} />
            <SettingRow icon="slash" iconBg="#FF3B30" label="Заблокированные" onPress={() => router.push("/blocked-users")} />
          </View>
        </View>

        {/* Appearance */}
        <View style={{ marginTop: 28 }}>
          <Text style={[sStyles.sectionTitle, { color: colors.textSecondary, fontSize: fs(12) }]}>НАСТРОЙКИ ЧАТОВ</Text>
          <View style={[sStyles.sectionCard, { backgroundColor: colors.surface }]}>
            <SettingRow icon="droplet" iconBg="#5856D6" label="Оформление" onPress={() => router.push("/appearance")} />
          </View>
        </View>

        {/* Support */}
        <View style={{ marginTop: 28 }}>
          <Text style={[sStyles.sectionTitle, { color: colors.textSecondary, fontSize: fs(12) }]}>ПОМОЩЬ</Text>
          <View style={[sStyles.sectionCard, { backgroundColor: colors.surface }]}>
            <SettingRow icon="message-square" iconBg="#34C759" label="Связаться с поддержкой" onPress={openSupportChat} />
            <View style={[sStyles.rowSep, { backgroundColor: colors.separator, marginLeft: 56 }]} />
            <SettingRow icon="info" iconBg="#8E8E93" label="О приложении" value="1.0.0" />
          </View>

          {user?.isAdmin && (
            <>
              <Text style={[sStyles.sectionTitle, { color: "#FF3B30", fontSize: fs(12), marginTop: 24 }]}>АДМИНИСТРИРОВАНИЕ</Text>
              <Pressable
                onPress={() => router.push("/admin")}
                style={({ pressed }) => [
                  sStyles.sectionCard,
                  {
                    backgroundColor: pressed ? "#FF3B3015" : "#FF3B3010",
                    borderWidth: 1, borderColor: "#FF3B3030",
                    flexDirection: "row", alignItems: "center", padding: 14,
                  }
                ]}
              >
                <View style={{ width: 36, height: 36, borderRadius: 10, backgroundColor: "#FF3B30", alignItems: "center", justifyContent: "center", marginRight: 14 }}>
                  <Ionicons name="shield" size={20} color="#fff" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: fs(16), fontFamily: "Inter_600SemiBold", color: "#FF3B30" }}>Панель администратора</Text>
                  <Text style={{ fontSize: fs(13), color: colors.textSecondary, marginTop: 1 }}>Управление пользователями и статистика</Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color="#FF3B30" style={{ opacity: 0.7 }} />
              </Pressable>
            </>
          )}
        </View>

        <View style={{ height: 30 }} />
      </ScrollView>

      {/* Edit Profile Modal */}
      <Modal visible={editModal} animationType="slide" presentationStyle="formSheet">
        <View style={[sStyles.modal, { backgroundColor: colors.background }]}>
          <View style={[sStyles.modalHeader, { borderBottomColor: colors.separator }]}>
            <Pressable onPress={() => setEditModal(false)}><Text style={[sStyles.modalCancel, { color: colors.primary }]}>Отмена</Text></Pressable>
            <Text style={[sStyles.modalTitle, { color: colors.text }]}>Редактировать</Text>
            <Pressable onPress={saveProfile} disabled={saving || usernameTaken}>
              {saving ? <ActivityIndicator size="small" color={colors.primary} />
                : <Text style={[sStyles.modalSave, { color: usernameTaken ? colors.textSecondary : colors.primary }]}>Сохранить</Text>}
            </Pressable>
          </View>
          <ScrollView style={{ padding: 20 }} keyboardShouldPersistTaps="handled">

            {/* Photos + Color section */}
            <View style={{ marginBottom: 8 }}>
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
                <Text style={[sStyles.fieldLabel, { color: colors.textSecondary, marginBottom: 0 }]}>ФОТО ПРОФИЛЯ</Text>
                {avatarsLoading && <ActivityIndicator size="small" color={colors.primary} />}
              </View>
              {/* Existing photos (without Add button) */}
              {avatars.length > 0 && (
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 8 }}>
                  {avatars.map(item => (
                    <View key={String(item.id)} style={{ position: "relative" }}>
                      <Pressable
                        onPress={() => setMainAvatar(item)}
                        style={[sStyles.avatarGridImg, item.isMain && { borderColor: colors.primary, borderWidth: 3 }]}
                      >
                        <Image source={{ uri: getMediaUrl(item.avatarUrl) }} style={{ width: "100%", height: "100%", borderRadius: 10 }} contentFit="cover" cachePolicy="memory-disk" />
                        {item.isMain && (
                          <View style={[sStyles.mainBadge, { backgroundColor: colors.primary, bottom: 4, left: 4, top: undefined, right: undefined }]}>
                            <Feather name="check" size={10} color="#fff" />
                          </View>
                        )}
                      </Pressable>
                      <Pressable
                        style={[sStyles.deleteAvatarBtn, { backgroundColor: "rgba(0,0,0,0.6)", top: 4, right: 4, bottom: undefined, left: undefined }]}
                        onPress={() => deleteAvatar(item)}
                        hitSlop={6}
                      >
                        <Feather name="x" size={10} color="#fff" />
                      </Pressable>
                    </View>
                  ))}
                </View>
              )}

              {/* Add button + Emoji grid row */}
              <View style={{ flexDirection: "row", gap: 10, alignItems: "flex-start" }}>
                {/* Add photo button */}
                <Pressable
                  onPress={pickAndAddAvatar}
                  disabled={uploadingAvatar}
                  style={[sStyles.mediaCircleBtn, { borderColor: colors.separator, flexShrink: 0 }]}
                >
                  {uploadingAvatar
                    ? <ActivityIndicator size="small" color={colors.primary} />
                    : <>
                        <Feather name="plus" size={22} color={colors.primary} />
                        <Text style={{ color: colors.primary, fontSize: 11, marginTop: 2, fontFamily: "Inter_500Medium" }}>Фото</Text>
                      </>
                  }
                </Pressable>

                {/* Emoji grid - fills remaining space */}
                <View style={{ flex: 1, height: 82, borderRadius: 12, overflow: "hidden", borderWidth: 1, borderColor: colors.separator, backgroundColor: colors.inputBg }}>
                  <ScrollView
                    showsVerticalScrollIndicator={false}
                    contentContainerStyle={{ flexDirection: "row", flexWrap: "wrap", gap: 2, padding: 6 }}
                  >
                    {/* Clear emoji option */}
                    <Pressable
                      onPress={() => setEditProfileEmoji(null)}
                      style={{
                        width: 32, height: 32, borderRadius: 8,
                        alignItems: "center", justifyContent: "center",
                        backgroundColor: editProfileEmoji === null ? colors.primary + "33" : "transparent",
                        borderWidth: editProfileEmoji === null ? 1.5 : 0,
                        borderColor: colors.primary,
                      }}
                    >
                      <Feather name="x" size={14} color={editProfileEmoji === null ? colors.primary : colors.textSecondary} />
                    </Pressable>
                    {[
                      "🌟","⭐","💫","✨","🔥","💥","❄️","🌊","🌈","🍀",
                      "🌸","🌺","🌻","🌼","🎯","🎨","🎭","💎","💍","👑",
                      "🔮","🦋","🦁","🐉","🚀","🌙","☀️","🌚","🌌","🦊",
                      "🐺","🦄","🐬","🦅","🦚","🦜","🐈","🌮","🍕","🍜",
                      "🍩","🍦","🎸","🎹","🥁","🎺","🎵","🎶","🏆","🎃",
                      "🎄","🎆","🎇","❤️","🧡","💛","💚","💙","💜","🖤",
                    ].map(emoji => (
                      <Pressable
                        key={emoji}
                        onPress={() => setEditProfileEmoji(editProfileEmoji === emoji ? null : emoji)}
                        style={{
                          width: 32, height: 32, borderRadius: 8,
                          alignItems: "center", justifyContent: "center",
                          backgroundColor: editProfileEmoji === emoji ? colors.primary + "33" : "transparent",
                          borderWidth: editProfileEmoji === emoji ? 1.5 : 0,
                          borderColor: colors.primary,
                        }}
                      >
                        <Text style={{ fontSize: 20 }}>{emoji}</Text>
                      </Pressable>
                    ))}
                  </ScrollView>
                </View>
              </View>
              <Text style={{ color: colors.textSecondary, fontSize: fs(11), fontFamily: "Inter_400Regular", marginTop: 6 }}>
                Нажмите на фото — сделать главным • × — удалить
              </Text>

              {/* Color picker — horizontal strip */}
              <View style={{ marginTop: 14 }}>
                <Text style={[sStyles.fieldLabel, { color: colors.textSecondary, marginBottom: 8 }]}>ЦВЕТ ФОНА</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ flexDirection: "row", gap: 8, paddingRight: 4 }}>
                  {/* Auto / reset */}
                  <Pressable
                    onPress={() => setEditProfileColor(null)}
                    style={{
                      width: 30, height: 30, borderRadius: 15,
                      borderWidth: 2,
                      borderColor: editProfileColor === null ? colors.primary : colors.separator,
                      alignItems: "center", justifyContent: "center",
                      backgroundColor: colors.inputBg,
                    }}
                  >
                    {editProfileColor === null
                      ? <Feather name="check" size={14} color={colors.primary} />
                      : <Feather name="slash" size={12} color={colors.textSecondary} />
                    }
                  </Pressable>
                  {["#E17055","#FDCB6E","#00B894","#0984E3","#6C5CE7","#E84393","#00CEC9","#FD79A8","#55EFC4","#A29BFE","#2D3436","#636E72"].map(color => (
                    <Pressable
                      key={color}
                      onPress={() => setEditProfileColor(color)}
                      style={{
                        width: 30, height: 30, borderRadius: 15,
                        backgroundColor: color,
                        borderWidth: 2.5,
                        borderColor: editProfileColor === color ? colors.primary : "transparent",
                        alignItems: "center", justifyContent: "center",
                      }}
                    >
                      {editProfileColor === color && <Feather name="check" size={14} color="#fff" />}
                    </Pressable>
                  ))}
                </ScrollView>
              </View>
            </View>

            {/* Banner section — full-width rectangle */}
            <View style={{ marginBottom: 8 }}>
              <Text style={[sStyles.fieldLabel, { color: colors.textSecondary, marginBottom: 8 }]}>БАНЕР ПРОФИЛЯ</Text>
              {user?.avatarVideoUrl ? (
                <View style={{ position: "relative", width: "100%", height: 90, borderRadius: 12, overflow: "hidden" }}>
                  <Pressable onPress={pickAndSetVideo} disabled={uploadingVideo} style={{ width: "100%", height: 90 }}>
                    {uploadingVideo
                      ? <View style={{ flex: 1, backgroundColor: colors.inputBg, alignItems: "center", justifyContent: "center" }}>
                          <ActivityIndicator size="small" color={colors.primary} />
                        </View>
                      : <Video
                          source={{ uri: getMediaUrl(user.avatarVideoUrl) }}
                          style={{ width: "100%", height: 90 }}
                          resizeMode={ResizeMode.COVER}
                          shouldPlay
                          isLooping
                          isMuted
                        />
                    }
                  </Pressable>
                  <Pressable
                    style={[sStyles.deleteAvatarBtn, { backgroundColor: "rgba(0,0,0,0.6)", top: 6, right: 6, bottom: undefined, left: undefined }]}
                    onPress={removeVideo}
                    hitSlop={6}
                  >
                    <Feather name="x" size={10} color="#fff" />
                  </Pressable>
                </View>
              ) : (
                <Pressable
                  onPress={pickAndSetVideo}
                  disabled={uploadingVideo}
                  style={[sStyles.mediaBannerBtn, { borderColor: colors.separator }]}
                >
                  {uploadingVideo
                    ? <ActivityIndicator size="small" color={colors.primary} />
                    : <>
                        <Feather name="plus" size={22} color={colors.primary} />
                        <Text style={{ color: colors.primary, fontSize: 11, marginTop: 4, fontFamily: "Inter_500Medium" }}>Добавить</Text>
                      </>
                  }
                </Pressable>
              )}
            </View>

            <View style={{ height: 1, backgroundColor: colors.separator, marginBottom: 20, marginTop: 12 }} />

            {saveError ? (
              <View style={[sStyles.errorBox, { marginBottom: 14 }]}>
                <Feather name="alert-circle" size={14} color="#DC2626" />
                <Text style={sStyles.errorText}>{saveError}</Text>
              </View>
            ) : null}
            {[
              { label: "Имя *", value: editFirstName, setter: setEditFirstName, placeholder: "Имя" },
              { label: "Фамилия", value: editLastName, setter: setEditLastName, placeholder: "Фамилия" },
            ].map((f, i) => (
              <View key={i} style={{ marginBottom: 14 }}>
                <Text style={[sStyles.fieldLabel, { color: colors.textSecondary }]}>{f.label}</Text>
                <View style={[sStyles.fieldWrap, { backgroundColor: colors.surface, borderColor: colors.separator }]}>
                  <TextInput style={[sStyles.fieldInput, { color: colors.text }]} value={f.value} onChangeText={v => { f.setter(v); setSaveError(""); }}
                    placeholder={f.placeholder} placeholderTextColor={colors.placeholder} autoCapitalize="words" autoCorrect={false} />
                </View>
              </View>
            ))}
            <View style={{ marginBottom: 14 }}>
              <Text style={[sStyles.fieldLabel, { color: colors.textSecondary }]}>Username</Text>
              <View style={[sStyles.fieldWrap, { backgroundColor: colors.surface, borderColor: usernameTaken ? colors.destructive : colors.separator, flexDirection: "row", alignItems: "center" }]}>
                <TextInput style={[sStyles.fieldInput, { color: colors.text, flex: 1 }]}
                  value={editUsername} onChangeText={v => { setEditUsername(v); setSaveError(""); setUsernameTaken(false); checkUsername(v); }}
                  placeholder="username" placeholderTextColor={colors.placeholder} autoCapitalize="none" autoCorrect={false} />
                {usernameChecking && <ActivityIndicator size="small" color={colors.primary} style={{ marginRight: 10 }} />}
                {usernameTaken && <Feather name="x-circle" size={16} color={colors.destructive} style={{ marginRight: 10 }} />}
              </View>
              {usernameTaken && <Text style={[sStyles.takenText, { color: colors.destructive }]}>Этот юзернейм уже занят</Text>}
            </View>
            <View style={{ marginBottom: 14 }}>
              <Text style={[sStyles.fieldLabel, { color: colors.textSecondary }]}>Биография</Text>
              <View style={[sStyles.fieldWrap, { backgroundColor: colors.surface, borderColor: colors.separator }]}>
                <TextInput style={[sStyles.fieldInput, { color: colors.text }]} value={editBio} onChangeText={setEditBio}
                  placeholder="Расскажите о себе" placeholderTextColor={colors.placeholder} multiline numberOfLines={3} />
              </View>
            </View>
          </ScrollView>
        </View>
      </Modal>

      {/* Font Size Modal */}
      <Modal visible={fontSizeModal} animationType="slide" transparent>
        <Pressable style={sStyles.overlay} onPress={() => setFontSizeModal(false)}>
          <Pressable style={[sStyles.sheet, { backgroundColor: colors.surface }]} onPress={e => e.stopPropagation()}>
            <View style={[sStyles.sheetHandle, { backgroundColor: colors.separator }]} />
            <Text style={[sStyles.sheetTitle, { color: colors.text, marginBottom: 16 }]}>Размер шрифта</Text>
            {FONT_SIZES.map(f => (
              <Pressable key={f.value} style={[sStyles.fontSizeRow, { borderColor: fontSize === f.value ? colors.primary : colors.separator }]}
                onPress={() => { Haptics.selectionAsync(); setFontSize(f.value); }}>
                <View style={{ flex: 1 }}>
                  <Text style={[sStyles.fontSizeLabel, { color: colors.text }]}>{f.label}</Text>
                  <Text style={{ color: colors.textSecondary, fontSize: f.value === "small" ? 12 : f.value === "medium" ? 16 : 20, marginTop: 2, fontFamily: "Inter_400Regular" }}>
                    Пример текста сообщения
                  </Text>
                </View>
                {fontSize === f.value && <Feather name="check" size={20} color={colors.primary} />}
              </Pressable>
            ))}
            <View style={{ height: 16 }} />
          </Pressable>
        </Pressable>
      </Modal>

      {/* Wallpaper Modal */}
      <Modal visible={wallpaperModal} animationType="slide" presentationStyle="fullScreen">
        <View style={[{ flex: 1 }, { backgroundColor: colors.background }]}>
          <View style={[sStyles.modalHeader, { paddingTop: insets.top + 8, borderBottomColor: colors.separator }]}>
            <Pressable onPress={() => setWallpaperModal(false)}>
              <Text style={[sStyles.modalCancel, { color: colors.primary }]}>Закрыть</Text>
            </Pressable>
            <Text style={[sStyles.modalTitle, { color: colors.text }]}>Фон чатов</Text>
            <View style={{ width: 60 }} />
          </View>
          {/* Category filter */}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: 12, paddingVertical: 10, gap: 8 }}>
            <Pressable style={[sStyles.categoryChip, { backgroundColor: !wallpaperCategory ? colors.primary : colors.surface, borderColor: colors.separator }]}
              onPress={() => setWallpaperCategory(null)}>
              <Text style={{ color: !wallpaperCategory ? "#fff" : colors.text, fontSize: 13, fontFamily: "Inter_500Medium" }}>Все</Text>
            </Pressable>
            {categories.map(cat => (
              <Pressable key={cat} style={[sStyles.categoryChip, { backgroundColor: wallpaperCategory === cat ? colors.primary : colors.surface, borderColor: colors.separator }]}
                onPress={() => setWallpaperCategory(wallpaperCategory === cat ? null : cat)}>
                <Text style={{ color: wallpaperCategory === cat ? "#fff" : colors.text, fontSize: 13, fontFamily: "Inter_500Medium" }}>{cat}</Text>
              </Pressable>
            ))}
          </ScrollView>
          <ScrollView nestedScrollEnabled contentContainerStyle={{ padding: 12 }}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {filteredWallpapers.map(item => (
                <Pressable key={item.id} style={{ width: "31%" }} onPress={() => { Haptics.selectionAsync(); setWallpaper(item); setWallpaperModal(false); }}>
                  {item.image ? (
                    <ImageBackground
                      source={item.image}
                      style={[sStyles.wallpaperItem, wallpaper.id === item.id && { borderColor: colors.primary, borderWidth: 3 }]}
                      resizeMode="cover"
                    >
                      {wallpaper.id === item.id && (
                        <View style={sStyles.wallpaperCheck}><Feather name="check" size={16} color="#fff" /></View>
                      )}
                      <Text style={sStyles.wallpaperLabel} numberOfLines={1}>{item.label}</Text>
                    </ImageBackground>
                  ) : (
                    <LinearGradient colors={item.colors.length >= 2 ? item.colors as any : [item.colors[0], item.colors[0]]}
                      start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
                      style={[sStyles.wallpaperItem, wallpaper.id === item.id && { borderColor: colors.primary, borderWidth: 3 }]}>
                      {wallpaper.id === item.id && (
                        <View style={sStyles.wallpaperCheck}><Feather name="check" size={16} color="#fff" /></View>
                      )}
                      <Text style={sStyles.wallpaperLabel} numberOfLines={1}>{item.label}</Text>
                    </LinearGradient>
                  )}
                </Pressable>
              ))}
            </View>
          </ScrollView>
        </View>
      </Modal>

      {/* Bubble Theme Modal */}
      <Modal visible={bubbleModal} animationType="slide" transparent>
        <Pressable style={sStyles.overlay} onPress={() => setBubbleModal(false)}>
          <Pressable style={[sStyles.sheet, { backgroundColor: colors.surface }]} onPress={e => e.stopPropagation()}>
            <View style={[sStyles.sheetHandle, { backgroundColor: colors.separator }]} />
            <Text style={[sStyles.sheetTitle, { color: colors.text, marginBottom: 4 }]}>Оформление пузырей</Text>
            <Text style={[{ color: colors.textSecondary, fontSize: 13, fontFamily: "Inter_400Regular", marginBottom: 16, paddingHorizontal: 4 }]}>
              Цвет ваших сообщений
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, marginBottom: 20 }}>
              {BUBBLE_THEMES.map(t => (
                <Pressable
                  key={t.id}
                  onPress={() => { setBubbleTheme(t); Haptics.selectionAsync(); }}
                  style={[
                    {
                      width: 72, borderRadius: 12, overflow: "hidden",
                      borderWidth: bubbleTheme.id === t.id ? 2.5 : 1,
                      borderColor: bubbleTheme.id === t.id ? colors.primary : colors.separator,
                    }
                  ]}
                >
                  <View style={{ backgroundColor: t.mine, height: 36, alignItems: "center", justifyContent: "center" }}>
                    {bubbleTheme.id === t.id && <Feather name="check" size={16} color="#fff" />}
                  </View>
                  <View style={{ backgroundColor: t.their, height: 20 }} />
                  <View style={{ paddingVertical: 4, alignItems: "center", backgroundColor: colors.surface }}>
                    <Text style={{ fontSize: 11, fontFamily: "Inter_500Medium", color: colors.text }}>{t.label}</Text>
                  </View>
                </Pressable>
              ))}
            </View>
            <Text style={[sStyles.sheetTitle, { color: colors.text, marginBottom: 12, fontSize: 16 }]}>Форма пузырей</Text>
            {([
              { value: "rounded", label: "Скруглённые" },
              { value: "sharp", label: "Угловатые" },
              { value: "pill", label: "Капсульные" },
            ] as { value: BubbleStyle; label: string }[]).map(s => (
              <Pressable
                key={s.value}
                style={[sStyles.privacyRow, { borderColor: bubbleStyle === s.value ? colors.primary : colors.separator }]}
                onPress={() => { setBubbleStyle(s.value); Haptics.selectionAsync(); }}
              >
                <Text style={[sStyles.privacyLabel, { color: colors.text }]}>{s.label}</Text>
                {bubbleStyle === s.value && <Feather name="check" size={18} color={colors.primary} />}
              </Pressable>
            ))}
            <View style={{ height: 16 }} />
          </Pressable>
        </Pressable>
      </Modal>

      {/* Phone Privacy Modal */}
      <Modal visible={phoneModal} animationType="slide" transparent>
        <Pressable style={sStyles.overlay} onPress={() => setPhoneModal(false)}>
          <Pressable style={[sStyles.sheet, { backgroundColor: colors.surface }]} onPress={e => e.stopPropagation()}>
            <View style={[sStyles.sheetHandle, { backgroundColor: colors.separator }]} />
            <Text style={[sStyles.sheetTitle, { color: colors.text, marginBottom: 16 }]}>Кто видит мой номер телефона</Text>
            {["everyone", "contacts", "nobody"].map(v => (
              <Pressable key={v} style={[sStyles.privacyRow, { borderColor: phonePrivacy === v ? colors.primary : colors.separator }]}
                onPress={async () => { setPhonePrivacy(v); await savePrivacy("phonePrivacy", v); Haptics.selectionAsync(); setPhoneModal(false); }}>
                <Text style={[sStyles.privacyLabel, { color: colors.text }]}>{privacyLabels[v]}</Text>
                {phonePrivacy === v && <Feather name="check" size={18} color={colors.primary} />}
              </Pressable>
            ))}
            <View style={{ height: 16 }} />
          </Pressable>
        </Pressable>
      </Modal>

      {/* Online Privacy Modal */}
      <Modal visible={onlineModal} animationType="slide" transparent>
        <Pressable style={sStyles.overlay} onPress={() => setOnlineModal(false)}>
          <Pressable style={[sStyles.sheet, { backgroundColor: colors.surface }]} onPress={e => e.stopPropagation()}>
            <View style={[sStyles.sheetHandle, { backgroundColor: colors.separator }]} />
            <Text style={[sStyles.sheetTitle, { color: colors.text, marginBottom: 6 }]}>Кто видит мой статус «в сети»</Text>
            <Text style={[sStyles.sheetSub, { color: colors.textSecondary, marginBottom: 16 }]}>Если выключено, другие не увидят когда вы онлайн</Text>
            {["everyone", "contacts", "nobody"].map(v => (
              <Pressable key={v} style={[sStyles.privacyRow, { borderColor: onlinePrivacy === v ? colors.primary : colors.separator }]}
                onPress={async () => { setOnlinePrivacy(v); await savePrivacy("onlinePrivacy", v); Haptics.selectionAsync(); setOnlineModal(false); }}>
                <Text style={[sStyles.privacyLabel, { color: colors.text }]}>{privacyLabels[v]}</Text>
                {onlinePrivacy === v && <Feather name="check" size={18} color={colors.primary} />}
              </Pressable>
            ))}
            <View style={{ height: 16 }} />
          </Pressable>
        </Pressable>
      </Modal>

      {/* Add Account Modal */}
      <Modal visible={addAccountModal} animationType="slide" transparent>
        <View style={sStyles.logoutOverlay}>
          <View style={[sStyles.logoutBox, { backgroundColor: colors.surface, maxHeight: "85%" }]}>
            <Text style={[sStyles.logoutTitle, { color: colors.text, marginBottom: 12 }]}>Добавить аккаунт</Text>

            {/* Mode tabs */}
            <View style={{ flexDirection: "row", borderRadius: 10, backgroundColor: colors.inputBg, padding: 3, marginBottom: 16 }}>
              <Pressable
                onPress={() => { setAddAccountMode("login"); setAddStep(1); setAddError(""); }}
                style={{ flex: 1, paddingVertical: 7, borderRadius: 8, alignItems: "center",
                  backgroundColor: addAccountMode === "login" ? colors.surface : "transparent" }}
              >
                <Text style={{ color: addAccountMode === "login" ? colors.text : colors.textSecondary, fontFamily: "Inter_600SemiBold", fontSize: 13 }}>Войти</Text>
              </Pressable>
              <Pressable
                onPress={() => { setAddAccountMode("register"); setAddStep(1); setAddError(""); }}
                style={{ flex: 1, paddingVertical: 7, borderRadius: 8, alignItems: "center",
                  backgroundColor: addAccountMode === "register" ? colors.surface : "transparent" }}
              >
                <Text style={{ color: addAccountMode === "register" ? colors.text : colors.textSecondary, fontFamily: "Inter_600SemiBold", fontSize: 13 }}>Регистрация</Text>
              </Pressable>
            </View>

            <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              {addAccountMode === "login" ? (
                <View style={{ gap: 12, marginBottom: 16 }}>
                  <View>
                    <Text style={[sStyles.fieldLabel, { color: colors.textSecondary }]}>Телефон или имя пользователя</Text>
                    <View style={[sStyles.fieldWrap, { borderColor: colors.separator, backgroundColor: colors.inputBg }]}>
                      <TextInput style={[sStyles.fieldInput, { color: colors.text }]} placeholder="@username или телефон"
                        placeholderTextColor={colors.textSecondary} value={addLogin} onChangeText={setAddLogin}
                        autoCapitalize="none" autoCorrect={false} keyboardType="email-address" />
                    </View>
                  </View>
                  <View>
                    <Text style={[sStyles.fieldLabel, { color: colors.textSecondary }]}>Пароль</Text>
                    <View style={[sStyles.fieldWrap, { borderColor: colors.separator, backgroundColor: colors.inputBg }]}>
                      <TextInput style={[sStyles.fieldInput, { color: colors.text }]} placeholder="Введите пароль"
                        placeholderTextColor={colors.textSecondary} value={addPassword} onChangeText={setAddPassword} secureTextEntry />
                    </View>
                  </View>
                  {!!addError && (
                    <View style={sStyles.errorBox}>
                      <Feather name="alert-circle" size={16} color="#DC2626" />
                      <Text style={sStyles.errorText}>{addError}</Text>
                    </View>
                  )}
                </View>
              ) : (
                <View style={{ gap: 12, marginBottom: 16 }}>
                  {/* Step indicator */}
                  <View style={{ flexDirection: "row", gap: 6, marginBottom: 4 }}>
                    {[1,2,3].map(s => (
                      <View key={s} style={{ flex: 1, height: 3, borderRadius: 2,
                        backgroundColor: addStep >= s ? colors.primary : colors.separator }} />
                    ))}
                  </View>
                  <Text style={{ color: colors.textSecondary, fontSize: fs(12), fontFamily: "Inter_400Regular", marginBottom: 4 }}>
                    {addStep === 1 ? "Шаг 1 из 3 — номер телефона" : addStep === 2 ? "Шаг 2 из 3 — имя пользователя и пароль" : "Шаг 3 из 3 — ваше имя"}
                  </Text>

                  {addStep === 1 && (
                    <View>
                      <Text style={[sStyles.fieldLabel, { color: colors.textSecondary }]}>Номер телефона</Text>
                      <View style={[sStyles.fieldWrap, { borderColor: colors.separator, backgroundColor: colors.inputBg }]}>
                        <TextInput style={[sStyles.fieldInput, { color: colors.text }]} placeholder="+79991234567"
                          placeholderTextColor={colors.textSecondary} value={addPhone} onChangeText={setAddPhone}
                          keyboardType="phone-pad" autoCapitalize="none" />
                      </View>
                    </View>
                  )}
                  {addStep === 2 && (<>
                    <View>
                      <Text style={[sStyles.fieldLabel, { color: colors.textSecondary }]}>Имя пользователя</Text>
                      <View style={[sStyles.fieldWrap, { borderColor: colors.separator, backgroundColor: colors.inputBg }]}>
                        <TextInput style={[sStyles.fieldInput, { color: colors.text }]} placeholder="username"
                          placeholderTextColor={colors.textSecondary} value={addUsername} onChangeText={setAddUsername}
                          autoCapitalize="none" autoCorrect={false} />
                      </View>
                    </View>
                    <View>
                      <Text style={[sStyles.fieldLabel, { color: colors.textSecondary }]}>Пароль</Text>
                      <View style={[sStyles.fieldWrap, { borderColor: colors.separator, backgroundColor: colors.inputBg }]}>
                        <TextInput style={[sStyles.fieldInput, { color: colors.text }]} placeholder="Минимум 6 символов"
                          placeholderTextColor={colors.textSecondary} value={addRegPassword} onChangeText={setAddRegPassword} secureTextEntry />
                      </View>
                    </View>
                  </>)}
                  {addStep === 3 && (<>
                    <View>
                      <Text style={[sStyles.fieldLabel, { color: colors.textSecondary }]}>Имя *</Text>
                      <View style={[sStyles.fieldWrap, { borderColor: colors.separator, backgroundColor: colors.inputBg }]}>
                        <TextInput style={[sStyles.fieldInput, { color: colors.text }]} placeholder="Ваше имя"
                          placeholderTextColor={colors.textSecondary} value={addFirstName} onChangeText={setAddFirstName} />
                      </View>
                    </View>
                    <View>
                      <Text style={[sStyles.fieldLabel, { color: colors.textSecondary }]}>Фамилия (необязательно)</Text>
                      <View style={[sStyles.fieldWrap, { borderColor: colors.separator, backgroundColor: colors.inputBg }]}>
                        <TextInput style={[sStyles.fieldInput, { color: colors.text }]} placeholder="Ваша фамилия"
                          placeholderTextColor={colors.textSecondary} value={addLastName} onChangeText={setAddLastName} />
                      </View>
                    </View>
                  </>)}
                  {!!addError && (
                    <View style={sStyles.errorBox}>
                      <Feather name="alert-circle" size={16} color="#DC2626" />
                      <Text style={sStyles.errorText}>{addError}</Text>
                    </View>
                  )}
                </View>
              )}
            </ScrollView>

            <View style={sStyles.logoutBtns}>
              <Pressable style={[sStyles.logoutBtnCancel, { borderColor: colors.separator }]}
                onPress={() => {
                  if (addAccountMode === "register" && addStep > 1) { setAddStep(s => s - 1); setAddError(""); }
                  else { setAddAccountModal(false); resetAddAccountModal(); }
                }}>
                <Text style={{ color: colors.text, fontFamily: "Inter_500Medium", fontSize: 15 }}>
                  {addAccountMode === "register" && addStep > 1 ? "Назад" : "Отмена"}
                </Text>
              </Pressable>
              <Pressable
                style={[sStyles.logoutBtnConfirm, { backgroundColor: colors.primary }]}
                onPress={addAccountMode === "login" ? handleAddAccountLogin : addStep === 1 ? handleRegStep1 : addStep === 2 ? handleRegStep2 : handleRegStep3}
                disabled={addLoading}
              >
                {addLoading
                  ? <ActivityIndicator size="small" color="#fff" />
                  : <Text style={{ color: "#fff", fontFamily: "Inter_600SemiBold", fontSize: 15 }}>
                      {addAccountMode === "login" ? "Войти" : addStep < 3 ? "Далее" : "Создать"}
                    </Text>
                }
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* Logout Confirm */}
      <Modal visible={logoutConfirm} animationType="none" transparent>
        <View style={sStyles.logoutOverlay}>
          <View style={[sStyles.logoutBox, { backgroundColor: colors.surface }]}>
            <Text style={[sStyles.logoutTitle, { color: colors.text }]}>Выйти из аккаунта?</Text>
            <Text style={[sStyles.logoutSub, { color: colors.textSecondary }]}>Вы можете войти снова в любое время.</Text>
            <View style={sStyles.logoutBtns}>
              <Pressable style={[sStyles.logoutBtnCancel, { borderColor: colors.separator }]} onPress={() => setLogoutConfirm(false)}>
                <Text style={[{ color: colors.text, fontFamily: "Inter_500Medium", fontSize: 15 }]}>Отмена</Text>
              </Pressable>
              <Pressable style={[sStyles.logoutBtnConfirm, { backgroundColor: "#FF3B30" }]} onPress={() => { setLogoutConfirm(false); logout(); }}>
                <Text style={{ color: "#fff", fontFamily: "Inter_600SemiBold", fontSize: 15 }}>Выйти</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const sStyles = StyleSheet.create({
  container: { flex: 1 },
  header: { flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between", paddingHorizontal: 16, paddingBottom: 12, borderBottomWidth: 0.5 },
  title: { fontFamily: "Inter_700Bold" },
  profile: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 16, gap: 14, borderBottomWidth: 0.5 },
  profileInfo: { flex: 1 },
  profileName: { fontFamily: "Inter_700Bold", marginBottom: 2 },
  profileUsername: { fontFamily: "Inter_500Medium", marginBottom: 2 },
  profileBio: { fontFamily: "Inter_400Regular" },
  editBtn: { padding: 8 },
  avatarSection: { marginTop: 12, paddingTop: 14, paddingBottom: 8 },
  avatarSectionHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, marginBottom: 4 },
  avatarSectionTitle: { fontFamily: "Inter_600SemiBold" },
  addPhotoBtn: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 20, borderWidth: 1 },
  addPhotoText: { fontSize: 13, fontFamily: "Inter_500Medium" },
  noAvatars: { alignItems: "center", paddingVertical: 20, gap: 6 },
  noAvatarsText: { fontFamily: "Inter_400Regular" },
  avatarItem: { position: "relative" },
  avatarImg: { width: 68, height: 68, borderRadius: 34, borderWidth: 0 },
  avatarGridImg: { width: 96, height: 96, borderRadius: 12, overflow: "hidden" as const, borderWidth: 0 },
  mediaCircleBtn: { width: 96, height: 96, borderRadius: 48, borderWidth: 1.5, borderColor: "#555", borderStyle: "dashed" as const, alignItems: "center" as const, justifyContent: "center" as const, gap: 2 },
  mediaBannerBtn: { width: "100%" as any, height: 90, borderRadius: 12, borderWidth: 1.5, borderColor: "#555", borderStyle: "dashed" as const, alignItems: "center" as const, justifyContent: "center" as const, gap: 2 },
  mainBadge: { position: "absolute", bottom: 2, right: 2, width: 20, height: 20, borderRadius: 10, alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: "#fff" },
  deleteAvatarBtn: { position: "absolute", top: 0, right: 0, width: 22, height: 22, borderRadius: 11, alignItems: "center", justifyContent: "center" },
  avatarHint: { fontFamily: "Inter_400Regular", paddingHorizontal: 16, paddingBottom: 8, paddingTop: 4 },
  sectionTitle: { fontFamily: "Inter_600SemiBold", letterSpacing: 0.5, paddingHorizontal: 16, marginBottom: 6 },
  sectionCard: { borderRadius: 12, marginHorizontal: 16, overflow: "hidden" },
  settingRow: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 12, gap: 12 },
  settingIcon: { width: 30, height: 30, borderRadius: 8, alignItems: "center", justifyContent: "center" },
  settingLabel: { flex: 1, fontFamily: "Inter_400Regular" },
  settingRight: { flexDirection: "row", alignItems: "center", gap: 6 },
  settingValue: { fontFamily: "Inter_400Regular" },
  rowSep: { height: 0.5 },
  modal: { flex: 1 },
  modalHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: 16, borderBottomWidth: 0.5 },
  modalTitle: { fontSize: 17, fontFamily: "Inter_600SemiBold" },
  modalCancel: { fontSize: 16, fontFamily: "Inter_400Regular" },
  modalSave: { fontSize: 16, fontFamily: "Inter_600SemiBold" },
  fieldLabel: { fontSize: 12, fontFamily: "Inter_500Medium", marginBottom: 6, letterSpacing: 0.3 },
  fieldWrap: { borderRadius: 10, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 10 },
  fieldInput: { fontSize: 16, fontFamily: "Inter_400Regular" },
  takenText: { fontSize: 12, fontFamily: "Inter_400Regular", marginTop: 4, marginLeft: 4 },
  errorBox: { flexDirection: "row", alignItems: "center", gap: 8, borderRadius: 10, borderWidth: 1, borderColor: "#F87171", backgroundColor: "#FEE2E2", paddingHorizontal: 14, paddingVertical: 10 },
  errorText: { flex: 1, fontSize: 13, color: "#DC2626", fontFamily: "Inter_400Regular" },
  overlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.4)", justifyContent: "flex-end" },
  sheet: { borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20, paddingTop: 12 },
  sheetHandle: { width: 36, height: 4, borderRadius: 2, alignSelf: "center", marginBottom: 16 },
  sheetTitle: { fontSize: 17, fontFamily: "Inter_700Bold" },
  sheetSub: { fontSize: 13, fontFamily: "Inter_400Regular" },
  fontSizeRow: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 14, borderRadius: 12, borderWidth: 1.5, marginBottom: 10 },
  fontSizeLabel: { fontSize: 15, fontFamily: "Inter_600SemiBold" },
  privacyRow: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 14, borderRadius: 12, borderWidth: 1.5, marginBottom: 10 },
  privacyLabel: { flex: 1, fontSize: 16, fontFamily: "Inter_400Regular" },
  wallpaperItem: { height: 100, borderRadius: 12, alignItems: "flex-end", justifyContent: "flex-end", padding: 6, overflow: "hidden" },
  wallpaperCheck: { position: "absolute", top: 6, right: 6, width: 24, height: 24, borderRadius: 12, backgroundColor: "rgba(0,0,0,0.5)", alignItems: "center", justifyContent: "center" },
  wallpaperLabel: { color: "rgba(255,255,255,0.9)", fontSize: 10, fontFamily: "Inter_600SemiBold", textShadowColor: "rgba(0,0,0,0.5)", textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 3 },
  categoryChip: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 20, borderWidth: 1 },
  logoutOverlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.45)", alignItems: "center", justifyContent: "center", padding: 32 },
  logoutBox: { borderRadius: 18, padding: 24, width: "100%", maxWidth: 340, shadowColor: "#000", shadowOffset: { width: 0, height: 8 }, shadowOpacity: 0.15, shadowRadius: 24, elevation: 10 },
  logoutTitle: { fontSize: 18, fontFamily: "Inter_700Bold", marginBottom: 8, textAlign: "center" },
  logoutSub: { fontSize: 14, fontFamily: "Inter_400Regular", textAlign: "center", marginBottom: 24, lineHeight: 20 },
  logoutBtns: { flexDirection: "row", gap: 12 },
  logoutBtnCancel: { flex: 1, height: 46, borderRadius: 12, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  logoutBtnConfirm: { flex: 1, height: 46, borderRadius: 12, alignItems: "center", justifyContent: "center" },
});
