import React, { useEffect, useState, useRef, useCallback } from "react";
import {
  View, Text, StyleSheet, Animated, Easing, ScrollView,
  ActivityIndicator, useColorScheme, Alert, Image, Modal, TextInput,
  ActionSheetIOS, Platform, Share, FlatList, Dimensions, PanResponder,
} from "react-native";
import { SwipeAwarePressable as Pressable } from "@/components/SwipeAwarePressable";
import { BlurView } from "expo-blur";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons, Feather } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import * as ImagePicker from "expo-image-picker";
import { LinearGradient } from "expo-linear-gradient";
import Colors from "@/constants/colors";
import { getAvatarColor } from "@/lib/utils";
import { api, ApiChat, ApiUser, getMediaUrl, uploadFile } from "@/lib/api";
import { getCachedChat } from "@/lib/messageCache";
import { useAuth } from "@/lib/auth";
import { Avatar } from "@/components/Avatar";
import { MentionText } from "@/components/MentionText";
import { SwipeBack, SwipeBackHandle } from "@/components/SwipeBack";

const formatNum = (n: number) => n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, "\u00a0");

export default function GroupInfoScreen() {
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? "light"];
  const isDark = colorScheme === "dark";
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { user } = useAuth();
  const { chatId } = useLocalSearchParams<{ chatId: string }>();

  const numIdEarly = parseInt(chatId || "0");
  const [chat, setChat] = useState<ApiChat | null>(() => getCachedChat(numIdEarly));
  const [loading, setLoading] = useState(false);
  const [isMuted, setIsMuted] = useState(() => getCachedChat(numIdEarly)?.isMuted || false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [editName, setEditName] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [editUsername, setEditUsername] = useState("");
  const [saving, setSaving] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);

  const scrollY = useRef(new Animated.Value(0)).current;
  const swipeBackRef = useRef<SwipeBackHandle>(null);
  const dotsButtonRef = useRef<View>(null);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const moreMenuAnim = useRef(new Animated.Value(0)).current;
  const [moreMenuPos, setMoreMenuPos] = useState({ x: 0, y: 0 });
  const moreMenuPosRef = useRef({ x: 0, y: 0 });
  const MMENU_W = 252;
  const MMENU_ITEM_H = 56;
  const [moreHovered, setMoreHovered] = useState<string | null>(null);
  const moreHoveredRef = useRef<string | null>(null);
  const moreItemsRef = useRef<Array<{ key: string; label: string; icon: string; danger?: boolean }>>([]);
  const mmPanMove = useRef((_y: number, _x: number) => {});
  const mmPanRelease = useRef(() => {});
  const mmPanTerminate = useRef(() => {});
  const moreMenuPan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onStartShouldSetPanResponderCapture: () => true,
      onMoveShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponderCapture: () => true,
      onPanResponderGrant: (e) => mmPanMove.current(e.nativeEvent.pageY, e.nativeEvent.pageX),
      onPanResponderMove: (e) => mmPanMove.current(e.nativeEvent.pageY, e.nativeEvent.pageX),
      onPanResponderRelease: () => mmPanRelease.current(),
      onPanResponderTerminate: () => mmPanTerminate.current(),
    })
  ).current;

  const [reportModalVisible, setReportModalVisible] = useState(false);
  const [reportSelected, setReportSelected] = useState<string | null>(null);
  const [reportOtherText, setReportOtherText] = useState("");
  const [reportSubmitting, setReportSubmitting] = useState(false);
  const [reportToastVisible, setReportToastVisible] = useState(false);
  const reportToastAnim = useRef(new Animated.Value(0)).current;
  const [joinRequestsCount, setJoinRequestsCount] = useState(0);

  const SCREEN_W = Dimensions.get("window").width;

  const loadChat = useCallback(async () => {
    if (!chatId) return;
    try {
      const data = await api.get<ApiChat>(`/chats/${chatId}`);
      setChat(data);
      setIsMuted(data.isMuted || false);
    } catch {}
  }, [chatId]);

  useEffect(() => { loadChat(); }, [loadChat]);

  const numId = numIdEarly;
  const myMember = chat?.members?.find(m => m.userId === user?.id);

  const isChannelPrivate = chat?.isPrivate ?? false;

  useEffect(() => {
    const myRole2 = chat?.members?.find(m => m.userId === user?.id)?.role;
    const isOwner2 = myRole2 === "owner";
    if (isOwner2 && chat?.type === "channel" && isChannelPrivate) {
      api.get<{ count: number }>(`/chats/${chatId}/join-requests`)
        .then(d => setJoinRequestsCount(d.count || 0))
        .catch(() => {});
    }
  }, [chat, chatId, isChannelPrivate, user?.id]);
  const myRole = myMember?.role || "member";
  const isAdmin = myRole === "owner" || myRole === "admin";
  const isOwner = myRole === "owner";
  const isMember = !!myMember;
  const isChannel = chat?.type === "channel";

  const chatName = chat?.name || (isChannel ? "Канал" : "Группа");
  const avatarColor = getAvatarColor(numId);
  const avatarUrl = chat?.avatarUrl ? getMediaUrl(chat.avatarUrl) : null;
  const memberCount = chat?.subscriberCount ?? chat?.members?.length ?? 0;

  const headerOpacity = scrollY.interpolate({ inputRange: [0, 120, 180], outputRange: [0, 0, 1], extrapolate: "clamp" });
  const avatarScale = scrollY.interpolate({ inputRange: [-60, 0, 100], outputRange: [1.15, 1, 0.7], extrapolate: "clamp" });
  const avatarTranslateY = scrollY.interpolate({ inputRange: [0, 160], outputRange: [0, -30], extrapolate: "clamp" });

  const handleMute = async () => {
    if (!chatId) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      await api.post(`/chats/${chatId}/mute`, {});
      setIsMuted(prev => !prev);
    } catch { Alert.alert("Ошибка", "Не удалось изменить уведомления"); }
  };

  const handleLeave = () => {
    if (!numId) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    Alert.alert(
      isChannel ? "Покинуть канал?" : "Покинуть группу?",
      "Вы больше не будете получать сообщения",
      [
        { text: "Отмена", style: "cancel" },
        { text: "Покинуть", style: "destructive", onPress: async () => {
          try {
            await api.post(`/chats/${numId}/leave`, {});
            router.replace("/(tabs)");
          } catch (e: any) {
            Alert.alert("Ошибка", e?.message || "Не удалось покинуть");
          }
        }},
      ]
    );
  };

  const handlePickAvatar = async () => {
    if (!isAdmin) return;
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.8,
      
    });
    if (result.canceled || !result.assets[0]) return;
    setUploadingAvatar(true);
    try {
      const asset = result.assets[0];
      const uploaded = await uploadFile(asset.uri, asset.mimeType || "image/jpeg", `group_avatar_${Date.now()}.jpg`);
      await api.put(`/chats/${chatId}`, { avatarUrl: uploaded.objectPath });
      await loadChat();
    } catch (e: any) {
      Alert.alert("Ошибка", e.message || "Не удалось загрузить фото");
    } finally { setUploadingAvatar(false); }
  };

  const handleSaveEdit = async () => {
    const name = editName.trim();
    if (!name) { Alert.alert("Введите название"); return; }
    const uname = editUsername.trim().replace(/^@/, "");
    if (uname && !/^[a-zA-Z0-9_]{3,32}$/.test(uname)) {
      Alert.alert("Ошибка", "Юзернейм: только буквы, цифры и _ (3-32 символа)"); return;
    }
    setSaving(true);
    try {
      await api.put(`/chats/${chatId}`, {
        name,
        description: editDesc.trim() || undefined,
        username: uname || null,
      });
      await loadChat();
      setShowEditModal(false);
    } catch (e: any) {
      Alert.alert("Ошибка", e.message || "Не удалось сохранить");
    } finally { setSaving(false); }
  };

  const openEditModal = () => {
    setEditName(chat?.name || "");
    setEditDesc(chat?.description || "");
    setEditUsername(chat?.username || "");
    setShowEditModal(true);
  };

  const handleAddMembers = () => {
    router.push({ pathname: "/add-members" as any, params: { chatId } });
  };

  const closeMoreMenu = useCallback((then?: () => void) => {
    Animated.timing(moreMenuAnim, { toValue: 0, duration: 130, useNativeDriver: true })
      .start(() => { setMoreMenuOpen(false); then?.(); });
  }, [moreMenuAnim]);

  const handleMoreMenu = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    dotsButtonRef.current?.measureInWindow((x, y, w, h) => {
      const pos = { x: Math.max(8, x + w - MMENU_W), y: y + h + 8 };
      setMoreMenuPos(pos);
      moreMenuPosRef.current = pos;
      setMoreMenuOpen(true);
      moreMenuAnim.setValue(0);
      Animated.spring(moreMenuAnim, { toValue: 1, tension: 220, friction: 16, useNativeDriver: true }).start();
    });
  };

  const showReportToast = () => {
    setReportToastVisible(true);
    reportToastAnim.setValue(0);
    Animated.sequence([
      Animated.spring(reportToastAnim, { toValue: 1, useNativeDriver: true, speed: 18, bounciness: 8 }),
      Animated.delay(2800),
      Animated.timing(reportToastAnim, { toValue: 0, duration: 300, useNativeDriver: true }),
    ]).start(() => setReportToastVisible(false));
  };

  const submitChatReport = async () => {
    if (!reportSelected) return;
    setReportSubmitting(true);
    try {
      await api.post(`/chats/${chatId}/report`, {
        reason: reportSelected,
        comment: reportSelected === "other" ? reportOtherText.trim() : undefined,
      });
      setReportModalVisible(false);
      setReportSelected(null);
      setReportOtherText("");
      setTimeout(showReportToast, 350);
    } catch {
      Alert.alert("Ошибка", "Не удалось отправить жалобу");
    }
    setReportSubmitting(false);
  };

  // ─── Drag-to-select for "more" menu ───
  mmPanMove.current = (pageY: number, pageX: number) => {
    const relY = pageY - moreMenuPosRef.current.y;
    const relX = pageX - moreMenuPosRef.current.x;
    const inX = relX >= -16 && relX <= MMENU_W + 16;
    let next: string | null = null;
    const items = moreItemsRef.current;
    if (inX) {
      for (let i = 0; i < items.length; i++) {
        const start = i * MMENU_ITEM_H + Math.max(0, i);
        const end = start + MMENU_ITEM_H;
        if (relY >= start && relY < end) { next = items[i].key; break; }
      }
    }
    if (moreHoveredRef.current !== next) {
      moreHoveredRef.current = next;
      setMoreHovered(next);
      if (next) Haptics.selectionAsync();
    }
  };
  mmPanRelease.current = () => {
    const key = moreHoveredRef.current;
    moreHoveredRef.current = null;
    setMoreHovered(null);
    if (key) closeMoreMenu(() => handleMoreMenuAction(key));
    else closeMoreMenu();
  };
  mmPanTerminate.current = () => {
    moreHoveredRef.current = null;
    setMoreHovered(null);
    closeMoreMenu();
  };

  const handleMoreMenuAction = (key: string) => {
    setTimeout(() => {
      if (key === "report") {
        setReportModalVisible(true);
      } else if (key === "share") {
        const shareText = chat?.username ? `Присоединяйтесь к ${chatName}: https://con/${chat.username}` : chatName;
        Share.share({ message: shareText });
      } else if (key === "delete-history") {
        Alert.alert("Удалить переписку?", "Ваша история сообщений будет удалена", [
          { text: "Отмена", style: "cancel" },
          { text: "Удалить", style: "destructive", onPress: async () => {
            try { await api.delete(`/chats/${chatId}`); router.replace("/(tabs)"); }
            catch { Alert.alert("Ошибка", "Не удалось удалить"); }
          }},
        ]);
      } else if (key === "leave") {
        handleLeave();
      } else if (key === "delete-group") {
        Alert.alert(
          isChannel ? "Удалить канал?" : "Удалить группу?",
          "Это действие нельзя отменить",
          [
            { text: "Отмена", style: "cancel" },
            { text: "Удалить", style: "destructive", onPress: async () => {
              try { await api.delete(`/chats/${chatId}`); router.replace("/(tabs)"); }
              catch { Alert.alert("Ошибка", "Не удалось удалить"); }
            }},
          ]
        );
      }
    }, 80);
  };

  const getRoleBadge = (role: string) => {
    if (role === "owner") return "Создатель";
    if (role === "admin") return "Админ";
    return null;
  };

  const HERO_HEIGHT = 280;

  return (
    <SwipeBack ref={swipeBackRef}>
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <Animated.View
        style={[styles.compactHeader, { paddingTop: insets.top, height: insets.top + 52, opacity: headerOpacity, backgroundColor: isDark ? "#1C1C1E" : "#fff", borderBottomColor: colors.separator }]}
        pointerEvents="none"
      />

      <View style={[styles.backButtonContainer, { top: insets.top + 8 }]}>
        <Pressable
          style={[styles.backCircle, { backgroundColor: isDark ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.08)" }]}
          onPress={() => { Haptics.selectionAsync(); swipeBackRef.current?.triggerExit(); }}
          hitSlop={8}
        >
          <Ionicons name="chevron-back" size={22} color={isDark ? "#fff" : "#000"} />
        </Pressable>
      </View>

      {isAdmin && (
        <View style={[styles.editButtonContainer, { top: insets.top + 8 }]}>
          <Pressable
            style={[styles.backCircle, { backgroundColor: isDark ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.08)" }]}
            onPress={openEditModal}
            hitSlop={8}
          >
            <Text style={{ color: isDark ? "#fff" : "#000", fontSize: 13, fontFamily: "Inter_500Medium" }}>Изм.</Text>
          </Pressable>
        </View>
      )}

      <Animated.ScrollView
        style={{ flex: 1 }}
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={16}
        onScroll={Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], { useNativeDriver: false })}
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
      >
        <View style={[styles.hero, { height: HERO_HEIGHT }]}>
          <LinearGradient
            colors={[avatarColor + "DD", isDark ? "#000" : "#F2F2F7"]}
            style={StyleSheet.absoluteFill}
            start={{ x: 0, y: 0 }}
            end={{ x: 0, y: 1 }}
          />

          <Animated.View style={[styles.heroAvatarContainer, { transform: [{ scale: avatarScale }, { translateY: avatarTranslateY }] }]}>
            <Pressable onPress={isAdmin ? handlePickAvatar : undefined}>
              {uploadingAvatar ? (
                <View style={[styles.heroAvatar, { backgroundColor: avatarColor, alignItems: "center", justifyContent: "center" }]}>
                  <ActivityIndicator color="#fff" />
                </View>
              ) : avatarUrl ? (
                <Image source={{ uri: avatarUrl }} style={styles.heroAvatar} />
              ) : (
                <View style={[styles.heroAvatar, { backgroundColor: avatarColor, alignItems: "center", justifyContent: "center" }]}>
                  <Ionicons
                    name={isChannel ? "megaphone" : "people"}
                    size={44}
                    color="#fff"
                  />
                </View>
              )}
              {isAdmin && (
                <View style={styles.cameraOverlay}>
                  <Ionicons name="camera" size={14} color="#fff" />
                </View>
              )}
            </Pressable>
          </Animated.View>

          <View style={styles.heroTextContainer}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center" }}>
              <Text style={[styles.heroName, { color: isDark ? "#fff" : "#000" }]} numberOfLines={1}>{chatName}</Text>
              {chat?.isVerified && (
                <Ionicons name="checkmark-circle" size={20} color="#2AABEE" style={{ marginLeft: 5 }} />
              )}
            </View>
            <Text style={[styles.heroStatus, { color: colors.textSecondary }]}>
              {isChannel
                ? `${formatNum(memberCount)} подписчик${memberCount === 1 ? "" : memberCount < 5 ? "а" : "ов"}`
                : `${formatNum(memberCount)} участник${memberCount === 1 ? "" : memberCount < 5 ? "а" : "ов"}`
              }
            </Text>
          </View>
        </View>

        <View style={[styles.actionsRow, { backgroundColor: colors.surface }]}>
          {isMember && !isOwner && (
            <ActionBtn
              icon="log-out-outline"
              label="покинуть"
              color={colors.primary}
              onPress={handleLeave}
            />
          )}
          {isMember && (
            <ActionBtn
              icon={isMuted ? "notifications-off-outline" : "notifications-outline"}
              label={isMuted ? "звук вкл" : "звук"}
              color={isMuted ? colors.textSecondary : colors.primary}
              onPress={handleMute}
            />
          )}
          <ActionBtn icon="search-outline" label="поиск" color={colors.primary} onPress={() => {}} />
          <View ref={dotsButtonRef} collapsable={false}>
            <ActionBtn icon="ellipsis-horizontal" label="ещё" color={colors.primary} onPress={handleMoreMenu} />
          </View>
        </View>

        {/* Channel info section */}
        {isChannel && (
          <View style={[styles.infoSection, { backgroundColor: colors.surface, marginTop: 20 }]}>
            {chat?.username && (
              <View style={[styles.infoRow, { borderBottomWidth: chat?.description ? 0.5 : 0, borderBottomColor: colors.separator }]}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.infoLabel, { color: colors.textSecondary }]}>ссылка</Text>
                  <Text style={[styles.infoValue, { color: colors.primary }]} selectable>
                    https://con/{chat.username}
                  </Text>
                </View>
                <Pressable
                  style={({ pressed }) => [styles.qrBtn, { backgroundColor: colors.primary + "15", opacity: pressed ? 0.7 : 1 }]}
                  onPress={() => Share.share({ message: `https://con/${chat?.username}` })}
                >
                  <Ionicons name="qr-code-outline" size={20} color={colors.primary} />
                </Pressable>
              </View>
            )}
            <View style={styles.infoRow}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.infoLabel, { color: colors.textSecondary }]}>описание</Text>
                {chat?.description ? (
                  <MentionText
                    text={chat.description}
                    textColor={colors.text}
                    mentionColor={colors.primary}
                    fontSize={15}
                    lineHeight={21}
                  />
                ) : (
                  <Text style={[styles.infoValue, { color: colors.textSecondary }]}>Нет описания</Text>
                )}
              </View>
            </View>
          </View>
        )}

        {/* Channel admin navigation */}
        {isChannel && isAdmin && (() => {
          const adminCount = chat?.members?.filter(m => m.role === "owner" || m.role === "admin").length || 0;
          return (
            <View style={[styles.section, { backgroundColor: colors.surface, marginTop: 20 }]}>
              <Pressable style={({ pressed }) => [styles.sectionRow, { backgroundColor: pressed ? colors.inputBg : "transparent" }]} onPress={() => router.push({ pathname: "/channel-admins", params: { chatId } } as any)}>
                <View style={[styles.sectionIconWrap, { backgroundColor: "#30D158" }]}>
                  <Ionicons name="shield-checkmark" size={20} color="#fff" />
                </View>
                <Text style={[styles.sectionRowText, { color: colors.text }]}>Администраторы</Text>
                <Text style={[styles.sectionRowCount, { color: colors.textSecondary }]}>{adminCount}</Text>
                <Ionicons name="chevron-forward" size={16} color={colors.textSecondary} />
              </Pressable>
              <Pressable style={({ pressed }) => [styles.sectionRow, { borderTopWidth: 0.5, borderTopColor: colors.separator, backgroundColor: pressed ? colors.inputBg : "transparent" }]} onPress={() => router.push({ pathname: "/channel-subscribers", params: { chatId } } as any)}>
                <View style={[styles.sectionIconWrap, { backgroundColor: "#0A84FF" }]}>
                  <Ionicons name="people" size={20} color="#fff" />
                </View>
                <Text style={[styles.sectionRowText, { color: colors.text }]}>Подписчики</Text>
                <Text style={[styles.sectionRowCount, { color: colors.textSecondary }]}>{formatNum(memberCount)}</Text>
                <Ionicons name="chevron-forward" size={16} color={colors.textSecondary} />
              </Pressable>
              <Pressable style={({ pressed }) => [styles.sectionRow, { borderTopWidth: 0.5, borderTopColor: colors.separator, backgroundColor: pressed ? colors.inputBg : "transparent" }]} onPress={() => router.push({ pathname: "/channel-settings", params: { chatId } } as any)}>
                <View style={[styles.sectionIconWrap, { backgroundColor: "#FF9F0A" }]}>
                  <Ionicons name="options" size={20} color="#fff" />
                </View>
                <Text style={[styles.sectionRowText, { color: colors.text }]}>Настройки канала</Text>
                <Ionicons name="chevron-forward" size={16} color={colors.textSecondary} />
              </Pressable>
              <Pressable style={({ pressed }) => [styles.sectionRow, { borderTopWidth: 0.5, borderTopColor: colors.separator, backgroundColor: pressed ? colors.inputBg : "transparent" }]} onPress={() => router.push({ pathname: "/channel-recent-actions", params: { chatId } } as any)}>
                <View style={[styles.sectionIconWrap, { backgroundColor: "#FF9F0A" }]}>
                  <Ionicons name="eye" size={20} color="#fff" />
                </View>
                <Text style={[styles.sectionRowText, { color: colors.text }]}>Недавние действия</Text>
                <Ionicons name="chevron-forward" size={16} color={colors.textSecondary} />
              </Pressable>
            </View>
          );
        })()}

        {/* Group admin section */}
        {!isChannel && isAdmin && (
          <View style={[styles.section, { backgroundColor: colors.surface, marginTop: 20 }]}>
            <Pressable
              style={({ pressed }) => [styles.sectionRow, { backgroundColor: pressed ? colors.inputBg : "transparent" }]}
              onPress={openEditModal}
            >
              <View style={[styles.sectionIconWrap, { backgroundColor: colors.primary + "18" }]}>
                <Ionicons name="settings-outline" size={20} color={colors.primary} />
              </View>
              <Text style={[styles.sectionRowText, { color: colors.text }]}>Настройки группы</Text>
              <Ionicons name="chevron-forward" size={16} color={colors.textSecondary} />
            </Pressable>
            <Pressable
              style={({ pressed }) => [styles.sectionRow, { backgroundColor: pressed ? colors.inputBg : "transparent", borderTopWidth: 0.5, borderTopColor: colors.separator }]}
              onPress={handleAddMembers}
            >
              <View style={[styles.sectionIconWrap, { backgroundColor: "#34C759" + "22" }]}>
                <Ionicons name="person-add-outline" size={20} color="#34C759" />
              </View>
              <Text style={[styles.sectionRowText, { color: "#34C759" }]}>Добавить участников</Text>
              <Ionicons name="chevron-forward" size={16} color={colors.textSecondary} />
            </Pressable>
          </View>
        )}

        {/* Group member list */}
        {!isChannel && (
          <View style={[styles.memberSection, { backgroundColor: colors.surface, marginTop: 20 }]}>
            <Text style={[styles.sectionHeader, { color: colors.textSecondary }]}>
              УЧАСТНИКИ — {memberCount}
            </Text>
            {chat?.members?.filter(m => m.user).map((m, idx) => {
              const roleBadge = getRoleBadge(m.role);
              const isLast = idx === (chat.members?.length || 0) - 1;
              return (
                <Pressable
                  key={m.userId}
                  style={({ pressed }) => [
                    styles.memberRow,
                    { backgroundColor: pressed ? colors.inputBg : "transparent", borderBottomWidth: isLast ? 0 : 0.5, borderBottomColor: colors.separator },
                  ]}
                  onPress={() => {
                    if (m.userId === user?.id) return;
                    Haptics.selectionAsync();
                    router.push({ pathname: "/user-profile", params: { userId: String(m.userId), name: m.user.firstName, chatId } } as any);
                  }}
                >
                  <Avatar user={m.user} size={44} showOnline={m.user.isOnline} />
                  <View style={styles.memberInfo}>
                    <Text style={[styles.memberName, { color: colors.text }]}>
                      {m.user.firstName} {m.user.lastName || ""}
                      {m.userId === user?.id ? " (вы)" : ""}
                    </Text>
                    {m.user.username ? (
                      <Text style={[styles.memberSub, { color: colors.textSecondary }]}>@{m.user.username}</Text>
                    ) : (
                      <Text style={[styles.memberSub, { color: m.user.isOnline ? colors.online : colors.textSecondary }]}>
                        {m.user.isOnline ? "в сети" : "был недавно"}
                      </Text>
                    )}
                  </View>
                  {roleBadge ? (
                    <View style={[styles.roleBadge, { backgroundColor: m.role === "owner" ? colors.primary + "22" : colors.textSecondary + "22" }]}>
                      <Text style={[styles.roleBadgeText, { color: m.role === "owner" ? colors.primary : colors.textSecondary }]}>
                        {roleBadge}
                      </Text>
                    </View>
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        )}


        {isOwner && isChannel && isChannelPrivate && joinRequestsCount > 0 && (
          <Pressable
            style={[styles.section, { backgroundColor: colors.primary + "18", marginTop: 16, flexDirection: "row", alignItems: "center", gap: 12, padding: 16 }]}
            onPress={() => router.push({ pathname: "/channel-join-requests", params: { chatId } } as any)}
          >
            <View style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" }}>
              <Ionicons name="person-add" size={20} color="#fff" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 15, fontFamily: "Inter_600SemiBold", color: colors.primary }}>
                Заявки на вступление
              </Text>
              <Text style={{ fontSize: 13, fontFamily: "Inter_400Regular", color: colors.primary, opacity: 0.8, marginTop: 1 }}>
                {joinRequestsCount} {joinRequestsCount === 1 ? "заявка ожидает" : joinRequestsCount < 5 ? "заявки ожидают" : "заявок ожидают"} рассмотрения
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={colors.primary} />
          </Pressable>
        )}

        {isOwner && (
          <View style={[styles.section, { backgroundColor: colors.surface, marginTop: 16 }]}>
            <Pressable
              style={({ pressed }) => [styles.sectionRow, { backgroundColor: pressed ? colors.inputBg : "transparent" }]}
              onPress={() => {
                Alert.alert(
                  isChannel ? "Удалить канал?" : "Удалить группу?",
                  "Это действие нельзя отменить. Все сообщения будут удалены.",
                  [
                    { text: "Отмена", style: "cancel" },
                    { text: "Удалить", style: "destructive", onPress: async () => {
                      try { await api.delete(`/chats/${chatId}`); router.replace("/(tabs)"); }
                      catch { Alert.alert("Ошибка", "Не удалось удалить"); }
                    }},
                  ]
                );
              }}
            >
              <View style={[styles.sectionIconWrap, { backgroundColor: "#FF3B30" + "18" }]}>
                <Ionicons name="trash-outline" size={20} color="#FF3B30" />
              </View>
              <Text style={[styles.sectionRowText, { color: "#FF3B30" }]}>
                {isChannel ? "Удалить канал" : "Удалить группу"}
              </Text>
            </Pressable>
          </View>
        )}
      </Animated.ScrollView>

      <Modal visible={showEditModal} animationType="slide" onRequestClose={() => setShowEditModal(false)}>
        <View style={[styles.modalContainer, { backgroundColor: colors.background, paddingTop: insets.top }]}>
          <View style={[styles.modalHeader, { backgroundColor: colors.surface, borderBottomColor: colors.separator }]}>
            <Pressable onPress={() => setShowEditModal(false)}>
              <Text style={[styles.modalCancel, { color: colors.primary }]}>Отмена</Text>
            </Pressable>
            <Text style={[styles.modalTitle, { color: colors.text }]}>
              {isChannel ? "Настройки канала" : "Настройки группы"}
            </Text>
            <Pressable onPress={handleSaveEdit} disabled={saving}>
              {saving ? <ActivityIndicator size="small" color={colors.primary} /> : (
                <Text style={[styles.modalSave, { color: colors.primary }]}>Готово</Text>
              )}
            </Pressable>
          </View>

          <ScrollView contentContainerStyle={{ padding: 20, gap: 20 }}>
            <Pressable
              style={[styles.editAvatarWrap, { backgroundColor: colors.surface }]}
              onPress={handlePickAvatar}
            >
              {uploadingAvatar ? (
                <View style={[styles.editAvatar, { backgroundColor: avatarColor, alignItems: "center", justifyContent: "center" }]}>
                  <ActivityIndicator color="#fff" />
                </View>
              ) : avatarUrl ? (
                <Image source={{ uri: avatarUrl }} style={styles.editAvatar} />
              ) : (
                <View style={[styles.editAvatar, { backgroundColor: avatarColor, alignItems: "center", justifyContent: "center" }]}>
                  <Ionicons name={isChannel ? "megaphone" : "people"} size={32} color="#fff" />
                </View>
              )}
              <Text style={[styles.editAvatarLabel, { color: colors.primary }]}>Выбрать фотографию</Text>
            </Pressable>

            <View style={[styles.editSection, { backgroundColor: colors.surface }]}>
              <TextInput
                style={[styles.editInput, { color: colors.text, borderBottomColor: colors.separator }]}
                placeholder={isChannel ? "Название канала" : "Название группы"}
                placeholderTextColor={colors.placeholder}
                value={editName}
                onChangeText={setEditName}
                maxLength={64}
              />
              <TextInput
                style={[styles.editInput, { color: colors.text, borderBottomColor: colors.separator, minHeight: 60 }]}
                placeholder="Описание (необязательно)"
                placeholderTextColor={colors.placeholder}
                value={editDesc}
                onChangeText={setEditDesc}
                multiline
                maxLength={256}
              />
              <TextInput
                style={[styles.editInput, { color: colors.text, borderBottomColor: "transparent" }]}
                placeholder="@юзернейм (необязательно)"
                placeholderTextColor={colors.placeholder}
                value={editUsername}
                onChangeText={t => setEditUsername(t.replace(/^@+/, ""))}
                autoCapitalize="none"
                autoCorrect={false}
                maxLength={32}
              />
            </View>
            <Text style={[styles.editHint, { color: colors.textSecondary }]}>
              Юзернейм позволяет другим найти эту {isChannel ? "канал" : "группу"} в поиске и перейти по ссылке
            </Text>
          </ScrollView>
        </View>
      </Modal>

      {/* ── iOS 26 Liquid Glass "more" menu ── */}
      <Modal
        visible={moreMenuOpen}
        transparent
        animationType="none"
        statusBarTranslucent
        onRequestClose={() => closeMoreMenu()}
      >
        {/* Full-screen blur backdrop */}
        <Animated.View
          style={[StyleSheet.absoluteFill, { opacity: moreMenuAnim }]}
          pointerEvents="none"
        >
          <BlurView intensity={22} tint={isDark ? "dark" : "light"} style={StyleSheet.absoluteFill} />
          <View style={[StyleSheet.absoluteFill, { backgroundColor: isDark ? "rgba(0,0,0,0.42)" : "rgba(0,0,0,0.18)" }]} />
        </Animated.View>

        <View style={StyleSheet.absoluteFill} {...moreMenuPan.panHandlers}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => closeMoreMenu()} />

          <Animated.View
            style={{
              position: "absolute",
              left: moreMenuPos.x,
              top: moreMenuPos.y,
              width: MMENU_W,
              borderRadius: 22,
              overflow: "hidden",
              opacity: moreMenuAnim,
              transform: [
                { scale: moreMenuAnim.interpolate({ inputRange: [0, 1], outputRange: [0.78, 1] }) },
                { translateY: moreMenuAnim.interpolate({ inputRange: [0, 1], outputRange: [-10, 0] }) },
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

              {(() => {
                const items: Array<{ key: string; label: string; icon: string; danger?: boolean }> = [
                  { key: "share", label: "Поделиться", icon: "share-outline" },
                  ...(isAdmin ? [{ key: "delete-history", label: "Удалить переписку", icon: "trash-outline", danger: true }] : []),
                  ...(!isOwner && isMember ? [{ key: "leave", label: isChannel ? "Покинуть канал" : "Покинуть группу", icon: "log-out-outline", danger: true }] : []),
                  ...(!isOwner ? [{ key: "report", label: "Пожаловаться", icon: "flag-outline", danger: true }] : []),
                  ...(isOwner ? [{ key: "delete-group", label: isChannel ? "Удалить канал" : "Удалить группу", icon: "ban-outline", danger: true }] : []),
                ];
                moreItemsRef.current = items;
                return items.map((it, idx) => {
                  const hovered = moreHovered === it.key;
                  const tint = it.danger ? "#FF453A" : colors.primary;
                  return (
                    <View key={it.key}>
                      {idx > 0 && (
                        <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.separator, marginHorizontal: 16 }} />
                      )}
                      <View
                        style={{
                          flexDirection: "row", alignItems: "center",
                          paddingHorizontal: 16, paddingVertical: 13, gap: 14,
                          backgroundColor: hovered
                            ? (isDark ? "rgba(255,255,255,0.14)" : "rgba(0,0,0,0.07)")
                            : "transparent",
                          minHeight: MMENU_ITEM_H,
                        }}
                      >
                        <View style={{
                          width: 34, height: 34, borderRadius: 9,
                          backgroundColor: tint,
                          alignItems: "center", justifyContent: "center",
                          transform: [{ scale: hovered ? 1.08 : 1 }],
                        }}>
                          <Ionicons name={it.icon as any} size={18} color="#fff" />
                        </View>
                        <Text style={{
                          color: it.danger ? "#FF453A" : colors.text, fontSize: 15, flex: 1,
                          fontFamily: hovered ? "Inter_700Bold" : "Inter_500Medium",
                        }}>
                          {it.label}
                        </Text>
                      </View>
                    </View>
                  );
                });
              })()}
            </BlurView>
          </Animated.View>
        </View>
      </Modal>
    </View>

    {/* Report Success Toast */}
    {reportToastVisible && (
      <Animated.View style={{
        position: "absolute", bottom: insets.bottom + 24, left: 20, right: 20,
        alignItems: "center", zIndex: 9999,
        opacity: reportToastAnim,
        transform: [{ translateY: reportToastAnim.interpolate({ inputRange: [0, 1], outputRange: [20, 0] }) }],
      }} pointerEvents="none">
        <BlurView intensity={75} tint={isDark ? "dark" : "light"} style={{ borderRadius: 18, overflow: "hidden" }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 13, paddingHorizontal: 20, backgroundColor: isDark ? "rgba(30,30,32,0.6)" : "rgba(255,255,255,0.55)" }}>
            <Ionicons name="flag" size={18} color="#FF453A" />
            <Text style={{ fontSize: 14, fontWeight: "600", color: isDark ? "#fff" : "#000", flexShrink: 1 }}>
              Ваша жалоба направлена администрации Connect
            </Text>
          </View>
        </BlurView>
      </Animated.View>
    )}

    {/* Report Modal */}
    <Modal
      visible={reportModalVisible}
      transparent
      animationType="slide"
      onRequestClose={() => { setReportModalVisible(false); setReportSelected(null); setReportOtherText(""); }}
    >
      <Pressable
        style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.45)", justifyContent: "flex-end" }}
        onPress={() => { setReportModalVisible(false); setReportSelected(null); setReportOtherText(""); }}
      >
        <Pressable onPress={() => {}} style={{ backgroundColor: isDark ? "#1c1c1e" : "#fff", borderTopLeftRadius: 20, borderTopRightRadius: 20, maxHeight: "90%", paddingBottom: insets.bottom + 12 }}>
          <View style={{ width: 36, height: 4, borderRadius: 2, backgroundColor: isDark ? "#48484a" : "#d1d1d6", alignSelf: "center", marginTop: 12, marginBottom: 16 }} />
          <Text style={{ fontSize: 18, fontWeight: "700", color: isDark ? "#fff" : "#000", paddingHorizontal: 20, marginBottom: 4 }}>Пожаловаться</Text>
          <Text style={{ fontSize: 13, color: isDark ? "#8e8e93" : "#6d6d72", paddingHorizontal: 20, marginBottom: 12 }}>
            {isChannel ? `Канал: ${chatName}` : `Группа: ${chatName}`}
          </Text>
          <ScrollView bounces={false} keyboardShouldPersistTaps="handled" style={{ flexGrow: 0 }}>
            {[
              { key: "pornography", label: "Порно / материалы для взрослых", icon: "eye-off-outline" },
              { key: "drugs", label: "Наркотики / запрещённые вещества", icon: "medical-outline" },
              { key: "violence", label: "Насилие и жестокость", icon: "warning-outline" },
              { key: "extremism", label: "Экстремизм / терроризм", icon: "skull-outline" },
              { key: "fraud", label: "Мошенничество / скам", icon: "card-outline" },
              { key: "spam", label: "Спам", icon: "mail-unread-outline" },
              { key: "illegal_goods", label: "Продажа нелегальных товаров", icon: "bag-remove-outline" },
              { key: "hate", label: "Ненависть / дискриминация", icon: "hand-left-outline" },
              { key: "copyright", label: "Нарушение авторских прав", icon: "shield-outline" },
              { key: "other", label: "Другое", icon: "ellipsis-horizontal-outline" },
            ].map((item) => (
              <Pressable
                key={item.key}
                style={{ flexDirection: "row", alignItems: "center", paddingVertical: 13, paddingHorizontal: 20, backgroundColor: reportSelected === item.key ? (isDark ? "#3a3a3c" : "#f0f0f5") : "transparent" }}
                onPress={() => setReportSelected(reportSelected === item.key ? null : item.key)}
              >
                <Ionicons name={item.icon as any} size={20} color={isDark ? "#8e8e93" : "#6d6d72"} style={{ marginRight: 14 }} />
                <Text style={{ flex: 1, fontSize: 16, color: isDark ? "#fff" : "#000" }}>{item.label}</Text>
                {reportSelected === item.key && <Ionicons name="checkmark" size={18} color={isDark ? "#0A84FF" : "#007AFF"} />}
              </Pressable>
            ))}
            {reportSelected === "other" && (
              <View style={{ marginHorizontal: 16, marginTop: 8 }}>
                <TextInput
                  style={{ backgroundColor: isDark ? "#2c2c2e" : "#f2f2f7", borderRadius: 10, padding: 12, fontSize: 15, color: isDark ? "#fff" : "#000", minHeight: 80, textAlignVertical: "top" }}
                  placeholder="Опишите проблему..."
                  placeholderTextColor={isDark ? "#48484a" : "#aeaeb2"}
                  value={reportOtherText}
                  onChangeText={t => setReportOtherText(t.slice(0, 500))}
                  multiline
                />
                <Text style={{ fontSize: 12, color: isDark ? "#48484a" : "#aeaeb2", textAlign: "right", marginTop: 4 }}>{reportOtherText.length}/500</Text>
              </View>
            )}
          </ScrollView>
          <Pressable
            onPress={submitChatReport}
            disabled={!reportSelected || reportSubmitting || (reportSelected === "other" && !reportOtherText.trim())}
            style={{
              marginHorizontal: 16, marginTop: 16, backgroundColor:
                (!reportSelected || (reportSelected === "other" && !reportOtherText.trim()))
                  ? (isDark ? "#3a3a3c" : "#c7c7cc") : "#FF453A",
              borderRadius: 12, paddingVertical: 14, alignItems: "center",
            }}
          >
            {reportSubmitting
              ? <ActivityIndicator color="#fff" />
              : <Text style={{ fontSize: 16, fontWeight: "700", color: "#fff" }}>Отправить жалобу</Text>
            }
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
    </SwipeBack>
  );
}

function ActionBtn({ icon, label, color, onPress }: { icon: string; label: string; color: string; onPress: () => void }) {
  const scale = useRef(new Animated.Value(1)).current;
  const opacity = useRef(new Animated.Value(1)).current;

  const resetAnim = () => {
    Animated.parallel([
      Animated.spring(scale, { toValue: 1, useNativeDriver: true, speed: 60, bounciness: 8 }),
      Animated.timing(opacity, { toValue: 1, duration: 180, useNativeDriver: true }),
    ]).start();
  };

  const onPressIn = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    Animated.parallel([
      Animated.timing(scale, {
        toValue: 0.86,
        duration: 55,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.timing(opacity, {
        toValue: 0.55,
        duration: 55,
        useNativeDriver: true,
      }),
    ]).start();
  };

  const handlePress = () => {
    scale.stopAnimation();
    opacity.stopAnimation();
    scale.setValue(1);
    opacity.setValue(1);
    onPress();
  };

  return (
    <Pressable onPress={handlePress} onPressIn={onPressIn} onPressOut={resetAnim} style={styles.actionBtnWrap}>
      <Animated.View style={[styles.actionBtnInner, { backgroundColor: color + "13", borderColor: color + "30", transform: [{ scale }], opacity }]}>
        <Ionicons name={icon as any} size={18} color={color} />
        <Text style={[styles.actionBtnLabel, { color }]} numberOfLines={1}>{label}</Text>
      </Animated.View>
    </Pressable>
  );
}

const groupStyles = StyleSheet.create({
  moreMenu: {
    position: "absolute",
    width: 240,
    borderRadius: 16,
    overflow: "hidden",
    zIndex: 100,
    shadowColor: "#000", shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.25, shadowRadius: 16, elevation: 20,
  },
  moreMenuItem: {
    flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    paddingVertical: 13, paddingHorizontal: 16,
  },
  moreMenuItemBorder: {
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: "rgba(128,128,128,0.2)",
  },
  moreMenuLabel: {
    fontSize: 15,
  },
});

const styles = StyleSheet.create({
  container: { flex: 1 },
  compactHeader: { position: "absolute", top: 0, left: 0, right: 0, zIndex: 10, borderBottomWidth: 0.5 },
  backButtonContainer: { position: "absolute", left: 16, zIndex: 20 },
  editButtonContainer: { position: "absolute", right: 16, zIndex: 20 },
  backCircle: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },

  hero: { alignItems: "center", justifyContent: "center", position: "relative", paddingTop: 75 },
  heroAvatarContainer: {},
  heroAvatar: { width: 96, height: 96, borderRadius: 48 },
  cameraOverlay: {
    position: "absolute", bottom: 0, right: 0,
    width: 26, height: 26, borderRadius: 13,
    backgroundColor: "rgba(0,0,0,0.55)",
    alignItems: "center", justifyContent: "center",
  },
  heroTextContainer: { alignItems: "center", paddingHorizontal: 24, marginTop: 14 },
  heroName: { fontSize: 24, fontFamily: "Inter_700Bold", textAlign: "center" },
  heroUsername: { fontSize: 14, fontFamily: "Inter_500Medium", textAlign: "center", marginTop: 2 },
  heroStatus: { fontSize: 14, fontFamily: "Inter_400Regular", marginTop: 4 },
  heroBio: { fontSize: 13, fontFamily: "Inter_400Regular", textAlign: "center", marginTop: 6, lineHeight: 18 },

  actionsRow: { flexDirection: "row", paddingVertical: 12, paddingHorizontal: 12, gap: 8 },
  actionBtnWrap: { flex: 1 },
  actionBtnInner: {
    paddingVertical: 9, paddingHorizontal: 4,
    alignItems: "center", justifyContent: "center",
    borderRadius: 14, borderWidth: 1,
    gap: 5,
  },
  actionBtnLabel: { fontSize: 10, fontFamily: "Inter_500Medium", textAlign: "center", letterSpacing: 0.2 },

  section: { overflow: "hidden" },
  sectionRow: {
    flexDirection: "row", alignItems: "center",
    paddingHorizontal: 16, paddingVertical: 14, gap: 14,
  },
  sectionIconWrap: { width: 38, height: 38, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  sectionRowText: { flex: 1, fontSize: 16, fontFamily: "Inter_400Regular" },
  sectionRowCount: { fontSize: 15, fontFamily: "Inter_400Regular", marginRight: 4 },

  infoSection: { overflow: "hidden", borderRadius: 0 },
  infoRow: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 12, gap: 8 },
  infoLabel: { fontSize: 12, fontFamily: "Inter_400Regular", minWidth: 70 },
  infoValue: { flex: 1, fontSize: 15, fontFamily: "Inter_400Regular", lineHeight: 20 },
  qrBtn: { width: 36, height: 36, borderRadius: 10, alignItems: "center", justifyContent: "center" },

  memberSection: { overflow: "hidden" },
  sectionHeader: {
    fontSize: 12, fontFamily: "Inter_600SemiBold", letterSpacing: 0.5,
    paddingHorizontal: 16, paddingVertical: 10,
  },
  memberRow: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 10, gap: 12 },
  memberInfo: { flex: 1 },
  memberName: { fontSize: 15, fontFamily: "Inter_500Medium" },
  memberSub: { fontSize: 13, fontFamily: "Inter_400Regular", marginTop: 1 },
  roleBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 },
  roleBadgeText: { fontSize: 11, fontFamily: "Inter_500Medium" },

  modalContainer: { flex: 1 },
  modalHeader: {
    flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: 0.5,
  },
  modalCancel: { fontSize: 16, fontFamily: "Inter_400Regular" },
  modalTitle: { fontSize: 17, fontFamily: "Inter_600SemiBold" },
  modalSave: { fontSize: 16, fontFamily: "Inter_600SemiBold" },

  editAvatarWrap: { alignItems: "center", paddingVertical: 24, gap: 12, borderRadius: 16 },
  editAvatar: { width: 88, height: 88, borderRadius: 44 },
  editAvatarLabel: { fontSize: 14, fontFamily: "Inter_500Medium" },
  editSection: { borderRadius: 16, paddingHorizontal: 16, paddingTop: 4, overflow: "hidden" },
  editInput: { fontSize: 16, fontFamily: "Inter_400Regular", paddingVertical: 14, borderBottomWidth: 0.5 },
  editHint: { fontSize: 12, fontFamily: "Inter_400Regular", paddingHorizontal: 4, lineHeight: 17 },
});
