import React, { createContext, useContext, useEffect, useRef, useState } from "react";
import { createVideoPlayer, VideoPlayer } from "expo-video";
import { Platform } from "react-native";
import { useAuth } from "./auth";
import { getMediaUrl } from "./api";

const ProfileVideoContext = createContext<VideoPlayer | null>(null);

export function ProfileVideoProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const [player, setPlayer] = useState<VideoPlayer | null>(null);
  const playerRef = useRef<VideoPlayer | null>(null);
  const urlRef = useRef<string | null>(null);

  useEffect(() => {
    if (Platform.OS === "web") return;
    const videoUrl = user?.avatarVideoUrl ? getMediaUrl(user.avatarVideoUrl) : null;
    if (!videoUrl || videoUrl === urlRef.current) return;

    urlRef.current = videoUrl;

    if (playerRef.current) {
      playerRef.current.release();
      playerRef.current = null;
    }

    const p = createVideoPlayer({ uri: videoUrl });
    p.loop = true;
    p.muted = true;
    p.play();
    playerRef.current = p;
    setPlayer(p);

    return () => {
      p.release();
      playerRef.current = null;
      urlRef.current = null;
    };
  }, [user?.avatarVideoUrl]);

  return (
    <ProfileVideoContext.Provider value={player}>
      {children}
    </ProfileVideoContext.Provider>
  );
}

export function useProfileVideo() {
  return useContext(ProfileVideoContext);
}
