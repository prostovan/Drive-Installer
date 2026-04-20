import React, { useState } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  SafeAreaView,
  StatusBar,
  ScrollView,
  Alert,
  ActivityIndicator,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { api } from "@/lib/api";

export default function AppealScreen() {
  const router = useRouter();
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);

  const handleSend = async () => {
    if (!message.trim()) {
      Alert.alert("Ошибка", "Напишите текст апелляции");
      return;
    }
    setSending(true);
    try {
      await api.post("/appeals", { message: message.trim() });
      setSent(true);
    } catch {
      Alert.alert("Ошибка", "Не удалось отправить апелляцию. Попробуйте позже.");
    } finally {
      setSending(false);
    }
  };

  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" backgroundColor="#111" />
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.header}>
          <TouchableOpacity onPress={() => router.back()} style={styles.backBtn} activeOpacity={0.7}>
            <Ionicons name="arrow-back" size={22} color="#888" />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Апелляция</Text>
          <View style={{ width: 36 }} />
        </View>

        {sent ? (
          <View style={styles.sentContainer}>
            <Ionicons name="checkmark-circle-outline" size={64} color="#4CAF50" />
            <Text style={styles.sentTitle}>Апелляция отправлена</Text>
            <Text style={styles.sentDesc}>
              Мы рассмотрим вашу апелляцию в течение нескольких дней и сообщим результат.
            </Text>
            <TouchableOpacity style={styles.backBtnLarge} onPress={() => router.back()} activeOpacity={0.8}>
              <Text style={styles.backBtnLargeText}>Назад</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <ScrollView style={styles.body} keyboardShouldPersistTaps="handled">
            <Text style={styles.label}>Опишите ситуацию</Text>
            <Text style={styles.sublabel}>
              Объясните, почему считаете блокировку ошибочной. Чем подробнее — тем лучше.
            </Text>
            <TextInput
              style={styles.input}
              value={message}
              onChangeText={setMessage}
              placeholder="Напишите вашу апелляцию..."
              placeholderTextColor="#444"
              multiline
              numberOfLines={8}
              textAlignVertical="top"
              maxLength={2000}
            />
            <Text style={styles.charCount}>{message.length}/2000</Text>

            <TouchableOpacity
              style={[styles.sendBtn, sending && styles.sendBtnDisabled]}
              onPress={handleSend}
              disabled={sending}
              activeOpacity={0.8}
            >
              {sending ? (
                <ActivityIndicator size="small" color="#fff" />
              ) : (
                <>
                  <Ionicons name="send-outline" size={18} color="#fff" style={{ marginRight: 8 }} />
                  <Text style={styles.sendBtnText}>Отправить апелляцию</Text>
                </>
              )}
            </TouchableOpacity>
          </ScrollView>
        )}
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#111" },
  safeArea: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: "#1e1e1e",
  },
  backBtn: { padding: 4 },
  headerTitle: { color: "#e0e0e0", fontSize: 17, fontWeight: "600" },
  body: { flex: 1, padding: 20 },
  label: { color: "#e0e0e0", fontSize: 16, fontWeight: "600", marginBottom: 6 },
  sublabel: { color: "#666", fontSize: 14, lineHeight: 20, marginBottom: 16 },
  input: {
    backgroundColor: "#1a1a1a",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#2a2a2a",
    color: "#e0e0e0",
    fontSize: 15,
    padding: 14,
    minHeight: 160,
    marginBottom: 8,
  },
  charCount: { color: "#444", fontSize: 12, textAlign: "right", marginBottom: 24 },
  sendBtn: {
    backgroundColor: "#2a2a2a",
    borderRadius: 14,
    paddingVertical: 15,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "#3a3a3a",
  },
  sendBtnDisabled: { opacity: 0.5 },
  sendBtnText: { color: "#e0e0e0", fontSize: 16, fontWeight: "600" },
  sentContainer: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 32,
  },
  sentTitle: { color: "#e0e0e0", fontSize: 20, fontWeight: "700", marginTop: 20, marginBottom: 12 },
  sentDesc: { color: "#666", fontSize: 14, textAlign: "center", lineHeight: 22, marginBottom: 32 },
  backBtnLarge: {
    backgroundColor: "#1e1e1e",
    borderRadius: 14,
    paddingVertical: 14,
    paddingHorizontal: 32,
    borderWidth: 1,
    borderColor: "#2a2a2a",
  },
  backBtnLargeText: { color: "#e0e0e0", fontSize: 16, fontWeight: "600" },
});
