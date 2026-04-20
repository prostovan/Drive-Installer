import React from "react";
import { View, Text, Pressable, StyleSheet, Alert } from "react-native";
import * as Haptics from "expo-haptics";
import { useRouter } from "expo-router";
import { api } from "@/lib/api";

type InlineButton = {
  text: string;
  callback_data?: string;
  url?: string;
  web_app?: { url: string };
};

type Props = {
  keyboard: InlineButton[][];
  messageId: number;
  chatId: number;
  botUserId?: number;
  isDark?: boolean;
};

export default function InlineKeyboard({ keyboard, messageId, chatId, botUserId, isDark = true }: Props) {
  const router = useRouter();

  const handlePress = async (btn: InlineButton) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);

    if (btn.url) {
      const { Linking } = await import("react-native");
      Linking.openURL(btn.url).catch(() => {});
      return;
    }

    if (btn.web_app?.url) {
      router.push({
        pathname: "/webapp",
        params: { url: btn.web_app.url, title: btn.text, botUserId: botUserId ? String(botUserId) : undefined, chatId: String(chatId) },
      } as any);
      return;
    }

    if (btn.callback_data) {
      try {
        const resp = await api.post("/bots/callback", {
          messageId,
          chatId,
          data: btn.callback_data,
        });
      } catch (e) {
        console.warn("[InlineKeyboard] callback error:", e);
      }
      return;
    }
  };

  if (!keyboard || !Array.isArray(keyboard) || keyboard.length === 0) return null;

  const safeRows = keyboard.filter(row => Array.isArray(row) && row.length > 0);
  if (safeRows.length === 0) return null;

  return (
    <View style={styles.container}>
      {safeRows.map((row, ri) => (
        <View key={ri} style={styles.row}>
          {row.filter((btn: any) => btn && typeof btn === "object" && btn.text).map((btn, bi) => (
            <Pressable
              key={bi}
              style={({ pressed }) => [
                styles.button,
                isDark ? styles.buttonDark : styles.buttonLight,
                pressed && styles.buttonPressed,
                row.length > 1 && { flex: 1 },
              ]}
              onPress={() => handlePress(btn)}
            >
              {btn.web_app && <Text style={styles.webIcon}>🌐 </Text>}
              <Text
                style={[styles.buttonText, isDark ? styles.textDark : styles.textLight]}
                numberOfLines={1}
              >
                {btn.text}
              </Text>
            </Pressable>
          ))}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    marginTop: 6,
    gap: 4,
  },
  row: {
    flexDirection: "row",
    gap: 4,
  },
  button: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 8,
    minHeight: 36,
  },
  buttonDark: {
    backgroundColor: "rgba(255,255,255,0.12)",
  },
  buttonLight: {
    backgroundColor: "rgba(0,0,0,0.06)",
  },
  buttonPressed: {
    opacity: 0.7,
  },
  webIcon: {
    fontSize: 13,
  },
  buttonText: {
    fontSize: 14,
    fontFamily: "Inter_500Medium",
    textAlign: "center",
  },
  textDark: {
    color: "#7EB5F5",
  },
  textLight: {
    color: "#3B82F6",
  },
});
