import React from "react";
import { Image as ExpoImage } from "expo-image";

interface TgsStickerProps {
  webpUrl: string;
  size: number;
  loop?: boolean;
}

export function TgsSticker({ webpUrl, size }: TgsStickerProps) {
  return (
    <ExpoImage
      source={{ uri: webpUrl }}
      style={{ width: size, height: size }}
      contentFit="contain"
      autoplay
    />
  );
}
