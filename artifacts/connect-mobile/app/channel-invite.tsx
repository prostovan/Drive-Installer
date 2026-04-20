import React, { useEffect, useState, useRef } from "react";
import {
  View, Text, StyleSheet, Pressable, ActivityIndicator,
  useColorScheme, Alert, Image, TouchableWithoutFeedback, Animated,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import Colors from "@/constants/colors";
import { getAvatarColor } from "@/lib/utils";
import { api, getMediaUrl } from "@/lib/api";

type ChannelPreview = {
  id: number;
  name: string;
  avatarUrl?: string;
  description?: string;
  type: string;
  isPrivate: boolean;
  subscriberCount: number;
  isMember?: boolean;
  isPending?: boolean;
};

const formatNum = (n: number) =>
  n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, "\u00a0");

function plural(n: number, one: string, few: string, many: string) {
  const mod10 = n % 10, mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 19) return many;
  if (mod10 === 1) return one;
  if (mod10 >= 2 && mod10 <= 4) return few;
  return many;
}

export default function ChannelInviteScreen() {
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? "light"];
  const isDark = colorScheme === "dark";
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { hash } = useLocalSearchParams<{ hash: string }>();

  const [channel, setChannel] = useState<ChannelPreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [joining, setJoining] = useState(false);
  const [joined, setJoined] = useState(false);
  const [pending, setPending] = useState(false);
  const [toastVisible, setToastVisible] = useState(false);
  const toastAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!hash) { setLoading(false); return; }
    api.get<ChannelPreview>(`/chats/invite/${hash}`)
      .then(data => {
        if (data.isMember) {
          // Уже подписан — переходим сразу в чат без плашки
          router.back();
          router.push({ pathname: "/chat/[id]", params: { id: String(data.id), name: data.name } } as any);
          return;
        }
        if (data.isPending) {
          setPending(true);
        }
        setChannel(data);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [hash]);

  const showToast = () => {
    setToastVisible(true);
    Animated.sequence([
      Animated.spring(toastAnim, { toValue: 1, useNativeDriver: true, speed: 20, bounciness: 8 }),
      Animated.delay(2800),
      Animated.timing(toastAnim, { toValue: 0, duration: 280, useNativeDriver: true }),
    ]).start(() => setToastVisible(false));
  };

  const handleJoin = async () => {
    if (!hash || !channel) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setJoining(true);
    try {
      const res = await api.post<{ ok: boolean; joined?: boolean; pending?: boolean; alreadyMember?: boolean }>(
        `/chats/invite/${hash}/request`, {}
      );
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      if (res.joined || res.alreadyMember) {
        setJoined(true);
        setTimeout(() => {
          router.back();
          router.push({ pathname: "/chat/[id]", params: { id: String(channel.id), name: channel.name } } as any);
        }, 600);
      } else if (res.pending) {
        setPending(true);
        showToast();
      }
    } catch (e: any) {
      Alert.alert("Ошибка", e.message || "Не удалось подать заявку");
    } finally {
      setJoining(false);
    }
  };

  const avatarUrl = channel?.avatarUrl ? getMediaUrl(channel.avatarUrl) : null;
  const avatarColor = channel ? getAvatarColor(channel.id) : "#0A84FF";
  const subCount = channel?.subscriberCount ?? 0;
  const subLabel = `${formatNum(subCount)} ${plural(subCount, "подписчик", "подписчика", "подписчиков")}`;

  return (
    <TouchableWithoutFeedback onPress={() => router.back()}>
      <View style={styles.overlay}>
        {/* Toast — slide up from bottom */}
        {toastVisible && (
          <Animated.View
            style={[
              styles.toast,
              { bottom: insets.bottom + 24 },
              {
                opacity: toastAnim,
                transform: [{ translateY: toastAnim.interpolate({ inputRange: [0, 1], outputRange: [20, 0] }) }],
              },
            ]}
            pointerEvents="none"
          >
            <View style={styles.toastIcon}>
              <Ionicons name="time" size={22} color="#fff" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.toastTitle}>Отправлена заявка на вступление</Text>
              <Text style={styles.toastSub}>Вы станете подписчиком канала, как только администраторы одобрят заявку.</Text>
            </View>
          </Animated.View>
        )}

        <TouchableWithoutFeedback>
          <View style={[styles.sheet, { backgroundColor: isDark ? "#1C1C1E" : "#fff", paddingBottom: insets.bottom + 20 }]}>
            {/* Close button */}
            <Pressable style={[styles.closeBtn, { backgroundColor: isDark ? "#3A3A3C" : "#E5E5EA" }]} onPress={() => router.back()}>
              <Ionicons name="close" size={16} color={isDark ? "#fff" : "#333"} />
            </Pressable>

            {loading ? (
              <View style={{ paddingVertical: 60, alignItems: "center" }}>
                <ActivityIndicator color={colors.primary} size="large" />
              </View>
            ) : !channel ? (
              <View style={{ paddingVertical: 48, alignItems: "center", gap: 12 }}>
                <Ionicons name="link-outline" size={56} color={colors.textSecondary} />
                <Text style={{ fontSize: 18, fontFamily: "Inter_600SemiBold", color: colors.text }}>Ссылка недействительна</Text>
                <Text style={{ fontSize: 14, fontFamily: "Inter_400Regular", color: colors.textSecondary, textAlign: "center", paddingHorizontal: 24 }}>
                  Возможно, ссылка была отозвана или срок её действия истёк
                </Text>
              </View>
            ) : (
              <View style={{ alignItems: "center" }}>
                {/* Avatar */}
                <View style={styles.avatarWrap}>
                  {avatarUrl ? (
                    <Image source={{ uri: avatarUrl }} style={styles.avatar} />
                  ) : (
                    <View style={[styles.avatar, { backgroundColor: avatarColor, alignItems: "center", justifyContent: "center" }]}>
                      <Ionicons name="megaphone" size={44} color="#fff" />
                    </View>
                  )}
                </View>

                {/* Name */}
                <Text style={[styles.name, { color: colors.text }]} numberOfLines={2}>
                  {channel.name}
                </Text>

                {/* Subscriber count */}
                <Text style={[styles.sub, { color: colors.textSecondary }]}>
                  {subLabel}
                </Text>

                {/* Description */}
                {channel.description ? (
                  <Text style={[styles.desc, { color: colors.text }]} numberOfLines={3}>
                    {channel.description}
                  </Text>
                ) : null}

                {/* Action button */}
                {joined ? (
                  <View style={[styles.actionBtn, { backgroundColor: "#34C759" }]}>
                    <Ionicons name="checkmark" size={20} color="#fff" />
                    <Text style={styles.actionBtnText}>Вы вступили!</Text>
                  </View>
                ) : pending ? (
                  <View style={[styles.actionBtn, { backgroundColor: colors.textSecondary }]}>
                    <Ionicons name="time-outline" size={20} color="#fff" />
                    <Text style={styles.actionBtnText}>Заявка отправлена</Text>
                  </View>
                ) : (
                  <Pressable
                    style={({ pressed }) => [
                      styles.actionBtn,
                      { backgroundColor: colors.primary, opacity: pressed || joining ? 0.85 : 1 },
                    ]}
                    onPress={handleJoin}
                    disabled={joining}
                  >
                    {joining ? (
                      <ActivityIndicator color="#fff" />
                    ) : (
                      <Text style={styles.actionBtnText}>
                        {channel.isPrivate ? "Подать заявку" : "Вступить в канал"}
                      </Text>
                    )}
                  </Pressable>
                )}

                {/* Footer note for private channels */}
                {channel.isPrivate && !joined && !pending && (
                  <Text style={[styles.note, { color: colors.textSecondary }]}>
                    Новые подписчики могут присоединиться только после одобрения заявки администраторами канала.
                  </Text>
                )}
              </View>
            )}
          </View>
        </TouchableWithoutFeedback>
      </View>
    </TouchableWithoutFeedback>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.55)",
    justifyContent: "flex-end",
  },
  sheet: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingTop: 24,
    paddingHorizontal: 24,
    minHeight: 300,
  },
  closeBtn: {
    position: "absolute",
    top: 16,
    right: 16,
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
    zIndex: 10,
  },
  avatarWrap: {
    marginTop: 8,
    marginBottom: 16,
  },
  avatar: {
    width: 88,
    height: 88,
    borderRadius: 44,
  },
  name: {
    fontSize: 22,
    fontFamily: "Inter_700Bold",
    textAlign: "center",
    marginBottom: 6,
    paddingHorizontal: 16,
  },
  sub: {
    fontSize: 15,
    fontFamily: "Inter_400Regular",
    marginBottom: 10,
  },
  desc: {
    fontSize: 14,
    fontFamily: "Inter_400Regular",
    textAlign: "center",
    lineHeight: 20,
    marginBottom: 12,
    paddingHorizontal: 8,
  },
  actionBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    width: "100%",
    paddingVertical: 16,
    borderRadius: 14,
    marginTop: 8,
  },
  actionBtnText: {
    color: "#fff",
    fontSize: 17,
    fontFamily: "Inter_600SemiBold",
  },
  note: {
    fontSize: 13,
    fontFamily: "Inter_400Regular",
    textAlign: "center",
    lineHeight: 18,
    marginTop: 12,
    paddingHorizontal: 8,
  },
  toast: {
    position: "absolute",
    left: 16,
    right: 16,
    backgroundColor: "rgba(30,30,30,0.88)",
    borderRadius: 16,
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    zIndex: 9999,
  },
  toastIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "rgba(255,255,255,0.12)",
    alignItems: "center",
    justifyContent: "center",
    marginTop: 1,
  },
  toastTitle: {
    color: "#fff",
    fontSize: 14,
    fontFamily: "Inter_600SemiBold",
    marginBottom: 3,
    lineHeight: 18,
  },
  toastSub: {
    color: "rgba(255,255,255,0.7)",
    fontSize: 12,
    fontFamily: "Inter_400Regular",
    lineHeight: 16,
  },
});
