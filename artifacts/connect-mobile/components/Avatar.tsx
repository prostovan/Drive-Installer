import React, { useState, useEffect } from "react";
import { View, Text, StyleSheet } from "react-native";
import { Image } from "expo-image";
import { useColorScheme } from "react-native";
import { getInitials, getAvatarColor } from "@/lib/utils";
import { getMediaUrl } from "@/lib/api";

type AvatarProps = {
  user?: {
    id: number;
    firstName: string;
    lastName?: string;
    avatarUrl?: string;
    isOnline?: boolean;
  };
  name?: string;
  size?: number;
  showOnline?: boolean;
};

function AvatarInner({ user, name, size = 44, showOnline = false }: AvatarProps) {
  const [imgError, setImgError] = useState(false);
  const colorScheme = useColorScheme();
  const displayName = name || (user ? `${user.firstName} ${user.lastName || ""}`.trim() : "?");
  const initials = getInitials(
    user?.firstName || displayName.split(" ")[0] || "?",
    user?.lastName || displayName.split(" ")[1]
  );
  const color = getAvatarColor(user?.id || 0);

  // Reset error state when the avatar URL changes (e.g., after user updates their photo).
  useEffect(() => {
    setImgError(false);
  }, [user?.avatarUrl]);

  const showInitials = !user?.avatarUrl || imgError;

  return (
    <View style={{ position: "relative" }}>
      <View
        style={[
          styles.avatar,
          {
            width: size,
            height: size,
            borderRadius: size / 2,
            backgroundColor: showInitials ? color : "transparent",
          },
        ]}
      >
        {showInitials ? (
          <Text style={[styles.initials, { fontSize: size * 0.38, color: "#fff" }]}>
            {initials}
          </Text>
        ) : (
          <Image
            source={{ uri: getMediaUrl(user!.avatarUrl!) }}
            style={{ width: size, height: size, borderRadius: size / 2 }}
            contentFit="cover"
            cachePolicy="memory-disk"
            priority="high"
            onError={() => setImgError(true)}
          />
        )}
      </View>
      {showOnline && user?.isOnline && (
        <View
          style={[
            styles.onlineDot,
            {
              width: size * 0.27,
              height: size * 0.27,
              borderRadius: size * 0.135,
              bottom: 0,
              right: 0,
              borderColor: colorScheme === "dark" ? "#000" : "#fff",
            },
          ]}
        />
      )}
    </View>
  );
}

export const Avatar = React.memo(AvatarInner, (prev, next) => {
  return (
    prev.size === next.size &&
    prev.showOnline === next.showOnline &&
    prev.name === next.name &&
    prev.user?.id === next.user?.id &&
    prev.user?.avatarUrl === next.user?.avatarUrl &&
    prev.user?.isOnline === next.user?.isOnline
  );
});

const styles = StyleSheet.create({
  avatar: {
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  initials: {
    fontFamily: "Inter_600SemiBold",
    color: "#fff",
  },
  onlineDot: {
    position: "absolute",
    backgroundColor: "#34C759",
    borderWidth: 2,
  },
});
