import React, { useState, useEffect, useCallback } from "react";
import {
  View, Text, StyleSheet, ScrollView, Pressable, Switch,
  useColorScheme, Modal, Alert, ActivityIndicator, TextInput,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Feather } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import * as Haptics from "expo-haptics";
import Colors from "@/constants/colors";
import { useAuth } from "@/lib/auth";
import { api } from "@/lib/api";

type PrivacyLevel = "everyone" | "contacts" | "nobody";

const PRIVACY_OPTIONS: { label: string; value: PrivacyLevel; desc: string }[] = [
  { label: "Все",           value: "everyone",  desc: "Любой пользователь" },
  { label: "Мои контакты", value: "contacts",  desc: "Только из списка контактов" },
  { label: "Никто",        value: "nobody",    desc: "Никто не сможет" },
];

// ─── Privacy selector modal ───────────────────────────────────────────────────
function PrivacyModal({
  visible, title, value, onChange, onClose, colors,
}: {
  visible: boolean; title: string; value: PrivacyLevel;
  onChange: (v: PrivacyLevel) => void; onClose: () => void; colors: any;
}) {
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="formSheet" onRequestClose={onClose}>
      <View style={[pm.wrap, { backgroundColor: colors.background }]}>
        <View style={[pm.header, { borderBottomColor: colors.separator }]}>
          <Pressable onPress={onClose}><Text style={[pm.cancel, { color: colors.primary }]}>Отмена</Text></Pressable>
          <Text style={[pm.title, { color: colors.text }]}>{title}</Text>
          <View style={{ width: 60 }} />
        </View>
        <ScrollView>
          <View style={[pm.card, { backgroundColor: colors.surface, marginTop: 20 }]}>
            {PRIVACY_OPTIONS.map((opt, i) => (
              <React.Fragment key={opt.value}>
                {i > 0 && <View style={[pm.sep, { backgroundColor: colors.separator }]} />}
                <Pressable
                  style={({ pressed }) => [pm.row, pressed && { backgroundColor: colors.inputBg }]}
                  onPress={() => { Haptics.selectionAsync(); onChange(opt.value); onClose(); }}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={[pm.optLabel, { color: colors.text }]}>{opt.label}</Text>
                    <Text style={[pm.optDesc, { color: colors.textSecondary }]}>{opt.desc}</Text>
                  </View>
                  {value === opt.value && (
                    <Feather name="check" size={20} color={colors.primary} />
                  )}
                </Pressable>
              </React.Fragment>
            ))}
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}

// ─── Main ─────────────────────────────────────────────────────────────────────
export default function PrivacyScreen() {
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? "light"];
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { user, refreshUser } = useAuth();

  // ── Privacy states ─────────────────────────────────────────────────────────
  const [phonePrivacy,   setPhonePrivacy]   = useState<PrivacyLevel>((user?.phonePrivacy   as PrivacyLevel) || "everyone");
  const [onlinePrivacy,  setOnlinePrivacy]  = useState<PrivacyLevel>((user?.onlinePrivacy  as PrivacyLevel) || "everyone");
  const [searchPrivacy,  setSearchPrivacy]  = useState<PrivacyLevel>("everyone");
  const [callPrivacy,    setCallPrivacy]    = useState<PrivacyLevel>("everyone");
  const [voicePrivacy,   setVoicePrivacy]   = useState<PrivacyLevel>("everyone");
  const [avatarPrivacy,  setAvatarPrivacy]  = useState<PrivacyLevel>("everyone");
  const [bioPrivacy,     setBioPrivacy]     = useState<PrivacyLevel>("everyone");
  const [videoPrivacy,   setVideoPrivacy]   = useState<PrivacyLevel>("everyone");
  const [storiesPrivacy, setStoriesPrivacy] = useState<PrivacyLevel>("everyone");

  // ── Modal states ───────────────────────────────────────────────────────────
  const [openModal, setOpenModal] = useState<string | null>(null);
  const [showChangePhone, setShowChangePhone] = useState(false);
  const [showChangePwd, setShowChangePwd] = useState(false);

  // ── Password change state ──────────────────────────────────────────────────
  const [oldPwd, setOldPwd] = useState("");
  const [newPwd, setNewPwd] = useState("");
  const [confPwd, setConfPwd] = useState("");
  const [pwdLoading, setPwdLoading] = useState(false);
  const [pwdError, setPwdError] = useState("");
  const [pwdShowOld, setPwdShowOld] = useState(false);
  const [pwdShowNew, setPwdShowNew] = useState(false);
  const [pwdShowConf, setPwdShowConf] = useState(false);

  // ── Phone change state ─────────────────────────────────────────────────────
  const [newPhone, setNewPhone] = useState("");
  const [phoneLoading, setPhoneLoading] = useState(false);
  const [phoneError, setPhoneError] = useState("");

  // Sync from user object
  useEffect(() => {
    if (user?.phonePrivacy)  setPhonePrivacy(user.phonePrivacy  as PrivacyLevel);
    if (user?.onlinePrivacy) setOnlinePrivacy(user.onlinePrivacy as PrivacyLevel);
  }, [user]);

  const savePrivacy = async (field: string, value: string) => {
    try {
      await api.put("/users/me", { [field]: value });
      await refreshUser();
    } catch {
      Alert.alert("Ошибка", "Не удалось сохранить");
    }
  };

  const handleChangePassword = async () => {
    if (!oldPwd) { setPwdError("Введите текущий пароль"); return; }
    if (newPwd.length < 6) { setPwdError("Новый пароль: минимум 6 символов"); return; }
    if (newPwd !== confPwd) { setPwdError("Пароли не совпадают"); return; }
    setPwdLoading(true); setPwdError("");
    try {
      await api.post("/auth/change-password", { oldPassword: oldPwd, newPassword: newPwd });
      setOldPwd(""); setNewPwd(""); setConfPwd("");
      setShowChangePwd(false);
      Alert.alert("Готово", "Пароль успешно изменён");
    } catch (e: any) {
      setPwdError(e?.message || "Неверный текущий пароль");
    } finally {
      setPwdLoading(false);
    }
  };

  const handleChangePhone = async () => {
    const cleaned = newPhone.trim().replace(/[\s\-()]/g, "");
    if (!/^\+?[0-9]{7,15}$/.test(cleaned)) { setPhoneError("Введите корректный номер"); return; }
    setPhoneLoading(true); setPhoneError("");
    try {
      await api.put("/users/me", { phone: cleaned });
      await refreshUser();
      setShowChangePhone(false);
      setNewPhone("");
      Alert.alert("Готово", "Номер телефона изменён");
    } catch (e: any) {
      setPhoneError(e?.message || "Не удалось изменить номер");
    } finally {
      setPhoneLoading(false);
    }
  };

  const privLabel = (v: PrivacyLevel) => ({ everyone: "Все", contacts: "Мои контакты", nobody: "Никто" }[v]);

  // ── Privacy section row ────────────────────────────────────────────────────
  const Row = ({ icon, iconBg, label, value, onPress, danger, last }: {
    icon: string; iconBg: string; label: string; value?: string;
    onPress?: () => void; danger?: boolean; last?: boolean;
  }) => (
    <>
      <Pressable
        style={({ pressed }) => [s.row, pressed && { backgroundColor: colors.inputBg }]}
        onPress={() => { if (onPress) { Haptics.selectionAsync(); onPress(); } }}
      >
        <View style={[s.iconBox, { backgroundColor: iconBg }]}>
          <Feather name={icon as any} size={15} color="#fff" />
        </View>
        <Text style={[s.rowLabel, { color: danger ? colors.destructive : colors.text }]}>{label}</Text>
        <View style={s.rowRight}>
          {value ? <Text style={[s.rowValue, { color: colors.textSecondary }]}>{value}</Text> : null}
          <Feather name="chevron-right" size={15} color={colors.textSecondary} />
        </View>
      </Pressable>
      {!last && <View style={[s.sep, { backgroundColor: colors.separator }]} />}
    </>
  );

  // ── Active modals ──────────────────────────────────────────────────────────
  const privacyDefs: Record<string, { title: string; state: PrivacyLevel; setState: (v: PrivacyLevel) => void; field: string }> = {
    phone:   { title: "Кто видит мой номер",          state: phonePrivacy,   setState: setPhonePrivacy,   field: "phonePrivacy" },
    online:  { title: "Кто видит статус в сети",      state: onlinePrivacy,  setState: setOnlinePrivacy,  field: "onlinePrivacy" },
    search:  { title: "Кто может найти меня",         state: searchPrivacy,  setState: setSearchPrivacy,  field: "searchPrivacy" },
    calls:   { title: "Кто может звонить",            state: callPrivacy,    setState: setCallPrivacy,    field: "callPrivacy" },
    voice:   { title: "Голосовые сообщения от",       state: voicePrivacy,   setState: setVoicePrivacy,   field: "voicePrivacy" },
    avatar:  { title: "Кто видит мою аватарку",       state: avatarPrivacy,  setState: setAvatarPrivacy,  field: "avatarPrivacy" },
    bio:     { title: "Кто видит моё описание",       state: bioPrivacy,     setState: setBioPrivacy,     field: "bioPrivacy" },
    video:   { title: "Кто видит фоновое видео",      state: videoPrivacy,   setState: setVideoPrivacy,   field: "videoPrivacy" },
    stories: { title: "Кто видит мои истории",        state: storiesPrivacy, setState: setStoriesPrivacy, field: "storiesPrivacy" },
  };

  const activeDef = openModal ? privacyDefs[openModal] : null;

  return (
    <View style={[s.screen, { backgroundColor: colors.background }]}>
      {/* Header */}
      <View style={[s.header, { paddingTop: insets.top + 8, backgroundColor: colors.surface, borderBottomColor: colors.separator }]}>
        <Pressable onPress={() => router.back()} style={s.backBtn} hitSlop={10}>
          <Feather name="chevron-left" size={26} color={colors.primary} />
        </Pressable>
        <Text style={[s.headerTitle, { color: colors.text }]}>Конфиденциальность</Text>
        <View style={{ width: 40 }} />
      </View>

      <ScrollView contentContainerStyle={{ paddingBottom: 40 }}>

        {/* Security */}
        <View style={{ marginTop: 28 }}>
          <Text style={[s.sectionTitle, { color: colors.textSecondary }]}>БЕЗОПАСНОСТЬ</Text>
          <View style={[s.card, { backgroundColor: colors.surface }]}>
            <Row icon="lock"       iconBg="#FF3B30" label="Изменить пароль"    onPress={() => { setOldPwd(""); setNewPwd(""); setConfPwd(""); setPwdError(""); setShowChangePwd(true); }} />
            <Row icon="smartphone" iconBg="#34C759" label="Сменить номер телефона" value={user?.phone || "—"} onPress={() => { setNewPhone(""); setPhoneError(""); setShowChangePhone(true); }} />
            <Row icon="monitor"    iconBg="#007AFF" label="Мои устройства"     onPress={() => router.push("/sessions" as any)} last />
          </View>
        </View>

        {/* Visibility */}
        <View style={{ marginTop: 28 }}>
          <Text style={[s.sectionTitle, { color: colors.textSecondary }]}>КТО МОЖЕТ МЕНЯ ВИДЕТЬ</Text>
          <View style={[s.card, { backgroundColor: colors.surface }]}>
            <Row icon="search"     iconBg="#2AABEE" label="Найти меня в поиске"    value={privLabel(searchPrivacy)}  onPress={() => setOpenModal("search")} />
            <Row icon="clock"      iconBg="#8E8E93" label="Статус «в сети»"        value={privLabel(onlinePrivacy)}  onPress={() => setOpenModal("online")} />
            <Row icon="smartphone" iconBg="#5856D6" label="Номер телефона"         value={privLabel(phonePrivacy)}   onPress={() => setOpenModal("phone")} />
            <Row icon="user"       iconBg="#FF9500" label="Фото профиля"           value={privLabel(avatarPrivacy)}  onPress={() => setOpenModal("avatar")} />
            <Row icon="align-left" iconBg="#34C759" label="Описание профиля"       value={privLabel(bioPrivacy)}     onPress={() => setOpenModal("bio")} />
            <Row icon="video"      iconBg="#AF52DE" label="Фоновое видео"          value={privLabel(videoPrivacy)}   onPress={() => setOpenModal("video")} />
            <Row icon="book-open"  iconBg="#FF2D55" label="Мои истории"            value={privLabel(storiesPrivacy)} onPress={() => setOpenModal("stories")} last />
          </View>
        </View>

        {/* Contacts & Messages */}
        <View style={{ marginTop: 28 }}>
          <Text style={[s.sectionTitle, { color: colors.textSecondary }]}>КОНТАКТЫ И СООБЩЕНИЯ</Text>
          <View style={[s.card, { backgroundColor: colors.surface }]}>
            <Row icon="phone"      iconBg="#34C759" label="Кто может звонить"      value={privLabel(callPrivacy)}    onPress={() => setOpenModal("calls")} />
            <Row icon="mic"        iconBg="#FF9500" label="Голосовые сообщения"    value={privLabel(voicePrivacy)}   onPress={() => setOpenModal("voice")} last />
          </View>
        </View>

      </ScrollView>

      {/* ── Privacy picker modal ── */}
      {activeDef && (
        <PrivacyModal
          visible={!!openModal}
          title={activeDef.title}
          value={activeDef.state}
          colors={colors}
          onClose={() => setOpenModal(null)}
          onChange={async (val) => {
            activeDef.setState(val);
            await savePrivacy(activeDef.field, val);
          }}
        />
      )}

      {/* ── Change password modal ── */}
      <Modal visible={showChangePwd} animationType="slide" presentationStyle="formSheet" onRequestClose={() => setShowChangePwd(false)}>
        <View style={[s.modal, { backgroundColor: colors.background }]}>
          <View style={[s.modalHeader, { borderBottomColor: colors.separator }]}>
            <Pressable onPress={() => setShowChangePwd(false)}>
              <Text style={[s.modalCancel, { color: colors.primary }]}>Отмена</Text>
            </Pressable>
            <Text style={[s.modalTitle, { color: colors.text }]}>Изменить пароль</Text>
            <Pressable onPress={handleChangePassword} disabled={pwdLoading}>
              {pwdLoading
                ? <ActivityIndicator size="small" color={colors.primary} />
                : <Text style={[s.modalSave, { color: colors.primary }]}>Сохранить</Text>}
            </Pressable>
          </View>
          <ScrollView style={{ padding: 20 }} keyboardShouldPersistTaps="handled">
            {pwdError ? (
              <View style={[s.errorBox, { marginBottom: 16 }]}>
                <Feather name="alert-circle" size={14} color="#DC2626" />
                <Text style={s.errorText}>{pwdError}</Text>
              </View>
            ) : null}
            {[
              { label: "Текущий пароль", val: oldPwd, set: setOldPwd, show: pwdShowOld, setShow: setPwdShowOld },
              { label: "Новый пароль",   val: newPwd, set: setNewPwd, show: pwdShowNew, setShow: setPwdShowNew },
              { label: "Подтвердить новый пароль", val: confPwd, set: setConfPwd, show: pwdShowConf, setShow: setPwdShowConf },
            ].map((f, i) => (
              <View key={i} style={{ marginBottom: 16 }}>
                <Text style={[s.fieldLabel, { color: colors.textSecondary }]}>{f.label.toUpperCase()}</Text>
                <View style={[s.fieldWrap, { backgroundColor: colors.surface, borderColor: colors.separator }]}>
                  <TextInput
                    style={[s.fieldInput, { color: colors.text, flex: 1 }]}
                    value={f.val}
                    onChangeText={v => { f.set(v); setPwdError(""); }}
                    placeholder="••••••••"
                    placeholderTextColor={colors.placeholder}
                    secureTextEntry={!f.show}
                    autoCapitalize="none"
                    autoCorrect={false}
                  />
                  <Pressable onPress={() => f.setShow(!f.show)} hitSlop={8} style={{ paddingRight: 12 }}>
                    <Feather name={f.show ? "eye-off" : "eye"} size={18} color={colors.textSecondary} />
                  </Pressable>
                </View>
              </View>
            ))}
            <Text style={[s.hint, { color: colors.textSecondary }]}>
              Пароль должен быть не менее 6 символов
            </Text>
          </ScrollView>
        </View>
      </Modal>

      {/* ── Change phone modal ── */}
      <Modal visible={showChangePhone} animationType="slide" presentationStyle="formSheet" onRequestClose={() => setShowChangePhone(false)}>
        <View style={[s.modal, { backgroundColor: colors.background }]}>
          <View style={[s.modalHeader, { borderBottomColor: colors.separator }]}>
            <Pressable onPress={() => setShowChangePhone(false)}>
              <Text style={[s.modalCancel, { color: colors.primary }]}>Отмена</Text>
            </Pressable>
            <Text style={[s.modalTitle, { color: colors.text }]}>Сменить номер</Text>
            <Pressable onPress={handleChangePhone} disabled={phoneLoading}>
              {phoneLoading
                ? <ActivityIndicator size="small" color={colors.primary} />
                : <Text style={[s.modalSave, { color: colors.primary }]}>Сохранить</Text>}
            </Pressable>
          </View>
          <View style={{ padding: 20 }}>
            <Text style={[s.hint, { color: colors.textSecondary, marginBottom: 20 }]}>
              Текущий номер: <Text style={{ color: colors.text, fontFamily: "Inter_600SemiBold" }}>{user?.phone || "—"}</Text>
            </Text>
            {phoneError ? (
              <View style={[s.errorBox, { marginBottom: 16 }]}>
                <Feather name="alert-circle" size={14} color="#DC2626" />
                <Text style={s.errorText}>{phoneError}</Text>
              </View>
            ) : null}
            <Text style={[s.fieldLabel, { color: colors.textSecondary }]}>НОВЫЙ НОМЕР ТЕЛЕФОНА</Text>
            <View style={[s.fieldWrap, { backgroundColor: colors.surface, borderColor: colors.separator }]}>
              <TextInput
                style={[s.fieldInput, { color: colors.text }]}
                value={newPhone}
                onChangeText={v => { setNewPhone(v); setPhoneError(""); }}
                placeholder="+7 (999) 123-45-67"
                placeholderTextColor={colors.placeholder}
                keyboardType="phone-pad"
                autoCorrect={false}
              />
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────
const s = StyleSheet.create({
  screen: { flex: 1 },
  header: {
    flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    paddingHorizontal: 16, paddingBottom: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  backBtn: { width: 40, alignItems: "flex-start" },
  headerTitle: { fontSize: 17, fontFamily: "Inter_600SemiBold" },

  sectionTitle: {
    fontSize: 12, fontFamily: "Inter_600SemiBold",
    letterSpacing: 0.5, paddingHorizontal: 20, marginBottom: 6,
  },
  card: {
    marginHorizontal: 16, borderRadius: 14, overflow: "hidden",
  },
  row: {
    flexDirection: "row", alignItems: "center",
    paddingHorizontal: 14, paddingVertical: 13,
  },
  iconBox: {
    width: 32, height: 32, borderRadius: 8,
    alignItems: "center", justifyContent: "center", marginRight: 12,
  },
  rowLabel: { flex: 1, fontSize: 15, fontFamily: "Inter_400Regular" },
  rowRight: { flexDirection: "row", alignItems: "center", gap: 6 },
  rowValue: { fontSize: 14, fontFamily: "Inter_400Regular" },
  sep: { height: StyleSheet.hairlineWidth, marginLeft: 58 },

  // Modals
  modal: { flex: 1 },
  modalHeader: {
    flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    padding: 16, borderBottomWidth: StyleSheet.hairlineWidth,
  },
  modalCancel: { fontSize: 16, fontFamily: "Inter_400Regular" },
  modalTitle:  { fontSize: 17, fontFamily: "Inter_600SemiBold" },
  modalSave:   { fontSize: 16, fontFamily: "Inter_600SemiBold" },

  // Devices
  deviceCard: {
    flexDirection: "row", alignItems: "center",
    padding: 14, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth,
  },
  deviceIcon: {
    width: 46, height: 46, borderRadius: 12,
    alignItems: "center", justifyContent: "center",
  },
  deviceName:     { fontSize: 15, fontFamily: "Inter_600SemiBold" },
  devicePlatform: { fontSize: 13, fontFamily: "Inter_400Regular", marginTop: 1 },
  deviceIp:       { fontSize: 12, fontFamily: "Inter_400Regular", marginTop: 1 },
  deviceLast:     { fontSize: 12, fontFamily: "Inter_400Regular", marginTop: 2 },
  currentBadge: { borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 },
  currentText:  { fontSize: 10, color: "#fff", fontFamily: "Inter_600SemiBold" },
  devSection:   { fontSize: 11, fontFamily: "Inter_600SemiBold", letterSpacing: 0.5, marginBottom: 4, marginLeft: 2 },

  // Fields
  fieldLabel: { fontSize: 11, fontFamily: "Inter_600SemiBold", letterSpacing: 0.5, marginBottom: 6 },
  fieldWrap: {
    flexDirection: "row", alignItems: "center",
    borderWidth: 1, borderRadius: 10, overflow: "hidden",
  },
  fieldInput: { flex: 1, padding: 12, fontSize: 16, fontFamily: "Inter_400Regular" },
  hint: { fontSize: 13, fontFamily: "Inter_400Regular", lineHeight: 18 },
  errorBox: {
    flexDirection: "row", alignItems: "center", gap: 8,
    backgroundColor: "#FEF2F2", borderRadius: 10, padding: 12,
  },
  errorText: { color: "#DC2626", fontSize: 13, fontFamily: "Inter_400Regular", flex: 1 },
});

// Privacy picker styles
const pm = StyleSheet.create({
  wrap: { flex: 1 },
  header: {
    flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    padding: 16, borderBottomWidth: StyleSheet.hairlineWidth,
  },
  cancel: { fontSize: 16, fontFamily: "Inter_400Regular" },
  title:  { fontSize: 17, fontFamily: "Inter_600SemiBold" },
  card:   { marginHorizontal: 16, borderRadius: 14, overflow: "hidden" },
  row:    { flexDirection: "row", alignItems: "center", padding: 16 },
  optLabel: { fontSize: 16, fontFamily: "Inter_400Regular" },
  optDesc:  { fontSize: 13, fontFamily: "Inter_400Regular", marginTop: 2 },
  sep:    { height: StyleSheet.hairlineWidth, marginLeft: 16 },
});

