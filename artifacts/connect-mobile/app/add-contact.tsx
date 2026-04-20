import React, { useEffect, useRef, useState } from "react";
import {
  View, Text, StyleSheet, Pressable, TextInput, Switch,
  ScrollView, KeyboardAvoidingView, Platform, Alert, ActivityIndicator,
} from "react-native";
import { Image } from "expo-image";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import * as ImagePicker from "expo-image-picker";
import * as Haptics from "expo-haptics";
import Animated, {
  useSharedValue, useAnimatedStyle, withTiming, withSpring, Easing,
} from "react-native-reanimated";
import { api, uploadFile, getMediaUrl } from "@/lib/api";
import { setContactOverrideLocal } from "@/lib/contactOverrides";

export default function AddContactScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{
    userId: string;
    firstName?: string;
    lastName?: string;
    avatarUrl?: string;
    initialFirst?: string;
    initialLast?: string;
    initialAvatar?: string;
    initialNote?: string;
    initialShowPhone?: string;
    isEdit?: string;
  }>();
  const isEdit = params.isEdit === "1";
  const userId = parseInt(String(params.userId || "0"));

  const baseFirst = params.firstName || "";
  const baseLast = params.lastName || "";
  const baseAvatar = params.avatarUrl || "";

  const [firstName, setFirstName] = useState(params.initialFirst ?? baseFirst);
  const [lastName, setLastName] = useState(params.initialLast ?? baseLast);
  const [customAvatar, setCustomAvatar] = useState<string | null>(params.initialAvatar || null);
  const [note, setNote] = useState(params.initialNote ?? "");
  const [showPhone, setShowPhone] = useState(params.initialShowPhone !== "0");
  const [syncToPhone, setSyncToPhone] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);

  // Animated entrance — slide up + fade backdrop
  const translateY = useSharedValue(80);
  const opacity = useSharedValue(0);

  useEffect(() => {
    opacity.value = withTiming(1, { duration: 220, easing: Easing.out(Easing.cubic) });
    translateY.value = withSpring(0, { mass: 0.7, stiffness: 180, damping: 22 });
  }, []);

  const backdropStyle = useAnimatedStyle(() => ({ opacity: opacity.value }));
  const sheetStyle = useAnimatedStyle(() => ({ transform: [{ translateY: translateY.value }] }));

  const close = (afterFade?: () => void) => {
    opacity.value = withTiming(0, { duration: 180 });
    translateY.value = withTiming(60, { duration: 200 }, () => {});
    setTimeout(() => {
      router.back();
      afterFade?.();
    }, 180);
  };

  const pickAvatar = async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== "granted") { Alert.alert("Нет доступа к галерее"); return; }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"] as any,
      quality: 0.85, allowsEditing: true, aspect: [1, 1],
    });
    if (result.canceled || !result.assets?.[0]) return;
    setUploading(true);
    try {
      const asset = result.assets[0];
      const uploaded = await uploadFile(asset.uri, "image/jpeg", `contact_avatar_${Date.now()}.jpg`, "image");
      setCustomAvatar(uploaded.objectPath);
    } catch {
      Alert.alert("Ошибка", "Не удалось загрузить фото");
    } finally {
      setUploading(false);
    }
  };

  const handleSave = async () => {
    if (saving || uploading) return;
    if (!firstName.trim()) {
      Alert.alert("Имя обязательно");
      return;
    }
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setSaving(true);
    try {
      const payload: any = {
        userId,
        customFirstName: firstName.trim() === baseFirst.trim() ? null : firstName.trim(),
        customLastName: lastName.trim() === baseLast.trim() ? null : lastName.trim(),
        customAvatarUrl: customAvatar,
        note: note.trim() || null,
        showPhone,
      };
      const saved: any = isEdit
        ? await api.patch(`/contacts/${userId}`, payload)
        : await api.post("/contacts", payload);
      setContactOverrideLocal(userId, {
        customFirstName: saved?.customFirstName ?? payload.customFirstName,
        customLastName: saved?.customLastName ?? payload.customLastName,
        customAvatarUrl: saved?.customAvatarUrl ?? payload.customAvatarUrl,
        note: saved?.note ?? payload.note,
        showPhone: saved?.showPhone ?? payload.showPhone,
      });
      close();
    } catch (e: any) {
      Alert.alert("Ошибка", e?.message || "Не удалось сохранить контакт");
      setSaving(false);
    }
  };

  const handleCancel = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    close();
  };

  // Resolve avatar uri for preview
  const avatarUri = customAvatar
    ? (customAvatar.startsWith("http") ? customAvatar : getMediaUrl(customAvatar))
    : (baseAvatar ? (baseAvatar.startsWith("http") ? baseAvatar : getMediaUrl(baseAvatar)) : null);

  const initials = `${firstName.trim()?.[0] || ""}${lastName.trim()?.[0] || ""}`.toUpperCase() || "?";
  const targetName = `${baseFirst} ${baseLast}`.trim() || "пользователь";

  return (
    <Animated.View style={[styles.root, backdropStyle]}>
      <Pressable style={StyleSheet.absoluteFill} onPress={handleCancel} />
      <Animated.View style={[styles.sheet, { paddingTop: insets.top + 8 }, sheetStyle]}>
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          style={{ flex: 1 }}
        >
          {/* Header */}
          <View style={styles.header}>
            <Pressable onPress={handleCancel} hitSlop={10} style={styles.headerSideBtn}>
              <Ionicons name="close" size={22} color="#fff" />
            </Pressable>
            <Text style={styles.headerTitle}>
              {isEdit ? "Изменить контакт" : "Новый контакт"}
            </Text>
            <Pressable onPress={handleSave} hitSlop={10} disabled={saving || uploading} style={[styles.headerSaveBtn, (saving || uploading) && { opacity: 0.5 }]}>
              {saving ? (
                <ActivityIndicator size="small" color="#fff" />
              ) : (
                <Ionicons name="checkmark" size={22} color="#fff" />
              )}
            </Pressable>
          </View>

          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={{ paddingBottom: insets.bottom + 40, paddingHorizontal: 16 }}
            keyboardShouldPersistTaps="handled"
          >
            {/* Avatar + name card */}
            <View style={styles.card}>
              <View style={styles.nameRow}>
                <Pressable onPress={pickAvatar} style={styles.avatarBtn}>
                  {avatarUri ? (
                    <Image source={{ uri: avatarUri }} style={styles.avatarImg} contentFit="cover" />
                  ) : (
                    <View style={[styles.avatarImg, { backgroundColor: "#3a3a3c", alignItems: "center", justifyContent: "center" }]}>
                      <Text style={{ color: "#fff", fontSize: 18, fontWeight: "600" }}>{initials}</Text>
                    </View>
                  )}
                  {uploading && (
                    <View style={[styles.avatarImg, StyleSheet.absoluteFillObject, { backgroundColor: "rgba(0,0,0,0.55)", alignItems: "center", justifyContent: "center" }]}>
                      <ActivityIndicator size="small" color="#fff" />
                    </View>
                  )}
                  {!uploading && (
                    <View style={styles.cameraBadge}>
                      <Ionicons name="camera" size={11} color="#fff" />
                    </View>
                  )}
                </Pressable>
                <View style={{ flex: 1 }}>
                  <TextInput
                    value={firstName}
                    onChangeText={setFirstName}
                    placeholder="Имя"
                    placeholderTextColor="#8e8e93"
                    style={styles.nameInput}
                    autoCapitalize="words"
                  />
                  <View style={styles.divider} />
                  <TextInput
                    value={lastName}
                    onChangeText={setLastName}
                    placeholder="Фамилия"
                    placeholderTextColor="#8e8e93"
                    style={styles.nameInput}
                    autoCapitalize="words"
                  />
                </View>
              </View>
            </View>

            {/* Phone card (read-only display) */}
            <View style={[styles.card, { paddingVertical: 12 }]}>
              <Text style={styles.smallLabel}>mobile</Text>
              <Text style={styles.phoneHidden}>{showPhone ? "Виден в контактах" : "Скрыт"}</Text>
            </View>
            <Text style={styles.hint}>
              Управляйте отображением номера телефона ниже.
            </Text>

            {/* Toggles */}
            <View style={[styles.card, { paddingVertical: 0 }]}>
              <View style={styles.toggleRow}>
                <Text style={styles.toggleLabel}>Синхронизировать с телефоном</Text>
                <Switch
                  value={syncToPhone}
                  onValueChange={(v) => { Haptics.selectionAsync(); setSyncToPhone(v); }}
                  trackColor={{ false: "#39393d", true: "#34C759" }}
                  thumbColor="#fff"
                />
              </View>
              <View style={[styles.divider, { marginLeft: 16 }]} />
              <View style={styles.toggleRow}>
                <Text style={styles.toggleLabel}>Показать номер телефона</Text>
                <Switch
                  value={showPhone}
                  onValueChange={(v) => { Haptics.selectionAsync(); setShowPhone(v); }}
                  trackColor={{ false: "#39393d", true: "#34C759" }}
                  thumbColor="#fff"
                />
              </View>
            </View>
            <Text style={styles.hint}>
              Вы можете разрешить {targetName} видеть Ваш номер телефона.
            </Text>

            {/* Note */}
            <View style={[styles.card, { paddingVertical: 4 }]}>
              <TextInput
                value={note}
                onChangeText={setNote}
                placeholder="Заметка (будет видна только Вам)"
                placeholderTextColor="#8e8e93"
                style={styles.noteInput}
                multiline
              />
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0,0,0,0.45)",
  },
  sheet: {
    ...StyleSheet.absoluteFillObject,
    top: 0,
    backgroundColor: "#000",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 12,
    paddingBottom: 14,
  },
  headerSideBtn: {
    width: 36, height: 36, borderRadius: 18,
    backgroundColor: "#1c1c1e",
    alignItems: "center", justifyContent: "center",
  },
  headerSaveBtn: {
    width: 36, height: 36, borderRadius: 18,
    backgroundColor: "#2AABEE",
    alignItems: "center", justifyContent: "center",
  },
  headerTitle: {
    flex: 1, textAlign: "center",
    color: "#fff", fontSize: 17, fontWeight: "600",
  },
  card: {
    backgroundColor: "#1c1c1e",
    borderRadius: 14,
    paddingHorizontal: 16,
    paddingVertical: 8,
    marginTop: 14,
  },
  nameRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    paddingVertical: 4,
  },
  avatarBtn: {
    width: 60, height: 60, borderRadius: 30,
  },
  avatarImg: {
    width: 60, height: 60, borderRadius: 30,
  },
  cameraBadge: {
    position: "absolute", bottom: -2, right: -2,
    width: 22, height: 22, borderRadius: 11,
    backgroundColor: "#2AABEE",
    borderWidth: 2, borderColor: "#1c1c1e",
    alignItems: "center", justifyContent: "center",
  },
  nameInput: {
    color: "#fff",
    fontSize: 16,
    paddingVertical: 10,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: "rgba(255,255,255,0.12)",
  },
  smallLabel: {
    color: "#8e8e93", fontSize: 13, marginBottom: 2,
  },
  phoneHidden: {
    color: "#2AABEE", fontSize: 16, fontWeight: "500",
  },
  hint: {
    color: "#8e8e93",
    fontSize: 12,
    marginTop: 8,
    paddingHorizontal: 16,
    lineHeight: 16,
  },
  toggleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 12,
    paddingHorizontal: 0,
  },
  toggleLabel: {
    color: "#fff",
    fontSize: 15,
    flex: 1,
  },
  noteInput: {
    color: "#fff",
    fontSize: 15,
    paddingVertical: 12,
    minHeight: 56,
  },
});
