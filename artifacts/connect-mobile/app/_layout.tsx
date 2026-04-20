import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
} from "@expo-google-fonts/inter";
import { useFonts } from "expo-font";
import { Ionicons, Feather, MaterialIcons } from "@expo/vector-icons";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Stack, useRouter, useSegments } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import * as Notifications from "expo-notifications";
import React, { useEffect, useRef } from "react";
import { ActivityIndicator, InteractionManager, Platform, View } from "react-native";
import { Image as ExpoImage } from "expo-image";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { SafeKeyboardProvider } from "@/lib/safeKeyboardProvider";

import { ErrorBoundary } from "@/components/ErrorBoundary";
import { InAppNotification } from "@/components/InAppNotification";
import { IncomingCallOverlay } from "@/components/IncomingCallOverlay";
import { GlobalSwipeBlocker } from "@/components/GlobalSwipeBlocker";
import { AuthProvider, useAuth } from "@/lib/auth";
import { UnreadProvider } from "@/lib/unreadContext";
import { InAppNotificationProvider, useInAppNotification } from "@/lib/inAppNotificationContext";
import { FontSizeProvider } from "@/lib/fontSizeContext";
import { ChatWallpaperProvider, useChatWallpaper } from "@/lib/chatWallpaperContext";
import { ChatBubbleProvider } from "@/lib/chatBubbleContext";
import { CallProvider, useCall } from "@/lib/callContext";
import { registerForPushNotificationsAsync } from "@/lib/notifications";
import { getSocket } from "@/lib/socket";
import { setCachedUser } from "@/lib/userCache";
import { getToken, ApiMessage } from "@/lib/api";
import { ProfileVideoProvider } from "@/lib/profileVideoContext";
import { StoryUploadProvider } from "@/lib/storyUploadContext";

SplashScreen.preventAutoHideAsync();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Show cached data immediately while revalidating in background
      staleTime: 30_000,
      // Keep inactive query data in cache for 10 minutes
      gcTime: 10 * 60_000,
      // Don't hammer the server on transient errors
      retry: 1,
      retryDelay: 1000,
      // Don't refetch just because the window regained focus (mobile has no "window")
      refetchOnWindowFocus: false,
    },
  },
});

function GlobalSocketListener() {
  const { user } = useAuth();
  const { showNotification } = useInAppNotification();
  const { setIncomingCall } = useCall();
  const router = useRouter();
  const socketRef = useRef<ReturnType<typeof getSocket> | null>(null);
  const inCallRef = useRef(false);

  useEffect(() => {
    if (!user) return;

    let onNewMessage: ((msg: any) => void) | null = null;
    let onIncomingCall: ((data: any) => void) | null = null;
    let onCallEnded: ((data: any) => void) | null = null;
    let onUserUpdated: ((u: any) => void) | null = null;

    const connect = async () => {
      const token = await getToken();
      if (!token) return;
      const sock = getSocket(token);
      socketRef.current = sock;

      onNewMessage = (msg: ApiMessage & { sender?: any }) => {
        if (msg.senderId === user?.id) return;
        if (!msg.sender) return;
        if (msg.type === "call") return;
        const senderName = `${msg.sender.firstName}${msg.sender.lastName ? " " + msg.sender.lastName : ""}`;
        const msgPreview = msg.type === "image" ? "📷 Фото"
          : msg.type === "video" ? "🎥 Видео"
          : msg.type === "audio" ? "🎤 Голосовое"
          : msg.type === "video_note" ? "⭕ Видеосообщение"
          : msg.type === "document" ? "📄 Файл"
          : msg.type === "sticker" ? (msg.content || "🎭 Стикер")
          : (msg.content || "");
        showNotification({
          id: msg.id,
          chatId: msg.chatId,
          senderName,
          senderId: msg.senderId,
          avatarUrl: msg.sender?.avatarUrl,
          message: msgPreview,
          timestamp: Date.now(),
        });
      };

      onIncomingCall = (data: {
        chatId: number;
        callerId: number;
        callerName: string;
        callerAvatar: string | null;
        callType: "audio" | "video";
      }) => {
        if (inCallRef.current) return;
        inCallRef.current = true;
        setIncomingCall({
          chatId: data.chatId,
          callerId: data.callerId,
          callerName: data.callerName,
          callerAvatar: data.callerAvatar,
          callType: data.callType,
        });
      };

      onCallEnded = () => {
        inCallRef.current = false;
        setIncomingCall(null);
      };

      onUserUpdated = (u: any) => {
        if (!u || !u.id) return;
        setCachedUser(u);
      };

      sock.on("new_message", onNewMessage);
      sock.on("incoming_call", onIncomingCall);
      sock.on("call_ended", onCallEnded);
      sock.on("user_updated", onUserUpdated);
    };

    connect();

    return () => {
      if (socketRef.current) {
        if (onNewMessage) socketRef.current.off("new_message", onNewMessage);
        if (onIncomingCall) socketRef.current.off("incoming_call", onIncomingCall);
        if (onCallEnded) socketRef.current.off("call_ended", onCallEnded);
      }
    };
  }, [user?.id]);

  return null;
}

function NotificationOverlay() {
  const { notification, dismissNotification } = useInAppNotification();
  return <InAppNotification notification={notification} onDismiss={dismissNotification} />;
}

function WallpaperPreloader() {
  const { wallpaper } = useChatWallpaper();
  if (!wallpaper.image) return null;
  return (
    <ExpoImage
      source={wallpaper.image}
      style={{ position: "absolute", width: 1, height: 1, opacity: 0 }}
      contentFit="cover"
      cachePolicy="memory-disk"
      priority="high"
    />
  );
}


function RootLayoutNav() {
  const { user, loading } = useAuth();
  const { wallpaper } = useChatWallpaper();
  const chatScreenBg = wallpaper.colors[0] ?? "#1a1a1a";
  const segments = useSegments();
  const router = useRouter();
  const notificationListener = useRef<Notifications.EventSubscription | null>(null);
  const responseListener = useRef<Notifications.EventSubscription | null>(null);
  const pushRegisteredRef = useRef(false);

  useEffect(() => {
    if (loading) return;
    const inAuthGroup = segments[0] === "auth";
    const inBannedGroup = segments[0] === "banned" || segments[0] === "appeal";
    if (!user && !inAuthGroup) {
      router.replace("/auth");
    } else if (user && user.isBanned) {
      if (!inBannedGroup) router.replace("/banned");
    } else if (user && inAuthGroup) {
      router.replace("/(tabs)");
    } else if (user && inBannedGroup) {
      router.replace("/(tabs)");
    }
  }, [user, loading, segments]);

  useEffect(() => {
    if (!user || Platform.OS === "web") return;

    let task: ReturnType<typeof InteractionManager.runAfterInteractions> | null = null;
    if (!pushRegisteredRef.current) {
      pushRegisteredRef.current = true;
      task = InteractionManager.runAfterInteractions(() => {
        const timer = setTimeout(() => {
          registerForPushNotificationsAsync().catch(console.warn);
        }, 800);
        return () => clearTimeout(timer);
      });
    }

    notificationListener.current = Notifications.addNotificationReceivedListener(() => {});

    responseListener.current = Notifications.addNotificationResponseReceivedListener((response) => {
      const data = response.notification.request.content.data as any;
      if (data?.chatId) {
        router.push(`/chat/${data.chatId}`);
      }
    });

    return () => {
      task?.cancel();
      notificationListener.current?.remove();
      responseListener.current?.remove();
    };
  }, [user]);

  if (loading) {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
        <ActivityIndicator size="large" color="#2AABEE" />
      </View>
    );
  }

  // Shared options for all push screens — fast, smooth, swipe-back enabled
  const pushScreen = {
    headerShown: false,
    animation: "slide_from_right",
    animationDuration: 220,
    gestureEnabled: true,
    fullScreenSwipeEnabled: true,
  } as const;

  // Экраны с кастомным SwipeBack — интерактивный свайп со всего экрана.
  // transparentModal = контейнер реально прозрачный → при свайпе виден предыдущий экран.
  // Анимация входа защищена внутри SwipeBack (entering-фаза).
  const swipeScreen = {
    headerShown: false,
    // "none" — анимацию входа делает SwipeBack через translateX (кастомная)
    animation: "none" as const,
    presentation: "transparentModal" as const,
    gestureEnabled: false,
    detachPreviousScreen: false,
  } as const;

  return (
    <View style={{ flex: 1 }}>
      <WallpaperPreloader />
      <Stack
        screenOptions={{
          headerShown: false,
          // Default duration for any screen not explicitly listed below
          animationDuration: 250,
          gestureEnabled: true,
        }}
      >
        {/* Auth — fade in/out so the login feels instant, not jerky */}
        <Stack.Screen name="auth" options={{ headerShown: false, animation: "none" }} />
        {/* Tabs root — no push animation when entering from auth */}
        <Stack.Screen name="(tabs)" options={{ headerShown: false, animation: "fade", animationDuration: 200 }} />
        {/* Ban screens — shown when account is blocked */}
        <Stack.Screen name="banned" options={{ headerShown: false, animation: "fade", animationDuration: 200, gestureEnabled: false }} />
        <Stack.Screen name="appeal" options={{ headerShown: false, animation: "slide_from_bottom", animationDuration: 220 }} />

        {/* Screens with full-screen SwipeBack gesture — transparentModal makes
            previous screen visible through the transparent areas during swipe */}
        <Stack.Screen name="chat/[id]"   options={swipeScreen} />
        <Stack.Screen name="user-profile" options={swipeScreen} />
        <Stack.Screen name="group-info"   options={swipeScreen} />

        {/* All other secondary screens — standard slide */}
        <Stack.Screen name="create-group"            options={pushScreen} />
        <Stack.Screen name="create-channel"          options={pushScreen} />
        <Stack.Screen name="channel-settings"        options={pushScreen} />
        <Stack.Screen name="channel-admins"          options={pushScreen} />
        <Stack.Screen name="channel-subscribers"     options={pushScreen} />
        <Stack.Screen name="channel-recent-actions"   options={pushScreen} />
        <Stack.Screen name="channel-join-requests"   options={pushScreen} />
        <Stack.Screen name="add-members"             options={pushScreen} />
        <Stack.Screen name="blocked-users"           options={pushScreen} />
        <Stack.Screen name="story-creator"           options={pushScreen} />
        <Stack.Screen name="privacy"                 options={pushScreen} />
        <Stack.Screen name="sessions"                options={pushScreen} />
        <Stack.Screen name="appearance"              options={pushScreen} />
        <Stack.Screen name="admin/index"             options={pushScreen} />
        <Stack.Screen name="admin/users"             options={pushScreen} />
        <Stack.Screen name="admin/chats"             options={pushScreen} />
        <Stack.Screen name="admin/user/[id]"         options={pushScreen} />
        <Stack.Screen name="admin/chat/[id]"         options={pushScreen} />

        {/* Invite preview bottom sheet */}
        <Stack.Screen name="channel-invite" options={{ headerShown: false, animation: "slide_from_bottom", animationDuration: 280, presentation: "transparentModal", gestureEnabled: true }} />

        {/* Add/edit contact modal */}
        <Stack.Screen name="add-contact" options={{ headerShown: false, animation: "slide_from_bottom", animationDuration: 260, presentation: "transparentModal", gestureEnabled: true }} />

        {/* Call screen — always fullscreen modal with a quick fade */}
        <Stack.Screen name="call" options={{ headerShown: false, animation: "fade", animationDuration: 200, presentation: "fullScreenModal" }} />
      </Stack>
      <GlobalSocketListener />
      <NotificationOverlay />
      <IncomingCallOverlay />
    </View>
  );
}

export default function RootLayout() {
  const isWeb = Platform.OS === "web";
  const [fontsLoaded, fontError] = useFonts({
    ...Ionicons.font,
    ...Feather.font,
    ...MaterialIcons.font,
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
  });

  useEffect(() => {
    // On web, hide splash immediately since the native splash is irrelevant
    if (isWeb) {
      SplashScreen.hideAsync().catch(() => {});
      return;
    }
    if (fontsLoaded || fontError) {
      SplashScreen.hideAsync();
    }
  }, [fontsLoaded, fontError, isWeb]);

  // On web, render immediately without waiting for fonts to avoid white screen
  if (!isWeb && !fontsLoaded && !fontError) return null;

  return (
    <SafeAreaProvider>
      <ErrorBoundary>
        <QueryClientProvider client={queryClient}>
          <GestureHandlerRootView style={{ flex: 1 }}>
            <SafeKeyboardProvider>
              <AuthProvider>
                <StoryUploadProvider>
                <ProfileVideoProvider>
                  <FontSizeProvider>
                    <ChatWallpaperProvider>
                      <ChatBubbleProvider>
                        <UnreadProvider>
                          <InAppNotificationProvider>
                            <CallProvider>
                              <RootLayoutNav />
                            </CallProvider>
                          </InAppNotificationProvider>
                        </UnreadProvider>
                      </ChatBubbleProvider>
                    </ChatWallpaperProvider>
                  </FontSizeProvider>
                </ProfileVideoProvider>
              </StoryUploadProvider>
              </AuthProvider>
            </SafeKeyboardProvider>
            {/* Blocks all taps on any screen during back-swipe gesture */}
            <GlobalSwipeBlocker />
          </GestureHandlerRootView>
        </QueryClientProvider>
      </ErrorBoundary>
    </SafeAreaProvider>
  );
}
