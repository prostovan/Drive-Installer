import React, { useState, useEffect, useRef } from "react";
import {
  View, Text, StyleSheet, Pressable, Alert, useColorScheme, Platform,
} from "react-native";
import { CameraView, useCameraPermissions } from "expo-camera";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { Feather } from "@expo/vector-icons";
import Colors from "@/constants/colors";
import { api } from "@/lib/api";
import * as Haptics from "expo-haptics";

export default function QrScannerScreen() {
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? "light"];
  const insets = useSafeAreaInsets();
  const router = useRouter();

  const [permission, requestPermission] = useCameraPermissions();
  const [scanned, setScanned] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [success, setSuccess] = useState(false);
  const scannedRef = useRef(false);

  useEffect(() => {
    if (!permission?.granted) {
      requestPermission();
    }
  }, []);

  const handleBarcode = async ({ data }: { data: string }) => {
    if (scannedRef.current) return;

    // Parse QR data: connect://qr-login?token=<token>
    let token: string | null = null;
    try {
      if (data.startsWith("connect://qr-login?token=")) {
        token = data.replace("connect://qr-login?token=", "").trim();
      } else {
        const url = new URL(data);
        if (url.protocol === "connect:" && url.hostname === "qr-login") {
          token = url.searchParams.get("token");
        }
      }
    } catch {}

    if (!token) return; // Not a valid Connect QR code

    scannedRef.current = true;
    setScanned(true);
    setConfirming(true);

    if (Platform.OS !== "web") {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    }

    try {
      await api.post(`/auth/qr/confirm/${token}`, {});
      setSuccess(true);
      setConfirming(false);
      if (Platform.OS !== "web") {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      }
      // Go back after brief success display
      setTimeout(() => router.back(), 1800);
    } catch (e: any) {
      setConfirming(false);
      scannedRef.current = false;
      setScanned(false);
      const msg = e.message || "Ошибка подтверждения QR-кода";
      Alert.alert("Ошибка", msg, [{ text: "OK" }]);
    }
  };

  if (!permission) {
    return (
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <Text style={{ color: colors.text, textAlign: "center" }}>Запрос разрешения...</Text>
      </View>
    );
  }

  if (!permission.granted) {
    return (
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <View style={styles.center}>
          <Feather name="camera-off" size={48} color={colors.textSecondary} />
          <Text style={[styles.permText, { color: colors.text }]}>Нет доступа к камере</Text>
          <Text style={[styles.permSub, { color: colors.textSecondary }]}>
            Разрешите доступ к камере, чтобы сканировать QR-код
          </Text>
          <Pressable style={[styles.permBtn, { backgroundColor: colors.primary }]} onPress={requestPermission}>
            <Text style={styles.permBtnText}>Разрешить доступ</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.container, { backgroundColor: "#000" }]}>
      {/* Camera */}
      {!success && (
        <CameraView
          style={StyleSheet.absoluteFillObject}
          facing="back"
          onBarcodeScanned={scanned ? undefined : handleBarcode}
          barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
        />
      )}

      {/* Overlay */}
      <View style={styles.overlay}>
        {/* Top bar */}
        <View style={[styles.topBar, { paddingTop: insets.top + 8 }]}>
          <Pressable onPress={() => router.back()} style={styles.backBtn}>
            <Feather name="x" size={24} color="#fff" />
          </Pressable>
          <Text style={styles.topTitle}>Сканировать QR-код</Text>
          <View style={{ width: 44 }} />
        </View>

        {/* Scanner frame */}
        <View style={styles.frameArea}>
          {success ? (
            <View style={styles.successBox}>
              <View style={styles.successIcon}>
                <Feather name="check" size={48} color="#34C759" />
              </View>
              <Text style={styles.successText}>Успешно!</Text>
              <Text style={styles.successSub}>Вы вошли на веб-версию</Text>
            </View>
          ) : (
            <View style={styles.frame}>
              {/* Corner marks */}
              <View style={[styles.corner, styles.cornerTL]} />
              <View style={[styles.corner, styles.cornerTR]} />
              <View style={[styles.corner, styles.cornerBL]} />
              <View style={[styles.corner, styles.cornerBR]} />

              {/* Scan line animation would go here */}
              {confirming && (
                <View style={styles.confirmingOverlay}>
                  <View style={styles.confirmingSpinner} />
                  <Text style={styles.confirmingText}>Подтверждение...</Text>
                </View>
              )}
            </View>
          )}
        </View>

        {/* Bottom instructions */}
        {!success && (
          <View style={styles.bottomArea}>
            <Text style={styles.hintTitle}>Войти на веб-версию</Text>
            <Text style={styles.hintText}>
              Наведите камеру на QR-код, который отображается{"\n"}
              на странице входа в Connect Web
            </Text>
          </View>
        )}
      </View>
    </View>
  );
}

const FRAME_SIZE = 240;
const CORNER_SIZE = 28;
const CORNER_WIDTH = 3;

const styles = StyleSheet.create({
  container: { flex: 1 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 32 },
  permText: { fontSize: 20, fontWeight: "700", marginTop: 20, textAlign: "center" },
  permSub: { fontSize: 14, textAlign: "center", marginTop: 8, lineHeight: 20 },
  permBtn: { marginTop: 24, paddingHorizontal: 24, paddingVertical: 12, borderRadius: 14 },
  permBtnText: { color: "#fff", fontSize: 16, fontWeight: "600" },

  overlay: { flex: 1 },
  topBar: {
    flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    paddingHorizontal: 16, paddingBottom: 16,
    backgroundColor: "rgba(0,0,0,0.4)",
  },
  backBtn: { width: 44, height: 44, alignItems: "center", justifyContent: "center", borderRadius: 22 },
  topTitle: { color: "#fff", fontSize: 17, fontWeight: "600" },

  frameArea: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },

  frame: {
    width: FRAME_SIZE,
    height: FRAME_SIZE,
    position: "relative",
  },

  corner: {
    position: "absolute",
    width: CORNER_SIZE,
    height: CORNER_SIZE,
    borderColor: "#fff",
  },
  cornerTL: {
    top: 0, left: 0,
    borderTopWidth: CORNER_WIDTH, borderLeftWidth: CORNER_WIDTH,
    borderTopLeftRadius: 4,
  },
  cornerTR: {
    top: 0, right: 0,
    borderTopWidth: CORNER_WIDTH, borderRightWidth: CORNER_WIDTH,
    borderTopRightRadius: 4,
  },
  cornerBL: {
    bottom: 0, left: 0,
    borderBottomWidth: CORNER_WIDTH, borderLeftWidth: CORNER_WIDTH,
    borderBottomLeftRadius: 4,
  },
  cornerBR: {
    bottom: 0, right: 0,
    borderBottomWidth: CORNER_WIDTH, borderRightWidth: CORNER_WIDTH,
    borderBottomRightRadius: 4,
  },

  confirmingOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0,0,0,0.6)",
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
  },
  confirmingSpinner: {
    width: 40, height: 40,
    borderRadius: 20,
    borderWidth: 3,
    borderColor: "rgba(255,255,255,0.3)",
    borderTopColor: "#fff",
  },
  confirmingText: { color: "#fff", fontSize: 14, fontWeight: "600" },

  successBox: { alignItems: "center", gap: 12 },
  successIcon: {
    width: 100, height: 100,
    borderRadius: 50,
    backgroundColor: "rgba(52,199,89,0.15)",
    alignItems: "center", justifyContent: "center",
    borderWidth: 2, borderColor: "#34C759",
  },
  successText: { color: "#fff", fontSize: 24, fontWeight: "700" },
  successSub: { color: "rgba(255,255,255,0.7)", fontSize: 15 },

  bottomArea: {
    paddingBottom: 60,
    paddingHorizontal: 32,
    alignItems: "center",
    backgroundColor: "rgba(0,0,0,0.5)",
    paddingTop: 24,
  },
  hintTitle: { color: "#fff", fontSize: 18, fontWeight: "700", marginBottom: 8 },
  hintText: { color: "rgba(255,255,255,0.7)", fontSize: 14, textAlign: "center", lineHeight: 20 },
});
