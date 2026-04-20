import React, { useMemo, useState, useEffect } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { Image as ExpoImage } from "expo-image";
import LottieView from "lottie-react-native";

function getStickerProxyUrl(webpUrl: string): string {
  const tgsUrl = webpUrl.replace(/\.webp$/, ".tgs");
  const domain = process.env.EXPO_PUBLIC_DOMAIN;
  let base: string;
  if (domain) {
    base = `https://${domain}/api`;
  } else if (Platform.OS === "web") {
    base = "/api";
  } else {
    base = "http://localhost:8080/api";
  }
  return `${base}/sticker-proxy?url=${encodeURIComponent(tgsUrl)}`;
}

interface TgsStickerProps {
  webpUrl: string;
  size: number;
  loop?: boolean;
}

export function TgsSticker({ webpUrl, size, loop = true }: TgsStickerProps) {
  const proxyUrl = useMemo(() => getStickerProxyUrl(webpUrl), [webpUrl]);
  const [showLottie, setShowLottie] = useState(false);

  useEffect(() => {
    setShowLottie(false);
    const t = setTimeout(() => setShowLottie(true), 100);
    return () => clearTimeout(t);
  }, [proxyUrl]);

  return (
    <View style={{ width: size, height: size }}>
      <ExpoImage
        source={{ uri: webpUrl }}
        style={[StyleSheet.absoluteFill, showLottie && { opacity: 0 }]}
        contentFit="contain"
      />
      {showLottie && (
        <LottieView
          key={proxyUrl}
          source={{ uri: proxyUrl }}
          style={StyleSheet.absoluteFill}
          autoPlay
          loop={loop}
          resizeMode="contain"
        />
      )}
    </View>
  );
}
