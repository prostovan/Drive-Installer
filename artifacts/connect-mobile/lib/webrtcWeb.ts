// Browser-only WebRTC client for 1-on-1 voice calls.
// Uses existing socket.io signaling channel (webrtc_offer / webrtc_answer /
// webrtc_ice / webrtc_ready / webrtc_bye). Mobile clients ignore these events
// and stay on the chunked audio_chunk fallback, so a web<->mobile call simply
// times out the WebRTC handshake and never affects the chunked path.
//
// Audio quality: stereo Opus @ 128 kbps with FEC, full 48 kHz, browser-native
// AEC / NS / AGC enabled on the local capture.

type Sock = any;

export interface WebRTCSession {
  stop: () => void;
  setMuted: (muted: boolean) => void;
}

const OPUS_PARAMS =
  "minptime=10;useinbandfec=1;usedtx=0;stereo=1;sprop-stereo=1;" +
  "maxaveragebitrate=128000;maxplaybackrate=48000;cbr=0";

// Force high-quality Opus parameters in the SDP. Without this, browsers
// negotiate ~32 kbps mono — fine for speech, far from "Discord-quality".
function tuneOpusSdp(sdp: string): string {
  if (!sdp) return sdp;
  const rtpmap = sdp.match(/a=rtpmap:(\d+)\s+opus\/48000/i);
  if (!rtpmap) return sdp;
  const pt = rtpmap[1];
  const fmtpRe = new RegExp(`a=fmtp:${pt} ([^\\r\\n]*)`);
  if (fmtpRe.test(sdp)) {
    return sdp.replace(fmtpRe, `a=fmtp:${pt} ${OPUS_PARAMS}`);
  }
  return sdp.replace(
    new RegExp(`(a=rtpmap:${pt} opus/48000[^\\r\\n]*\\r?\\n)`, "i"),
    `$1a=fmtp:${pt} ${OPUS_PARAMS}\r\n`
  );
}

// Bump the Opus sender bitrate via RTCRtpSender parameters too — some
// browsers only honour this and ignore the SDP fmtp value.
async function setSenderBitrate(pc: RTCPeerConnection, bps: number) {
  for (const sender of pc.getSenders()) {
    if (!sender.track || sender.track.kind !== "audio") continue;
    try {
      const params = sender.getParameters();
      if (!params.encodings) params.encodings = [{}];
      params.encodings.forEach((e) => {
        e.maxBitrate = bps;
        (e as any).priority = "high";
        (e as any).networkPriority = "high";
      });
      await sender.setParameters(params);
    } catch {}
  }
}

export async function startWebRTC(opts: {
  sock: Sock;
  chatId: number;
  isInitiator: boolean;
  onConnected?: () => void;
  onClosed?: () => void;
}): Promise<WebRTCSession> {
  const { sock, chatId, isInitiator, onConnected, onClosed } = opts;

  const pc = new RTCPeerConnection({
    iceServers: [
      { urls: "stun:stun.l.google.com:19302" },
      { urls: "stun:stun1.l.google.com:19302" },
    ],
  });

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      sampleRate: 48000,
      channelCount: 2,
    },
    video: false,
  });

  for (const track of stream.getTracks()) pc.addTrack(track, stream);

  // Remote audio playback via a hidden <audio> element.
  let audioEl: HTMLAudioElement | null = null;
  pc.ontrack = (ev) => {
    if (!audioEl) {
      audioEl = document.createElement("audio");
      audioEl.autoplay = true;
      audioEl.setAttribute("playsinline", "true");
      (audioEl as any).playsInline = true;
      audioEl.style.display = "none";
      document.body.appendChild(audioEl);
    }
    audioEl.srcObject = ev.streams[0];
    audioEl.play().catch(() => {});
  };

  // Trickle ICE.
  pc.onicecandidate = (ev) => {
    if (ev.candidate) {
      sock.emit("webrtc_ice", { chatId, candidate: ev.candidate.toJSON() });
    }
  };

  let connectedFired = false;
  pc.onconnectionstatechange = () => {
    const st = pc.connectionState;
    if (st === "connected" && !connectedFired) {
      connectedFired = true;
      // Re-assert the bitrate after the answer comes in.
      setSenderBitrate(pc, 128000);
      onConnected?.();
    }
    if (st === "failed" || st === "disconnected" || st === "closed") {
      onClosed?.();
    }
  };

  // Buffer ICE candidates that arrive before remoteDescription is set.
  let remoteDescSet = false;
  const pendingIce: RTCIceCandidateInit[] = [];

  const flushIce = async () => {
    while (pendingIce.length) {
      const c = pendingIce.shift()!;
      try { await pc.addIceCandidate(c); } catch {}
    }
  };

  const onOffer = async (d: { sdp: RTCSessionDescriptionInit; fromUserId?: number }) => {
    if (isInitiator) return;
    try {
      const sdp = { ...d.sdp, sdp: tuneOpusSdp(d.sdp.sdp || "") };
      await pc.setRemoteDescription(sdp);
      remoteDescSet = true;
      await flushIce();
      const answer = await pc.createAnswer();
      const tunedAnswer = { ...answer, sdp: tuneOpusSdp(answer.sdp || "") } as RTCSessionDescriptionInit;
      await pc.setLocalDescription(tunedAnswer);
      sock.emit("webrtc_answer", { chatId, sdp: pc.localDescription });
      await setSenderBitrate(pc, 128000);
    } catch (e) {
      console.warn("[webrtc] onOffer failed", e);
    }
  };

  const onAnswer = async (d: { sdp: RTCSessionDescriptionInit }) => {
    if (!isInitiator) return;
    try {
      const sdp = { ...d.sdp, sdp: tuneOpusSdp(d.sdp.sdp || "") };
      await pc.setRemoteDescription(sdp);
      remoteDescSet = true;
      await flushIce();
      await setSenderBitrate(pc, 128000);
    } catch (e) {
      console.warn("[webrtc] onAnswer failed", e);
    }
  };

  const onIce = async (d: { candidate: RTCIceCandidateInit | null }) => {
    if (!d.candidate) return;
    if (!remoteDescSet) {
      pendingIce.push(d.candidate);
      return;
    }
    try { await pc.addIceCandidate(d.candidate); } catch {}
  };

  const onReady = async () => {
    if (!isInitiator) return;
    if (pc.signalingState !== "stable") return;
    try {
      const offer = await pc.createOffer();
      const tuned = { ...offer, sdp: tuneOpusSdp(offer.sdp || "") } as RTCSessionDescriptionInit;
      await pc.setLocalDescription(tuned);
      sock.emit("webrtc_offer", { chatId, sdp: pc.localDescription });
      await setSenderBitrate(pc, 128000);
    } catch (e) {
      console.warn("[webrtc] createOffer failed", e);
    }
  };

  const onBye = () => onClosed?.();

  sock.on("webrtc_offer", onOffer);
  sock.on("webrtc_answer", onAnswer);
  sock.on("webrtc_ice", onIce);
  sock.on("webrtc_ready", onReady);
  sock.on("webrtc_bye", onBye);

  // Announce we're ready. The peer's onReady (if it's also web) will fire,
  // and the initiator side will then emit the offer.
  sock.emit("webrtc_ready", { chatId });

  return {
    stop: () => {
      try { sock.emit("webrtc_bye", { chatId }); } catch {}
      sock.off("webrtc_offer", onOffer);
      sock.off("webrtc_answer", onAnswer);
      sock.off("webrtc_ice", onIce);
      sock.off("webrtc_ready", onReady);
      sock.off("webrtc_bye", onBye);
      try { pc.close(); } catch {}
      stream.getTracks().forEach((t) => t.stop());
      if (audioEl) {
        try { audioEl.pause(); } catch {}
        try { audioEl.srcObject = null; } catch {}
        audioEl.remove();
        audioEl = null;
      }
    },
    setMuted: (muted: boolean) => {
      stream.getAudioTracks().forEach((t) => { t.enabled = !muted; });
    },
  };
}
