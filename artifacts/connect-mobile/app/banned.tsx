import React from "react";
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  SafeAreaView,
  StatusBar,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useAuth } from "@/lib/auth";
import { useRouter } from "expo-router";

export default function BannedScreen() {
  const { user, logout } = useAuth();
  const router = useRouter();

  const handleSwitchAccount = async () => {
    await logout();
  };

  const handleAppeal = () => {
    router.push("/appeal");
  };

  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" backgroundColor="#111" />
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.content}>
          <View style={styles.iconContainer}>
            <Ionicons name="ban-outline" size={72} color="#555" />
          </View>

          <Text style={styles.title}>Ваш аккаунт заблокирован</Text>

          {user?.banReason ? (
            <Text style={styles.reason}>Причина: {user.banReason}</Text>
          ) : null}

          <Text style={styles.description}>
            Если вы считаете, что блокировка произошла по ошибке, вы можете подать
            апелляцию. После рассмотрения мы вам ответим.
          </Text>

          <View style={styles.buttons}>
            <TouchableOpacity style={styles.btnPrimary} onPress={handleAppeal} activeOpacity={0.8}>
              <Ionicons name="document-text-outline" size={20} color="#fff" style={{ marginRight: 8 }} />
              <Text style={styles.btnPrimaryText}>Подать апелляцию</Text>
            </TouchableOpacity>

            <TouchableOpacity style={styles.btnSecondary} onPress={handleSwitchAccount} activeOpacity={0.8}>
              <Ionicons name="swap-horizontal-outline" size={20} color="#888" style={{ marginRight: 8 }} />
              <Text style={styles.btnSecondaryText}>Войти в другой аккаунт</Text>
            </TouchableOpacity>
          </View>
        </View>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: "#111",
  },
  safeArea: {
    flex: 1,
  },
  content: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 32,
  },
  iconContainer: {
    width: 120,
    height: 120,
    borderRadius: 60,
    backgroundColor: "#1e1e1e",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 28,
    borderWidth: 1,
    borderColor: "#2a2a2a",
  },
  title: {
    fontSize: 22,
    fontWeight: "700",
    color: "#e0e0e0",
    textAlign: "center",
    marginBottom: 14,
  },
  reason: {
    fontSize: 14,
    color: "#888",
    textAlign: "center",
    marginBottom: 16,
    backgroundColor: "#1c1c1c",
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#2a2a2a",
    width: "100%",
  },
  description: {
    fontSize: 14,
    color: "#666",
    textAlign: "center",
    lineHeight: 22,
    marginBottom: 40,
  },
  buttons: {
    width: "100%",
    gap: 12,
  },
  btnPrimary: {
    backgroundColor: "#2a2a2a",
    borderRadius: 14,
    paddingVertical: 15,
    paddingHorizontal: 24,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "#3a3a3a",
  },
  btnPrimaryText: {
    color: "#e0e0e0",
    fontSize: 16,
    fontWeight: "600",
  },
  btnSecondary: {
    backgroundColor: "transparent",
    borderRadius: 14,
    paddingVertical: 15,
    paddingHorizontal: 24,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
  },
  btnSecondaryText: {
    color: "#666",
    fontSize: 15,
    fontWeight: "500",
  },
});
