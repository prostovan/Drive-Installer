import React, { useCallback, useEffect, useReducer, useRef } from "react";
import { View, Text, StyleSheet, useColorScheme, Platform } from "react-native";
import { Pressable, GestureDetector, Gesture } from "react-native-gesture-handler";
import { Ionicons, Feather } from "@expo/vector-icons";
import Animated, { useSharedValue, useAnimatedStyle, withSpring, runOnJS } from "react-native-reanimated";
import * as Haptics from "expo-haptics";
import Colors from "@/constants/colors";
import { Avatar } from "./Avatar";
import { formatTime } from "@/lib/utils";
import type { ApiChat, ApiMessage, ApiUser } from "@/lib/api";
import { getDisplayName, applyContactOverride, subscribeContactOverrides } from "@/lib/contactOverrides";

type ChatUser = ApiUser;
type ChatMessage = ApiMessage;
type Chat = ApiChat;

type ChatListItemProps = {
  chat: Chat;
  currentUserId: number;
  onPress: (chat: Chat) => void;
  onLongPress?: (chat: Chat, pageX: number, pageY: number) => void;
  onAvatarLongPress?: (chat: Chat) => void;
  typingInfo?: { name: string; typingType: string } | null;
};

function getMessagePreview(msg: ChatMessage | undefined): string {
  if (!msg) return "Нет сообщений";
  if (msg.type === "image") return "📷 Фото";
  if (msg.type === "video") return "🎥 Видео";
  if (msg.type === "video_note") return "⭕ Видеосообщение";
  if (msg.type === "audio") return "🎤 Голосовое";
  if (msg.type === "document") return "📄 Файл";
  if (msg.type === "sticker") return "🎭 Стикер";
  if (msg.type === "call") {
    try {
      const d = JSON.parse(msg.content || "{}");
      if (d.status === "missed") return "📵 Пропущенный звонок";
      const isVideo = d.callType === "video";
      return isVideo ? "📹 Видеозвонок" : "📞 Звонок";
    } catch { return "📞 Звонок"; }
  }
  return msg.content || "Сообщение";
}

function getTypingText(info: { name: string; typingType: string }, isGroup: boolean): string {
  const prefix = isGroup ? `${info.name}: ` : "";
  if (info.typingType === "audio") return `${prefix}записывает голосовое...`;
  if (info.typingType === "video") return `${prefix}записывает видео...`;
  return `${prefix}печатает...`;
}

function ChatListItemInner({ chat, currentUserId, onPress, onLongPress, onAvatarLongPress, typingInfo }: ChatListItemProps) {
  const [, _bumpContacts] = useReducer((x: number) => x + 1, 0);
  useEffect(() => subscribeContactOverrides(_bumpContacts), []);
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? "light"];

  // Reanimated scale — fires on UI thread, zero JS overhead
  const scale = useSharedValue(1);
  const animStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  // Capture press coordinates so the long-press handler can position the menu near the finger
  const pressCoordsRef = useRef({ x: 0, y: 0 });

  const handlePressIn = useCallback((e: any) => {
    const x = e?.nativeEvent?.pageX;
    const y = e?.nativeEvent?.pageY;
    if (typeof x === "number" && typeof y === "number") {
      pressCoordsRef.current = { x, y };
    }
    scale.value = withSpring(0.97, { damping: 15, stiffness: 500, mass: 0.4 });
    if (Platform.OS !== "web") Haptics.selectionAsync();
  }, [scale]);

  const handlePressOut = useCallback(() => {
    scale.value = withSpring(1, { damping: 15, stiffness: 500, mass: 0.4 });
  }, [scale]);

  // Stable handlers — only change when onPress/onLongPress or chat.id changes.
  // This prevents ChatListItem from re-rendering when renderItem recreates inline arrows.
  const handlePress = useCallback(() => onPress(chat), [onPress, chat]);
  const handleLongPress = useCallback(() => {
    const { x, y } = pressCoordsRef.current;
    onLongPress?.(chat, x, y);
  }, [onLongPress, chat]);

  const fireAvatarLongPress = useCallback(() => {
    if (onAvatarLongPress) {
      if (Platform.OS !== "web") Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      onAvatarLongPress(chat);
    }
  }, [onAvatarLongPress, chat]);

  const avatarLongPressGesture = Gesture.LongPress()
    .minDuration(280)
    .onStart(() => {
      runOnJS(fireAvatarLongPress)();
    });

  const getChatName = () => {
    if (chat.type === "saved") return "Избранное";
    if (chat.name) return chat.name;
    const other = chat.members?.find(m => m.userId !== currentUserId);
    if (!other) return "Чат";
    return getDisplayName(other.user) || "Чат";
  };

  const getChatUser = () => {
    if (chat.type !== "direct") return null;
    const other = chat.members?.find(m => m.userId !== currentUserId);
    return applyContactOverride(other?.user) || null;
  };

  const chatName = getChatName();
  const chatUser = getChatUser();
  const isSaved = chat.type === "saved";
  const isGroup = chat.type === "group" || chat.type === "channel";
  const isBotDirectChat = chat.type === "direct" && chatUser?.isBot === true;
  const showVerifiedBadge = !isSaved && (chat.isVerified || chatUser?.isVerified || chatUser?.isBot);
  const showScamBadge = chatUser?.isScam === true || chat.isScam === true;

  const renderStatusIcon = () => {
    if (!chat.lastMessage || chat.lastMessage.senderId !== currentUserId) return null;
    if (chat.lastMessage.status === "read") return <Ionicons name="checkmark-done" size={14} color={colors.primary} />;
    if (chat.lastMessage.status === "delivered") return <Ionicons name="checkmark-done" size={14} color={colors.textSecondary} />;
    return <Ionicons name="checkmark" size={14} color={colors.textSecondary} />;
  };

  const badgeColor = chat.isMuted ? colors.textSecondary : colors.primary;

  return (
    <Pressable
      onPress={handlePress}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      onLongPress={handleLongPress}
      delayLongPress={200}
    >
      <Animated.View style={[styles.container, { backgroundColor: colors.surface }, animStyle]}>
      <GestureDetector gesture={avatarLongPressGesture}>
        <View style={styles.avatarContainer}>
          {isSaved ? (
            <View style={[styles.savedAvatar, { backgroundColor: "#8B5CF6" }]}>
              <Ionicons name="bookmark" size={26} color="#fff" />
            </View>
          ) : (
            <Avatar
              user={chatUser || { id: chat.id, firstName: chatName, isOnline: false, avatarUrl: chat.avatarUrl }}
              size={52}
              showOnline={chat.type === "direct" && !isBotDirectChat}
            />
          )}
          {chat.isPinned && (
            <View style={[styles.pinnedBadge, { backgroundColor: colors.textSecondary }]}>
              <Ionicons name="pin" size={10} color="#fff" />
            </View>
          )}
        </View>
      </GestureDetector>

      <View style={styles.content}>
        <View style={styles.topRow}>
          <View style={styles.nameRow}>
            {isSaved && (
              <Ionicons name="bookmark" size={14} color="#8B5CF6" style={{ marginRight: 3 }} />
            )}
            {chat.type === "channel" && !chat.isVerified && !isSaved && (
              <Ionicons name="megaphone" size={14} color={colors.textSecondary} style={{ marginRight: 3 }} />
            )}
            {chat.type === "group" && (
              <Ionicons name="people" size={14} color={colors.textSecondary} style={{ marginRight: 3 }} />
            )}
            {chat.isMuted && (
              <Feather name="bell-off" size={12} color={colors.textSecondary} style={{ marginRight: 3 }} />
            )}
            <Text style={[styles.name, { color: colors.text }]} numberOfLines={1}>
              {chatName}
            </Text>
            {showVerifiedBadge && (
              <Ionicons name="checkmark-circle" size={16} color="#2AABEE" style={{ marginLeft: 3, flexShrink: 0 }} />
            )}
            {showScamBadge && (
              <View style={{ backgroundColor: "#FF3B3022", borderRadius: 4, paddingHorizontal: 4, paddingVertical: 1, marginLeft: 4, flexShrink: 0 }}>
                <Text style={{ fontSize: 10, fontWeight: "700", color: "#FF3B30" }}>SCAM</Text>
              </View>
            )}
          </View>
          {chat.lastMessage && (
            <Text style={[styles.time, { color: chat.unreadCount > 0 && !chat.isMuted ? colors.primary : colors.textSecondary }]}>
              {formatTime(chat.lastMessage.createdAt)}
            </Text>
          )}
        </View>

        <View style={styles.bottomRow}>
          <View style={styles.lastMessageRow}>
            {!typingInfo && renderStatusIcon()}
            <Text
              style={[
                styles.lastMessage,
                {
                  color: typingInfo ? colors.primary : colors.textSecondary,
                  fontFamily: (chat.unreadCount > 0 || typingInfo) ? "Inter_500Medium" : "Inter_400Regular",
                  fontStyle: typingInfo ? "italic" : "normal",
                },
              ]}
              numberOfLines={1}
            >
              {typingInfo ? getTypingText(typingInfo, isGroup) : getMessagePreview(chat.lastMessage)}
            </Text>
          </View>
          {chat.unreadCount > 0 && (
            <View style={[styles.badge, { backgroundColor: badgeColor }]}>
              <Text style={styles.badgeText}>{chat.unreadCount > 99 ? "99+" : chat.unreadCount}</Text>
            </View>
          )}
        </View>
      </View>
      </Animated.View>
    </Pressable>
  );
}

export const ChatListItem = React.memo(ChatListItemInner, (prev, next) => {
  if (prev.currentUserId !== next.currentUserId) return false;
  if (prev.typingInfo !== next.typingInfo) return false;
  if (prev.onPress !== next.onPress || prev.onLongPress !== next.onLongPress) return false;
  if (prev.onAvatarLongPress !== next.onAvatarLongPress) return false;
  const a = prev.chat;
  const b = next.chat;
  return (
    a.id === b.id &&
    a.unreadCount === b.unreadCount &&
    a.isPinned === b.isPinned &&
    a.isArchived === b.isArchived &&
    a.isMuted === b.isMuted &&
    a.lastMessage?.createdAt === b.lastMessage?.createdAt &&
    a.lastMessage?.status === b.lastMessage?.status &&
    a.lastMessage?.content === b.lastMessage?.content
  );
});

const styles = StyleSheet.create({
  container: {
    flexDirection: "row",
    paddingHorizontal: 16,
    paddingVertical: 10,
    alignItems: "center",
    gap: 12,
  },
  avatarContainer: { position: "relative" },
  savedAvatar: {
    width: 52, height: 52, borderRadius: 26,
    alignItems: "center", justifyContent: "center",
  },
  pinnedBadge: {
    position: "absolute",
    bottom: 0, right: 0,
    width: 18, height: 18, borderRadius: 9,
    alignItems: "center", justifyContent: "center",
  },
  content: { flex: 1, gap: 3 },
  topRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  nameRow: { flexDirection: "row", alignItems: "center", flex: 1, minWidth: 0 },
  name: { fontSize: 16, fontFamily: "Inter_600SemiBold", flexShrink: 1 },
  time: { fontSize: 13, fontFamily: "Inter_400Regular" },
  bottomRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  lastMessageRow: { flex: 1, flexDirection: "row", alignItems: "center", gap: 3 },
  lastMessage: { flex: 1, fontSize: 14 },
  badge: {
    minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 6,
    alignItems: "center", justifyContent: "center",
  },
  badgeText: { color: "#fff", fontSize: 11, fontFamily: "Inter_700Bold" },
});
