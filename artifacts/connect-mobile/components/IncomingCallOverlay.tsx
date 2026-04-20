import React, { useEffect, useRef } from "react";
import {
  View, Text, StyleSheet, Pressable, Animated, Modal, Platform,
} from "react-native";
import { useRouter } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Avatar } from "@/components/Avatar";
import { useCall } from "@/lib/callContext";
import { getSocket } from "@/lib/socket";
import { getToken } from "@/lib/api";
import { playRingTone, stopCallTone } from "@/lib/callTones";

export function IncomingCallOverlay() {
  const { incomingCall, dismissIncomingCall } = useCall();
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const pulseAnim = useRef(new Animated.Value(1)).current;
  const slideAnim = useRef(new Animated.Value(80)).current;
  const opacityAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (incomingCall) {
      playRingTone().catch(() => {});
      if (Platform.OS !== "web") {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
      }
      Animated.parallel([
        Animated.spring(slideAnim, { toValue: 0, useNativeDriver: true, tension: 70, friction: 11 }),
        Animated.timing(opacityAnim, { toValue: 1, duration: 220, useNativeDriver: true }),
      ]).start();
      const loop = Animated.loop(
        Animated.sequence([
          Animated.timing(pulseAnim, { toValue: 1.15, duration: 800, useNativeDriver: true }),
          Animated.timing(pulseAnim, { toValue: 1, duration: 800, useNativeDriver: true }),
        ])
      );
      loop.start();
      return () => {
        loop.stop();
        stopCallTone();
      };
    } else {
      Animated.parallel([
        Animated.timing(slideAnim, { toValue: 80, duration: 200, useNativeDriver: true }),
        Animated.timing(opacityAnim, { toValue: 0, duration: 200, useNativeDriver: true }),
      ]).start();
      pulseAnim.stopAnimation();
      stopCallTone();
    }
  }, [!!incomingCall]);

  const handleDecline = async () => {
    if (Platform.OS !== "web") Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => {});
    stopCallTone();
    const token = await getToken();
    if (token && incomingCall) {
      const sock = getSocket(token);
      sock.emit("call_response", {
        chatId: incomingCall.chatId,
        callerId: incomingCall.callerId,
        accepted: false,
      });
    }
    dismissIncomingCall();
  };

  const handleAccept = async () => {
    if (Platform.OS !== "web") Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    stopCallTone();
    const callData = incomingCall;
    dismissIncomingCall();
    if (callData) {
      router.push({
        pathname: "/call",
        params: {
          chatId: String(callData.chatId),
          callerId: String(callData.callerId),
          callerName: callData.callerName,
          callerAvatar: callData.callerAvatar || "",
          callType: callData.callType,
          outgoing: "false",
          accepted: "true",
        },
      });
    }
  };

  return (
    <Modal
      visible={!!incomingCall}
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={handleDecline}
    >
      <Animated.View style={[styles.backdrop, { opacity: opacityAnim }]}>
        <LinearGradient
          colors={["#1a1a2e", "#16213e", "#0f3460"]}
          style={StyleSheet.absoluteFill}
          start={{ x: 0, y: 0 }}
          end={{ x: 0.5, y: 1 }}
        />

        <Animated.View
          style={[
            styles.content,
            {
              transform: [{ translateY: slideAnim }],
              paddingTop: insets.top + 24,
              paddingBottom: insets.bottom + 32,
            },
          ]}
        >
          <Text style={styles.callTypeLabel}>
            {incomingCall?.callType === "video" ? "Входящий видеозвонок" : "Входящий звонок"}
          </Text>

          <Animated.View style={[styles.avatarRing, { transform: [{ scale: pulseAnim }] }]}>
            <View style={styles.avatarRingInner}>
              {incomingCall && (
                <Avatar
                  user={{
                    id: incomingCall.callerId,
                    firstName: incomingCall.callerName,
                    avatarUrl: incomingCall.callerAvatar || undefined,
                  }}
                  size={100}
                />
              )}
            </View>
          </Animated.View>

          <Text style={styles.callerName} numberOfLines={1}>
            {incomingCall?.callerName}
          </Text>
          <Text style={styles.callerSub}>
            {incomingCall?.callType === "video" ? "📹 Видеозвонок" : "🎙 Голосовой звонок"}
          </Text>

          <View style={styles.actions}>
            <View style={styles.actionItem}>
              <Pressable style={[styles.actionBtn, styles.declineBtn]} onPress={handleDecline}>
                <Ionicons name="call" size={30} color="#fff" style={{ transform: [{ rotate: "135deg" }] }} />
              </Pressable>
              <Text style={styles.actionLabel}>Отклонить</Text>
            </View>

            <View style={styles.actionItem}>
              <Pressable style={[styles.actionBtn, styles.acceptBtn]} onPress={handleAccept}>
                <Ionicons name={incomingCall?.callType === "video" ? "videocam" : "call"} size={30} color="#fff" />
              </Pressable>
              <Text style={styles.actionLabel}>Принять</Text>
            </View>
          </View>
        </Animated.View>
      </Animated.View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1 },
  content: {
    flex: 1,
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 32,
  },
  callTypeLabel: {
    color: "rgba(255,255,255,0.6)",
    fontSize: 16,
    fontFamily: "Inter_400Regular",
    letterSpacing: 0.3,
    marginTop: 8,
  },
  avatarRing: {
    width: 140, height: 140, borderRadius: 70,
    backgroundColor: "rgba(42,171,238,0.25)",
    alignItems: "center", justifyContent: "center",
    borderWidth: 2, borderColor: "rgba(42,171,238,0.5)",
  },
  avatarRingInner: {
    width: 112, height: 112, borderRadius: 56,
    overflow: "hidden",
    backgroundColor: "#2AABEE",
    alignItems: "center", justifyContent: "center",
  },
  callerName: {
    color: "#fff", fontSize: 28,
    fontFamily: "Inter_700Bold",
    textAlign: "center", letterSpacing: 0.2,
  },
  callerSub: {
    color: "rgba(255,255,255,0.55)",
    fontSize: 15, fontFamily: "Inter_400Regular", marginTop: -8,
  },
  actions: {
    flexDirection: "row", justifyContent: "space-around",
    width: "100%", paddingBottom: 8,
  },
  actionItem: { alignItems: "center", gap: 12 },
  actionBtn: {
    width: 72, height: 72, borderRadius: 36,
    alignItems: "center", justifyContent: "center",
  },
  declineBtn: { backgroundColor: "#FF3B30" },
  acceptBtn: { backgroundColor: "#34C759" },
  actionLabel: {
    color: "rgba(255,255,255,0.75)",
    fontSize: 13, fontFamily: "Inter_400Regular",
  },
});
