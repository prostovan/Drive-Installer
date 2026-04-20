import React, { useState, useRef, useEffect, useCallback } from "react";
import {
  View, Text, StyleSheet, Pressable, Dimensions,
  ActivityIndicator, StatusBar, Animated,
} from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { CameraView, useCameraPermissions, useMicrophonePermissions, CameraRecordingOptions } from "expo-camera";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Reanimated, { useSharedValue, useAnimatedStyle, runOnJS } from "react-native-reanimated";
import { Video, ResizeMode, Audio } from "expo-av";
import * as Haptics from "expo-haptics";
import { uploadFile, ApiMessage, api } from "@/lib/api";
import { addCachedMessage, replaceCachedMessage, removeCachedMessage } from "@/lib/messageCache";
import { useAuth } from "@/lib/auth";
import { useRouter as useExpoRouter } from "expo-router";

const { width: SCREEN_W, height: SCREEN_H } = Dimensions.get("window");
const CIRCLE_SIZE = Math.min(SCREEN_W, SCREEN_H) * 0.86;

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

type Mode = "camera" | "preview";

export default function CameraCircleScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { chatId } = useLocalSearchParams<{ chatId: string }>();
  const { user } = useAuth();

  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const [micPermission, requestMicPermission] = useMicrophonePermissions();
  const cameraRef = useRef<CameraView>(null);
  const videoRef = useRef<Video>(null);

  const [facing, setFacing] = useState<"front" | "back">("front");
  const [zoom, setZoom] = useState(0);
  const pinchBaseZoom = useRef(0);
  const [mode, setMode] = useState<Mode>("camera");
  const [isRecording, setIsRecording] = useState(false);
  const [duration, setDuration] = useState(0);
  const [recordedUri, setRecordedUri] = useState<string | null>(null);
  const [previewPlaying, setPreviewPlaying] = useState(true);

  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const progressAnim = useRef(new Animated.Value(0)).current;
  const progressAnimation = useRef<Animated.CompositeAnimation | null>(null);

  useEffect(() => {
    (async () => {
      if (!cameraPermission?.granted) await requestCameraPermission();
      if (!micPermission?.granted) await requestMicPermission();
    })();
  }, []);

  const cleanupTimer = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    progressAnimation.current?.stop();
  };

  const startRecording = useCallback(async () => {
    if (!cameraRef.current || isRecording) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setIsRecording(true);
    setDuration(0);

    timerRef.current = setInterval(() => setDuration(d => d + 1), 1000);

    progressAnim.setValue(0);
    progressAnimation.current = Animated.timing(progressAnim, {
      toValue: 1,
      duration: 60000,
      useNativeDriver: false,
    });
    progressAnimation.current.start();

    try {
      const options: CameraRecordingOptions = { maxDuration: 60 };
      const result = await cameraRef.current.recordAsync(options);
      if (result?.uri) {
        cleanupTimer();
        setIsRecording(false);
        setRecordedUri(result.uri);
        setPreviewPlaying(true);
        setMode("preview");
      }
    } catch {
      cleanupTimer();
      setIsRecording(false);
    }
  }, [isRecording]);

  const stopRecording = useCallback(() => {
    if (!cameraRef.current || !isRecording) return;
    cameraRef.current.stopRecording();
  }, [isRecording]);

  const handleRetake = () => {
    setMode("camera");
    setRecordedUri(null);
    setDuration(0);
    progressAnim.setValue(0);
  };

  const handleSend = async () => {
    if (!recordedUri || !user) return;
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);

    const tempId = -Date.now();
    const numericChatId = Number(chatId);

    const tempMsg: ApiMessage = {
      id: tempId,
      chatId: numericChatId,
      senderId: user.id,
      content: "",
      type: "video_note",
      mediaUrl: recordedUri,
      isEdited: false,
      isDeleted: false,
      status: "sent",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    addCachedMessage(numericChatId, tempMsg);

    router.back();

    const uriToUpload = recordedUri;
    try {
      const fileName = `circle_${Date.now()}.mp4`;
      const uploaded = await uploadFile(uriToUpload, "video/mp4", fileName, "video_note");
      const realMsg = await api.post<ApiMessage>(`/chats/${numericChatId}/messages`, {
        content: "",
        type: "video_note",
        mediaUrl: uploaded.objectPath,
      });
      replaceCachedMessage(numericChatId, tempId, realMsg);
    } catch {
      removeCachedMessage(numericChatId, tempId);
    }
  };

  const handleCancel = () => {
    if (isRecording) {
      cameraRef.current?.stopRecording();
      cleanupTimer();
      setIsRecording(false);
    }
    router.back();
  };

  if (!cameraPermission || !micPermission) {
    return (
      <View style={styles.container}>
        <ActivityIndicator size="large" color="#fff" />
      </View>
    );
  }

  if (!cameraPermission.granted || !micPermission.granted) {
    return (
      <View style={styles.container}>
        <Text style={styles.permText}>Нет доступа к камере или микрофону</Text>
        <Pressable onPress={handleCancel} style={styles.permBtn}>
          <Text style={styles.permBtnText}>Назад</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <StatusBar barStyle="light-content" backgroundColor="#000" />

      <View style={[styles.topBar, { paddingTop: insets.top + 8 }]}>
        <View style={{ flex: 1 }} />
        {zoom > 0 && mode === "camera" && (
          <Pressable
            onPress={() => setZoom(0)}
            style={{ position: "absolute", alignSelf: "center", left: 0, right: 0, alignItems: "center", top: 0 }}
          >
            <View style={{ backgroundColor: "rgba(0,0,0,0.55)", borderRadius: 20, paddingHorizontal: 12, paddingVertical: 4 }}>
              <Text style={{ color: "#fff", fontSize: 14, fontWeight: "600" }}>{(1 + zoom * 4).toFixed(1)}×</Text>
            </View>
          </Pressable>
        )}
      </View>

      <View style={styles.circleWrapper}>
        <View style={styles.circleOuter}>
          <View style={styles.circleClip}>
            {mode === "camera" ? (
              <GestureDetector gesture={Gesture.Pinch()
                .onBegin(() => { pinchBaseZoom.current = zoom; })
                .onUpdate(e => {
                  const newZoom = Math.max(0, Math.min(1, pinchBaseZoom.current + (e.scale - 1) * 0.3));
                  runOnJS(setZoom)(newZoom);
                })
              }>
                <Reanimated.View style={styles.cameraFill}>
                  <CameraView
                    ref={cameraRef}
                    style={styles.cameraFill}
                    facing={facing}
                    zoom={zoom}
                    mode="video"
                  />
                </Reanimated.View>
              </GestureDetector>
            ) : recordedUri ? (
              <Pressable
                style={styles.mediaView}
                onPress={() => {
                  if (previewPlaying) {
                    videoRef.current?.pauseAsync();
                    setPreviewPlaying(false);
                  } else {
                    videoRef.current?.playAsync();
                    setPreviewPlaying(true);
                  }
                }}
              >
                <Video
                  ref={videoRef}
                  source={{ uri: recordedUri }}
                  style={styles.mediaView}
                  resizeMode={ResizeMode.COVER}
                  shouldPlay={previewPlaying}
                  isLooping={true}
                  isMuted={false}
                  onLoad={() => Audio.setAudioModeAsync({ playsInSilentModeIOS: true })}
                />
                {!previewPlaying && (
                  <View style={styles.pauseOverlay}>
                    <Ionicons name="play" size={40} color="rgba(255,255,255,0.9)" />
                  </View>
                )}
              </Pressable>
            ) : null}
          </View>

          {isRecording && (
            <Animated.View
              style={[
                styles.progressRing,
                { borderColor: "#2AABEE" },
              ]}
            />
          )}

          {mode === "preview" && (
            <View style={styles.previewBadge}>
              <Ionicons name="checkmark-circle" size={18} color="#2AABEE" />
              <Text style={styles.previewBadgeText}>Готово</Text>
            </View>
          )}
        </View>
      </View>

      <View style={[styles.bottomBar, { paddingBottom: insets.bottom + 24 }]}>
        {mode === "camera" ? (
          <>
            <View style={styles.timerRow}>
              {isRecording && (
                <>
                  <View style={styles.recDot} />
                  <Text style={styles.timerText}>{formatDuration(duration)}</Text>
                </>
              )}
            </View>
            <View style={styles.controls}>
              <Pressable onPress={handleCancel} style={styles.cancelBtn}>
                <Text style={styles.cancelText}>Отмена</Text>
              </Pressable>

              <Pressable
                onPress={isRecording ? stopRecording : startRecording}
                style={[styles.recordBtn, isRecording && styles.recordBtnActive]}
              >
                {isRecording ? (
                  <View style={styles.stopSquare} />
                ) : (
                  <View style={styles.recordDot} />
                )}
              </Pressable>

              <Pressable
                onPress={() => { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); setFacing(f => f === "front" ? "back" : "front"); setZoom(0); }}
                style={styles.topBtn}
              >
                <Ionicons name="camera-reverse-outline" size={26} color="#fff" />
              </Pressable>
            </View>
          </>
        ) : (
          <>
            <Text style={styles.previewHint}>Нажмите отправить</Text>
            <View style={styles.controls}>
              <Pressable onPress={handleRetake} style={styles.retakeBtn}>
                <Ionicons name="refresh" size={22} color="#fff" />
                <Text style={styles.retakeText}>Заново</Text>
              </Pressable>

              <Pressable onPress={handleSend} style={styles.sendCircleBtn}>
                <Ionicons name="arrow-up" size={30} color="#fff" />
              </Pressable>

              <Pressable onPress={handleCancel} style={styles.cancelSmallBtn}>
                <Ionicons name="close" size={22} color="rgba(255,255,255,0.7)" />
                <Text style={styles.cancelSmallText}>Отмена</Text>
              </Pressable>
            </View>
          </>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#000",
    alignItems: "center",
    justifyContent: "space-between",
  },
  topBar: {
    width: "100%",
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 20,
    paddingBottom: 8,
  },
  topBtn: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.12)",
    borderRadius: 22,
  },
  circleWrapper: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  circleOuter: {
    width: CIRCLE_SIZE,
    height: CIRCLE_SIZE,
    borderRadius: CIRCLE_SIZE / 2,
    position: "relative",
    alignItems: "center",
    justifyContent: "center",
  },
  circleClip: {
    width: CIRCLE_SIZE,
    height: CIRCLE_SIZE,
    borderRadius: CIRCLE_SIZE / 2,
    overflow: "hidden",
    backgroundColor: "#111",
  },
  mediaView: {
    width: CIRCLE_SIZE,
    height: CIRCLE_SIZE,
  },
  cameraFill: {
    position: "absolute",
    width: CIRCLE_SIZE * 1.8,
    height: CIRCLE_SIZE * 1.8,
    top: -(CIRCLE_SIZE * 0.4),
    left: -(CIRCLE_SIZE * 0.4),
  },
  pauseOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.35)",
  },
  progressRing: {
    position: "absolute",
    width: CIRCLE_SIZE + 6,
    height: CIRCLE_SIZE + 6,
    borderRadius: (CIRCLE_SIZE + 6) / 2,
    borderWidth: 3,
    top: -3,
    left: -3,
  },
  previewBadge: {
    position: "absolute",
    bottom: -10,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "rgba(0,0,0,0.7)",
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 12,
  },
  previewBadgeText: {
    color: "#fff",
    fontSize: 13,
    fontWeight: "500",
  },
  bottomBar: {
    width: "100%",
    alignItems: "center",
    paddingTop: 24,
  },
  timerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    height: 28,
    marginBottom: 16,
  },
  recDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: "#FF3B30",
  },
  timerText: {
    fontSize: 18,
    color: "#fff",
    fontWeight: "600",
    letterSpacing: 0.5,
  },
  previewHint: {
    color: "rgba(255,255,255,0.6)",
    fontSize: 14,
    marginBottom: 20,
  },
  controls: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    width: "80%",
  },
  cancelBtn: {
    width: 56,
    alignItems: "center",
  },
  cancelText: {
    color: "#fff",
    fontSize: 16,
    fontWeight: "400",
  },
  recordBtn: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: "#2AABEE",
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#2AABEE",
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.6,
    shadowRadius: 12,
  },
  recordBtnActive: {
    backgroundColor: "#FF3B30",
  },
  recordDot: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: "#fff",
  },
  stopSquare: {
    width: 22,
    height: 22,
    borderRadius: 4,
    backgroundColor: "#fff",
  },
  retakeBtn: {
    alignItems: "center",
    gap: 4,
    width: 56,
  },
  retakeText: {
    color: "#fff",
    fontSize: 12,
  },
  sendCircleBtn: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: "#2AABEE",
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#2AABEE",
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.7,
    shadowRadius: 16,
    elevation: 8,
  },
  cancelSmallBtn: {
    alignItems: "center",
    gap: 4,
    width: 56,
  },
  cancelSmallText: {
    color: "rgba(255,255,255,0.6)",
    fontSize: 12,
  },
  permText: {
    color: "#fff",
    fontSize: 16,
    textAlign: "center",
    marginBottom: 20,
  },
  permBtn: {
    paddingHorizontal: 24,
    paddingVertical: 12,
    backgroundColor: "#2AABEE",
    borderRadius: 20,
  },
  permBtnText: {
    color: "#fff",
    fontSize: 16,
  },
});
