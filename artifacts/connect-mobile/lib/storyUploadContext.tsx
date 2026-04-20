import React, { createContext, useContext, useRef, useState, useCallback } from "react";
import { Animated } from "react-native";
import { uploadFile, api } from "./api";

export type StoryUploadState = {
  isUploading: boolean;
  progress: number;
  progressAnim: Animated.Value;
  lastCompletedAt: number | null;
};

type StartUploadArgs = {
  uri: string;
  mimeType: string;
  fileName: string;
  type?: string;
  extraParams?: Record<string, string | number>;
  caption?: string;
  mediaType: "image" | "video";
};

type StoryUploadContextValue = StoryUploadState & {
  startUpload: (args: StartUploadArgs) => void;
};

const StoryUploadContext = createContext<StoryUploadContextValue>({
  isUploading: false,
  progress: 0,
  progressAnim: new Animated.Value(0),
  lastCompletedAt: null,
  startUpload: () => {},
});

export function StoryUploadProvider({ children }: { children: React.ReactNode }) {
  const [isUploading, setIsUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [lastCompletedAt, setLastCompletedAt] = useState<number | null>(null);
  const progressAnim = useRef(new Animated.Value(0)).current;
  const processingAnim = useRef<Animated.CompositeAnimation | null>(null);

  const animateTo = useCallback((value: number, duration = 120) => {
    Animated.timing(progressAnim, { toValue: value, duration, useNativeDriver: false }).start();
  }, [progressAnim]);

  const startUpload = useCallback(async (args: StartUploadArgs) => {
    const { uri, mimeType, fileName, type, extraParams, caption, mediaType } = args;

    setIsUploading(true);
    setProgress(0);
    progressAnim.setValue(0);

    try {
      const { objectPath, blurhash, thumbData } = await uploadFile(
        uri,
        mimeType,
        fileName,
        type,
        extraParams,
        (pct) => {
          setProgress(pct);
          animateTo(pct, 120);
        }
      );

      // Upload complete (85%) — animate to 92% during server processing
      setProgress(92);
      const proc = Animated.timing(progressAnim, { toValue: 92, duration: 700, useNativeDriver: false });
      processingAnim.current = proc;
      proc.start();

      await api.post("/stories", {
        mediaUrl: objectPath,
        blurhash,
        thumbData,
        type: mediaType,
        permanent: true,
        caption: caption?.trim() || undefined,
      });

      // Done — mark completion timestamp so StoriesBar can auto-refresh
      processingAnim.current?.stop();
      setProgress(100);
      animateTo(100, 200);
      setLastCompletedAt(Date.now());

      // Hide ring after a short delay
      setTimeout(() => {
        setIsUploading(false);
        setProgress(0);
        progressAnim.setValue(0);
      }, 600);
    } catch (e) {
      processingAnim.current?.stop();
      console.error("Story upload failed:", e);
      setIsUploading(false);
      setProgress(0);
      progressAnim.setValue(0);
    }
  }, [progressAnim, animateTo]);

  return (
    <StoryUploadContext.Provider value={{ isUploading, progress, progressAnim, lastCompletedAt, startUpload }}>
      {children}
    </StoryUploadContext.Provider>
  );
}

export function useStoryUpload() {
  return useContext(StoryUploadContext);
}
