import React, { useRef, useCallback, useState, useEffect } from "react";
import {
  View,
  Text,
  Pressable,
  StyleSheet,
  StatusBar,
  Platform,
  useColorScheme,
} from "react-native";
import { WebView, type WebViewMessageEvent } from "react-native-webview";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { api } from "@/lib/api";

const TELEGRAM_WEBAPP_JS = `
(function(){
  if(window.Telegram) return;

  var themeParams = {
    bg_color: "#ffffff",
    text_color: "#000000",
    hint_color: "#999999",
    link_color: "#3390ec",
    button_color: "#3390ec",
    button_text_color: "#ffffff",
    secondary_bg_color: "#f0f0f0",
    header_bg_color: "#ffffff",
    accent_text_color: "#3390ec",
    section_bg_color: "#ffffff",
    section_header_text_color: "#3390ec",
    subtitle_text_color: "#999999",
    destructive_text_color: "#ff3b30"
  };

  var mainButtonState = {
    text: "CONTINUE",
    color: "#3390ec",
    textColor: "#ffffff",
    isVisible: false,
    isActive: true,
    isProgressVisible: false
  };

  var backButtonState = { isVisible: false };
  var mainButtonCallbacks = [];
  var backButtonCallbacks = [];

  function postEvent(eventType, eventData) {
    window.ReactNativeWebView.postMessage(JSON.stringify({
      type: eventType,
      data: eventData || {}
    }));
  }

  var WebApp = {
    initData: "",
    initDataUnsafe: {},
    version: "7.0",
    platform: "tdesktop",
    colorScheme: "light",
    themeParams: themeParams,
    isExpanded: true,
    viewportHeight: window.innerHeight,
    viewportStableHeight: window.innerHeight,
    headerColor: themeParams.header_bg_color,
    backgroundColor: themeParams.bg_color,
    isClosingConfirmationEnabled: false,
    isVerticalSwipesEnabled: true,

    MainButton: {
      get text() { return mainButtonState.text; },
      get color() { return mainButtonState.color; },
      get textColor() { return mainButtonState.textColor; },
      get isVisible() { return mainButtonState.isVisible; },
      get isActive() { return mainButtonState.isActive; },
      get isProgressVisible() { return mainButtonState.isProgressVisible; },
      setText: function(t) { mainButtonState.text = t; postEvent("main_button_update", mainButtonState); return this; },
      show: function() { mainButtonState.isVisible = true; postEvent("main_button_update", mainButtonState); return this; },
      hide: function() { mainButtonState.isVisible = false; postEvent("main_button_update", mainButtonState); return this; },
      enable: function() { mainButtonState.isActive = true; postEvent("main_button_update", mainButtonState); return this; },
      disable: function() { mainButtonState.isActive = false; postEvent("main_button_update", mainButtonState); return this; },
      showProgress: function(l) { mainButtonState.isProgressVisible = true; postEvent("main_button_update", mainButtonState); return this; },
      hideProgress: function() { mainButtonState.isProgressVisible = false; postEvent("main_button_update", mainButtonState); return this; },
      onClick: function(cb) { mainButtonCallbacks.push(cb); return this; },
      offClick: function(cb) { mainButtonCallbacks = mainButtonCallbacks.filter(function(c){return c!==cb;}); return this; },
      setParams: function(p) {
        if(p.text) mainButtonState.text = p.text;
        if(p.color) mainButtonState.color = p.color;
        if(p.text_color) mainButtonState.textColor = p.text_color;
        if(p.is_active !== undefined) mainButtonState.isActive = p.is_active;
        if(p.is_visible !== undefined) mainButtonState.isVisible = p.is_visible;
        postEvent("main_button_update", mainButtonState);
        return this;
      }
    },

    BackButton: {
      get isVisible() { return backButtonState.isVisible; },
      show: function() { backButtonState.isVisible = true; postEvent("back_button_update", backButtonState); return this; },
      hide: function() { backButtonState.isVisible = false; postEvent("back_button_update", backButtonState); return this; },
      onClick: function(cb) { backButtonCallbacks.push(cb); return this; },
      offClick: function(cb) { backButtonCallbacks = backButtonCallbacks.filter(function(c){return c!==cb;}); return this; }
    },

    HapticFeedback: {
      impactOccurred: function(s) { postEvent("haptic", { type: "impact", style: s || "medium" }); return this; },
      notificationOccurred: function(t) { postEvent("haptic", { type: "notification", style: t || "success" }); return this; },
      selectionChanged: function() { postEvent("haptic", { type: "selection" }); return this; }
    },

    sendData: function(data) { postEvent("web_app_data", { data: data }); },
    ready: function() { postEvent("web_app_ready", {}); },
    expand: function() { this.isExpanded = true; },
    close: function() { postEvent("web_app_close", {}); },
    showPopup: function(params, cb) { postEvent("show_popup", params); },
    showAlert: function(msg, cb) { postEvent("show_alert", { message: msg }); },
    showConfirm: function(msg, cb) { postEvent("show_confirm", { message: msg }); },
    enableClosingConfirmation: function() { this.isClosingConfirmationEnabled = true; },
    disableClosingConfirmation: function() { this.isClosingConfirmationEnabled = false; },
    setHeaderColor: function(c) { this.headerColor = c; postEvent("set_header_color", { color: c }); },
    setBackgroundColor: function(c) { this.backgroundColor = c; postEvent("set_bg_color", { color: c }); },
    openLink: function(url, opts) { postEvent("open_link", { url: url }); },
    openTelegramLink: function(url) { postEvent("open_tg_link", { url: url }); },
    switchInlineQuery: function(q, ct) { postEvent("switch_inline_query", { query: q, chat_types: ct }); },
    requestWriteAccess: function(cb) { if(cb) cb(true); },
    requestContact: function(cb) { postEvent("request_contact", {}); },
    isVersionAtLeast: function(v) { return true; },
    onEvent: function(name, cb) {},
    offEvent: function(name, cb) {}
  };

  window.Telegram = { WebApp: WebApp };
  document.dispatchEvent(new Event("TelegramWebAppReady"));

  window.__triggerMainButton = function() {
    mainButtonCallbacks.forEach(function(cb){ try{ cb(); } catch(e){} });
  };
  window.__triggerBackButton = function() {
    backButtonCallbacks.forEach(function(cb){ try{ cb(); } catch(e){} });
  };
})();
true;
`;

export default function WebAppScreen() {
  const { url, title, botUserId, chatId: chatIdParam } = useLocalSearchParams<{ url: string; title?: string; botUserId?: string; chatId?: string }>();
  const chatIdNum = chatIdParam ? Number(chatIdParam) : undefined;
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const colorScheme = useColorScheme();
  const webRef = useRef<WebView>(null);
  const isDark = colorScheme === "dark";

  const [headerColor, setHeaderColor] = useState(isDark ? "#1c1c1e" : "#ffffff");
  const [mainButton, setMainButton] = useState({
    text: "CONTINUE",
    color: "#3390ec",
    textColor: "#ffffff",
    isVisible: false,
    isActive: true,
    isProgressVisible: false,
  });
  const [backVisible, setBackVisible] = useState(false);

  const onMessage = useCallback(
    (e: WebViewMessageEvent) => {
      try {
        const msg = JSON.parse(e.nativeEvent.data);
        switch (msg.type) {
          case "main_button_update":
            setMainButton(msg.data);
            break;
          case "back_button_update":
            setBackVisible(msg.data.isVisible);
            break;
          case "web_app_close":
            router.back();
            break;
          case "web_app_data":
            if (msg.data?.data) {
              api.post("/bots/webapp-data", {
                botUserId: Number(botUserId),
                chatId: chatIdNum || undefined,
                data: msg.data.data,
              }).catch(console.warn);
            }
            router.back();
            break;
          case "set_header_color":
            setHeaderColor(msg.data.color);
            break;
          case "haptic":
            if (msg.data.type === "impact") {
              const map: Record<string, Haptics.ImpactFeedbackStyle> = {
                light: Haptics.ImpactFeedbackStyle.Light,
                medium: Haptics.ImpactFeedbackStyle.Medium,
                heavy: Haptics.ImpactFeedbackStyle.Heavy,
              };
              Haptics.impactAsync(map[msg.data.style] || Haptics.ImpactFeedbackStyle.Medium);
            } else if (msg.data.type === "notification") {
              const map: Record<string, Haptics.NotificationFeedbackType> = {
                success: Haptics.NotificationFeedbackType.Success,
                warning: Haptics.NotificationFeedbackType.Warning,
                error: Haptics.NotificationFeedbackType.Error,
              };
              Haptics.notificationAsync(map[msg.data.style] || Haptics.NotificationFeedbackType.Success);
            } else {
              Haptics.selectionAsync();
            }
            break;
          case "open_link":
            import("react-native").then(({ Linking }) => Linking.openURL(msg.data.url));
            break;
          case "show_alert":
            import("react-native").then(({ Alert }) => Alert.alert("", msg.data.message));
            break;
        }
      } catch {}
    },
    [router],
  );

  const handleMainButtonPress = () => {
    if (!mainButton.isActive) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    webRef.current?.injectJavaScript("window.__triggerMainButton(); true;");
  };

  const handleBackPress = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    webRef.current?.injectJavaScript("window.__triggerBackButton(); true;");
  };

  const headerTextColor = isDark ? "#fff" : "#000";

  return (
    <View style={[styles.container, { backgroundColor: isDark ? "#000" : "#fff" }]}>
      <StatusBar barStyle={isDark ? "light-content" : "dark-content"} />

      <View style={[styles.header, { paddingTop: insets.top, backgroundColor: headerColor }]}>
        <View style={styles.headerRow}>
          {backVisible ? (
            <Pressable onPress={handleBackPress} hitSlop={12} style={styles.headerBtn}>
              <Ionicons name="arrow-back" size={24} color={headerTextColor} />
            </Pressable>
          ) : (
            <View style={styles.headerBtn} />
          )}
          <Text style={[styles.headerTitle, { color: headerTextColor }]} numberOfLines={1}>
            {title || "Mini App"}
          </Text>
          <Pressable onPress={() => router.back()} hitSlop={12} style={styles.headerBtn}>
            <Ionicons name="close" size={24} color={headerTextColor} />
          </Pressable>
        </View>
      </View>

      <WebView
        ref={webRef}
        source={{ uri: url || "about:blank" }}
        style={styles.webview}
        injectedJavaScriptBeforeContentLoaded={TELEGRAM_WEBAPP_JS}
        onMessage={onMessage}
        javaScriptEnabled
        domStorageEnabled
        allowsInlineMediaPlayback
        mediaPlaybackRequiresUserAction={false}
        startInLoadingState
        originWhitelist={["*"]}
      />

      {mainButton.isVisible && (
        <Pressable
          onPress={handleMainButtonPress}
          style={[
            styles.mainButton,
            {
              backgroundColor: mainButton.color,
              paddingBottom: Math.max(insets.bottom, 16),
              opacity: mainButton.isActive ? 1 : 0.6,
            },
          ]}
        >
          <Text style={[styles.mainButtonText, { color: mainButton.textColor }]}>
            {mainButton.text}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "rgba(128,128,128,0.3)",
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    height: 48,
    paddingHorizontal: 8,
  },
  headerBtn: {
    width: 40,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
  },
  headerTitle: {
    flex: 1,
    textAlign: "center",
    fontSize: 17,
    fontWeight: "600",
  },
  webview: {
    flex: 1,
  },
  mainButton: {
    alignItems: "center",
    justifyContent: "center",
    paddingTop: 14,
    paddingHorizontal: 20,
  },
  mainButtonText: {
    fontSize: 16,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
});
