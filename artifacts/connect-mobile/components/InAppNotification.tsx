import React, { useEffect, useRef, useState, useCallback } from "react";
import {
  View, Text, StyleSheet, Pressable, Animated, useColorScheme,
  Image, Platform,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import * as Haptics from "expo-haptics";
import Colors from "@/constants/colors";
import { getMediaUrl } from "@/lib/api";
import { getAvatarColor } from "@/lib/utils";

export type NotificationData = {
  id: number;
  chatId: number;
  senderName: string;
  senderId: number;
  avatarUrl?: string;
  message: string;
  timestamp: number;
};

type Props = {
  notification: NotificationData | null;
  onDismiss: () => void;
};

export function InAppNotification({ notification, onDismiss }: Props) {
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? "light"];
  const isDark = colorScheme === "dark";
  const insets = useSafeAreaInsets();
  const router = useRouter();

  const translateY = useRef(new Animated.Value(-120)).current;
  const opacity = useRef(new Animated.Value(0)).current;
  const dismissTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const dismiss = useCallback(() => {
    if (dismissTimer.current) clearTimeout(dismissTimer.current);
    Animated.parallel([
      Animated.timing(translateY, { toValue: -120, duration: 280, useNativeDriver: true }),
      Animated.timing(opacity, { toValue: 0, duration: 280, useNativeDriver: true }),
    ]).start(() => onDismiss());
  }, [onDismiss, translateY, opacity]);

  useEffect(() => {
    if (!notification) return;

    translateY.setValue(-120);
    opacity.setValue(0);

    Animated.parallel([
      Animated.spring(translateY, { toValue: 0, tension: 80, friction: 10, useNativeDriver: true }),
      Animated.timing(opacity, { toValue: 1, duration: 200, useNativeDriver: true }),
    ]).start();

    dismissTimer.current = setTimeout(dismiss, 4500);

    return () => {
      if (dismissTimer.current) clearTimeout(dismissTimer.current);
    };
  }, [notification?.id]);

  if (!notification) return null;

  const avatarColor = getAvatarColor(notification.senderId);
  const initial = (notification.senderName?.[0] || "?").toUpperCase();

  const handlePress = () => {
    Haptics.selectionAsync();
    dismiss();
    router.push(`/chat/${notification.chatId}`);
  };

  return (
    <Animated.View
      style={[
        styles.container,
        {
          top: insets.top + (Platform.OS === "android" ? 8 : 8),
          backgroundColor: isDark ? "rgba(30,30,32,0.95)" : "rgba(255,255,255,0.97)",
          shadowColor: isDark ? "#000" : "#00000030",
          transform: [{ translateY }],
          opacity,
        },
      ]}
      pointerEvents="box-none"
    >
      <Pressable style={styles.inner} onPress={handlePress}>
        <View style={styles.avatarWrap}>
          {notification.avatarUrl ? (
            <Image
              source={{ uri: getMediaUrl(notification.avatarUrl) }}
              style={[styles.avatar, { backgroundColor: avatarColor }]}
            />
          ) : (
            <View style={[styles.avatar, { backgroundColor: avatarColor }]}>
              <Text style={styles.avatarInitial}>{initial}</Text>
            </View>
          )}
        </View>
        <View style={styles.content}>
          <View style={styles.row}>
            <Text style={[styles.name, { color: colors.text }]} numberOfLines={1}>
              {notification.senderName}
            </Text>
            <Text style={[styles.time, { color: colors.textSecondary }]}>
              {formatTime(notification.timestamp)}
            </Text>
          </View>
          <Text style={[styles.message, { color: colors.textSecondary }]} numberOfLines={2}>
            {notification.message}
          </Text>
        </View>
      </Pressable>
    </Animated.View>
  );
}

function formatTime(ts: number): string {
  const d = new Date(ts);
  const h = d.getHours().toString().padStart(2, "0");
  const m = d.getMinutes().toString().padStart(2, "0");
  return `${h}:${m}`;
}

const styles = StyleSheet.create({
  container: {
    position: "absolute",
    left: 12,
    right: 12,
    zIndex: 9999,
    borderRadius: 16,
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.18,
    shadowRadius: 20,
    elevation: 16,
  },
  inner: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 12,
  },
  avatarWrap: {},
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  avatarInitial: {
    fontSize: 18,
    color: "#fff",
    fontFamily: "Inter_700Bold",
  },
  content: {
    flex: 1,
    gap: 3,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  name: {
    fontSize: 15,
    fontFamily: "Inter_600SemiBold",
    flex: 1,
  },
  time: {
    fontSize: 12,
    fontFamily: "Inter_400Regular",
    marginLeft: 8,
  },
  message: {
    fontSize: 13,
    fontFamily: "Inter_400Regular",
    lineHeight: 18,
  },
});
