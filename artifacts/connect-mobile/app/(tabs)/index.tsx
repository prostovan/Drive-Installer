"use no memo";
import React, { useState, useCallback, useEffect, useRef, useMemo, useReducer } from "react";
import {
  View, Text, StyleSheet, TextInput, Pressable,
  useColorScheme, Platform, StatusBar, ActivityIndicator, RefreshControl, Alert, Modal,
  Animated, PanResponder, Dimensions,
} from "react-native";
import { BlurView } from "expo-blur";
import { FlashList } from "@shopify/flash-list";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons, Feather } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import Colors from "@/constants/colors";
import { ChatListItem } from "@/components/ChatListItem";
import { StoriesBar, AvatarMenuLongPressOpts } from "@/components/StoriesBar";
import { api, ApiChat, ApiMessage, ApiUser, ApiUserStories, getMediaUrl, getToken } from "@/lib/api";
import { getDisplayName, loadContactOverrides, subscribeContactOverrides } from "@/lib/contactOverrides";
import { useAuth } from "@/lib/auth";
import { getSocket } from "@/lib/socket";
import { useUnread } from "@/lib/unreadContext";
import { setBadgeCount } from "@/lib/notifications";
import { prefetchChatsData, invalidatePrefetchCache } from "@/lib/prefetch";
import { getCachedChatList, cacheChatList, loadPersistedChatList, loadPersistedMessages, getCachedMessages, setCachedMessages } from "@/lib/messageCache";
import { getCachedUser, setCachedUser, prefetchProfile } from "@/lib/userCache";
import { useInAppNotification } from "@/lib/inAppNotificationContext";
import { Avatar } from "@/components/Avatar";
import { Image } from "expo-image";
import { getAvatarColor } from "@/lib/utils";
import { ChatPreviewModal } from "@/components/ChatPreviewModal";

const ITEM_HEIGHT = 72;
const SEPARATOR_HEIGHT = 1;

export default function ChatsScreen() {
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? "light"];
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { user, token } = useAuth();
  const { setTotalUnread } = useUnread();
  const [, _bumpContacts] = useReducer((x: number) => x + 1, 0);
  useEffect(() => subscribeContactOverrides(_bumpContacts), []);
  const { currentChatId } = useInAppNotification();
  const currentChatIdRef = useRef<number | null>(null);
  const prevChatIdRef = useRef<number | null>(null);
  useEffect(() => {
    const prev = prevChatIdRef.current;
    prevChatIdRef.current = currentChatId;
    currentChatIdRef.current = currentChatId;
    // Когда пользователь вышел из чата — обновляем список чатов
    if (prev !== null && currentChatId === null) {
      loadChatsRef.current().catch(() => {});
    }
  }, [currentChatId]);
  const [search, setSearch] = useState("");
  const [globalResults, setGlobalResults] = useState<{ users: ApiUser[]; chats: ApiChat[] }>({ users: [], chats: [] });
  const [globalLoading, setGlobalLoading] = useState(false);
  const globalSearchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [chats, setChats] = useState<ApiChat[]>(() => getCachedChatList());
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const [typingChats, setTypingChats] = useState<Record<number, { name: string; typingType: string }>>({});
  const [showNewChatMenu, setShowNewChatMenu] = useState(false);
  const [storiesMenuOpen, setStoriesMenuOpen] = useState(false);
  const isDark = colorScheme === "dark";

  // ── Stories collapse — direction-based, like Telegram ────────────────────
  const STORIES_BAR_HEIGHT = 113; // circle 66 + text 15 + padding 16*2
  const [storiesGroups, setStoriesGroups] = useState<ApiUserStories[]>([]);

  // Separate animated value driven by springs, not raw scroll position
  const storiesHeightAnim = useRef(new Animated.Value(STORIES_BAR_HEIGHT)).current;
  const storiesCollapsed = useRef(false);
  const lastScrollY = useRef(0);

  // Derived animations from storiesHeightAnim
  const storiesBarHeight = storiesHeightAnim; // direct height
  // Кружки поднимаются вверх на ~55px — в сторону заголовка "Чаты"
  const storiesBarTranslateY = storiesHeightAnim.interpolate({
    inputRange: [0, STORIES_BAR_HEIGHT],
    outputRange: [-55, 0],
    extrapolate: "clamp",
  });
  // Истории исчезают быстро — кружки пропадают до того как их что-то закроет
  const storiesBarOpacity = storiesHeightAnim.interpolate({
    inputRange: [STORIES_BAR_HEIGHT * 0.52, STORIES_BAR_HEIGHT],
    outputRange: [0, 1],
    extrapolate: "clamp",
  });

  // Mini stories strip — fades IN when full bar is collapsed
  const miniStoriesOpacity = storiesHeightAnim.interpolate({
    inputRange: [0, STORIES_BAR_HEIGHT * 0.45],
    outputRange: [1, 0],
    extrapolate: "clamp",
  });
  const miniStoriesTranslateX = storiesHeightAnim.interpolate({
    inputRange: [0, STORIES_BAR_HEIGHT * 0.45],
    outputRange: [0, -8],
    extrapolate: "clamp",
  });

  // Анимации для аватарок внутри StoriesBar:
  // — аватарки уменьшаются от 1 до 0.44 (62px → ~28px визуально)
  const storyAvatarScale = storiesHeightAnim.interpolate({
    inputRange: [0, STORIES_BAR_HEIGHT],
    outputRange: [0.44, 1],
    extrapolate: "clamp",
  });
  // — подписи под аватарками быстро исчезают (за первые 30% анимации)
  const storyNameOpacity = storiesHeightAnim.interpolate({
    inputRange: [0, STORIES_BAR_HEIGHT * 0.3],
    outputRange: [0, 1],
    extrapolate: "clamp",
  });

  const handleChatListScroll = useCallback((event: any) => {
    const y = event.nativeEvent.contentOffset.y;
    lastScrollY.current = y;
    // Прямая привязка к позиции скролла — мгновенный отклик
    // Истории полностью сворачиваются за первые STORIES_BAR_HEIGHT пикселей скролла
    const newHeight = Math.max(0, STORIES_BAR_HEIGHT - Math.max(0, y));
    storiesHeightAnim.setValue(newHeight);
  }, [storiesHeightAnim]);

  // ─── Avatar long-press overlay ────────────────────────────────────────────
  const avatarMenuAnim = useRef(new Animated.Value(0)).current;
  const [avatarMenuVisible, setAvatarMenuVisible] = useState(false);
  const avatarMenuVisibleRef = useRef(false);
  const [avatarMenuPos, setAvatarMenuPos] = useState({ x: 0, y: 0 });
  const avatarMenuPosRef = useRef({ x: 0, y: 0 });
  const [avatarMenuHasStory, setAvatarMenuHasStory] = useState(false);
  const avatarMenuActionsRef = useRef<{ onPublish: () => void; onViewStory: () => void }>({
    onPublish: () => {}, onViewStory: () => {},
  });
  const AVATAR_ITEM_H = 65;
  const [avatarHovered, setAvatarHovered] = useState<null | "publish" | "view">(null);
  const avatarHoveredRef = useRef<null | "publish" | "view">(null);

  // Fresh-closure refs для drag-логики — заполняются ниже перед return()
  const avPanMoveRef = useRef((_y: number, _x: number) => {});
  const avPanReleaseRef = useRef(() => {});
  const avPanTerminateRef = useRef(() => {});

  const closeAvatarMenu = useCallback((then?: () => void) => {
    if (!avatarMenuVisibleRef.current) { then?.(); return; }
    avatarMenuVisibleRef.current = false;
    setStoriesMenuOpen(false);
    Animated.timing(avatarMenuAnim, { toValue: 0, duration: 130, useNativeDriver: true })
      .start(() => { setAvatarMenuVisible(false); then?.(); });
  }, [avatarMenuAnim]);

  // Вызывается RNGH-жестом из StoriesBar при активации long press
  const handleStoriesAvatarLongPress = useCallback((opts: AvatarMenuLongPressOpts) => {
    const pos = { x: opts.menuX, y: opts.menuY };
    setAvatarMenuPos(pos);
    avatarMenuPosRef.current = pos;
    setAvatarMenuHasStory(opts.hasStory);
    avatarMenuActionsRef.current = { onPublish: opts.onPublish, onViewStory: opts.onViewStory };
    avatarHoveredRef.current = null;
    setAvatarHovered(null);
    avatarMenuVisibleRef.current = true;
    setStoriesMenuOpen(true);
    setAvatarMenuVisible(true);
    avatarMenuAnim.setValue(0);
    Animated.spring(avatarMenuAnim, { toValue: 1, tension: 220, friction: 16, useNativeDriver: true }).start();
    // Начальная позиция пальца
    avPanMoveRef.current(opts.fingerY, opts.fingerX);
  }, [avatarMenuAnim]);

  // Вызывается RNGH-жестом при движении пальца (absX/absY = координаты экрана)
  const handleStoriesAvatarDragMove = useCallback((absX: number, absY: number) => {
    avPanMoveRef.current(absY, absX);
  }, []);

  // Вызывается при отпускании пальца
  const handleStoriesAvatarDragRelease = useCallback(() => {
    avPanReleaseRef.current();
  }, []);

  // Вызывается при отмене жеста (scroll перехватил, etc.)
  const handleStoriesAvatarDragCancel = useCallback(() => {
    avPanTerminateRef.current();
  }, []);
  // ──────────────────────────────────────────────────────────────────────────

  // iOS 26 glass menu for "Новый чат"
  const newChatBtnRef = useRef<View>(null);
  const [newChatMenuPos, setNewChatMenuPos] = useState({ x: 0, y: 0 });
  const newChatMenuPosRef = useRef({ x: 0, y: 0 });
  const newChatMenuAnim = useRef(new Animated.Value(0)).current;
  const NCMENU_ITEM_H = 65;
  const newChatHoveredRef = useRef<null | "chat" | "group" | "channel">(null);
  const [newChatHovered, setNewChatHovered] = useState<null | "chat" | "group" | "channel">(null);
  const ncPanMove = useRef((_y: number, _x: number) => {});
  const ncPanRelease = useRef(() => {});
  const ncPanTerminate = useRef(() => {});
  const newChatMenuPan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onStartShouldSetPanResponderCapture: () => true,
      onMoveShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponderCapture: () => true,
      onPanResponderGrant: (e) => ncPanMove.current(e.nativeEvent.pageY, e.nativeEvent.pageX),
      onPanResponderMove: (e) => ncPanMove.current(e.nativeEvent.pageY, e.nativeEvent.pageX),
      onPanResponderRelease: () => ncPanRelease.current(),
      onPanResponderTerminate: () => ncPanTerminate.current(),
    })
  ).current;

  const openNewChatMenu = () => {
    newChatBtnRef.current?.measureInWindow((x, y, w, h) => {
      const menuW = 252;
      const pos = { x: Math.max(8, x + w - menuW), y: y + h + 8 };
      setNewChatMenuPos(pos);
      newChatMenuPosRef.current = pos;
      setShowNewChatMenu(true);
      newChatMenuAnim.setValue(0);
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      Animated.spring(newChatMenuAnim, { toValue: 1, tension: 220, friction: 16, useNativeDriver: true }).start();
    });
  };

  const closeNewChatMenu = useCallback((then?: () => void) => {
    Animated.timing(newChatMenuAnim, { toValue: 0, duration: 130, useNativeDriver: true })
      .start(() => { setShowNewChatMenu(false); then?.(); });
  }, [newChatMenuAnim]);

  const typingTimeouts = useRef<Record<number, ReturnType<typeof setTimeout>>>({});
  const chatsRef = useRef<ApiChat[]>([]);
  useEffect(() => { chatsRef.current = chats; }, [chats]);
  const loadChatsRef = useRef<() => Promise<void>>(() => Promise.resolve());

  const loadChats = useCallback(async () => {
    try {
      const data = await api.get<ApiChat[]>("/chats");
      cacheChatList(data, user?.id);
      setChats(data);
      const total = data.reduce((sum, c) => sum + (c.unreadCount || 0), 0);
      setTotalUnread(total);
      setBadgeCount(total);
      // Preload messages for all chats into memory so chat screen has instant first paint
      loadPersistedMessages(data.map(c => c.id)).catch(() => {});
      prefetchChatsData(data, user?.id || 0).catch(() => {});
    } catch (e) {
      // error silently ignored
    }
  }, [setTotalUnread, user?.id]);
  loadChatsRef.current = loadChats;

  const [contextChat, setContextChat] = useState<ApiChat | null>(null);
  // iOS 26 glass menu for chat long-press (mirrors "Новый чат" menu)
  const [showCcMenu, setShowCcMenu] = useState(false);
  const [ccMenuPos, setCcMenuPos] = useState({ x: 0, y: 0 });
  const ccMenuPosRef = useRef({ x: 0, y: 0 });
  const ccMenuAnim = useRef(new Animated.Value(0)).current;
  const CCMENU_ITEM_H = 65;
  const CCMENU_W = 252;
  const ccHoveredRef = useRef<number | null>(null);
  const [ccHovered, setCcHovered] = useState<number | null>(null);
  const ccItemsCountRef = useRef(0);
  const ccPanMove = useRef((_y: number, _x: number) => {});
  const ccPanRelease = useRef(() => {});
  const ccPanTerminate = useRef(() => {});
  const ccActionsRef = useRef<Array<() => void>>([]);
  const ccMenuPan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onStartShouldSetPanResponderCapture: () => true,
      onMoveShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponderCapture: () => true,
      onPanResponderGrant: (e) => ccPanMove.current(e.nativeEvent.pageY, e.nativeEvent.pageX),
      onPanResponderMove: (e) => ccPanMove.current(e.nativeEvent.pageY, e.nativeEvent.pageX),
      onPanResponderRelease: () => ccPanRelease.current(),
      onPanResponderTerminate: () => ccPanTerminate.current(),
    })
  ).current;
  const closeCcMenu = useCallback((then?: () => void) => {
    // Reset hover/selection state immediately so a re-open starts clean
    ccHoveredRef.current = null;
    setCcHovered(null);
    Animated.timing(ccMenuAnim, { toValue: 0, duration: 130, useNativeDriver: true })
      .start(() => {
        setShowCcMenu(false);
        setContextChat(null);
        ccItemsCountRef.current = 0;
        ccActionsRef.current = [];
        then?.();
      });
  }, [ccMenuAnim]);
  const [previewChat, setPreviewChat] = useState<ApiChat | null>(null);
  const [showPreview, setShowPreview] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const userRef = useRef(user);
  useEffect(() => { userRef.current = user; }, [user]);

  useEffect(() => {
    if (!user?.id) return;
    const userId = user.id;
    let cancelled = false;
    const inMemory = getCachedChatList();
    if (inMemory.length === 0) {
      setChats([]);
      setLoading(true);
    }
    loadPersistedChatList(userId).then(async persisted => {
      if (cancelled) return;
      if (persisted.length > 0 && getCachedChatList().length === 0) {
        setChats(persisted);
        setLoading(false);
      }
      if (persisted.length > 0) {
        loadPersistedMessages(persisted.map(c => c.id)).catch(() => {});
      }
      loadChatsRef.current().finally(() => {
        if (!cancelled) setLoading(false);
      });
    });

    let socketRef: ReturnType<typeof getSocket> | null = null;

    const onNewMessage = (msg: ApiMessage) => {
      // Помечаем чат как устаревший — следующий цикл префетча обновит сообщения
      invalidatePrefetchCache(msg.chatId);
      const prev = chatsRef.current;
      const idx = prev.findIndex(c => c.id === msg.chatId);
      if (idx === -1) { loadChatsRef.current(); return; }
      const updated = [...prev];
      const chat = { ...updated[idx] };
      chat.lastMessage = msg as any;
      // Не увеличиваем счётчик если пользователь сейчас находится в этом чате
      const isInThisChat = currentChatIdRef.current === msg.chatId;
      if (msg.senderId !== userRef.current?.id && !isInThisChat) {
        chat.unreadCount = (chat.unreadCount || 0) + 1;
      }
      updated.splice(idx, 1);
      updated.unshift(chat);
      setChats(updated);
      if (msg.senderId !== userRef.current?.id && !isInThisChat) {
        const newTotal = updated.reduce((s, c) => s + (c.unreadCount || 0), 0);
        setTotalUnread(newTotal);
        setBadgeCount(newTotal);
      }
    };

    const onMessagesRead = (data: { chatId: number; readerId: number }) => {
      if (data.readerId === userRef.current?.id) {
        const updated = chatsRef.current.map(c => c.id === data.chatId ? { ...c, unreadCount: 0 } : c);
        const newTotal = updated.reduce((s, c) => s + (c.unreadCount || 0), 0);
        setChats(updated);
        setTotalUnread(newTotal);
        setBadgeCount(newTotal);
      }
    };

    const onTyping = (data: { chatId: number; userId: number; isTyping: boolean; typingType: string }) => {
      if (data.isTyping) {
        const chat = chatsRef.current.find(c => c.id === data.chatId);
        const member = chat?.members?.find(m => m.userId === data.userId);
        const name = member?.user.firstName || "Собеседник";
        const typingType = data.typingType || "message";
        setTypingChats(prev => ({ ...prev, [data.chatId]: { name, typingType } }));
        if (typingTimeouts.current[data.chatId]) clearTimeout(typingTimeouts.current[data.chatId]);
        typingTimeouts.current[data.chatId] = setTimeout(() => {
          setTypingChats(prev => { const next = { ...prev }; delete next[data.chatId]; return next; });
        }, 5000);
      } else {
        if (typingTimeouts.current[data.chatId]) clearTimeout(typingTimeouts.current[data.chatId]);
        setTypingChats(prev => { const next = { ...prev }; delete next[data.chatId]; return next; });
      }
    };

    const onReconnect = () => {
      loadChatsRef.current();
    };

    const onUserStatus = (data: { userId: number; isOnline: boolean; lastSeen: string | null }) => {
      const prev = chatsRef.current;
      let touched = false;
      const next = prev.map(c => {
        if (!c.members) return c;
        let memberHit = false;
        const newMembers = c.members.map(m => {
          if (m.userId !== data.userId) return m;
          if (m.user?.isOnline === data.isOnline && (m.user as any)?.lastSeen === data.lastSeen) return m;
          memberHit = true;
          return { ...m, user: { ...m.user, isOnline: data.isOnline, lastSeen: data.lastSeen ?? undefined } } as any;
        });
        if (!memberHit) return c;
        touched = true;
        return { ...c, members: newMembers };
      });
      if (touched) setChats(next);
    };

    const connectSocket = async () => {
      const token = await getToken();
      if (!token) return;
      const sock = getSocket(token);
      socketRef = sock;
      sock.on("new_message", onNewMessage);
      sock.on("messages_read", onMessagesRead);
      sock.on("user_typing", onTyping);
      sock.on("user_status", onUserStatus);
      sock.on("connect", onReconnect);
    };

    connectSocket();

    // Фоновый цикл: каждые 30 секунд обновляем сообщения всех чатов
    const bgSyncInterval = setInterval(() => {
      const currentChats = chatsRef.current;
      if (currentChats.length > 0 && userRef.current?.id) {
        prefetchChatsData(currentChats, userRef.current.id).catch(() => {});
      }
    }, 30_000);

    return () => {
      cancelled = true;
      clearInterval(bgSyncInterval);
      if (socketRef) {
        socketRef.off("new_message", onNewMessage);
        socketRef.off("messages_read", onMessagesRead);
        socketRef.off("user_typing", onTyping);
        socketRef.off("connect", onReconnect);
      }
    };
  }, [user?.id]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await loadChats();
    setRefreshing(false);
  }, [loadChats]);

  const getChatName = (c: ApiChat) => {
    if (c.type === "saved") return "Избранное";
    if (c.name) return c.name;
    const other = c.members?.find(m => m.userId !== user?.id);
    if (!other) return "Чат";
    return getDisplayName(other.user) || "Чат";
  };

  const isBotChat = (c: ApiChat) => {
    if (c.type !== "direct") return false;
    const other = c.members?.find(m => m.userId !== user?.id);
    return other?.user?.isBot === true;
  };

  const archivedChats = useMemo(() => chats.filter(c => c.isArchived), [chats]);

  const filtered = useMemo(() => {
    if (search.trim()) {
      const q = search.toLowerCase();
      return chats.filter(c => !c.isArchived && getChatName(c).toLowerCase().includes(q));
    }
    return showArchived ? archivedChats : chats.filter(c => !c.isArchived);
  }, [chats, search, showArchived, archivedChats, user]);

  const pinnedChats = useMemo(() => showArchived ? [] : filtered.filter(c => c.isPinned && c.type !== "saved"), [filtered, showArchived]);
  const regularChats = useMemo(() => {
    const list = showArchived ? filtered : filtered.filter(c => !c.isPinned && c.type !== "saved");
    return list;
  }, [filtered, showArchived]);
  const savedChat = useMemo(() => chats.find(c => c.type === "saved"), [chats]);

  const flatData = useMemo(() => {
    const pinned = pinnedChats;
    const regular = regularChats;
    if (!search.trim() && !showArchived && savedChat) {
      return [...pinned, savedChat, ...regular];
    }
    return [...pinned, ...regular];
  }, [pinnedChats, regularChats, savedChat, search, showArchived]);

  const openChat = useCallback((chat: ApiChat) => {
    // Haptic is already fired in ChatListItem's onPressIn — skip it here to avoid double feedback
    // Preload messages in the background — by the time animation finishes, data is ready
    if (getCachedMessages(chat.id).length === 0) {
      api.get<any[]>(`/chats/${chat.id}/messages`).then(msgs => {
        setCachedMessages(chat.id, msgs);
      }).catch(() => {});
    }

    // Telegram-style profile prefetch: fire BEFORE navigation so by the time
    // the user enters the chat (~280ms slide-in) and taps the header, profile
    // data, avatars, photos and avatar video are already in cache.
    if (chat.type === "direct") {
      const other = chat.members?.find((m: any) => m.userId !== user?.id)?.user;
      if (other) {
        // The chat list /chats endpoint already returns the FULL formatted user
        // (bio, avatarVideoUrl, profileColor, etc.). Drop it straight into the
        // user cache so the profile screen mounts with everything from the
        // first frame — no /users/{id} round-trip needed at all.
        setCachedUser(other);
        // Avatars list + image/video prefetch in the background.
        prefetchProfile(other.id).catch(() => {});
      }
    }

    router.push({
      pathname: "/chat/[id]",
      params: { id: String(chat.id), name: getChatName(chat) }
    });
  }, [router, user]);

  const openUserChatGlobal = useCallback(async (targetUser: ApiUser) => {
    Haptics.selectionAsync();
    try {
      const chat = await api.post<{ id: number }>("/chats", { type: "direct", userId: targetUser.id });
      setSearch("");
      setGlobalResults({ users: [], chats: [] });
      // Pre-cache the user we already have from search results, then warm up
      // their full profile (avatars + video) before navigation.
      setCachedUser(targetUser as any);
      prefetchProfile(targetUser.id).catch(() => {});
      router.push({ pathname: "/chat/[id]", params: { id: String(chat.id), name: `${targetUser.firstName} ${targetUser.lastName || ""}`.trim() } });
    } catch {}
  }, [router]);

  const openGroupOrChannelGlobal = useCallback(async (chat: ApiChat) => {
    Haptics.selectionAsync();
    if (chat.type !== "channel" && !chat.isMember) {
      try { await api.post(`/chats/${chat.id}/join`, {}); } catch {}
    }
    setSearch("");
    setGlobalResults({ users: [], chats: [] });
    router.push({ pathname: "/chat/[id]", params: { id: String(chat.id), name: chat.name || "", chatType: chat.type, isMember: chat.isMember ? "1" : "0" } });
  }, [router]);

  const handleSearchChange = useCallback((text: string) => {
    setSearch(text);
    if (globalSearchTimer.current) clearTimeout(globalSearchTimer.current);
    if (!text.trim()) {
      setGlobalResults({ users: [], chats: [] });
      setGlobalLoading(false);
      return;
    }
    setGlobalLoading(true);
    globalSearchTimer.current = setTimeout(async () => {
      try {
        const q = encodeURIComponent(text.trim());
        const [users, chats] = await Promise.all([
          api.get<ApiUser[]>(`/users/search?q=${q}`),
          api.get<ApiChat[]>(`/chats/search?q=${q}`),
        ]);
        setGlobalResults({ users: users.filter(u => u.id !== user?.id), chats });
      } catch {
        setGlobalResults({ users: [], chats: [] });
      } finally {
        setGlobalLoading(false);
      }
    }, 350);
  }, [user]);

  const handleLongPress = useCallback((chat: ApiChat, pageX: number, pageY: number) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    // Position glass menu near the finger, clamped to screen bounds
    const SW = Dimensions.get("window").width;
    const SH = Dimensions.get("window").height;
    // Estimate menu height: build items count from chat type, fall back to max 4
    const estItems = (() => {
      const isBot = chat.type === "direct" && chat.members?.find(m => m.userId !== user?.id)?.user?.isBot === true;
      let n = 1; // archive (always)
      if (!chat.isArchived) n += 1; // pin/unpin
      if (!isBot) n += 1; // mute/unmute
      if (!isBot) n += 1; // delete
      return n;
    })();
    const estH = estItems * CCMENU_ITEM_H + 4;
    const x = Math.max(8, Math.min(SW - CCMENU_W - 8, pageX - CCMENU_W / 2));
    const y = Math.max(60, Math.min(SH - estH - 24, pageY + 8));
    const pos = { x, y };
    setCcMenuPos(pos);
    ccMenuPosRef.current = pos;
    setContextChat(chat);
    setShowCcMenu(true);
    ccMenuAnim.setValue(0);
    Animated.spring(ccMenuAnim, { toValue: 1, tension: 220, friction: 16, useNativeDriver: true }).start();
  }, [user?.id, ccMenuAnim]);

  const handleAvatarLongPress = useCallback((chat: ApiChat) => {
    setPreviewChat(chat);
    setShowPreview(true);
  }, []);

  const handleClosePreview = useCallback(() => {
    setShowPreview(false);
  }, []);

  const handlePinChat = useCallback(async (chat: ApiChat) => {
    setContextChat(null);
    try {
      await api.post(`/chats/${chat.id}/pin`, {});
      setChats(prev => prev.map(c => c.id === chat.id ? { ...c, isPinned: !c.isPinned } : c));
    } catch { Alert.alert("Ошибка", "Не удалось закрепить чат"); }
  }, []);

  const handleArchiveChat = useCallback(async (chat: ApiChat) => {
    setContextChat(null);
    try {
      await api.post(`/chats/${chat.id}/archive`, {});
      setChats(prev => prev.map(c => c.id === chat.id ? { ...c, isArchived: !c.isArchived } : c));
    } catch { Alert.alert("Ошибка", "Не удалось архивировать чат"); }
  }, []);

  const handleMuteChat = useCallback(async (chat: ApiChat) => {
    setContextChat(null);
    try {
      await api.post(`/chats/${chat.id}/mute`, {});
      setChats(prev => prev.map(c => c.id === chat.id ? { ...c, isMuted: !(c as any).isMuted } : c));
    } catch { Alert.alert("Ошибка", "Не удалось изменить уведомления"); }
  }, []);

  const handleDeleteChat = useCallback(async (chat: ApiChat) => {
    setContextChat(null);
    Alert.alert("Удалить чат", "Удалить историю сообщений?", [
      { text: "Отмена", style: "cancel" },
      {
        text: "Удалить", style: "destructive", onPress: async () => {
          try {
            await api.delete(`/chats/${chat.id}`);
            setChats(prev => prev.filter(c => c.id !== chat.id));
          } catch { Alert.alert("Ошибка", "Не удалось удалить чат"); }
        }
      }
    ]);
  }, []);

  const isWeb = Platform.OS === "web";

  // Stable renderItem — prevents ChatListItem from re-rendering due to new function refs.
  // openChat and handleLongPress are already stable useCallbacks.
  const renderChatItem = useCallback(({ item, index }: { item: ApiChat; index: number }) => {
    const isPinnedSection = index < pinnedChats.length;
    const isLastPinned = isPinnedSection && index === pinnedChats.length - 1;
    return (
      <>
        {isLastPinned && regularChats.length > 0 && (
          <View style={[styles.sectionHeader, { backgroundColor: colors.background }]}>
            <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>ВСЕ ЧАТЫ</Text>
          </View>
        )}
        <ChatListItem
          chat={item as any}
          currentUserId={user?.id || 0}
          onPress={openChat}
          onLongPress={handleLongPress}
          onAvatarLongPress={handleAvatarLongPress}
          typingInfo={typingChats[item.id] || null}
        />
      </>
    );
  }, [pinnedChats.length, regularChats.length, user?.id, typingChats, openChat, handleLongPress, handleAvatarLongPress, colors]);

  // Stable separator — recreated only when theme changes.
  const ChatSeparator = useCallback(
    () => <View style={[styles.separator, { backgroundColor: colors.separator, marginLeft: 80 }]} />,
    [colors.separator],
  );

  // ─── Fresh-closure drag handlers for avatar context menu ─────────────────
  avPanMoveRef.current = (pageY: number, pageX: number) => {
    const relY = pageY - avatarMenuPosRef.current.y;
    const relX = pageX - avatarMenuPosRef.current.x;
    const inX = relX >= -16 && relX <= 268;
    let next: null | "publish" | "view" = null;
    if (inX) {
      if (relY >= 0 && relY < AVATAR_ITEM_H) next = "publish";
      else if (avatarMenuHasStory && relY >= AVATAR_ITEM_H + 1 && relY < AVATAR_ITEM_H * 2 + 2) next = "view";
    }
    if (avatarHoveredRef.current !== next) {
      avatarHoveredRef.current = next;
      setAvatarHovered(next);
      if (next) Haptics.selectionAsync();
    }
  };
  avPanReleaseRef.current = () => {
    const item = avatarHoveredRef.current;
    avatarHoveredRef.current = null;
    setAvatarHovered(null);
    if (item === "publish") closeAvatarMenu(() => avatarMenuActionsRef.current.onPublish());
    else if (item === "view") closeAvatarMenu(() => avatarMenuActionsRef.current.onViewStory());
    else closeAvatarMenu();
  };
  avPanTerminateRef.current = () => {
    avatarHoveredRef.current = null;
    setAvatarHovered(null);
    closeAvatarMenu();
  };
  // ─────────────────────────────────────────────────────────────────────────

  // ─── Fresh-closure drag handlers for new-chat menu (updated every render) ───
  ncPanMove.current = (pageY: number, pageX: number) => {
    const relY = pageY - newChatMenuPosRef.current.y;
    const relX = pageX - newChatMenuPosRef.current.x;
    const inX = relX >= -16 && relX <= 252 + 16;
    let next: null | "chat" | "group" | "channel" = null;
    if (inX) {
      if (relY >= 0 && relY < NCMENU_ITEM_H) next = "chat";
      else if (relY >= NCMENU_ITEM_H + 1 && relY < NCMENU_ITEM_H * 2 + 1) next = "group";
      else if (relY >= NCMENU_ITEM_H * 2 + 2 && relY < NCMENU_ITEM_H * 3 + 2) next = "channel";
    }
    if (newChatHoveredRef.current !== next) {
      newChatHoveredRef.current = next;
      setNewChatHovered(next);
      if (next) Haptics.selectionAsync();
    }
  };
  ncPanRelease.current = () => {
    const item = newChatHoveredRef.current;
    newChatHoveredRef.current = null;
    setNewChatHovered(null);
    if (item === "chat") closeNewChatMenu(() => router.push("/(tabs)/contacts"));
    else if (item === "group") closeNewChatMenu(() => router.push("/create-group" as any));
    else if (item === "channel") closeNewChatMenu(() => router.push("/create-channel" as any));
    else closeNewChatMenu();
  };
  ncPanTerminate.current = () => {
    newChatHoveredRef.current = null;
    setNewChatHovered(null);
    closeNewChatMenu();
  };
  // ─────────────────────────────────────────────────────────────────────────────

  // ─── Fresh-closure drag handlers for chat-context menu ─────────────────────
  ccPanMove.current = (pageY: number, pageX: number) => {
    const relY = pageY - ccMenuPosRef.current.y;
    const relX = pageX - ccMenuPosRef.current.x;
    const inX = relX >= -16 && relX <= CCMENU_W + 16;
    const count = ccItemsCountRef.current;
    let next: number | null = null;
    if (inX && count > 0) {
      const idx = Math.floor(relY / CCMENU_ITEM_H);
      if (idx >= 0 && idx < count) next = idx;
    }
    if (ccHoveredRef.current !== next) {
      ccHoveredRef.current = next;
      setCcHovered(next);
      if (next !== null) Haptics.selectionAsync();
    }
  };
  ccPanRelease.current = () => {
    const idx = ccHoveredRef.current;
    ccHoveredRef.current = null;
    setCcHovered(null);
    const action = idx !== null ? ccActionsRef.current[idx] : null;
    if (action) closeCcMenu(() => action());
    else closeCcMenu();
  };
  ccPanTerminate.current = () => {
    ccHoveredRef.current = null;
    setCcHovered(null);
    closeCcMenu();
  };
  // ─────────────────────────────────────────────────────────────────────────────

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <StatusBar barStyle={colorScheme === "dark" ? "light-content" : "dark-content"} />

      {/* Header — column: title row + animated stories inside */}
      <View style={[styles.header, { paddingTop: isWeb ? 67 : insets.top + 8, backgroundColor: colors.surface, borderBottomWidth: 0, overflow: "visible", zIndex: 2 }]}>
        {/* Title + action button row */}
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingBottom: 8 }}>
          {/* Left side: title + mini stories strip */}
          <View style={{ flexDirection: "row", alignItems: "center", flex: 1, minWidth: 0 }}>
            {showArchived ? (
              <Pressable style={{ flexDirection: "row", alignItems: "center", gap: 4 }} onPress={() => setShowArchived(false)}>
                <Ionicons name="chevron-back" size={22} color={colors.primary} />
                <Text style={[styles.title, { color: colors.text, fontSize: 20 }]}>Архив</Text>
              </Pressable>
            ) : (
              <Text style={[styles.title, { color: colors.text }]}>Чаты</Text>
            )}

            {/* Mini stories strip — slides in from right when stories bar is collapsed */}
            {!search && !showArchived && storiesGroups.length > 0 && (
              <Animated.View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 5,
                  paddingLeft: 10,
                  opacity: miniStoriesOpacity,
                  transform: [{ translateX: miniStoriesTranslateX }],
                  overflow: "visible",
                }}
                pointerEvents="none"
              >
                {storiesGroups.slice(0, 7).map((g) => {
                  const avatarColor = getAvatarColor(g.userId);
                  const initials = (g.user?.firstName?.[0] || "?").toUpperCase();
                  const hasUnread = g.stories?.some((s: any) => !s.viewed);
                  return (
                    <View
                      key={g.userId}
                      style={{
                        width: 30,
                        height: 30,
                        borderRadius: 15,
                        borderWidth: 2,
                        borderColor: hasUnread ? "#8B5CF6" : colors.separator,
                        overflow: "hidden",
                        backgroundColor: avatarColor,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      {g.user?.avatarUrl ? (
                        <Image
                          source={{ uri: g.user.avatarUrl }}
                          style={{ width: 26, height: 26 }}
                          contentFit="cover"
                          cachePolicy="memory-disk"
                        />
                      ) : (
                        <Text style={{ color: "#fff", fontSize: 11, fontFamily: "Inter_600SemiBold" }}>
                          {initials}
                        </Text>
                      )}
                    </View>
                  );
                })}
              </Animated.View>
            )}
          </View>

          <View style={styles.headerActions}>
            {!showArchived && (
              <View ref={newChatBtnRef}>
                <Pressable
                  style={[styles.iconBtn, { backgroundColor: colors.inputBg }]}
                  onPress={openNewChatMenu}
                >
                  <Ionicons name="create-outline" size={20} color={colors.primary} />
                </Pressable>
              </View>
            )}
          </View>
        </View>

        {/* Stories — lives inside header, collapses on scroll */}
        {!search && !showArchived && (
          <Animated.View style={{
            height: storiesBarHeight,
            opacity: storiesBarOpacity,
            transform: [{ translateY: storiesBarTranslateY }],
            zIndex: 10,
            elevation: 10,
          }}>
            <StoriesBar
              isMenuOpen={storiesMenuOpen}
              onAvatarLongPress={handleStoriesAvatarLongPress}
              onAvatarDragMove={handleStoriesAvatarDragMove}
              onAvatarDragRelease={handleStoriesAvatarDragRelease}
              onAvatarDragCancel={handleStoriesAvatarDragCancel}
              onGroupsLoaded={setStoriesGroups}
              avatarScaleAnim={storyAvatarScale}
              nameOpacityAnim={storyNameOpacity}
            />
          </Animated.View>
        )}
      </View>

      <FlashList
        data={flatData}
        keyExtractor={(item) => String(item.id)}
        scrollEnabled={!storiesMenuOpen}
        contentInsetAdjustmentBehavior="automatic"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
        ItemSeparatorComponent={ChatSeparator}
        onScroll={handleChatListScroll}
        scrollEventThrottle={16}
        ListHeaderComponent={
          <View>
            {/* Строка поиска — прокручивается вместе со списком */}
            <View style={[styles.searchContainer, { backgroundColor: colors.surface, borderBottomWidth: 0 }]}>
              <View style={[styles.searchBar, { backgroundColor: colors.inputBg }]}>
                <Feather name="search" size={16} color={colors.placeholder} />
                <TextInput
                  style={[styles.searchInput, { color: colors.text, fontFamily: "Inter_400Regular" }]}
                  placeholder="Чаты, люди, каналы..."
                  placeholderTextColor={colors.placeholder}
                  value={search}
                  onChangeText={handleSearchChange}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
                {globalLoading && <ActivityIndicator size="small" color={colors.primary} style={{ marginRight: 2 }} />}
                {search.length > 0 && !globalLoading && (
                  <Pressable onPress={() => handleSearchChange("")}>
                    <Ionicons name="close-circle" size={16} color={colors.placeholder} />
                  </Pressable>
                )}
              </View>
            </View>
            {pinnedChats.length > 0 && (
              <View style={[styles.sectionHeader, { backgroundColor: colors.background }]}>
                <Ionicons name="pin" size={12} color={colors.textSecondary} />
                <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>ЗАКРЕПЛЁННЫЕ</Text>
              </View>
            )}
          </View>
        }
        renderItem={renderChatItem}
        ListEmptyComponent={
          showArchived ? (
            <View style={styles.empty}>
              <Ionicons name="archive-outline" size={60} color={colors.textSecondary} />
              <Text style={[styles.emptyTitle, { color: colors.text }]}>Архив пуст</Text>
            </View>
          ) : (
            <View style={styles.empty}>
              <Ionicons name="chatbubbles-outline" size={60} color={colors.textSecondary} />
              <Text style={[styles.emptyTitle, { color: colors.text }]}>Нет чатов</Text>
              <Text style={[styles.emptyText, { color: colors.textSecondary }]}>
                Найдите людей во вкладке Поиск
              </Text>
            </View>
          )
        }
        ListFooterComponent={
          search.trim() ? (
            <View>
              {(globalResults.users.length > 0 || globalResults.chats.length > 0) && (
                <View style={[styles.globalSectionHeader, { backgroundColor: colors.background }]}>
                  <Text style={[styles.globalSectionTitle, { color: colors.textSecondary }]}>ГЛОБАЛЬНЫЙ ПОИСК</Text>
                </View>
              )}
              {globalResults.users.map(u => (
                <Pressable
                  key={`guser-${u.id}`}
                  style={({ pressed }) => [styles.globalRow, { backgroundColor: pressed ? colors.inputBg : colors.surface }]}
                  onPress={() => openUserChatGlobal(u)}
                >
                  <Avatar user={u} size={46} showOnline={u.isOnline} />
                  <View style={styles.globalContent}>
                    <Text style={[styles.globalName, { color: colors.text }]}>{u.firstName} {u.lastName || ""}</Text>
                    {u.username ? (
                      <Text style={[styles.globalSub, { color: colors.primary }]}>@{u.username}</Text>
                    ) : u.bio ? (
                      <Text style={[styles.globalSub, { color: colors.textSecondary }]} numberOfLines={1}>{u.bio}</Text>
                    ) : null}
                  </View>
                  <View style={[styles.globalAction, { backgroundColor: colors.inputBg }]}>
                    <Ionicons name="chatbubble-outline" size={18} color={colors.primary} />
                  </View>
                </Pressable>
              ))}
              {globalResults.chats.map(c => {
                const avatarUrl = c.avatarUrl ? getMediaUrl(c.avatarUrl) : null;
                const avatarColor = getAvatarColor(c.id);
                const memberCount = c.subscriberCount ?? c.members?.length ?? 0;
                return (
                  <Pressable
                    key={`gchat-${c.id}`}
                    style={({ pressed }) => [styles.globalRow, { backgroundColor: pressed ? colors.inputBg : colors.surface }]}
                    onPress={() => openGroupOrChannelGlobal(c)}
                  >
                    <View style={[styles.globalAvatar, { backgroundColor: avatarColor, borderRadius: 23, alignItems: "center", justifyContent: "center", overflow: "hidden" }]}>
                      <Ionicons name={c.type === "channel" ? "megaphone-outline" : "people-outline"} size={22} color="#fff" />
                      {avatarUrl && (
                        <Image source={{ uri: avatarUrl }} style={{ position: "absolute", top: 0, left: 0, width: 46, height: 46 }} contentFit="cover" cachePolicy="memory-disk" />
                      )}
                    </View>
                    <View style={styles.globalContent}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                        <Text style={[styles.globalName, { color: colors.text }]} numberOfLines={1}>{c.name}</Text>
                        {c.isVerified && <Ionicons name="checkmark-circle" size={15} color="#2AABEE" />}
                        {c.type === "channel" && !c.isVerified && (
                          <View style={[styles.globalBadge, { backgroundColor: colors.primary + "22" }]}>
                            <Text style={[styles.globalBadgeText, { color: colors.primary }]}>Канал</Text>
                          </View>
                        )}
                      </View>
                      {c.username
                        ? <Text style={[styles.globalSub, { color: colors.primary }]}>@{c.username}</Text>
                        : memberCount > 0
                          ? <Text style={[styles.globalSub, { color: colors.textSecondary }]}>{memberCount} {c.type === "channel" ? "подписчиков" : "участников"}</Text>
                          : null}
                    </View>
                    <View style={[styles.globalAction, { backgroundColor: c.isMember ? colors.inputBg : colors.primary }]}>
                      {c.isMember
                        ? <Ionicons name="arrow-forward" size={18} color={colors.primary} />
                        : <Text style={{ color: "#fff", fontSize: 12, fontFamily: "Inter_600SemiBold" }}>Войти</Text>}
                    </View>
                  </Pressable>
                );
              })}
            </View>
          ) : !showArchived && archivedChats.length > 0 ? (
            <Pressable
              style={({ pressed }) => [styles.archivedRow, { backgroundColor: pressed ? colors.inputBg : colors.surface, borderTopColor: colors.separator }]}
              onPress={() => setShowArchived(true)}
            >
              <View style={[styles.archivedIcon, { backgroundColor: colors.inputBg }]}>
                <Ionicons name="archive" size={20} color={colors.textSecondary} />
              </View>
              <Text style={[styles.archivedLabel, { color: colors.text }]}>
                Архивированные
              </Text>
              <View style={[styles.archivedBadge, { backgroundColor: colors.primary }]}>
                <Text style={styles.archivedBadgeText}>{archivedChats.length}</Text>
              </View>
              <Ionicons name="chevron-forward" size={16} color={colors.textSecondary} />
            </Pressable>
          ) : null
        }
        style={{ backgroundColor: colors.surface }}
        contentContainerStyle={{ paddingBottom: isWeb ? 34 : 0 }}
      />

      {/* ── iOS 26 Liquid Glass context menu ── */}
      <Modal
        visible={showNewChatMenu}
        transparent
        animationType="none"
        statusBarTranslucent
        onRequestClose={() => closeNewChatMenu()}
      >
        {/* Full-screen blur backdrop */}
        <Animated.View
          style={[StyleSheet.absoluteFill, { opacity: newChatMenuAnim }]}
          pointerEvents="none"
        >
          <BlurView intensity={22} tint={isDark ? "dark" : "light"} style={StyleSheet.absoluteFill} />
          <View style={[StyleSheet.absoluteFill, { backgroundColor: isDark ? "rgba(0,0,0,0.42)" : "rgba(0,0,0,0.18)" }]} />
        </Animated.View>

        {/* Tap-outside-to-dismiss layer + PanResponder for drag-to-select */}
        <View style={StyleSheet.absoluteFill} {...newChatMenuPan.panHandlers}>
          {/* Dismiss tap outside menu */}
          <Pressable style={StyleSheet.absoluteFill} onPress={() => closeNewChatMenu()} />

          {/* Glass menu panel */}
          <Animated.View
            style={{
              position: "absolute",
              left: newChatMenuPos.x,
              top: newChatMenuPos.y,
              width: 252,
              borderRadius: 22,
              overflow: "hidden",
              opacity: newChatMenuAnim,
              transform: [
                { scale: newChatMenuAnim.interpolate({ inputRange: [0, 1], outputRange: [0.78, 1] }) },
                { translateY: newChatMenuAnim.interpolate({ inputRange: [0, 1], outputRange: [-10, 0] }) },
              ],
              shadowColor: "#000",
              shadowOffset: { width: 0, height: 10 },
              shadowOpacity: isDark ? 0.55 : 0.18,
              shadowRadius: 28,
              elevation: 20,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: colors.separator,
            }}
          >
            <BlurView intensity={100} tint={isDark ? "dark" : "light"} style={{ width: "100%" }}>
              {/* Glass tint overlay */}
              <View
                style={[StyleSheet.absoluteFill, {
                  backgroundColor: isDark ? "rgba(30,30,32,0.35)" : "rgba(255,255,255,0.35)",
                  borderRadius: 22,
                }]}
                pointerEvents="none"
              />

              {/* Item: Новый чат */}
              {(["chat", "group", "channel"] as const).map((key, idx) => {
                const items = {
                  chat:    { icon: "chatbubble-outline" as const, label: "Новый чат" },
                  group:   { icon: "people-outline" as const,     label: "Создать группу" },
                  channel: { icon: "megaphone-outline" as const,  label: "Создать канал" },
                };
                const it = items[key];
                const hovered = newChatHovered === key;
                return (
                  <View key={key}>
                    {idx > 0 && (
                      <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.separator, marginHorizontal: 16 }} />
                    )}
                    <View
                      style={{
                        flexDirection: "row", alignItems: "center",
                        paddingHorizontal: 16, paddingVertical: 15, gap: 14,
                        backgroundColor: hovered
                          ? (isDark ? "rgba(255,255,255,0.14)" : "rgba(0,0,0,0.07)")
                          : "transparent",
                        minHeight: 65,
                      }}
                    >
                      <View style={{
                        width: 34, height: 34, borderRadius: 9,
                        backgroundColor: colors.primary,
                        alignItems: "center", justifyContent: "center",
                        transform: [{ scale: hovered ? 1.08 : 1 }],
                      }}>
                        <Ionicons name={it.icon} size={18} color="#fff" />
                      </View>
                      <Text style={{
                        color: colors.text, fontSize: 15, flex: 1,
                        fontFamily: hovered ? "Inter_700Bold" : "Inter_500Medium",
                      }}>
                        {it.label}
                      </Text>
                    </View>
                  </View>
                );
              })}
            </BlurView>
          </Animated.View>
        </View>
      </Modal>

      {/* ── iOS 26 Liquid Glass context menu for chat long-press ── */}
      <Modal
        visible={showCcMenu}
        transparent
        animationType="none"
        statusBarTranslucent
        onRequestClose={() => closeCcMenu()}
      >
        {(() => {
          // Build action list (must mirror estimate in handleLongPress)
          type CcItem = { icon: any; label: string; action: () => void; danger?: boolean };
          const items: CcItem[] = [];
          if (contextChat) {
            const isBot = isBotChat(contextChat);
            if (!contextChat.isArchived) {
              items.push({
                icon: contextChat.isPinned ? "pin-outline" : "pin",
                label: contextChat.isPinned ? "Открепить" : "Закрепить",
                action: () => handlePinChat(contextChat),
              });
            }
            if (!isBot) {
              items.push({
                icon: (contextChat as any).isMuted ? "notifications" : "notifications-off",
                label: (contextChat as any).isMuted ? "Включить звук" : "Без звука",
                action: () => handleMuteChat(contextChat),
              });
            }
            items.push({
              icon: contextChat.isArchived ? "arrow-up-circle" : "archive",
              label: contextChat.isArchived ? "Разархивировать" : "Архивировать",
              action: () => handleArchiveChat(contextChat),
            });
            if (!isBot) {
              items.push({
                icon: "trash",
                label: "Удалить чат",
                action: () => handleDeleteChat(contextChat),
                danger: true,
              });
            }
          }
          ccItemsCountRef.current = items.length;
          ccActionsRef.current = items.map(it => it.action);
          return (
            <>
              {/* Full-screen blur backdrop */}
              <Animated.View
                style={[StyleSheet.absoluteFill, { opacity: ccMenuAnim }]}
                pointerEvents="none"
              >
                <BlurView intensity={22} tint={isDark ? "dark" : "light"} style={StyleSheet.absoluteFill} />
                <View style={[StyleSheet.absoluteFill, { backgroundColor: isDark ? "rgba(0,0,0,0.42)" : "rgba(0,0,0,0.18)" }]} />
              </Animated.View>

              {/* Tap-outside-to-dismiss + drag-to-select pan layer */}
              <View style={StyleSheet.absoluteFill} {...ccMenuPan.panHandlers}>
                <Pressable style={StyleSheet.absoluteFill} onPress={() => closeCcMenu()} />

                {/* Glass menu panel */}
                <Animated.View
                  style={{
                    position: "absolute",
                    left: ccMenuPos.x,
                    top: ccMenuPos.y,
                    width: CCMENU_W,
                    borderRadius: 22,
                    overflow: "hidden",
                    opacity: ccMenuAnim,
                    transform: [
                      { scale: ccMenuAnim.interpolate({ inputRange: [0, 1], outputRange: [0.78, 1] }) },
                      { translateY: ccMenuAnim.interpolate({ inputRange: [0, 1], outputRange: [-10, 0] }) },
                    ],
                    shadowColor: "#000",
                    shadowOffset: { width: 0, height: 10 },
                    shadowOpacity: isDark ? 0.55 : 0.18,
                    shadowRadius: 28,
                    elevation: 20,
                    borderWidth: StyleSheet.hairlineWidth,
                    borderColor: colors.separator,
                  }}
                >
                  <BlurView intensity={100} tint={isDark ? "dark" : "light"} style={{ width: "100%" }}>
                    <View
                      style={[StyleSheet.absoluteFill, {
                        backgroundColor: isDark ? "rgba(30,30,32,0.35)" : "rgba(255,255,255,0.35)",
                        borderRadius: 22,
                      }]}
                      pointerEvents="none"
                    />
                    {items.map((it, idx) => {
                      const hovered = ccHovered === idx;
                      const labelColor = it.danger ? "#FF453A" : colors.text;
                      const iconBg = it.danger ? "#FF453A" : colors.primary;
                      return (
                        <View key={it.label}>
                          {idx > 0 && (
                            <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.separator, marginHorizontal: 16 }} />
                          )}
                          <View
                            style={{
                              flexDirection: "row", alignItems: "center",
                              paddingHorizontal: 16, paddingVertical: 15, gap: 14,
                              backgroundColor: hovered
                                ? (isDark ? "rgba(255,255,255,0.14)" : "rgba(0,0,0,0.07)")
                                : "transparent",
                              minHeight: CCMENU_ITEM_H,
                            }}
                          >
                            <View style={{
                              width: 34, height: 34, borderRadius: 9,
                              backgroundColor: iconBg,
                              alignItems: "center", justifyContent: "center",
                              transform: [{ scale: hovered ? 1.08 : 1 }],
                            }}>
                              <Ionicons name={it.icon} size={18} color="#fff" />
                            </View>
                            <Text style={{
                              color: labelColor, fontSize: 15, flex: 1,
                              fontFamily: hovered ? "Inter_700Bold" : "Inter_500Medium",
                            }}>
                              {it.label}
                            </Text>
                          </View>
                        </View>
                      );
                    })}
                  </BlurView>
                </Animated.View>
              </View>
            </>
          );
        })()}
      </Modal>

      <ChatPreviewModal
        visible={showPreview}
        chat={previewChat}
        currentUserId={user?.id || 0}
        onClose={handleClosePreview}
      />

      {/* ── Avatar long-press glass menu ── */}
      <View
        style={[StyleSheet.absoluteFill, { zIndex: 1000, elevation: 1000 }]}
        pointerEvents={avatarMenuVisible ? "auto" : "none"}
      >
          {/* Blur backdrop */}
          <Animated.View
            style={[StyleSheet.absoluteFill, { opacity: avatarMenuAnim }]}
            pointerEvents="none"
          >
            <BlurView intensity={22} tint={isDark ? "dark" : "light"} style={StyleSheet.absoluteFill} />
            <View style={[StyleSheet.absoluteFill, { backgroundColor: isDark ? "rgba(0,0,0,0.42)" : "rgba(0,0,0,0.18)" }]} />
          </Animated.View>

          {/* Dismiss tap outside */}
          <Pressable style={StyleSheet.absoluteFill} onPress={() => closeAvatarMenu()} />

          {/* Glass menu panel */}
          <Animated.View
            style={{
              position: "absolute",
              left: avatarMenuPos.x,
              top: avatarMenuPos.y,
              width: 252,
              borderRadius: 22,
              overflow: "hidden",
              opacity: avatarMenuAnim,
              transform: [
                { scale: avatarMenuAnim.interpolate({ inputRange: [0, 1], outputRange: [0.78, 1] }) },
                { translateY: avatarMenuAnim.interpolate({ inputRange: [0, 1], outputRange: [-10, 0] }) },
              ],
              shadowColor: "#000",
              shadowOffset: { width: 0, height: 10 },
              shadowOpacity: isDark ? 0.55 : 0.18,
              shadowRadius: 28,
              elevation: 20,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: colors.separator,
            }}
          >
            <BlurView intensity={100} tint={isDark ? "dark" : "light"} style={{ width: "100%" }}>
              <View
                style={[StyleSheet.absoluteFill, {
                  backgroundColor: isDark ? "rgba(30,30,32,0.35)" : "rgba(255,255,255,0.35)",
                  borderRadius: 22,
                }]}
                pointerEvents="none"
              />
              {/* Publish story */}
              <View style={{
                flexDirection: "row", alignItems: "center",
                paddingHorizontal: 16, paddingVertical: 15, gap: 13, minHeight: 65,
                backgroundColor: avatarHovered === "publish"
                  ? (isDark ? "rgba(255,255,255,0.14)" : "rgba(0,0,0,0.07)") : "transparent",
              }}>
                <View style={{
                  width: 34, height: 34, borderRadius: 9, backgroundColor: colors.primary,
                  alignItems: "center", justifyContent: "center",
                  transform: [{ scale: avatarHovered === "publish" ? 1.08 : 1 }],
                }}>
                  <Ionicons name="camera" size={18} color="#fff" />
                </View>
                <Text style={{
                  color: colors.text, fontSize: 15, flex: 1,
                  fontFamily: avatarHovered === "publish" ? "Inter_700Bold" : "Inter_500Medium",
                }}>Опубликовать историю</Text>
              </View>

              {/* View story — only if user has one */}
              {avatarMenuHasStory && (
                <>
                  <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.separator, marginHorizontal: 16 }} />
                  <View style={{
                    flexDirection: "row", alignItems: "center",
                    paddingHorizontal: 16, paddingVertical: 15, gap: 13, minHeight: 65,
                    backgroundColor: avatarHovered === "view"
                      ? (isDark ? "rgba(255,255,255,0.14)" : "rgba(0,0,0,0.07)") : "transparent",
                  }}>
                    <View style={{
                      width: 34, height: 34, borderRadius: 9,
                      backgroundColor: isDark ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.07)",
                      alignItems: "center", justifyContent: "center",
                      transform: [{ scale: avatarHovered === "view" ? 1.08 : 1 }],
                    }}>
                      <Ionicons name="eye" size={18} color={colors.text} />
                    </View>
                    <Text style={{
                      color: colors.text, fontSize: 15, flex: 1,
                      fontFamily: avatarHovered === "view" ? "Inter_700Bold" : "Inter_500Medium",
                    }}>Посмотреть историю</Text>
                  </View>
                </>
              )}
            </BlurView>
          </Animated.View>
        </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: "column",
    paddingHorizontal: 16,
    paddingBottom: 0,
    borderBottomWidth: 0.5,
  },
  title: { fontSize: 28, fontFamily: "Inter_700Bold" },
  headerActions: { flexDirection: "row", gap: 8 },
  iconBtn: {
    width: 36, height: 36, borderRadius: 18,
    alignItems: "center", justifyContent: "center",
  },
  searchContainer: { paddingHorizontal: 16, paddingVertical: 8, borderBottomWidth: 0.5 },
  searchBar: {
    flexDirection: "row", alignItems: "center",
    borderRadius: 10, paddingHorizontal: 10, gap: 8, height: 36,
  },
  searchInput: { flex: 1, fontSize: 15 },
  sectionHeader: {
    flexDirection: "row", alignItems: "center",
    paddingHorizontal: 16, paddingVertical: 6, gap: 6,
  },
  sectionTitle: { fontSize: 12, fontFamily: "Inter_600SemiBold", letterSpacing: 0.5 },
  separator: { height: 0.5 },
  empty: { alignItems: "center", justifyContent: "center", paddingTop: 40, paddingBottom: 30, paddingHorizontal: 40, gap: 12 },
  emptyTitle: { fontSize: 18, fontFamily: "Inter_600SemiBold" },
  emptyText: { fontSize: 14, fontFamily: "Inter_400Regular", textAlign: "center", lineHeight: 20 },
  modalOverlay: {
    flex: 1, backgroundColor: "rgba(0,0,0,0.45)",
    alignItems: "center", justifyContent: "center",
  },
  contextMenu: {
    width: 280, borderRadius: 16,
    overflow: "hidden",
    shadowColor: "#000", shadowOpacity: 0.2, shadowRadius: 20,
    elevation: 10,
  },
  contextMenuTitle: {
    fontSize: 13, fontFamily: "Inter_500Medium",
    paddingHorizontal: 16, paddingVertical: 12,
    borderBottomWidth: 0.5, borderBottomColor: "rgba(128,128,128,0.2)",
  },
  contextMenuItem: {
    flexDirection: "row", alignItems: "center", gap: 14,
    paddingHorizontal: 16, paddingVertical: 14,
    borderBottomWidth: 0.5, borderBottomColor: "rgba(128,128,128,0.1)",
  },
  contextMenuLabel: { fontSize: 16, fontFamily: "Inter_400Regular" },
  archivedRow: {
    flexDirection: "row", alignItems: "center",
    paddingHorizontal: 16, paddingVertical: 12, gap: 12,
    borderTopWidth: 0.5,
  },
  archivedIcon: {
    width: 46, height: 46, borderRadius: 23,
    alignItems: "center", justifyContent: "center",
  },
  archivedLabel: { flex: 1, fontSize: 16, fontFamily: "Inter_400Regular" },
  archivedBadge: {
    minWidth: 22, height: 22, borderRadius: 11,
    alignItems: "center", justifyContent: "center",
    paddingHorizontal: 6,
  },
  archivedBadgeText: { color: "#fff", fontSize: 12, fontFamily: "Inter_600SemiBold" },
  globalSectionHeader: { paddingHorizontal: 16, paddingVertical: 6 },
  globalSectionTitle: { fontSize: 12, fontFamily: "Inter_600SemiBold", letterSpacing: 0.5 },
  globalRow: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 10, gap: 12 },
  globalAvatar: { width: 46, height: 46 },
  globalContent: { flex: 1 },
  globalName: { fontSize: 16, fontFamily: "Inter_600SemiBold", marginBottom: 2 },
  globalSub: { fontSize: 13, fontFamily: "Inter_500Medium" },
  globalAction: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
  globalBadge: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4 },
  globalBadgeText: { fontSize: 11, fontFamily: "Inter_600SemiBold" },
});
