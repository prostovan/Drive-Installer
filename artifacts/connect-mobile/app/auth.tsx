import React, { useState } from "react";
import {
  View, Text, StyleSheet, TextInput, Pressable,
  useColorScheme, KeyboardAvoidingView, Platform,
  ScrollView, ActivityIndicator
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons, Feather } from "@expo/vector-icons";
import Colors from "@/constants/colors";
import { useAuth } from "@/lib/auth";

type Mode = "login" | "register";

export default function AuthScreen() {
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? "light"];
  const insets = useSafeAreaInsets();
  const { login, register } = useAuth();

  const [mode, setMode] = useState<Mode>("login");
  const [regStep, setRegStep] = useState(1);
  const [loading, setLoading] = useState(false);
  const [showPass, setShowPass] = useState(false);
  const [error, setError] = useState("");

  // Login
  const [loginId, setLoginId] = useState("");
  const [loginPass, setLoginPass] = useState("");

  // Register
  const [phone, setPhone] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");

  const clearError = () => setError("");

  const handleLogin = async () => {
    clearError();
    if (!loginId.trim()) { setError("Введите имя пользователя"); return; }
    if (!loginPass.trim()) { setError("Введите пароль"); return; }
    setLoading(true);
    try {
      await login(loginId.trim(), loginPass);
    } catch (e: any) {
      setError(e?.message || "Неверный логин или пароль");
    } finally {
      setLoading(false);
    }
  };

  const handleStep1 = () => {
    clearError();
    const cleaned = phone.replace(/\D/g, "");
    if (!cleaned || cleaned.length < 10) { setError("Введите корректный номер телефона"); return; }
    setRegStep(2);
  };

  const handleStep2 = () => {
    clearError();
    if (!username.trim()) { setError("Введите имя пользователя"); return; }
    if (!/^[a-zA-Z0-9_]{3,32}$/.test(username.trim())) {
      setError("Логин: 3–32 символа, только буквы, цифры и _");
      return;
    }
    if (password.length < 6) { setError("Пароль должен быть не менее 6 символов"); return; }
    setRegStep(3);
  };

  const handleStep3 = async () => {
    clearError();
    if (!firstName.trim()) { setError("Введите ваше имя"); return; }
    setLoading(true);
    try {
      await register({
        phone,
        username: username.trim(),
        password,
        firstName: firstName.trim(),
        lastName: lastName.trim() || undefined,
      });
    } catch (e: any) {
      setError(e?.message || "Не удалось создать аккаунт");
    } finally {
      setLoading(false);
    }
  };

  const goBack = () => {
    clearError();
    if (regStep > 1) setRegStep(regStep - 1);
    else { setMode("login"); }
  };

  const switchToRegister = () => {
    setMode("register"); setRegStep(1); clearError();
    setLoginId(""); setLoginPass("");
  };

  const switchToLogin = () => {
    setMode("login"); setRegStep(1); clearError();
    setPhone(""); setUsername(""); setPassword(""); setFirstName(""); setLastName("");
  };

  const isWeb = Platform.OS === "web";

  const stepTitles = ["Номер телефона", "Придумайте логин", "Ваш профиль"];
  const stepSubtitles = [
    "Введите ваш номер телефона",
    "Придумайте имя пользователя и пароль",
    "Как вас зовут?",
  ];

  return (
    <KeyboardAvoidingView
      style={[styles.root, { backgroundColor: colors.background }]}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
    >
      <ScrollView
        contentContainerStyle={[
          styles.scroll,
          { paddingTop: isWeb ? 80 : insets.top + 40, paddingBottom: insets.bottom + 40 }
        ]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={[styles.card, { backgroundColor: colors.surface }]}>
          {/* Logo */}
          <View style={[styles.logoWrap, { backgroundColor: colors.primary }]}>
            <Ionicons name="chatbubble-ellipses" size={32} color="#fff" />
          </View>

          {/* Title */}
          <Text style={[styles.title, { color: colors.text }]}>
            {mode === "login" ? "Войти в Connect" : stepTitles[regStep - 1]}
          </Text>
          <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
            {mode === "login" ? "Введите имя пользователя" : stepSubtitles[regStep - 1]}
          </Text>

          {/* Progress bar for register */}
          {mode === "register" && (
            <View style={styles.progressRow}>
              {[1, 2, 3].map(s => (
                <View
                  key={s}
                  style={[
                    styles.progressDot,
                    { backgroundColor: s <= regStep ? colors.primary : colors.separator,
                      flex: s <= regStep ? 2 : 1 }
                  ]}
                />
              ))}
            </View>
          )}

          {/* Error */}
          {error ? (
            <View style={[styles.errorBox, { backgroundColor: "#FEE2E2", borderColor: "#F87171" }]}>
              <Feather name="alert-circle" size={16} color="#DC2626" />
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}

          {/* LOGIN */}
          {mode === "login" && (
            <>
              <View style={styles.fields}>
                <View style={[styles.inputWrap, { backgroundColor: colors.inputBg, borderColor: colors.separator }]}>
                  <Text style={{ color: colors.placeholder, fontSize: 16 }}>@</Text>
                  <TextInput
                    style={[styles.input, { color: colors.text }]}
                    placeholder="username"
                    placeholderTextColor={colors.placeholder}
                    value={loginId}
                    onChangeText={(v) => { setLoginId(v); clearError(); }}
                    autoCapitalize="none"
                    autoCorrect={false}
                    returnKeyType="next"
                    autoFocus
                  />
                </View>
                <View style={[styles.inputWrap, { backgroundColor: colors.inputBg, borderColor: colors.separator }]}>
                  <Feather name="lock" size={18} color={colors.placeholder} />
                  <TextInput
                    style={[styles.input, { color: colors.text }]}
                    placeholder="Пароль"
                    placeholderTextColor={colors.placeholder}
                    value={loginPass}
                    onChangeText={(v) => { setLoginPass(v); clearError(); }}
                    secureTextEntry={!showPass}
                    returnKeyType="done"
                    onSubmitEditing={handleLogin}
                  />
                  <Pressable onPress={() => setShowPass(!showPass)}>
                    <Feather name={showPass ? "eye-off" : "eye"} size={18} color={colors.placeholder} />
                  </Pressable>
                </View>
              </View>
              <Pressable style={[styles.btn, { backgroundColor: colors.primary }, loading && styles.btnDisabled]} onPress={handleLogin} disabled={loading}>
                {loading ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>Войти</Text>}
              </Pressable>
              <Pressable onPress={switchToRegister} style={styles.switchBtn}>
                <Text style={[styles.switchText, { color: colors.primary }]}>Нет аккаунта? Зарегистрироваться</Text>
              </Pressable>
            </>
          )}

          {/* REGISTER STEP 1 — Phone */}
          {mode === "register" && regStep === 1 && (
            <>
              <View style={styles.fields}>
                <View style={[styles.inputWrap, { backgroundColor: colors.inputBg, borderColor: colors.separator }]}>
                  <Feather name="phone" size={18} color={colors.placeholder} />
                  <TextInput
                    style={[styles.input, { color: colors.text }]}
                    placeholder="+7 (999) 123-45-67"
                    placeholderTextColor={colors.placeholder}
                    value={phone}
                    onChangeText={(v) => { setPhone(v); clearError(); }}
                    keyboardType="phone-pad"
                    returnKeyType="next"
                    onSubmitEditing={handleStep1}
                    autoFocus
                  />
                </View>
              </View>
              <Pressable style={[styles.btn, { backgroundColor: colors.primary }]} onPress={handleStep1}>
                <Text style={styles.btnText}>Далее</Text>
              </Pressable>
              <Pressable onPress={switchToLogin} style={styles.switchBtn}>
                <Text style={[styles.switchText, { color: colors.primary }]}>Уже есть аккаунт? Войти</Text>
              </Pressable>
            </>
          )}

          {/* REGISTER STEP 2 — Username + Password */}
          {mode === "register" && regStep === 2 && (
            <>
              <View style={styles.fields}>
                <View style={[styles.inputWrap, { backgroundColor: colors.inputBg, borderColor: colors.separator }]}>
                  <Text style={{ color: colors.placeholder, fontSize: 16 }}>@</Text>
                  <TextInput
                    style={[styles.input, { color: colors.text }]}
                    placeholder="username"
                    placeholderTextColor={colors.placeholder}
                    value={username}
                    onChangeText={(v) => { setUsername(v); clearError(); }}
                    autoCapitalize="none"
                    autoCorrect={false}
                    returnKeyType="next"
                    autoFocus
                  />
                </View>
                <View style={[styles.inputWrap, { backgroundColor: colors.inputBg, borderColor: colors.separator }]}>
                  <Feather name="lock" size={18} color={colors.placeholder} />
                  <TextInput
                    style={[styles.input, { color: colors.text }]}
                    placeholder="Пароль (от 6 символов)"
                    placeholderTextColor={colors.placeholder}
                    value={password}
                    onChangeText={(v) => { setPassword(v); clearError(); }}
                    secureTextEntry={!showPass}
                    returnKeyType="done"
                    onSubmitEditing={handleStep2}
                  />
                  <Pressable onPress={() => setShowPass(!showPass)}>
                    <Feather name={showPass ? "eye-off" : "eye"} size={18} color={colors.placeholder} />
                  </Pressable>
                </View>
              </View>
              <View style={styles.btnRow}>
                <Pressable style={[styles.backBtn, { borderColor: colors.separator }]} onPress={goBack}>
                  <Ionicons name="chevron-back" size={22} color={colors.text} />
                </Pressable>
                <Pressable style={[styles.btnFlex, { backgroundColor: colors.primary }]} onPress={handleStep2}>
                  <Text style={styles.btnText}>Далее</Text>
                </Pressable>
              </View>
            </>
          )}

          {/* REGISTER STEP 3 — Name */}
          {mode === "register" && regStep === 3 && (
            <>
              <View style={styles.fields}>
                <View style={[styles.inputWrap, { backgroundColor: colors.inputBg, borderColor: colors.separator }]}>
                  <Feather name="user" size={18} color={colors.placeholder} />
                  <TextInput
                    style={[styles.input, { color: colors.text }]}
                    placeholder="Имя *"
                    placeholderTextColor={colors.placeholder}
                    value={firstName}
                    onChangeText={(v) => { setFirstName(v); clearError(); }}
                    returnKeyType="next"
                    autoFocus
                  />
                </View>
                <View style={[styles.inputWrap, { backgroundColor: colors.inputBg, borderColor: colors.separator }]}>
                  <Feather name="user" size={18} color={colors.placeholder} />
                  <TextInput
                    style={[styles.input, { color: colors.text }]}
                    placeholder="Фамилия (необязательно)"
                    placeholderTextColor={colors.placeholder}
                    value={lastName}
                    onChangeText={(v) => { setLastName(v); clearError(); }}
                    returnKeyType="done"
                    onSubmitEditing={handleStep3}
                  />
                </View>
              </View>
              <View style={styles.btnRow}>
                <Pressable style={[styles.backBtn, { borderColor: colors.separator }]} onPress={goBack}>
                  <Ionicons name="chevron-back" size={22} color={colors.text} />
                </Pressable>
                <Pressable style={[styles.btnFlex, { backgroundColor: colors.primary }, loading && styles.btnDisabled]} onPress={handleStep3} disabled={loading}>
                  {loading ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>Создать аккаунт</Text>}
                </Pressable>
              </View>
            </>
          )}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  scroll: { flexGrow: 1, justifyContent: "center", paddingHorizontal: 20 },
  card: {
    borderRadius: 20, padding: 28,
    shadowColor: "#000", shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.08, shadowRadius: 20, elevation: 4,
  },
  logoWrap: {
    width: 64, height: 64, borderRadius: 18,
    alignItems: "center", justifyContent: "center",
    alignSelf: "center", marginBottom: 16,
  },
  title: { fontSize: 24, fontFamily: "Inter_700Bold", textAlign: "center", marginBottom: 6 },
  subtitle: { fontSize: 14, fontFamily: "Inter_400Regular", textAlign: "center", marginBottom: 20, lineHeight: 20 },
  progressRow: { flexDirection: "row", gap: 6, marginBottom: 20 },
  progressDot: { height: 4, borderRadius: 2 },
  errorBox: {
    flexDirection: "row", alignItems: "center", gap: 8,
    borderRadius: 10, borderWidth: 1,
    paddingHorizontal: 14, paddingVertical: 10, marginBottom: 16,
  },
  errorText: { flex: 1, fontSize: 14, color: "#DC2626", fontFamily: "Inter_400Regular", lineHeight: 18 },
  fields: { gap: 12, marginBottom: 20 },
  inputWrap: {
    flexDirection: "row", alignItems: "center",
    borderRadius: 12, paddingHorizontal: 14, gap: 10, height: 52, borderWidth: 1,
  },
  input: { flex: 1, fontSize: 16, fontFamily: "Inter_400Regular" },
  btn: { borderRadius: 12, height: 52, alignItems: "center", justifyContent: "center", marginBottom: 16 },
  btnDisabled: { opacity: 0.7 },
  btnText: { color: "#fff", fontSize: 16, fontFamily: "Inter_600SemiBold" },
  btnRow: { flexDirection: "row", gap: 10, marginBottom: 16 },
  backBtn: {
    width: 52, height: 52, borderRadius: 12, borderWidth: 1.5,
    alignItems: "center", justifyContent: "center",
  },
  btnFlex: { flex: 1, height: 52, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  switchBtn: { alignItems: "center" },
  switchText: { fontSize: 14, fontFamily: "Inter_500Medium" },
});
