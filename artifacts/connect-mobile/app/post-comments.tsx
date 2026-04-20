import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Keyboard } from "react-native";
import {
  View, Text, StyleSheet, TouchableOpacity, TextInput,
  FlatList, Platform, ActivityIndicator, Alert, Image as RNImage,
  Pressable,
} from "react-native";
import Reanimated, {
  useSharedValue, useAnimatedStyle, withSpring, runOnJS,
  interpolate, Extrapolation,
} from "react-native-reanimated";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import * as Haptics from "expo-haptics";
import { useKeyboardMargin } from "@/hooks/useKeyboardMargin";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { StatusBar } from "expo-status-bar";
import { Image } from "expo-image";
import { api, type ApiMessage, type ApiChat, getMediaUrl, getToken } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { getSocket } from "@/lib/socket";
import { getAvatarColor } from "@/lib/utils";
import { setCachedUser } from "@/lib/userCache";

function Avatar({ user, size = 34 }: { user?: { id: number; firstName?: string; lastName?: string | null; avatarUrl?: string | null } | null; size?: number }) {
  const initial = (user?.firstName?.[0] || "?").toUpperCase();
  const color = getAvatarColor(user?.id ?? 0);
  if (user?.avatarUrl) {
    return (
      <Image
        source={{ uri: getMediaUrl(user.avatarUrl) }}
        style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color }}
        cachePolicy="memory-disk"
      />
    );
  }
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color, justifyContent: "center", alignItems: "center" }}>
      <Text style={{ color: "#fff", fontSize: size * 0.42, fontFamily: "Inter_600SemiBold" }}>{initial}</Text>
    </View>
  );
}

function CommentRow({
  msg, currentUserId, parentMap, onReply, onJumpTo, onProfile,
}: {
  msg: ApiMessage;
  currentUserId: number;
  parentMap: Map<number, ApiMessage>;
  onReply: (m: ApiMessage) => void;
  onJumpTo: (id: number) => void;
  onProfile: (user: NonNullable<ApiMessage["sender"]>) => void;
}) {
  const isMine = msg.senderId === currentUserId;
  const name = msg.sender ? `${msg.sender.firstName}${msg.sender.lastName ? " " + msg.sender.lastName : ""}` : "";
  const parent = msg.replyToId ? parentMap.get(msg.replyToId) : undefined;
  const isReplyToAnotherComment = parent && parentMap.has(parent.id); // reply points to a comment (not the root post)

  const timeStr = new Date(msg.createdAt).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  const openProfile = () => { if (!isMine && msg.sender) onProfile(msg.sender); };

  const SWIPE_THRESHOLD = 55;
  const SWIPE_MAX = 85;
  const translateX = useSharedValue(0);
  const hapticFired = useSharedValue(false);
  const iconPop = useSharedValue(1);
  const fireHaptic = useCallback(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium), []);
  const triggerReply = useCallback(() => onReply(msg), [onReply, msg]);
  const popIcon = useCallback(() => {
    iconPop.value = 1.25;
    iconPop.value = withSpring(1, { damping: 8, stiffness: 500 });
  }, [iconPop]);

  const pan = Gesture.Pan()
    .activeOffsetX([-8, 9999])
    .failOffsetY([-16, 16])
    .onUpdate((e) => {
      "worklet";
      if (e.translationX < 0) {
        const raw = e.translationX;
        let dx = raw;
        if (raw < -SWIPE_THRESHOLD) {
          const past = raw + SWIPE_THRESHOLD;
          dx = -SWIPE_THRESHOLD + past * 0.4;
        }
        translateX.value = Math.max(dx, -SWIPE_MAX);
        const abs = Math.abs(translateX.value);
        if (abs >= SWIPE_THRESHOLD && !hapticFired.value) {
          hapticFired.value = true;
          runOnJS(fireHaptic)();
          runOnJS(popIcon)();
        }
        if (abs < SWIPE_THRESHOLD) hapticFired.value = false;
      }
    })
    .onEnd((e) => {
      "worklet";
      if (Math.abs(translateX.value) >= SWIPE_THRESHOLD || (e.velocityX < -550 && Math.abs(translateX.value) > 20)) {
        runOnJS(triggerReply)();
      }
      translateX.value = withSpring(0, { damping: 18, stiffness: 380, mass: 0.7 });
      hapticFired.value = false;
    });

  const rowStyle = useAnimatedStyle(() => ({ transform: [{ translateX: translateX.value }] }));
  const iconStyle = useAnimatedStyle(() => {
    const abs = Math.abs(translateX.value);
    return {
      opacity: interpolate(abs, [0, 10, SWIPE_THRESHOLD], [0, 0.35, 1], Extrapolation.CLAMP),
      transform: [
        { scale: interpolate(abs, [0, SWIPE_THRESHOLD], [0.55, 1], Extrapolation.CLAMP) * iconPop.value },
      ],
    };
  });

  return (
    <View style={{ position: "relative" }}>
      <Reanimated.View style={[styles.swipeIcon, iconStyle]} pointerEvents="none">
        <View style={styles.swipeIconCircle}>
          <Ionicons name="arrow-undo" size={16} color="#fff" />
        </View>
      </Reanimated.View>
      <GestureDetector gesture={pan}>
        <Reanimated.View style={[styles.commentRow, isMine && { flexDirection: "row-reverse" }, rowStyle]}>
      <Pressable onPress={openProfile} disabled={isMine}>
        <Avatar user={msg.sender} />
      </Pressable>
      <Pressable
        onLongPress={() => onReply(msg)}
        style={[styles.commentBubble, isMine ? styles.mine : styles.theirs]}
      >
        {!isMine && name ? (
          <Text
            onPress={openProfile}
            style={[styles.commentName, { color: `hsl(${(msg.senderId * 47) % 360}, 70%, 70%)` }]}
          >
            {name}
          </Text>
        ) : null}

        {isReplyToAnotherComment && parent ? (
          <Pressable onPress={() => onJumpTo(parent.id)} style={styles.replyChip}>
            <View style={styles.replyBar} />
            <View style={{ flex: 1 }}>
              <Text style={styles.replyChipName} numberOfLines={1}>
                {parent.sender ? `${parent.sender.firstName}${parent.sender.lastName ? " " + parent.sender.lastName : ""}` : "Неизвестный"}
              </Text>
              <Text style={styles.replyChipText} numberOfLines={1}>
                {parent.type === "image" ? "📷 Фото" : parent.type === "video" ? "🎥 Видео" : (parent.content || "")}
              </Text>
            </View>
          </Pressable>
        ) : null}

        {msg.type === "image" && msg.mediaUrl ? (
          <Image source={{ uri: getMediaUrl(msg.mediaUrl) }} style={styles.commentImg} contentFit="cover" />
        ) : null}
        {msg.content ? <Text style={styles.commentText}>{msg.content}</Text> : null}
        <Text style={styles.commentTime}>{timeStr}</Text>
      </Pressable>
      <TouchableOpacity onPress={() => onReply(msg)} style={styles.replyBtn} hitSlop={8}>
        <Ionicons name="arrow-undo-outline" size={18} color="#A78BFA" />
      </TouchableOpacity>
        </Reanimated.View>
      </GestureDetector>
    </View>
  );
}

export default function PostCommentsScreen() {
  const { chatId, messageId } = useLocalSearchParams<{ chatId: string; messageId: string }>();
  const router = useRouter();
  const { user } = useAuth();
  const chatIdNum = parseInt(chatId || "0");
  const messageIdNum = parseInt(messageId || "0");

  const [post, setPost] = useState<ApiMessage | null>(null);
  const [chat, setChat] = useState<ApiChat | null>(null);
  const [comments, setComments] = useState<ApiMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [replyTo, setReplyTo] = useState<ApiMessage | null>(null);
  const listRef = useRef<FlatList<ApiMessage>>(null);
  const inputRef = useRef<TextInput>(null);
  const kbStyle = useKeyboardMargin();
  const kbVisibleRef = useRef(false);
  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow", () => { kbVisibleRef.current = true; });
    const hide = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide", () => { kbVisibleRef.current = false; });
    return () => { show.remove(); hide.remove(); };
  }, []);

  const parentMap = useMemo(() => {
    const m = new Map<number, ApiMessage>();
    comments.forEach(c => m.set(c.id, c));
    if (post) m.set(post.id, post);
    return m;
  }, [comments, post]);

  const load = useCallback(async () => {
    try {
      const [allMsgs, chatData, comms] = await Promise.all([
        api.get<ApiMessage[]>(`/chats/${chatIdNum}/messages?limit=200`),
        api.get<ApiChat>(`/chats/${chatIdNum}`),
        api.get<ApiMessage[]>(`/chats/${chatIdNum}/messages?replyToId=${messageIdNum}&limit=500`),
      ]);
      const p = allMsgs.find(m => m.id === messageIdNum) || null;
      setPost(p);
      setChat(chatData);
      setComments(comms);
    } catch (e: any) {
      Alert.alert("Ошибка", e?.message || "Не удалось загрузить");
    } finally {
      setLoading(false);
    }
  }, [chatIdNum, messageIdNum]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    let socket: any = null;
    let cancelled = false;
    (async () => {
      const token = await getToken();
      if (!token || cancelled) return;
      socket = getSocket(token);
      const commentIds = new Set<number>();
      commentIds.add(messageIdNum);
      setComments(prev => { prev.forEach(c => commentIds.add(c.id)); return prev; });
      const onNew = (m: ApiMessage) => {
        if (m.chatId !== chatIdNum) return;
        if (m.replyToId && (commentIds.has(m.replyToId) || m.replyToId === messageIdNum)) {
          commentIds.add(m.id);
          setComments(prev => prev.some(x => x.id === m.id) ? prev : [...prev, m]);
        }
      };
      socket.on("new_message", onNew);
      socket.emit("join_chat", chatIdNum);
      (socket as any)._onNewComment = onNew;
    })();
    return () => {
      cancelled = true;
      if (socket && socket._onNewComment) socket.off("new_message", socket._onNewComment);
    };
  }, [chatIdNum, messageIdNum]);

  const send = async () => {
    const content = text.trim();
    if (!content || sending) return;
    setSending(true);
    try {
      const targetReplyId = replyTo ? replyTo.id : messageIdNum;
      const created = await api.post<ApiMessage>(`/chats/${chatIdNum}/messages`, {
        content, type: "text", replyToId: targetReplyId,
      });
      setComments(prev => prev.some(x => x.id === created.id) ? prev : [...prev, created]);
      setText("");
      setReplyTo(null);
      setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 50);
    } catch (e: any) {
      Alert.alert("Ошибка", e?.message || "Не удалось отправить");
    } finally {
      setSending(false);
    }
  };

  const handleReply = (m: ApiMessage) => {
    setReplyTo(m);
    if (!kbVisibleRef.current) setTimeout(() => inputRef.current?.focus(), 50);
  };

  const handleJumpTo = (id: number) => {
    const idx = comments.findIndex(c => c.id === id);
    if (idx >= 0) listRef.current?.scrollToIndex({ index: idx, animated: true, viewPosition: 0.3 });
  };

  const handleProfile = (u: NonNullable<ApiMessage["sender"]>) => {
    setCachedUser(u as any);
    const fullName = `${u.firstName}${u.lastName ? " " + u.lastName : ""}`;
    router.push({
      pathname: "/user-profile",
      params: {
        userId: String(u.id),
        name: fullName,
        avatarUrl: u.avatarUrl ? getMediaUrl(u.avatarUrl) : "",
      },
    });
  };

  if (loading) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={{ flex: 1, justifyContent: "center", alignItems: "center" }}>
          <ActivityIndicator color="#A78BFA" />
        </View>
      </SafeAreaView>
    );
  }

  const replyToName = replyTo?.sender ? `${replyTo.sender.firstName}${replyTo.sender.lastName ? " " + replyTo.sender.lastName : ""}` : "";

  return (
    <SafeAreaView style={styles.container} edges={["top"]}>
      <StatusBar style="light" />
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.headerBtn}>
          <Ionicons name="chevron-back" size={28} color="#A78BFA" />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={styles.headerTitle}>Комментарии</Text>
          <Text style={styles.headerSub}>{comments.length} {pluralComments(comments.length)}</Text>
        </View>
      </View>

      <Reanimated.View style={[{ flex: 1 }, kbStyle]}>
        <FlatList
          ref={listRef}
          data={comments}
          keyExtractor={(m) => String(m.id)}
          contentContainerStyle={{ paddingVertical: 12, paddingBottom: 16 }}
          ListHeaderComponent={post ? (
            <View style={styles.postBox}>
              <Text style={styles.postLabel}>{chat?.name || "Публикация"}</Text>
              {post.type === "image" && post.mediaUrl ? (
                <Image source={{ uri: getMediaUrl(post.mediaUrl) }} style={styles.postImg} contentFit="cover" />
              ) : null}
              {post.content ? <Text style={styles.postText}>{post.content}</Text> : null}
            </View>
          ) : null}
          ListEmptyComponent={
            <View style={styles.empty}>
              <Ionicons name="chatbubbles-outline" size={48} color="#4C4C4E" />
              <Text style={styles.emptyText}>Станьте первым, кто оставит комментарий</Text>
            </View>
          }
          renderItem={({ item }) => (
            <CommentRow
              msg={item}
              currentUserId={user?.id || 0}
              parentMap={parentMap}
              onReply={handleReply}
              onJumpTo={handleJumpTo}
              onProfile={handleProfile}
            />
          )}
          onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: false })}
          onScrollToIndexFailed={() => {}}
        />

        {replyTo ? (
          <View style={styles.replyPreview}>
            <View style={styles.replyPreviewBar} />
            <View style={{ flex: 1 }}>
              <Text style={styles.replyPreviewName} numberOfLines={1}>Ответ: {replyToName}</Text>
              <Text style={styles.replyPreviewText} numberOfLines={1}>
                {replyTo.type === "image" ? "📷 Фото" : (replyTo.content || "")}
              </Text>
            </View>
            <TouchableOpacity onPress={() => setReplyTo(null)} style={{ padding: 6 }}>
              <Ionicons name="close" size={22} color="#A78BFA" />
            </TouchableOpacity>
          </View>
        ) : null}

        <View style={styles.composer}>
          <TextInput
            ref={inputRef}
            value={text}
            onChangeText={setText}
            placeholder="Комментарий..."
            placeholderTextColor="#6E6E70"
            style={styles.input}
            multiline
          />
          <TouchableOpacity
            onPress={send}
            disabled={!text.trim() || sending}
            style={[styles.sendBtn, (!text.trim() || sending) && { opacity: 0.4 }]}
          >
            <Ionicons name="send" size={22} color="#fff" />
          </TouchableOpacity>
        </View>
      </Reanimated.View>
    </SafeAreaView>
  );
}

function pluralComments(n: number) {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return "комментарий";
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return "комментария";
  return "комментариев";
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#000" },
  header: {
    flexDirection: "row", alignItems: "center",
    paddingHorizontal: 8, paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: "rgba(167,139,250,0.25)",
    backgroundColor: "#0A0A0A",
  },
  headerBtn: { width: 44, height: 44, justifyContent: "center", alignItems: "center" },
  headerTitle: { fontSize: 17, fontFamily: "Inter_600SemiBold", color: "#fff" },
  headerSub: { fontSize: 13, color: "#A78BFA", fontFamily: "Inter_400Regular" },
  postBox: {
    marginHorizontal: 12, marginBottom: 16, padding: 12,
    backgroundColor: "#1C1C1E", borderRadius: 12,
    borderLeftWidth: 3, borderLeftColor: "#A78BFA",
  },
  postLabel: { fontSize: 13, color: "#A78BFA", fontFamily: "Inter_600SemiBold", marginBottom: 4 },
  postImg: { width: "100%", aspectRatio: 1.6, borderRadius: 8, marginBottom: 6, backgroundColor: "#2C2C2E" },
  postText: { fontSize: 15, color: "#fff", fontFamily: "Inter_400Regular" },
  empty: { alignItems: "center", paddingVertical: 60, paddingHorizontal: 32 },
  emptyText: { marginTop: 12, fontSize: 15, color: "#8E8E93", fontFamily: "Inter_400Regular", textAlign: "center" },

  commentRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    paddingHorizontal: 10,
    marginBottom: 6,
    gap: 8,
  },
  commentBubble: {
    maxWidth: "72%",
    paddingHorizontal: 12,
    paddingVertical: 8,
    paddingBottom: 6,
    borderRadius: 16,
    minWidth: 80,
  },
  mine: { backgroundColor: "#4C1D95", borderBottomRightRadius: 4 },
  theirs: { backgroundColor: "#1C1C1E", borderBottomLeftRadius: 4 },
  commentName: { fontSize: 13, fontFamily: "Inter_600SemiBold", marginBottom: 2 },
  commentText: { fontSize: 15, color: "#fff", fontFamily: "Inter_400Regular", lineHeight: 20 },
  commentImg: { width: 200, height: 200, borderRadius: 8, marginBottom: 4, backgroundColor: "#2C2C2E" },
  commentTime: { fontSize: 11, color: "rgba(255,255,255,0.5)", alignSelf: "flex-end", marginTop: 2 },
  replyBtn: { padding: 4 },
  swipeIcon: {
    position: "absolute", right: 10, top: 0, bottom: 0,
    justifyContent: "center", alignItems: "center",
    zIndex: 1,
  },
  swipeIconCircle: {
    width: 30, height: 30, borderRadius: 15,
    backgroundColor: "rgba(167,139,250,0.35)",
    alignItems: "center", justifyContent: "center",
  },

  replyChip: {
    flexDirection: "row", alignItems: "stretch",
    backgroundColor: "rgba(167,139,250,0.12)",
    borderRadius: 8, padding: 6, marginBottom: 6, gap: 8,
  },
  replyBar: { width: 3, borderRadius: 2, backgroundColor: "#A78BFA" },
  replyChipName: { fontSize: 12, color: "#A78BFA", fontFamily: "Inter_600SemiBold" },
  replyChipText: { fontSize: 12, color: "rgba(255,255,255,0.7)", fontFamily: "Inter_400Regular" },

  replyPreview: {
    flexDirection: "row", alignItems: "center", gap: 8,
    paddingHorizontal: 12, paddingVertical: 8,
    backgroundColor: "#0A0A0A",
    borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: "rgba(167,139,250,0.2)",
  },
  replyPreviewBar: { width: 3, height: 34, borderRadius: 2, backgroundColor: "#A78BFA" },
  replyPreviewName: { fontSize: 13, color: "#A78BFA", fontFamily: "Inter_600SemiBold" },
  replyPreviewText: { fontSize: 13, color: "rgba(255,255,255,0.7)", fontFamily: "Inter_400Regular" },

  composer: {
    flexDirection: "row", alignItems: "flex-end",
    paddingHorizontal: 8, paddingVertical: 8, paddingBottom: Platform.OS === "ios" ? 24 : 8,
    borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: "rgba(167,139,250,0.2)",
    backgroundColor: "#0A0A0A", gap: 8,
  },
  input: {
    flex: 1, maxHeight: 120, minHeight: 40,
    paddingHorizontal: 14, paddingVertical: 10,
    backgroundColor: "#1C1C1E", borderRadius: 20,
    fontSize: 16, color: "#fff", fontFamily: "Inter_400Regular",
  },
  sendBtn: {
    width: 40, height: 40, borderRadius: 20,
    backgroundColor: "#A78BFA", justifyContent: "center", alignItems: "center",
  },
});
