import React from "react";
import { Text, Linking } from "react-native";
import { useRouter } from "expo-router";
import { api } from "@/lib/api";

interface MentionTextProps {
  text: string;
  textColor: string;
  mentionColor: string;
  fontSize: number;
  lineHeight?: number;
  trailingSpacer?: string;
  onCommandPress?: (command: string) => void;
}

export function MentionText({ text, textColor, mentionColor, fontSize, lineHeight = 22, trailingSpacer, onCommandPress }: MentionTextProps) {
  const router = useRouter();
  const parts = text.split(/(@[a-zA-Z0-9_]+|https?:\/\/[^\s]+|\/[a-zA-Z][a-zA-Z0-9_]*(?:@[a-zA-Z0-9_]+)?)/g);

  const handleMentionPress = async (username: string) => {
    try {
      const user = await api.get<{ id: number; firstName: string }>(`/users/by-username/${username}`);
      router.push({ pathname: "/user-profile", params: { userId: String(user.id), name: user.firstName } } as any);
      return;
    } catch {}
    try {
      const chat = await api.get<{ id: number; name: string; isMember: boolean; type: string }>(`/chats/by-username/${username}`);
      if (!chat.isMember) {
        await api.post(`/chats/${chat.id}/join`, {});
      }
      router.push({ pathname: "/chat/[id]", params: { id: String(chat.id), name: chat.name || "" } } as any);
    } catch {}
  };

  const spacer = trailingSpacer ? (
    <Text style={{ color: "transparent", fontSize, fontFamily: "Inter_400Regular" }}>{trailingSpacer}</Text>
  ) : null;

  if (parts.length === 1) {
    return (
      <Text style={{ color: textColor, fontSize, fontFamily: "Inter_400Regular", lineHeight }}>
        {text}{spacer}
      </Text>
    );
  }

  return (
    <Text style={{ color: textColor, fontSize, fontFamily: "Inter_400Regular", lineHeight }}>
      {parts.map((part, i) => {
        if (/^@[a-zA-Z0-9_]+$/.test(part)) {
          return (
            <Text
              key={i}
              style={{ color: mentionColor, fontFamily: "Inter_500Medium" }}
              onPress={() => handleMentionPress(part.slice(1))}
            >
              {part}
            </Text>
          );
        }
        if (/^\/[a-zA-Z0-9_]+(?:@[a-zA-Z0-9_]+)?$/.test(part)) {
          return (
            <Text
              key={i}
              style={{ color: "#3B82F6", fontFamily: "Inter_500Medium" }}
              onPress={() => onCommandPress?.(part)}
            >
              {part}
            </Text>
          );
        }
        if (/^https?:\/\//.test(part)) {
          const conMatch = part.match(/^https?:\/\/con\/([a-zA-Z0-9_]+)/);
          const inviteMatch = part.match(/connect\.app\/invite\/([A-Za-z0-9_-]+)/);
          let handleLink: () => void;
          if (inviteMatch) {
            handleLink = () => router.push({ pathname: "/channel-invite", params: { hash: inviteMatch[1] } } as any);
          } else if (conMatch) {
            handleLink = () => handleMentionPress(conMatch[1]);
          } else {
            handleLink = () => Linking.openURL(part).catch(() => {});
          }
          return (
            <Text
              key={i}
              style={{ color: mentionColor, fontFamily: "Inter_400Regular", textDecorationLine: "underline" }}
              onPress={handleLink}
            >
              {part}
            </Text>
          );
        }
        return <React.Fragment key={i}>{part}</React.Fragment>;
      })}
      {spacer}
    </Text>
  );
}
