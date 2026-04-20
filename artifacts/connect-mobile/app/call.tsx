import React, { useState, useEffect, useRef, useCallback } from "react";
import {
  View, Text, StyleSheet, Pressable, Animated, Easing, Platform,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import * as FileSystem from "expo-file-system/legacy";
import { Audio } from "expo-av";
import { CameraView, useCameraPermissions } from "expo-camera";
import { Avatar } from "@/components/Avatar";
import { getSocket } from "@/lib/socket";
import { getToken } from "@/lib/api";
import { playDialTone, stopCallTone } from "@/lib/callTones";
import type { WebRTCSession } from "@/lib/webrtcWeb";

// 400ms chunks: optimal balance — AAC encoder warm-up (~50ms) is now only
// 12.5% of chunk duration instead of 33%, greatly reducing encoder artifacts.
// At 400ms, each chunk contains ~9 AAC frames (1024 samples @ 24kHz = 42ms each).
const CHUNK_MS = 400;
const RING_TIMEOUT_MS = 30000;

export default function CallScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();

  const {
    chatId: chatIdParam,
    callerId: callerIdParam,
    callerName,
    callerAvatar,
    callType,
    outgoing,
    accepted: acceptedParam,
  } = useLocalSearchParams<{
    chatId: string;
    callerId: string;
    callerName: string;
    callerAvatar: string;
    callType: string;
    outgoing: string;
    accepted: string;
  }>();

  const chatId = parseInt(chatIdParam || "0");
  const callerId = parseInt(callerIdParam || "0");
  const isOutgoing = outgoing === "true";
  const isVideo = callType === "video";
  const wasAccepted = acceptedParam === "true";

  const [status, setStatus] = useState<"ringing" | "connected" | "ended">(
    wasAccepted ? "connected" : "ringing"
  );
  const [elapsed, setElapsed] = useState(0);
  const [muted, setMuted] = useState(false);
  // Audio calls: earpiece by default. Video calls: speaker by default.
  const [speakerOn, setSpeakerOn] = useState(isVideo);
  const speakerOnRef = useRef(isVideo);
  const [cameraFacing, setCameraFacing] = useState<"front" | "back">("front");
  const [cameraOff, setCameraOff] = useState(false);

  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const ringTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const socketRef = useRef<ReturnType<typeof getSocket> | null>(null);

  // Recording state
  const recordingRef = useRef<Audio.Recording | null>(null);
  const recordingActiveRef = useRef(false);
  const mutedRef = useRef(false);
  const elapsedRef = useRef(0);
  const statusRef = useRef<"ringing" | "connected" | "ended">(
    wasAccepted ? "connected" : "ringing"
  );

  // Web MediaRecorder (used on web platform instead of expo-av)
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  // Interval handle for web requestData() cycle
  const webDataIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Web AudioContext — schedules chunks at exact times, gap-free (like Discord/Zoom web)
  const audioCtxRef = useRef<AudioContext | null>(null);
  const nextPlayTimeRef = useRef(0);

  // WebRTC (web-only). Once connected, we stop the chunked fallback and
  // route audio through RTCPeerConnection (Opus 128 kbps stereo, AEC/NS).
  const webrtcRef = useRef<WebRTCSession | null>(null);
  const webrtcActiveRef = useRef(false);
  const [webrtcOn, setWebrtcOn] = useState(false);

  // Playback queue — sequential playback for smooth audio (native only)
  // Stores {data: base64, ext: file extension} to pick correct MIME type
  const playbackQueueRef = useRef<{ data: string; ext: string }[]>([]);
  const isPlayingRef = useRef(false);
  const playbackActiveRef = useRef(true);
  const tempFilesRef = useRef<string[]>([]);

  const pulseAnim = useRef(new Animated.Value(1)).current;
  const callRequestSentRef = useRef(false);

  useEffect(() => { mutedRef.current = muted; }, [muted]);
  useEffect(() => { speakerOnRef.current = speakerOn; }, [speakerOn]);
  useEffect(() => { elapsedRef.current = elapsed; }, [elapsed]);
  useEffect(() => { statusRef.current = status; }, [status]);

  useEffect(() => {
    Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, { toValue: 1.13, duration: 900, useNativeDriver: true, easing: Easing.inOut(Easing.ease) }),
        Animated.timing(pulseAnim, { toValue: 1.0, duration: 900, useNativeDriver: true, easing: Easing.inOut(Easing.ease) }),
      ])
    ).start();
  }, []);

  const startTimer = useCallback(() => {
    if (timerRef.current) return;
    timerRef.current = setInterval(() => setElapsed(s => s + 1), 1000);
  }, []);

  const stopTimer = useCallback(() => {
    if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }
  }, []);

  const formatTime = (s: number) =>
    `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;

  // ─── WEB AUDIO ENGINE (AudioContext) ────────────────────────────────────────
  // Uses WebAudio API for gap-free scheduled playback — same approach as Discord/Zoom.
  // decodeAudioData + source.start(scheduledTime) chains chunks with zero gaps.

  const playChunkWeb = useCallback(async (b64: string, ext: string) => {
    if (!playbackActiveRef.current) return;
    try {
      if (!audioCtxRef.current) {
        audioCtxRef.current = new ((window as any).AudioContext || (window as any).webkitAudioContext)();
        nextPlayTimeRef.current = 0;
      }
      const ctx = audioCtxRef.current!;
      if (ctx.state === "suspended") await ctx.resume();

      const binary = atob(b64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);

      const decoded = await ctx.decodeAudioData(bytes.buffer.slice(0));
      const src = ctx.createBufferSource();
      src.buffer = decoded;
      src.connect(ctx.destination);

      // Schedule at exact time — gap-free chaining
      const now = ctx.currentTime;
      const startAt = Math.max(now + 0.05, nextPlayTimeRef.current);
      src.start(startAt);
      nextPlayTimeRef.current = startAt + decoded.duration;
    } catch (e) {
      // Ignore decode errors (e.g. empty/header-only chunks)
    }
  }, []);

  // ─── NATIVE AUDIO ENGINE (expo-av) ──────────────────────────────────────────
  // 6 alternating temp files per extension type
  const rxFileIdx = useRef(0);
  const getRxFile = (ext: string) => {
    rxFileIdx.current = (rxFileIdx.current + 1) % 6;
    return `${FileSystem.cacheDirectory}rx_${rxFileIdx.current}.${ext}`;
  };

  // Pre-loaded next sound: loaded while current is still playing → zero gap at receiver
  const preloadedRef = useRef<{ sound: Audio.Sound; uri: string } | null>(null);

  const loadChunk = useCallback(async ({ data: b64, ext }: { data: string; ext: string }): Promise<{ sound: Audio.Sound; uri: string } | null> => {
    try {
      // Use correct extension matching the sender's format to avoid codec mismatch
      const uri = getRxFile(ext);
      await FileSystem.writeAsStringAsync(uri, b64, { encoding: FileSystem.EncodingType.Base64 as any });
      const { sound } = await Audio.Sound.createAsync(
        { uri },
        { shouldPlay: false, volume: 1.0, progressUpdateIntervalMillis: 50 }
      );
      return { sound, uri };
    } catch { return null; }
  }, []);

  const drainQueue = useCallback(async () => {
    if (isPlayingRef.current) return;
    if (playbackQueueRef.current.length === 0 && !preloadedRef.current) return;
    isPlayingRef.current = true;

    while ((playbackQueueRef.current.length > 0 || preloadedRef.current) && playbackActiveRef.current) {
      let current = preloadedRef.current;
      preloadedRef.current = null;
      if (!current) {
        const chunk = playbackQueueRef.current.shift()!;
        current = await loadChunk(chunk);
      }
      if (!current) continue;

      const playbackDone = new Promise<void>((resolve) => {
        const timeout = setTimeout(resolve, CHUNK_MS + 150);
        current!.sound.setOnPlaybackStatusUpdate((s) => {
          if (s.isLoaded && s.didJustFinish) { clearTimeout(timeout); resolve(); }
        });
      });

      // Pre-load next at 60% of chunk — leaves 160ms for I/O
      const preloadTimer = setTimeout(async () => {
        if (playbackQueueRef.current.length > 0 && !preloadedRef.current) {
          const nextChunk = playbackQueueRef.current.shift()!;
          preloadedRef.current = await loadChunk(nextChunk);
        }
      }, CHUNK_MS * 0.6);

      try { await current.sound.playAsync(); } catch {
        clearTimeout(preloadTimer);
        current.sound.unloadAsync().catch(() => {});
        continue;
      }

      await playbackDone;
      clearTimeout(preloadTimer);
      current.sound.unloadAsync().catch(() => {});
    }

    isPlayingRef.current = false;
    if ((playbackQueueRef.current.length > 0 || preloadedRef.current) && playbackActiveRef.current) {
      drainQueue();
    }
  }, [loadChunk]);

  const enqueueChunk = useCallback((data: string, ext: string) => {
    // WebRTC is live — ignore any straggler chunks from the chunked fallback.
    if (webrtcActiveRef.current) return;
    if (Platform.OS === "web") {
      // Web: AudioContext handles scheduling — no queue needed
      playChunkWeb(data, ext);
      return;
    }
    // Native: adaptive jitter buffer (3 chunks = 1200ms max)
    const q = playbackQueueRef.current;
    if (q.length >= 4) q.shift();
    q.push({ data, ext });
    drainQueue();
  }, [drainQueue, playChunkWeb]);

  const recConfig = {
    isMeteringEnabled: false,
    android: {
      extension: ".m4a",
      outputFormat: Audio.AndroidOutputFormat.MPEG_4,
      audioEncoder: Audio.AndroidAudioEncoder.AAC,
      sampleRate: 24000,   // 24kHz — better voice clarity vs 16kHz
      numberOfChannels: 1,
      bitRate: 40000,      // 40kbps — noticeably cleaner than 24kbps
    },
    ios: {
      extension: ".m4a",
      audioQuality: Audio.IOSAudioQuality.MEDIUM, // better than LOW
      sampleRate: 24000,   // 24kHz — better voice clarity
      numberOfChannels: 1,
      bitRate: 40000,      // 40kbps — cleaner audio
      linearPCMBitDepth: 16,
      linearPCMIsBigEndian: false,
      linearPCMIsFloat: false,
    },
    web: {},
  };

  const prepareRecorder = useCallback(async (): Promise<Audio.Recording | null> => {
    try {
      const r = new Audio.Recording();
      await r.prepareToRecordAsync(recConfig);
      return r;
    } catch { return null; }
  }, []);

  const runRecordingCycle = useCallback(async (sock: ReturnType<typeof getSocket>) => {
    // Pre-prepare first recorder before loop
    let readyRec = await prepareRecorder();

    while (recordingActiveRef.current) {
      if (mutedRef.current) {
        if (readyRec) { try { await readyRec.stopAndUnloadAsync(); } catch {} readyRec = null; }
        await new Promise<void>(r => setTimeout(r, CHUNK_MS));
        if (recordingActiveRef.current && !mutedRef.current) readyRec = await prepareRecorder();
        continue;
      }

      // Use pre-prepared recorder (or prepare now if none available)
      const rec = readyRec ?? await prepareRecorder();
      readyRec = null;
      if (!rec) { await new Promise<void>(r => setTimeout(r, 150)); continue; }

      recordingRef.current = rec;

      try {
        await rec.startAsync();
      } catch {
        recordingRef.current = null;
        try { await rec.stopAndUnloadAsync(); } catch {}
        await new Promise<void>(r => setTimeout(r, 150));
        readyRec = await prepareRecorder();
        continue;
      }

      // KEY: prepare NEXT recorder in parallel while recording current chunk.
      // iOS won't interrupt current recording — same audio session category.
      const nextRecPromise = prepareRecorder();

      // Record for full chunk duration
      await new Promise<void>(r => setTimeout(r, CHUNK_MS));

      if (!recordingActiveRef.current) {
        try { await rec.stopAndUnloadAsync(); } catch {}
        recordingRef.current = null;
        // Clean up the prepared next rec
        nextRecPromise.then(r => { if (r) r.stopAndUnloadAsync().catch(() => {}); });
        break;
      }

      // Stop current — next is already prepared
      let uri: string | null | undefined = null;
      try {
        await rec.stopAndUnloadAsync();
        uri = rec.getURI();
      } catch {}
      recordingRef.current = null;

      // Next recorder is ready (was prepared in parallel)
      readyRec = await nextRecPromise;
      // Gap = only stop time (~30ms), prepare cost is hidden inside recording

      // Send current chunk asynchronously — doesn't block next chunk start
      if (uri && !mutedRef.current) {
        const u = uri;
        FileSystem.readAsStringAsync(u, { encoding: FileSystem.EncodingType.Base64 as any })
          .then(b64 => {
            if (b64) sock.emit("audio_chunk", { chatId, data: b64, ext: "m4a" });
            FileSystem.deleteAsync(u, { idempotent: true }).catch(() => {});
          })
          .catch(() => FileSystem.deleteAsync(u, { idempotent: true }).catch(() => {}));
      } else if (uri) {
        FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});
      }
    }

    if (readyRec) { try { await readyRec.stopAndUnloadAsync(); } catch {} }
  }, [chatId, prepareRecorder]);

  const stopWebChunkedFallback = useCallback(() => {
    if (webDataIntervalRef.current) {
      clearInterval(webDataIntervalRef.current);
      webDataIntervalRef.current = null;
    }
    if (mediaRecorderRef.current) {
      try {
        if (mediaRecorderRef.current.state === "recording") {
          mediaRecorderRef.current.stop();
        }
        mediaRecorderRef.current.stream?.getTracks().forEach((t: MediaStreamTrack) => t.stop());
      } catch {}
      mediaRecorderRef.current = null;
    }
    if (audioCtxRef.current) {
      try { audioCtxRef.current.close(); } catch {}
      audioCtxRef.current = null;
      nextPlayTimeRef.current = 0;
    }
  }, []);

  const stopAudio = useCallback(async () => {
    recordingActiveRef.current = false;
    playbackActiveRef.current = false;

    if (webrtcRef.current) {
      try { webrtcRef.current.stop(); } catch {}
      webrtcRef.current = null;
    }
    webrtcActiveRef.current = false;
    setWebrtcOn(false);

    // Stop web data interval
    if (webDataIntervalRef.current) {
      clearInterval(webDataIntervalRef.current);
      webDataIntervalRef.current = null;
    }
    // Stop web MediaRecorder + mic stream
    if (mediaRecorderRef.current) {
      try {
        if (mediaRecorderRef.current.state === "recording") {
          mediaRecorderRef.current.stop();
        }
        mediaRecorderRef.current.stream?.getTracks().forEach((t: MediaStreamTrack) => t.stop());
      } catch {}
      mediaRecorderRef.current = null;
    }
    // Close AudioContext
    if (audioCtxRef.current) {
      try { audioCtxRef.current.close(); } catch {}
      audioCtxRef.current = null;
      nextPlayTimeRef.current = 0;
    }
    if (recordingRef.current) {
      try { await recordingRef.current.stopAndUnloadAsync(); } catch {}
      recordingRef.current = null;
    }
    // Unload any pre-loaded sound
    if (preloadedRef.current) {
      preloadedRef.current.sound.unloadAsync().catch(() => {});
      preloadedRef.current = null;
    }
    playbackQueueRef.current = [];
    // Clean up temp rx files (native only — web uses data URIs, no files)
    if (Platform.OS !== "web") {
      for (let i = 0; i < 6; i++) {
        for (const ext of ["m4a", "webm", "ogg"]) {
          FileSystem.deleteAsync(`${FileSystem.cacheDirectory}rx_${i}.${ext}`, { idempotent: true }).catch(() => {});
        }
      }
    }
    tempFilesRef.current = [];
  }, []);

  const applyAudioMode = useCallback(async (speaker: boolean) => {
    try {
      await Audio.setAudioModeAsync({
        allowsRecordingIOS: true,
        playsInSilentModeIOS: true,
        staysActiveInBackground: true,
        // Android: true = earpiece, false = loudspeaker
        playThroughEarpieceAndroid: !speaker,
      });
    } catch {}
  }, []);

  const startWebRecording = useCallback(async (sock: ReturnType<typeof getSocket>) => {
    try {
      const stream = await (navigator as any).mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          sampleRate: 24000,
          channelCount: 1,
        },
        video: false,
      });

      const mimeType = (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported("audio/webm;codecs=opus"))
        ? "audio/webm;codecs=opus"
        : (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported("audio/webm"))
        ? "audio/webm"
        : "audio/ogg";
      const ext = mimeType.startsWith("audio/ogg") ? "ogg" : "webm";

      // ── Continuous recording with requestData() every CHUNK_MS ──────────────
      // Unlike stop/restart (which has 50ms gaps per cycle), this never stops the
      // encoder → zero recording gaps → receiver hears continuous audio.
      //
      // WebM structure: first ondataavailable = init segment (EBML headers, Tracks).
      //                 subsequent calls = cluster data (actual audio).
      // We prepend the saved init segment to every audio cluster so each chunk is
      // an independently decodable WebM file (AudioContext.decodeAudioData works).

      const mr = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 40000 });
      mediaRecorderRef.current = mr;

      let initSegment: Uint8Array | null = null;
      let isFirstChunk = true;

      mr.ondataavailable = async (e: BlobEvent) => {
        if (e.data.size === 0) return;
        const buf = await e.data.arrayBuffer();
        const data = new Uint8Array(buf);

        if (isFirstChunk) {
          // First chunk = WebM container headers (EBML + Segment Info + Tracks)
          // Save it — prepend to every subsequent cluster so each becomes a valid WebM
          initSegment = data;
          isFirstChunk = false;
          return; // No audio data yet — don't send
        }

        if (!initSegment || mutedRef.current || !recordingActiveRef.current) return;
        // WebRTC took over — stop emitting chunks immediately.
        if (webrtcActiveRef.current) return;

        // init + cluster = complete independently decodable WebM
        const combined = new Uint8Array(initSegment.length + data.length);
        combined.set(initSegment);
        combined.set(data, initSegment.length);

        let binary = "";
        for (let i = 0; i < combined.byteLength; i++) binary += String.fromCharCode(combined[i]);
        sock.emit("audio_chunk", { chatId, data: btoa(binary), ext });
      };

      recordingActiveRef.current = true;
      mr.start(); // Start continuous recording (no timeslice = no periodic ondataavailable)

      // Immediately request data to capture init segment (headers only, no audio yet)
      setTimeout(() => { try { mr.requestData(); } catch {} }, 50);

      // Poll every CHUNK_MS to extract accumulated audio without stopping encoder
      webDataIntervalRef.current = setInterval(() => {
        if (!recordingActiveRef.current || mr.state !== "recording") {
          clearInterval(webDataIntervalRef.current!);
          webDataIntervalRef.current = null;
          stream.getTracks().forEach((t: MediaStreamTrack) => t.stop());
          return;
        }
        try { mr.requestData(); } catch {}
      }, CHUNK_MS);

    } catch (e) {
      console.warn("[call] Web mic access failed:", e);
    }
  }, [chatId]);

  const startAudio = useCallback(async (sock: ReturnType<typeof getSocket>) => {
    // Always enable playback first — even if recording permission is denied
    playbackActiveRef.current = true;

    if (Platform.OS === "web") {
      // Web: start the chunked fallback first so the call has audio immediately,
      // then race a real WebRTC negotiation. If the peer is also on web, the
      // RTCPeerConnection completes within ~1s and we hot-swap to it
      // (Opus 128 kbps stereo, native AEC/NS, sub-100 ms latency). If the peer
      // is on mobile, the offer/answer never completes and we just keep the
      // chunked stream — same behaviour as before.
      await startWebRecording(sock);
      try {
        const { startWebRTC } = await import("@/lib/webrtcWeb");
        if (webrtcRef.current) { try { webrtcRef.current.stop(); } catch {} }
        webrtcRef.current = await startWebRTC({
          sock,
          chatId,
          isInitiator: isOutgoing,
          onConnected: () => {
            webrtcActiveRef.current = true;
            setWebrtcOn(true);
            // Tear down the chunked path — WebRTC carries the audio now.
            stopWebChunkedFallback();
            // Re-apply current mute state to the WebRTC track.
            webrtcRef.current?.setMuted(mutedRef.current);
          },
          onClosed: () => {
            if (webrtcActiveRef.current) {
              // We had WebRTC and lost it — call simply ends; no graceful
              // fallback to chunked because mic stream was already stopped.
              webrtcActiveRef.current = false;
              setWebrtcOn(false);
            }
          },
        });
        // If user already toggled mute before connection, propagate it.
        webrtcRef.current.setMuted(mutedRef.current);
      } catch (e) {
        console.warn("[call] WebRTC bootstrap failed, staying on chunked", e);
      }
      return;
    }

    const perm = await Audio.requestPermissionsAsync().catch(() => null);
    if (perm?.status !== "granted") return;
    // Apply initial routing based on call type (earpiece for audio, speaker for video)
    await applyAudioMode(speakerOnRef.current);
    recordingActiveRef.current = true;
    runRecordingCycle(sock);
  }, [runRecordingCycle, applyAudioMode, startWebRecording]);

  const endCall = useCallback(async (sock: ReturnType<typeof getSocket> | null, opts: { missed?: boolean } = {}) => {
    stopCallTone();
    stopTimer();
    await stopAudio();
    setStatus("ended");
    if (sock) {
      const dur = elapsedRef.current;
      if (opts.missed || statusRef.current === "ringing") {
        sock.emit("call_missed", { chatId, callType: callType || "audio" });
      } else {
        sock.emit("call_end", { chatId, duration: dur, callType: callType || "audio", missed: false });
      }
    }
    try {
      await Audio.setAudioModeAsync({
        allowsRecordingIOS: false,
        playsInSilentModeIOS: false,
        staysActiveInBackground: false,
      });
    } catch {}
    setTimeout(() => router.back(), 1200);
  }, [chatId, callType, stopTimer, stopAudio, router]);

  useEffect(() => {
    if (!chatId) return;
    let sock: ReturnType<typeof getSocket>;
    let onCallResponse: ((d: any) => void) | null = null;
    let onCallEnded: ((d: any) => void) | null = null;
    let onAudioChunk: ((d: any) => void) | null = null;
    let mounted = true;

    const setup = async () => {
      const token = await getToken();
      if (!token || !mounted) return;
      sock = getSocket(token);
      socketRef.current = sock;
      sock.emit("join_chat", chatId);

      onAudioChunk = ({ data, ext }: { data: string; ext?: string }) => {
        if (data && playbackActiveRef.current) enqueueChunk(data, ext ?? "m4a");
      };

      onCallEnded = (d: any) => {
        if (d?.chatId !== chatId) return;
        stopCallTone();
        stopTimer();
        stopAudio();
        setStatus("ended");
        setTimeout(() => router.back(), 1200);
      };

      sock.on("audio_chunk", onAudioChunk);
      sock.on("call_ended", onCallEnded);

      if (isOutgoing) {
        if (!callRequestSentRef.current) {
          callRequestSentRef.current = true;
          sock.emit("call_request", { chatId, callType: callType || "audio" });
        }
        playDialTone();

        onCallResponse = (d: { chatId: number; accepted: boolean }) => {
          if (d.chatId !== chatId) return;
          stopCallTone();
          if (ringTimeoutRef.current) { clearTimeout(ringTimeoutRef.current); ringTimeoutRef.current = null; }
          if (d.accepted) {
            setStatus("connected");
            startTimer();
            setTimeout(() => startAudio(sock), 300);
            if (Platform.OS !== "web") Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          } else {
            setStatus("ended");
            setTimeout(() => router.back(), 1200);
          }
        };
        sock.on("call_response", onCallResponse);

        ringTimeoutRef.current = setTimeout(() => {
          if (statusRef.current === "ringing") endCall(sock, { missed: true });
        }, RING_TIMEOUT_MS);

      } else if (wasAccepted) {
        sock.emit("call_response", { chatId, callerId, accepted: true });
        startTimer();
        setTimeout(() => startAudio(sock), 300);
      }
    };

    setup();

    return () => {
      mounted = false;
      stopCallTone();
      if (ringTimeoutRef.current) clearTimeout(ringTimeoutRef.current);
      stopTimer();
      stopAudio();
      if (sock) {
        if (onCallResponse) sock.off("call_response", onCallResponse);
        if (onCallEnded) sock.off("call_ended", onCallEnded);
        if (onAudioChunk) sock.off("audio_chunk", onAudioChunk);
      }
    };
  }, [chatId]);

  const handleAccept = useCallback(async () => {
    if (Platform.OS !== "web") Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    stopCallTone();
    const token = await getToken();
    if (!token) return;
    const sock = getSocket(token);
    socketRef.current = sock;
    sock.emit("join_chat", chatId);
    sock.emit("call_response", { chatId, callerId, accepted: true });

    const onAudioChunk = ({ data, ext }: { data: string; ext?: string }) => {
      if (data && playbackActiveRef.current) enqueueChunk(data, ext ?? "m4a");
    };
    sock.on("audio_chunk", onAudioChunk);
    const onCallEnded = (d: any) => {
      if (d?.chatId !== chatId) return;
      stopTimer();
      stopAudio();
      setStatus("ended");
      setTimeout(() => router.back(), 1200);
    };
    sock.on("call_ended", onCallEnded);

    setStatus("connected");
    startTimer();
    await startAudio(sock);
  }, [chatId, callerId, startTimer, startAudio, enqueueChunk]);

  const handleDecline = useCallback(async () => {
    if (Platform.OS !== "web") Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
    stopCallTone();
    const token = await getToken();
    if (token) {
      const sock = getSocket(token);
      sock.emit("call_response", { chatId, callerId, accepted: false });
    }
    setStatus("ended");
    setTimeout(() => router.back(), 500);
  }, [chatId, callerId]);

  const handleEnd = useCallback(async () => {
    if (Platform.OS !== "web") Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
    if (ringTimeoutRef.current) { clearTimeout(ringTimeoutRef.current); ringTimeoutRef.current = null; }
    await endCall(socketRef.current, {});
  }, [endCall]);

  const toggleMute = useCallback(() => setMuted(m => {
    const next = !m;
    if (webrtcRef.current) webrtcRef.current.setMuted(next);
    return next;
  }), []);

  const toggleSpeaker = useCallback(async () => {
    const next = !speakerOnRef.current;
    setSpeakerOn(next);
    speakerOnRef.current = next;
    await applyAudioMode(next);
  }, [applyAudioMode]);

  const gradientColors: [string, string, string] = isVideo
    ? ["#0d0d0d", "#111111", "#181818"]
    : ["#1a1a3e", "#16213e", "#0f3460"];

  const statusText = () => {
    if (status === "connected") {
      return webrtcOn ? `HD · ${formatTime(elapsed)}` : formatTime(elapsed);
    }
    if (status === "ended") return "Звонок завершён";
    if (isOutgoing) return "Вызов...";
    return "Входящий звонок";
  };

  if (isVideo && status === "connected") {
    return (
      <View style={styles.videoContainer}>
        {!cameraOff && cameraPermission?.granted ? (
          <CameraView
            style={StyleSheet.absoluteFill}
            facing={cameraFacing}
          />
        ) : (
          <View style={[StyleSheet.absoluteFill, { backgroundColor: "#111", alignItems: "center", justifyContent: "center" }]}>
            <Ionicons name="videocam-off" size={48} color="rgba(255,255,255,0.3)" />
          </View>
        )}

        <LinearGradient
          colors={["rgba(0,0,0,0.5)", "transparent", "transparent", "rgba(0,0,0,0.7)"]}
          style={StyleSheet.absoluteFill}
          locations={[0, 0.2, 0.7, 1]}
        />

        <View style={[styles.videoHeader, { paddingTop: insets.top + 12 }]}>
          <View style={styles.remoteThumb}>
            <Avatar
              user={{ id: callerId, firstName: callerName || "?", avatarUrl: callerAvatar || undefined }}
              size={52}
            />
            <View style={styles.remoteConnected}>
              <Ionicons name="ellipse" size={8} color="#34C759" />
            </View>
          </View>
          <View style={{ flex: 1, marginLeft: 10 }}>
            <Text style={styles.videoCallerName} numberOfLines={1}>{callerName}</Text>
            <Text style={styles.videoStatusText}>{formatTime(elapsed)}</Text>
          </View>
        </View>

        <View style={[styles.videoControls, { paddingBottom: insets.bottom + 24 }]}>
          <View style={styles.controlsRow}>
            <View style={styles.btnCol}>
              <Pressable style={[styles.videoBtn, muted && styles.videoBtnActive]} onPress={toggleMute}>
                <Ionicons name={muted ? "mic-off" : "mic"} size={24} color="#fff" />
              </Pressable>
              <Text style={styles.videoBtnLabel}>{muted ? "Включить" : "Микр."}</Text>
            </View>
            <View style={styles.btnCol}>
              <Pressable style={[styles.videoBtn, cameraOff && styles.videoBtnActive]} onPress={() => {
                if (!cameraPermission?.granted) { requestCameraPermission(); }
                else { setCameraOff(v => !v); }
              }}>
                <Ionicons name={cameraOff ? "videocam-off" : "videocam"} size={24} color="#fff" />
              </Pressable>
              <Text style={styles.videoBtnLabel}>{cameraOff ? "Включить" : "Камера"}</Text>
            </View>
            <View style={styles.btnCol}>
              <Pressable style={styles.videoBtn} onPress={() => setCameraFacing(f => f === "front" ? "back" : "front")}>
                <Ionicons name="camera-reverse" size={24} color="#fff" />
              </Pressable>
              <Text style={styles.videoBtnLabel}>Повернуть</Text>
            </View>
            <View style={styles.btnCol}>
              <Pressable style={[styles.videoBtn, styles.endVideoBtn]} onPress={handleEnd}>
                <Ionicons name="call" size={24} color="#fff" style={{ transform: [{ rotate: "135deg" }] }} />
              </Pressable>
              <Text style={styles.videoBtnLabel}>Завершить</Text>
            </View>
          </View>
        </View>
      </View>
    );
  }

  return (
    <LinearGradient colors={gradientColors} style={styles.container} start={{ x: 0, y: 0 }} end={{ x: 0.5, y: 1 }}>
      <View style={[styles.inner, { paddingTop: insets.top + 24, paddingBottom: insets.bottom + 32 }]}>

        <View style={styles.header}>
          <Text style={styles.callTypeLabel}>
            {isVideo ? "Видеозвонок" : "Голосовой звонок"}
          </Text>
        </View>

        <View style={styles.center}>
          <Animated.View style={[styles.avatarRing, { transform: [{ scale: pulseAnim }] }]}>
            <Avatar
              user={{ id: callerId, firstName: callerName || "?", avatarUrl: callerAvatar || undefined }}
              size={100}
            />
          </Animated.View>
          <Text style={styles.name} numberOfLines={1}>{callerName || "Пользователь"}</Text>
          <Text style={styles.statusText}>{statusText()}</Text>
        </View>

        <View style={styles.controls}>
          {status === "ringing" && !isOutgoing ? (
            <View style={styles.answerRow}>
              <View style={styles.btnCol}>
                <Pressable style={[styles.ctrlBtn, styles.declineBtn]} onPress={handleDecline}>
                  <Ionicons name="call" size={30} color="#fff" style={{ transform: [{ rotate: "135deg" }] }} />
                </Pressable>
                <Text style={styles.btnLabel}>Отклонить</Text>
              </View>
              <View style={styles.btnCol}>
                <Pressable style={[styles.ctrlBtn, styles.acceptBtn]} onPress={handleAccept}>
                  <Ionicons name={isVideo ? "videocam" : "call"} size={30} color="#fff" />
                </Pressable>
                <Text style={styles.btnLabel}>Принять</Text>
              </View>
            </View>
          ) : status === "connected" ? (
            <>
              <View style={styles.topRow}>
                <View style={styles.btnCol}>
                  <Pressable style={[styles.ctrlBtn, styles.smallBtn, speakerOn && styles.activeBtn]} onPress={toggleSpeaker}>
                    <Ionicons name={speakerOn ? "volume-high" : "volume-medium"} size={22} color="#fff" />
                  </Pressable>
                  <Text style={styles.btnLabel}>Динамик</Text>
                </View>
                <View style={styles.btnCol}>
                  <Pressable style={[styles.ctrlBtn, styles.smallBtn, muted && styles.activeBtn]} onPress={toggleMute}>
                    <Ionicons name={muted ? "mic-off" : "mic"} size={22} color="#fff" />
                  </Pressable>
                  <Text style={styles.btnLabel}>{muted ? "Включить" : "Выкл. микр."}</Text>
                </View>
              </View>
              <Pressable style={[styles.ctrlBtn, styles.endBtn]} onPress={handleEnd}>
                <Ionicons name="call" size={28} color="#fff" style={{ transform: [{ rotate: "135deg" }] }} />
              </Pressable>
            </>
          ) : status === "ringing" && isOutgoing ? (
            <Pressable style={[styles.ctrlBtn, styles.endBtn]} onPress={handleEnd}>
              <Ionicons name="call" size={28} color="#fff" style={{ transform: [{ rotate: "135deg" }] }} />
            </Pressable>
          ) : null}
        </View>
      </View>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  inner: { flex: 1, alignItems: "center", justifyContent: "space-between" },
  header: { alignItems: "center" },
  callTypeLabel: { color: "rgba(255,255,255,0.65)", fontSize: 15, fontFamily: "Inter_400Regular" },
  center: { alignItems: "center", gap: 16 },
  avatarRing: {
    width: 140, height: 140, borderRadius: 70,
    backgroundColor: "rgba(255,255,255,0.15)",
    alignItems: "center", justifyContent: "center",
    borderWidth: 2, borderColor: "rgba(255,255,255,0.3)",
  },
  name: { color: "#fff", fontSize: 28, fontFamily: "Inter_700Bold", textAlign: "center" },
  statusText: { color: "rgba(255,255,255,0.7)", fontSize: 16, fontFamily: "Inter_400Regular" },
  controls: { width: "100%", alignItems: "center", gap: 24 },
  answerRow: { flexDirection: "row", justifyContent: "space-around", width: "100%", paddingHorizontal: 32 },
  topRow: { flexDirection: "row", justifyContent: "space-around", width: "100%", paddingHorizontal: 40 },
  btnCol: { alignItems: "center", gap: 8 },
  btnLabel: { color: "rgba(255,255,255,0.75)", fontSize: 12, fontFamily: "Inter_400Regular" },
  ctrlBtn: { width: 64, height: 64, borderRadius: 32, alignItems: "center", justifyContent: "center" },
  smallBtn: { backgroundColor: "rgba(255,255,255,0.2)" },
  activeBtn: { backgroundColor: "rgba(255,255,255,0.45)" },
  declineBtn: { backgroundColor: "#FF3B30", width: 72, height: 72, borderRadius: 36 },
  acceptBtn: { backgroundColor: "#34C759", width: 72, height: 72, borderRadius: 36 },
  endBtn: { backgroundColor: "#FF3B30", width: 72, height: 72, borderRadius: 36 },

  videoContainer: { flex: 1, backgroundColor: "#000" },
  videoHeader: {
    position: "absolute", top: 0, left: 0, right: 0,
    flexDirection: "row", alignItems: "center",
    paddingHorizontal: 16, paddingBottom: 12,
  },
  remoteThumb: { position: "relative" },
  remoteConnected: {
    position: "absolute", bottom: 0, right: 0,
    backgroundColor: "#000", borderRadius: 6, padding: 1,
  },
  videoCallerName: { color: "#fff", fontSize: 18, fontFamily: "Inter_600SemiBold" },
  videoStatusText: { color: "rgba(255,255,255,0.7)", fontSize: 13, fontFamily: "Inter_400Regular" },
  videoControls: { position: "absolute", bottom: 0, left: 0, right: 0, paddingHorizontal: 16 },
  controlsRow: { flexDirection: "row", justifyContent: "space-around", alignItems: "center" },
  videoBtn: {
    width: 60, height: 60, borderRadius: 30,
    backgroundColor: "rgba(255,255,255,0.2)",
    alignItems: "center", justifyContent: "center",
  },
  videoBtnActive: { backgroundColor: "rgba(255,255,255,0.5)" },
  endVideoBtn: { backgroundColor: "#FF3B30" },
  videoBtnLabel: {
    color: "rgba(255,255,255,0.8)", fontSize: 11,
    fontFamily: "Inter_400Regular", marginTop: 4,
  },
});
