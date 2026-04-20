import React, { useEffect, useRef, useCallback } from "react";
import {
  View, Text, StyleSheet, Modal, TouchableWithoutFeedback,
  useColorScheme, ScrollView, Platform,
} from "react-native";
import Animated, {
  useSharedValue, useAnimatedStyle, withSpring, withTiming,
  runOnJS, Easing,
} from "react-native-reanimated";
import { BlurView } from "expo-blur";
import * as Haptics from "expo-haptics";
import Colors from "@/constants/colors";
import { Avatar } from "./Avatar";
import { api, ApiChat, ApiMessage, ApiUser, getMediaUrl } from "@/lib/api";
import { getCachedMessages } from "@/lib/messageCache";
import { formatTime } from "@/lib/utils";
import { Image } from "expo-image";
import { Ionicons, Feather } from "@expo/vector-icons";

type Props = {
  visible: boolean;
  chat: ApiChat | null;
  currentUserId: number;
  onClose: () => void;
};

function getMessagePreview(msg: ApiMessage, isMe: boolean, colorScheme: "light" | "dark"): string {
  if (msg.type === "image") return "📷 Фото";
  if (msg.type === "video") return "🎥 Видео";
  if (msg.type === "video_note") return "⭕ Видеосообщение";
  if (msg.type === "audio") return "🎤 Голосовое";
  if (msg.type === "document") return "📄 Файл";
  if (msg.type === "sticker") return msg.content || "🎭 Стикер";
  if (msg.type === "album") return "🖼 Альбом";
  if (msg.type === "call") {
    try {
      const d = JSON.parse(msg.content || "{}");
      if (d.status === "missed") return "📵 Пропущенный звонок";
      return d.callType === "video" ? "📹 Видеозвонок" : "📞 Звонок";
    } catch { return "📞 Звонок"; }
  }
  return msg.content || "";
}

function getPreviewImageUrl(msg: ApiMessage): string | null {
  if (msg.type === "image" && msg.mediaUrl) return getMediaUrl(msg.mediaUrl);
  if (msg.type === "album" && msg.mediaUrl) {
    try {
      const arr: string[] = JSON.parse(msg.mediaUrl.trim());
      if (Array.isArray(arr) && arr.length > 0) return getMediaUrl(arr[0]);
    } catch {}
  }
  return null;
}

function MessageBubble({
  msg,
  isMe,
  colors,
}: {
  msg: ApiMessage;
  isMe: boolean;
  colors: typeof Colors.light;
}) {
  const text = getMessagePreview(msg, isMe, "light");
  const previewImageUrl = getPreviewImageUrl(msg);

  return (
    <View style={[styles.bubbleRow, isMe ? styles.bubbleRowRight : styles.bubbleRowLeft]}>
      <View
        style={[
          styles.bubble,
          isMe
            ? [styles.bubbleSent, { backgroundColor: colors.sent }]
            : [styles.bubbleReceived, { backgroundColor: colors.received, borderColor: colors.separator }],
        ]}
      >
        {previewImageUrl ? (
          <Image
            source={{ uri: previewImageUrl }}
            style={styles.mediaThumb}
            contentFit="cover"
            cachePolicy="memory-disk"
          />
        ) : null}
        {text ? (
          <Text
            style={[
              styles.bubbleText,
              { color: isMe ? colors.sentText : colors.receivedText },
            ]}
            numberOfLines={2}
          >
            {text}
          </Text>
        ) : null}
        <Text
          style={[
            styles.bubbleTime,
            { color: isMe ? "rgba(255,255,255,0.7)" : colors.textSecondary },
          ]}
        >
          {formatTime(msg.createdAt)}
          {isMe && (
            <Text> {msg.status === "read" ? "✓✓" : msg.status === "delivered" ? "✓✓" : "✓"}</Text>
          )}
        </Text>
      </View>
    </View>
  );
}

export function ChatPreviewModal({ visible, chat, currentUserId, onClose }: Props) {
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? "light"];
  const isDark = colorScheme === "dark";

  const [messages, setMessages] = React.useState<ApiMessage[]>([]);
  const scrollRef = useRef<ScrollView>(null);

  const backdropOpacity = useSharedValue(0);
  const cardScale = useSharedValue(0.88);
  const cardOpacity = useSharedValue(0);
  const cardTranslateY = useSharedValue(20);

  const animateIn = useCallback(() => {
    backdropOpacity.value = withTiming(1, { duration: 200, easing: Easing.out(Easing.ease) });
    cardScale.value = withSpring(1, { damping: 22, stiffness: 350, mass: 0.7 });
    cardOpacity.value = withTiming(1, { duration: 180, easing: Easing.out(Easing.ease) });
    cardTranslateY.value = withSpring(0, { damping: 22, stiffness: 350, mass: 0.7 });
  }, []);

  const animateOut = useCallback((cb: () => void) => {
    backdropOpacity.value = withTiming(0, { duration: 160, easing: Easing.in(Easing.ease) });
    cardScale.value = withSpring(0.88, { damping: 20, stiffness: 400, mass: 0.6 });
    cardOpacity.value = withTiming(0, { duration: 150, easing: Easing.in(Easing.ease) });
    cardTranslateY.value = withTiming(16, { duration: 160, easing: Easing.in(Easing.ease) }, () => {
      runOnJS(cb)();
    });
  }, []);

  const handleClose = useCallback(() => {
    animateOut(onClose);
  }, [animateOut, onClose]);

  useEffect(() => {
    if (!visible || !chat) return;
    if (Platform.OS !== "web") Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    animateIn();

    const cached = getCachedMessages(chat.id);
    if (cached.length > 0) {
      setMessages(cached.slice(-20));
    } else {
      api.get<ApiMessage[]>(`/chats/${chat.id}/messages?limit=20`).then(msgs => {
        setMessages(msgs);
      }).catch(() => {});
    }

    setTimeout(() => {
      scrollRef.current?.scrollToEnd({ animated: false });
    }, 60);
  }, [visible, chat?.id]);

  useEffect(() => {
    if (messages.length > 0) {
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: false }), 30);
    }
  }, [messages]);

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: backdropOpacity.value,
  }));

  const cardStyle = useAnimatedStyle(() => ({
    transform: [
      { scale: cardScale.value },
      { translateY: cardTranslateY.value },
    ],
    opacity: cardOpacity.value,
  }));

  if (!chat) return null;

  const chatUser = chat.type === "direct"
    ? chat.members?.find(m => m.userId !== currentUserId)?.user || null
    : null;

  const chatName = chat.type === "saved"
    ? "Избранное"
    : chat.name || (chatUser ? `${chatUser.firstName} ${chatUser.lastName || ""}`.trim() : "Чат");

  const avatarSource = chatUser || {
    id: chat.id,
    firstName: chatName,
    isOnline: false,
    avatarUrl: chat.avatarUrl,
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={handleClose}
    >
      <TouchableWithoutFeedback onPress={handleClose}>
        <View style={StyleSheet.absoluteFill}>
          <Animated.View style={[StyleSheet.absoluteFill, backdropStyle]}>
            {Platform.OS === "ios" ? (
              <BlurView
                intensity={60}
                tint={isDark ? "dark" : "light"}
                style={StyleSheet.absoluteFill}
              />
            ) : (
              <View style={[StyleSheet.absoluteFill, { backgroundColor: isDark ? "rgba(0,0,0,0.75)" : "rgba(0,0,0,0.45)" }]} />
            )}
          </Animated.View>
        </View>
      </TouchableWithoutFeedback>

      <View style={styles.centeredContainer} pointerEvents="box-none">
        <Animated.View
          style={[
            styles.card,
            {
              backgroundColor: colors.surface,
              shadowColor: "#000",
              shadowOffset: { width: 0, height: 16 },
              shadowOpacity: isDark ? 0.6 : 0.22,
              shadowRadius: 32,
              elevation: 24,
            },
            cardStyle,
          ]}
        >
          <View style={[styles.cardHeader, { borderBottomColor: colors.separator }]}>
            <Avatar user={avatarSource as any} size={38} showOnline={chat.type === "direct"} />
            <View style={styles.cardHeaderText}>
              <Text style={[styles.cardTitle, { color: colors.text }]} numberOfLines={1}>
                {chatName}
              </Text>
              {chatUser?.username && (
                <Text style={[styles.cardSub, { color: colors.primary }]}>@{chatUser.username}</Text>
              )}
              {chat.type === "group" && (
                <Text style={[styles.cardSub, { color: colors.textSecondary }]}>
                  {chat.members?.length || 0} участников
                </Text>
              )}
              {chat.type === "channel" && (
                <Text style={[styles.cardSub, { color: colors.textSecondary }]}>
                  {chat.subscriberCount || 0} подписчиков
                </Text>
              )}
            </View>
            <TouchableWithoutFeedback onPress={handleClose}>
              <View style={[styles.closeBtn, { backgroundColor: colors.inputBg }]}>
                <Ionicons name="close" size={18} color={colors.textSecondary} />
              </View>
            </TouchableWithoutFeedback>
          </View>

          <ScrollView
            ref={scrollRef}
            style={styles.messagesScroll}
            contentContainerStyle={styles.messagesContent}
            showsVerticalScrollIndicator={false}
            scrollEnabled={true}
          >
            {messages.length === 0 ? (
              <View style={styles.emptyMessages}>
                <Text style={[styles.emptyText, { color: colors.textSecondary }]}>Нет сообщений</Text>
              </View>
            ) : (
              messages.map(msg => (
                <MessageBubble
                  key={msg.id}
                  msg={msg}
                  isMe={msg.senderId === currentUserId}
                  colors={colors}
                />
              ))
            )}
          </ScrollView>

          <View style={[styles.cardFooter, { borderTopColor: colors.separator }]}>
            <Feather name="eye-off" size={13} color={colors.textSecondary} />
            <Text style={[styles.footerText, { color: colors.textSecondary }]}>
              Предпросмотр — сообщения не помечаются прочитанными
            </Text>
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  centeredContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 16,
  },
  card: {
    width: "100%",
    maxWidth: 420,
    borderRadius: 20,
    overflow: "hidden",
  },
  cardHeader: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  cardHeaderText: { flex: 1, minWidth: 0 },
  cardTitle: { fontSize: 16, fontFamily: "Inter_600SemiBold" },
  cardSub: { fontSize: 13, fontFamily: "Inter_400Regular", marginTop: 1 },
  closeBtn: {
    width: 32, height: 32, borderRadius: 16,
    alignItems: "center", justifyContent: "center",
  },
  messagesScroll: {
    maxHeight: 340,
  },
  messagesContent: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 4,
  },
  bubbleRow: {
    flexDirection: "row",
    marginVertical: 2,
  },
  bubbleRowLeft: { justifyContent: "flex-start" },
  bubbleRowRight: { justifyContent: "flex-end" },
  bubble: {
    maxWidth: "78%",
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "transparent",
    gap: 2,
  },
  bubbleSent: {
    borderBottomRightRadius: 4,
  },
  bubbleReceived: {
    borderBottomLeftRadius: 4,
  },
  bubbleText: {
    fontSize: 15,
    fontFamily: "Inter_400Regular",
    lineHeight: 20,
  },
  bubbleTime: {
    fontSize: 11,
    fontFamily: "Inter_400Regular",
    alignSelf: "flex-end",
    marginTop: 2,
  },
  mediaThumb: {
    width: 160,
    height: 120,
    borderRadius: 10,
    marginBottom: 4,
  },
  emptyMessages: {
    alignItems: "center",
    paddingVertical: 30,
  },
  emptyText: {
    fontSize: 14,
    fontFamily: "Inter_400Regular",
  },
  cardFooter: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  footerText: {
    fontSize: 12,
    fontFamily: "Inter_400Regular",
  },
});
