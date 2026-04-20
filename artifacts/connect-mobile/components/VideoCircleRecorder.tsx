import React, {
  useRef, useEffect, useImperativeHandle, forwardRef,
  useState, useCallback,
} from "react";
import {
  View, Text, StyleSheet, Dimensions,
  ActivityIndicator, TouchableOpacity,
  Animated, Easing, Alert,
} from "react-native";
import Reanimated, {
  useSharedValue, useAnimatedStyle,
  withTiming, withSpring, Easing as REasing,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { CameraView, useCameraPermissions, useMicrophonePermissions } from "expo-camera";
import * as Haptics from "expo-haptics";
import { Ionicons } from "@expo/vector-icons";
import Svg, { Circle as SvgCircle } from "react-native-svg";
import { uploadFile, ApiMessage, api } from "@/lib/api";
import { addCachedMessage, replaceCachedMessage, removeCachedMessage } from "@/lib/messageCache";
import { useAuth } from "@/lib/auth";

const { width: SCREEN_W } = Dimensions.get("window");
const CIRCLE_SIZE = Math.round(SCREEN_W * 0.78);

let _lastFacing: "front" | "back" = "front";
const MAX_DURATION = 60;

const RING_STROKE = 3.5;
const RING_PAD = 4;
const RING_SVG_SIZE = CIRCLE_SIZE + (RING_STROKE + RING_PAD) * 2;
const RING_CX = RING_SVG_SIZE / 2;
const RING_CY = RING_SVG_SIZE / 2;
const RING_RADIUS = CIRCLE_SIZE / 2 + RING_PAD;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

function formatTimer(centiseconds: number): string {
  const totalSec = Math.floor(centiseconds / 100);
  const cs = centiseconds % 100;
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${s.toString().padStart(2, "0")},${cs.toString().padStart(2, "0")}`;
}

export type VideoCircleRecorderHandle = {
  stopAndSend: () => void;
  lock: () => void;
  cancel: () => void;
};

type Props = {
  visible: boolean;
  chatId: number;
  onDone: () => void;
  onOptimisticSend?: (msg: ApiMessage) => void;
  onSendError?: (tempId: number) => void;
};

// Camera mount delay — lets appear animation finish before heavy camera init
const CAMERA_MOUNT_DELAY = 160;

const VideoCircleRecorder = forwardRef<VideoCircleRecorderHandle, Props>(
  ({ visible, chatId, onDone, onOptimisticSend, onSendError }, ref) => {
    "use no memo";
    const { user } = useAuth();
    const insets = useSafeAreaInsets();
    const cameraRef = useRef<CameraView>(null);

    const [cameraPermission, requestCameraPermission] = useCameraPermissions();
    const [micPermission, requestMicPermission] = useMicrophonePermissions();

    const [timerCs, setTimerCs] = useState(0);
    const recordStartRef = useRef<number>(0);
    const accumulatedCsRef = useRef<number>(0);
    const accumulatedElapsedMsRef = useRef<number>(0);
    const [progress, setProgress] = useState(0);
    const [facing, setFacingState] = useState<"front" | "back">(_lastFacing);
    const setFacing = (val: "front" | "back" | ((f: "front" | "back") => "front" | "back")) => {
      setFacingState(prev => {
        const next = typeof val === "function" ? val(prev) : val;
        _lastFacing = next;
        return next;
      });
    };
    const [isReady, setIsReady] = useState(false);
    const [locked, setLocked] = useState(false);
    const [torchOn, setTorchOn] = useState(false);
    const [viewOnce, setViewOnce] = useState(false);
    const [isFlipping, setIsFlipping] = useState(false);
    // Camera is mounted 160ms after visible — avoids fighting the appear animation
    const [cameraMounted, setCameraMounted] = useState(false);

    const isRecordingRef = useRef(false);
    const shouldSendRef = useRef(false);
    const sendStartedRef = useRef(false);
    const lockedRef = useRef(false);
    // "ever locked during this session" — survives cancel() so we can preserve
    // the recording uri for a delayed Send tap (vs silently discarding it).
    const wasLockedRef = useRef(false);
    const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
    const progressTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
    const recordingAttemptedRef = useRef(false);
    const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const stopRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const cameraMountTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const visibleRef = useRef(visible);
    const isFlippingRef = useRef(false);
    const pendingOldFlipResolveRef = useRef(false);
    const segmentsRef = useRef<string[]>([]);
    const recordingStartedAtRef = useRef(0);

    // Robust stopRecording: iOS expo-camera sometimes ignores stopRecording
    // when called within ~500ms of starting. Re-issue the stop until recording
    // actually ends or we exhaust retries.
    const requestStopRecording = useCallback(() => {
      if (stopRetryTimerRef.current) { clearTimeout(stopRetryTimerRef.current); stopRetryTimerRef.current = null; }
      const tryStop = (attempts: number) => {
        if (!isRecordingRef.current) return; // already stopped
        try { cameraRef.current?.stopRecording(); } catch {}
        if (attempts > 0) {
          stopRetryTimerRef.current = setTimeout(() => tryStop(attempts - 1), 350);
        }
      };
      // First attempt immediately, then up to 4 retries 350ms apart (~1.4s).
      tryStop(4);
    }, []);

    // ─── Reanimated appear animation (runs 100% on UI thread) ─────────────────
    const scaleAV = useSharedValue(0);
    const opacityAV = useSharedValue(0);

    const overlayStyle = useAnimatedStyle(() => ({
      opacity: opacityAV.value,
    }));

    const circleStyle = useAnimatedStyle(() => ({
      transform: [{ scale: scaleAV.value }],
    }));

    // Red dot blink — stays on Animated (opacity-only, fine on native driver)
    const dotAnim = useRef(new Animated.Value(1)).current;

    useEffect(() => {
      if (visible) {
        // Fade overlay in fast
        opacityAV.value = withTiming(1, { duration: 150, easing: REasing.out(REasing.ease) });
        // Scale circle with snappy ease-out-back (no oscillation)
        scaleAV.value = withSpring(1, {
          mass: 0.6,
          stiffness: 280,
          damping: 22,
          overshootClamping: false,
        });

        // Blinking red dot
        const blink = Animated.loop(
          Animated.sequence([
            Animated.timing(dotAnim, { toValue: 0, duration: 500, useNativeDriver: true }),
            Animated.timing(dotAnim, { toValue: 1, duration: 500, useNativeDriver: true }),
          ])
        );
        blink.start();

        sendStartedRef.current = false;
        shouldSendRef.current = false;
        recordingAttemptedRef.current = false;
        isRecordingRef.current = false;
        isFlippingRef.current = false;
        pendingOldFlipResolveRef.current = false;
        segmentsRef.current = [];
        lockedRef.current = false;
        wasLockedRef.current = false;
        setLocked(false);
        setIsReady(false);
        setTimerCs(0);
        setProgress(0);
        accumulatedCsRef.current = 0;
        accumulatedElapsedMsRef.current = 0;

        cameraMountTimerRef.current = setTimeout(() => {
          cameraMountTimerRef.current = null;
          setCameraMounted(true);
          // Watchdog: if onCameraReady never fires (expo-camera quirk on web/Expo Go),
          // force isReady=true after 3s so the spinner doesn't hang forever.
          if (readyWatchdogRef.current) clearTimeout(readyWatchdogRef.current);
          readyWatchdogRef.current = setTimeout(() => {
            readyWatchdogRef.current = null;
            console.warn("[Circle] camera-ready watchdog fired — forcing ready");
            markCameraReadyRef.current();
          }, 600);
        }, CAMERA_MOUNT_DELAY);

        return () => {
          blink.stop();
          if (cameraMountTimerRef.current) {
            clearTimeout(cameraMountTimerRef.current);
            cameraMountTimerRef.current = null;
          }
          if (readyWatchdogRef.current) {
            clearTimeout(readyWatchdogRef.current);
            readyWatchdogRef.current = null;
          }
        };
      } else {
        scaleAV.value = 0;
        opacityAV.value = 0;
        setCameraMounted(false);
      }
    }, [visible]);

    // ─── Send helper ──────────────────────────────────────────────────────────

    const doSend = useCallback(async (uris: string[]) => {
      console.log("[Circle] doSend called, uris:", uris.length, "user:", user?.id ?? "NONE");
      if (sendStartedRef.current) return;
      sendStartedRef.current = true;
      if (!user || uris.length === 0) { console.log("[Circle] aborting — no user or no uris"); onDone(); return; }
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);

      const tempId = -Date.now();
      const tempMsg: ApiMessage = {
        id: tempId,
        chatId,
        senderId: user.id,
        content: viewOnce ? "__view_once__" : "",
        type: "video_note",
        mediaUrl: uris[0],
        isEdited: false,
        isDeleted: false,
        status: "sent",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      addCachedMessage(chatId, tempMsg);
      onOptimisticSend?.(tempMsg);
      onDone();

      const bgChatId = chatId;
      const bgViewOnce = viewOnce;
      const bgTempId = tempId;
      const bgUris = [...uris];

      (async () => {
        try {
          console.log("[Circle] uploading", bgUris.length, "segment(s)");
          const uploadedPaths = await Promise.all(
            bgUris.map((uri, i) =>
              uploadFile(uri, "video/mp4", `circle_${Date.now()}_seg${i}.mp4`, "video_note")
                .then(r => r.objectPath)
            )
          );
          console.log("[Circle] uploaded:", uploadedPaths);

          let finalObjectPath: string;
          if (uploadedPaths.length === 1) {
            finalObjectPath = uploadedPaths[0];
          } else {
            const merged = await api.post<{ objectPath: string }>("/merge-video", {
              objectPaths: uploadedPaths,
            });
            finalObjectPath = merged.objectPath;
          }

          console.log("[Circle] sending message with path:", finalObjectPath);
          const realMsg = await api.post<ApiMessage>(`/chats/${bgChatId}/messages`, {
            content: bgViewOnce ? "__view_once__" : "",
            type: "video_note",
            mediaUrl: finalObjectPath,
          });
          replaceCachedMessage(bgChatId, bgTempId, realMsg);
          console.log("[Circle] sent successfully, id:", realMsg.id);
        } catch (err) {
          console.error("[Circle] send FAILED:", err);
          removeCachedMessage(bgChatId, bgTempId);
          onSendError?.(bgTempId);
        } finally {
          sendStartedRef.current = false;
        }
      })();
    }, [chatId, user, viewOnce, onOptimisticSend, onSendError, onDone]);

    // ─── Handlers ─────────────────────────────────────────────────────────────

    const handleSend = useCallback(() => {
      console.log("[Circle] handleSend TAPPED — locked:", lockedRef.current, "isRecording:", isRecordingRef.current, "segments:", segmentsRef.current.length, "isFlipping:", isFlippingRef.current, "pendingOldFlip:", pendingOldFlipResolveRef.current);
      shouldSendRef.current = true;
      // Mid-flip: the OLD recordAsync may still be pending and the NEW one not
      // started yet. Don't dismiss the recorder here — once the old segment is
      // saved (in pendingOldFlipResolveRef branch above) and the new recording
      // starts, the shouldSendRef=true flag will trigger an automatic stop+send
      // (via the 300ms retry in startRecordingInternal).
      if (isFlippingRef.current || pendingOldFlipResolveRef.current) {
        console.log("[Circle] handleSend bailed — flipping in progress");
        return;
      }
      if (!isRecordingRef.current) {
        if (segmentsRef.current.length > 0) {
          console.log("[Circle] handleSend — not recording, flushing", segmentsRef.current.length, "segments");
          const allUris = [...segmentsRef.current];
          segmentsRef.current = [];
          doSend(allUris);
        } else {
          console.log("[Circle] handleSend — not recording, no segments, calling onDone");
          onDone();
        }
        return;
      }
      console.log("[Circle] handleSend — calling requestStopRecording, will await recordAsync resolution");
      requestStopRecording();
      // Safety: if recordAsync never resolves (e.g. expo-camera hung on web),
      // wait longer (3.5s) then flush segments or alert the user.
      setTimeout(() => {
        if (!sendStartedRef.current && visibleRef.current) {
          if (segmentsRef.current.length > 0) {
            console.log("[Circle] handleSend safety timeout — flushing", segmentsRef.current.length, "segments");
            const allUris = [...segmentsRef.current];
            segmentsRef.current = [];
            doSend(allUris);
          } else {
            console.warn("[Circle] handleSend safety timeout — NO SEGMENTS, recordAsync never resolved");
            Alert.alert("Не удалось отправить кружок", "Камера зависла на остановке записи. Попробуйте ещё раз — обычно помогает.");
            onDone();
          }
        }
      }, 3500);
    }, [onDone, doSend, requestStopRecording]);

    const handleDelete = useCallback(() => {
      // Trash MUST always close the recorder — no matter what state recording
      // is in. We discard segments, kick a stop request (best-effort), and
      // close the overlay immediately. Any in-flight recordAsync will either
      // resolve into the !shouldSendRef branch (drops the uri) or be torn
      // down when CameraView unmounts on visible=false.
      shouldSendRef.current = false;
      lockedRef.current = false;
      segmentsRef.current = [];
      sendStartedRef.current = true; // prevents accidental doSend from races
      if (isRecordingRef.current) requestStopRecording();
      onDone();
    }, [onDone, requestStopRecording]);

    const flipWatchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const readyWatchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    // Indirection so callers above can invoke markCameraReady before its
    // declaration without hitting a TDZ when React Compiler hoists deps.
    const markCameraReadyRef = useRef<() => void>(() => {});
    const handleFlip = useCallback(() => {
      // Block flips while a flip is already in progress or before camera is ready.
      if (isFlippingRef.current) return;
      if (!isReady && !isRecordingRef.current) return;

      if (isRecordingRef.current && recordStartRef.current > 0) {
        const elapsedMs = Date.now() - recordStartRef.current;
        accumulatedCsRef.current += Math.floor(elapsedMs / 10);
        accumulatedElapsedMsRef.current += Math.floor(elapsedMs / 100) * 100;
      }
      if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }
      if (progressTimerRef.current) { clearInterval(progressTimerRef.current); progressTimerRef.current = null; }

      isFlippingRef.current = true;
      pendingOldFlipResolveRef.current = true;
      recordingAttemptedRef.current = false;
      setIsFlipping(true);
      setIsReady(false); // new camera will re-fire onCameraReady

      if (isRecordingRef.current) {
        isRecordingRef.current = false;
        // Cancel any pending stop-retries from a previous send press; they would
        // otherwise fire later and try to stop the NEW camera's recording.
        if (stopRetryTimerRef.current) { clearTimeout(stopRetryTimerRef.current); stopRetryTimerRef.current = null; }
        try { cameraRef.current?.stopRecording(); } catch {}
      }
      // Turn torch off when switching to front camera (no flash hardware there).
      setFacing(f => {
        const next = f === "front" ? "back" : "front";
        if (next === "front") setTorchOn(false);
        return next;
      });

      // WATCHDOG: expo-camera's onCameraReady doesn't reliably fire on web /
      // Expo Go after a flip — so we proactively mark the new camera as ready
      // shortly after re-mount. This both clears the spinner AND restarts
      // recording (via markCameraReady → startRecordingInternal).
      if (flipWatchdogRef.current) clearTimeout(flipWatchdogRef.current);
      flipWatchdogRef.current = setTimeout(() => {
        flipWatchdogRef.current = null;
        if (isFlippingRef.current && visibleRef.current) {
          console.warn("[Circle] flip watchdog fired — forcing ready");
          markCameraReadyRef.current();
        }
      }, 600);
    }, [isReady]);

    const handleClose = useCallback(() => {
      // Same as delete — close immediately, discard.
      shouldSendRef.current = false;
      lockedRef.current = false;
      segmentsRef.current = [];
      sendStartedRef.current = true;
      if (isRecordingRef.current) requestStopRecording();
      onDone();
    }, [onDone, requestStopRecording]);


    // ─── Permissions + lifecycle ───────────────────────────────────────────────
    // Only request permissions when the recorder is actually opened by the user

    useEffect(() => {
      if (!visible) return;
      (async () => {
        if (!cameraPermission?.granted) await requestCameraPermission();
        if (!micPermission?.granted) await requestMicPermission();
      })();
    }, [visible]);

    useEffect(() => {
      visibleRef.current = visible;
      if (visible) {
        setTimerCs(0);
        setProgress(0);
        setIsReady(false);
        setLocked(false);
        setTorchOn(false);
        setIsFlipping(false);
        isRecordingRef.current = false;
        shouldSendRef.current = false;
        lockedRef.current = false;
        recordingAttemptedRef.current = false;
        isFlippingRef.current = false;
        pendingOldFlipResolveRef.current = false;
        accumulatedCsRef.current = 0;
        accumulatedElapsedMsRef.current = 0;
        segmentsRef.current = [];
        if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }
        if (progressTimerRef.current) { clearInterval(progressTimerRef.current); progressTimerRef.current = null; }
        if (retryTimerRef.current) { clearTimeout(retryTimerRef.current); retryTimerRef.current = null; }
        if (stopRetryTimerRef.current) { clearTimeout(stopRetryTimerRef.current); stopRetryTimerRef.current = null; }
        if (flipWatchdogRef.current) { clearTimeout(flipWatchdogRef.current); flipWatchdogRef.current = null; }
      }
    }, [visible]);

    // ─── Recording engine ──────────────────────────────────────────────────────

    const startRecordingInternal = useCallback(async () => {
      if (!cameraRef.current || isRecordingRef.current || !visibleRef.current) return;
      isRecordingRef.current = true;
      recordingStartedAtRef.current = Date.now();
      isFlippingRef.current = false;
      setIsFlipping(false);

      recordStartRef.current = Date.now();
      timerRef.current = setInterval(() => {
        setTimerCs(accumulatedCsRef.current + Math.floor((Date.now() - recordStartRef.current) / 10));
      }, 50);

      let elapsed = accumulatedElapsedMsRef.current;
      progressTimerRef.current = setInterval(() => {
        elapsed += 100;
        setProgress(elapsed / (MAX_DURATION * 1000));
        if (elapsed >= MAX_DURATION * 1000 && progressTimerRef.current) {
          clearInterval(progressTimerRef.current);
          progressTimerRef.current = null;
        }
      }, 100);

      if (shouldSendRef.current) {
        retryTimerRef.current = setTimeout(() => {
          retryTimerRef.current = null;
          if (isRecordingRef.current) requestStopRecording();
        }, 300);
      }

      // NOTE: do NOT reset pendingOldFlipResolveRef here — that flag belongs to
      // the OLD camera's recordAsync still pending in the background after a flip.
      // Resetting it now would race with the old promise's resolution and cause
      // the old segment to fall into the "normal end" branch below, dumping the
      // recording silently (segments cleared + onDone called) before the user
      // even pressed Send. The flag is cleared inside the OLD resolution itself.

      try {
        const result = await cameraRef.current.recordAsync({ maxDuration: MAX_DURATION });

        if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }
        if (progressTimerRef.current) { clearInterval(progressTimerRef.current); progressTimerRef.current = null; }
        if (stopRetryTimerRef.current) { clearTimeout(stopRetryTimerRef.current); stopRetryTimerRef.current = null; }
        isRecordingRef.current = false;

        if (pendingOldFlipResolveRef.current) {
          pendingOldFlipResolveRef.current = false;
          if (result?.uri) {
            segmentsRef.current.push(result.uri);
            console.log("[Circle] flip: old segment saved, total segments:", segmentsRef.current.length);
          }
          // If user already pressed Send during the flip and the new camera
          // hasn't started yet (or has nothing to record), flush right now.
          if (shouldSendRef.current && !isRecordingRef.current && segmentsRef.current.length > 0 && !isFlippingRef.current) {
            const allUris = [...segmentsRef.current];
            segmentsRef.current = [];
            doSend(allUris);
          }
          return;
        }

        console.log("[Circle] recordAsync done, uri:", result?.uri ?? "NONE", "shouldSend:", shouldSendRef.current, "segments:", segmentsRef.current.length, "locked:", lockedRef.current);
        if (result?.uri && shouldSendRef.current) {
          segmentsRef.current.push(result.uri);
          const allUris = [...segmentsRef.current];
          segmentsRef.current = [];
          doSend(allUris);
        } else if (segmentsRef.current.length > 0 && shouldSendRef.current) {
          // Recording produced no URI but we have prior segments — still send them.
          if (result?.uri) segmentsRef.current.push(result.uri);
          const allUris = [...segmentsRef.current];
          segmentsRef.current = [];
          doSend(allUris);
        } else if (result?.uri && wasLockedRef.current) {
          // SAFETY: this session was locked at some point (Telegram-style hands-free).
          // recordAsync resolved with a uri but shouldSend is false — likely because
          // a stray gesture cancel fired. Preserve the uri as a segment AND keep
          // the recorder visible so the user's pending Send tap can still flush it.
          console.log("[Circle] recordAsync — was locked but no shouldSend; preserving uri as segment, NOT closing");
          segmentsRef.current.push(result.uri);
        } else {
          console.log("[Circle] recordAsync — DISCARDING (no uri or no shouldSend), closing");
          segmentsRef.current = [];
          onDone();
        }
      } catch (e) {
        console.warn("[Circle] recordAsync THREW:", String(e));
        if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }
        if (progressTimerRef.current) { clearInterval(progressTimerRef.current); progressTimerRef.current = null; }
        if (stopRetryTimerRef.current) { clearTimeout(stopRetryTimerRef.current); stopRetryTimerRef.current = null; }
        isRecordingRef.current = false;

        if (pendingOldFlipResolveRef.current) {
          pendingOldFlipResolveRef.current = false;
          return;
        }
        if (isFlippingRef.current) return;

        if (String(e).includes("not ready") && visibleRef.current) {
          recordingAttemptedRef.current = false;
          retryTimerRef.current = setTimeout(() => {
            retryTimerRef.current = null;
            if (recordingAttemptedRef.current || !visibleRef.current) return;
            recordingAttemptedRef.current = true;
            startRecordingInternal();
          }, 600);
        } else {
          onDone();
        }
      }
    }, [doSend, onDone]);

    // Single source of truth for "camera is usable now". Called from both the
    // real onCameraReady event AND the watchdog timers (since expo-camera does
    // NOT reliably fire onCameraReady on web / Expo Go).
    const markCameraReady = useCallback(() => {
      if (flipWatchdogRef.current) { clearTimeout(flipWatchdogRef.current); flipWatchdogRef.current = null; }
      if (readyWatchdogRef.current) { clearTimeout(readyWatchdogRef.current); readyWatchdogRef.current = null; }
      isFlippingRef.current = false;
      pendingOldFlipResolveRef.current = false;
      setIsFlipping(false);
      setIsReady(true);
      if (recordingAttemptedRef.current) return;
      recordingAttemptedRef.current = true;
      if (retryTimerRef.current) { clearTimeout(retryTimerRef.current); retryTimerRef.current = null; }
      retryTimerRef.current = setTimeout(() => {
        retryTimerRef.current = null;
        startRecordingInternal();
      }, 80);
    }, [startRecordingInternal]);

    // Keep the indirection ref in sync so early-declared callbacks
    // (e.g. handleFlip / mount watchdog) always invoke the latest impl.
    markCameraReadyRef.current = markCameraReady;

    const handleCameraReady = useCallback(() => {
      markCameraReady();
    }, [markCameraReady]);

    useImperativeHandle(ref, () => ({
      stopAndSend: () => {
        shouldSendRef.current = true;
        // Mid-flip: wait for the new recording to pick up shouldSendRef and auto-stop.
        if (isFlippingRef.current || pendingOldFlipResolveRef.current) return;
        if (!isRecordingRef.current) {
          if (segmentsRef.current.length > 0) {
            const allUris = [...segmentsRef.current];
            segmentsRef.current = [];
            doSend(allUris);
          } else {
            onDone();
          }
          return;
        }
        requestStopRecording();
      },
      lock: () => {
        if (lockedRef.current) return;
        lockedRef.current = true;
        wasLockedRef.current = true;
        setLocked(true);
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
      },
      cancel: () => {
        console.log("[Circle] imperative cancel() CALLED — isRecording:", isRecordingRef.current, "locked:", lockedRef.current);
        shouldSendRef.current = false;
        lockedRef.current = false;
        if (isRecordingRef.current) requestStopRecording();
        else onDone();
      },
    }), [requestStopRecording, doSend, onDone]);

    if (!visible) return null;

    const hasPerm = cameraPermission?.granted && micPermission?.granted;
    const dashOffset = RING_CIRCUMFERENCE * (1 - Math.min(progress, 1));
    const SIDE_BTN = 44;

    return (
      <Reanimated.View style={[styles.overlay, overlayStyle]}>

        {/* ── Camera circle + ring (centered) ────────────────────────────── */}
        <Reanimated.View style={[styles.circleArea, circleStyle]}>
          {/* SVG progress ring (above circle) */}
          <View pointerEvents="none" style={styles.ringWrap}>
            <Svg width={RING_SVG_SIZE} height={RING_SVG_SIZE}>
              <SvgCircle
                cx={RING_CX} cy={RING_CY} r={RING_RADIUS}
                fill="none"
                stroke="rgba(255,255,255,0.20)"
                strokeWidth={RING_STROKE}
              />
              {progress > 0 && (
                <SvgCircle
                  cx={RING_CX} cy={RING_CY} r={RING_RADIUS}
                  fill="none"
                  stroke="#FFFFFF"
                  strokeWidth={RING_STROKE}
                  strokeDasharray={`${RING_CIRCUMFERENCE}`}
                  strokeDashoffset={dashOffset}
                  strokeLinecap="round"
                  rotation="-90"
                  origin={`${RING_CX}, ${RING_CY}`}
                />
              )}
            </Svg>
          </View>

          {/* Circular camera view */}
          <View style={styles.circle}>
            {hasPerm && cameraMounted ? (
              <CameraView
                key={facing}
                ref={cameraRef}
                style={StyleSheet.absoluteFill}
                facing={facing}
                mode="video"
                enableTorch={torchOn}
                onCameraReady={handleCameraReady}
              />
            ) : null}
            {/* Show spinner until camera is ready and mounted */}
            {(!cameraMounted || !isReady || isFlipping) && (
              <View style={styles.loadingOverlay}>
                <ActivityIndicator color="#fff" size="large" />
              </View>
            )}
          </View>

          {/* Right side controls (floating next to circle) */}
          <View style={[styles.rightControls, { right: -(SIDE_BTN + 14) }]}>
            <TouchableOpacity
              style={[styles.sideBtn, viewOnce && styles.sideBtnActive]}
              onPress={() => setViewOnce(v => !v)}
              activeOpacity={0.7}
            >
              <View style={styles.viewOnceBadge}>
                <Text style={styles.viewOnceTxt}>1</Text>
              </View>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.sideBtn}
              onPress={handleFlip}
              activeOpacity={0.7}
            >
              <Ionicons name="camera-reverse-outline" size={20} color="#fff" />
            </TouchableOpacity>
          </View>
        </Reanimated.View>

        {/* ── Bottom bar ───────────────────────────────────────────────────── */}
        <View style={[styles.bottomBar, { paddingBottom: Math.max(insets.bottom, 16) }]}>

          {/* Left: delete (trash) */}
          <TouchableOpacity style={styles.iconBtn} onPress={handleDelete} activeOpacity={0.7}>
            <Ionicons name="trash-outline" size={22} color="#fff" />
          </TouchableOpacity>

          {/* Center: timer pill */}
          <View style={styles.timerPill}>
            <Animated.View style={[styles.recDot, { opacity: dotAnim }]} />
            <Text style={styles.timerTxt}>{formatTimer(timerCs)}</Text>
            {facing === "back" && (
              <TouchableOpacity
                onPress={() => setTorchOn(v => !v)}
                style={styles.pillTorch}
                activeOpacity={0.7}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              >
                {torchOn
                  ? <Ionicons name="flash" size={18} color="#FFD60A" />
                  : <Ionicons name="flash-off-outline" size={18} color="#fff" />}
              </TouchableOpacity>
            )}
          </View>

          {/* Right: send button */}
          <TouchableOpacity style={styles.sendBtn} onPress={handleSend} activeOpacity={0.7}>
            <Ionicons name="arrow-up" size={28} color="#fff" />
          </TouchableOpacity>

        </View>
      </Reanimated.View>
    );
  }
);

export default VideoCircleRecorder;

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(10,10,16,0.88)",
    alignItems: "center",
    justifyContent: "center",
    zIndex: 9999,
    elevation: 9999,
  },

  circleArea: {
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 32,
  },

  ringWrap: {
    position: "absolute",
    width: RING_SVG_SIZE,
    height: RING_SVG_SIZE,
    zIndex: 2,
  },

  circle: {
    width: CIRCLE_SIZE,
    height: CIRCLE_SIZE,
    borderRadius: CIRCLE_SIZE / 2,
    overflow: "hidden",
    backgroundColor: "#111",
  },

  noPermView: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
  },
  noPermText: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 13,
  },
  loadingOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.55)",
  },

  rightControls: {
    position: "absolute",
    alignItems: "center",
    gap: 12,
  },
  sideBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: "rgba(255,255,255,0.12)",
    alignItems: "center",
    justifyContent: "center",
  },
  sideBtnActive: {
    backgroundColor: "rgba(42,171,238,0.35)",
  },
  viewOnceBadge: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    borderColor: "#fff",
    alignItems: "center",
    justifyContent: "center",
  },
  viewOnceTxt: {
    color: "#fff",
    fontSize: 12,
    fontWeight: "700",
    lineHeight: 14,
  },

  bottomBar: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingTop: 12,
  },

  iconBtn: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: "rgba(255,255,255,0.10)",
    alignItems: "center",
    justifyContent: "center",
  },

  timerPill: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(255,255,255,0.10)",
    borderRadius: 22,
    paddingVertical: 11,
    paddingHorizontal: 16,
    gap: 10,
    flex: 1,
    marginHorizontal: 12,
  },
  recDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: "#FF3B30",
  },
  timerTxt: {
    color: "#fff",
    fontSize: 14,
    fontWeight: "600",
    letterSpacing: 0.2,
    flex: 1,
  },
  pillTorch: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },

  sendBtn: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: "#2AABEE",
    alignItems: "center",
    justifyContent: "center",
  },
});
