import * as FileSystem from "expo-file-system/legacy";
import { Audio } from "expo-av";
import { Platform } from "react-native";

function makeWav(segments: { freq: number; dur: number }[], sr = 8000): string {
  let total = 0;
  for (const s of segments) total += Math.floor(sr * s.dur);
  const bytes = new Uint8Array(44 + total * 2);
  const u32 = (o: number, v: number) => { for (let i = 0; i < 4; i++) bytes[o + i] = (v >> (8 * i)) & 0xff; };
  const u16 = (o: number, v: number) => { bytes[o] = v & 0xff; bytes[o + 1] = (v >> 8) & 0xff; };
  bytes.set([0x52,0x49,0x46,0x46], 0); u32(4, bytes.length - 8);
  bytes.set([0x57,0x41,0x56,0x45], 8); bytes.set([0x66,0x6d,0x74,0x20], 12);
  u32(16, 16); u16(20, 1); u16(22, 1); u32(24, sr); u32(28, sr * 2); u16(32, 2); u16(34, 16);
  bytes.set([0x64,0x61,0x74,0x61], 36); u32(40, total * 2);
  let idx = 0;
  for (const seg of segments) {
    const n = Math.floor(sr * seg.dur);
    const fade = Math.min(Math.floor(sr * 0.02), Math.floor(n / 4));
    for (let i = 0; i < n; i++) {
      let env = 1.0;
      if (i < fade) env = i / fade;
      else if (i > n - fade) env = (n - i) / fade;
      const raw = seg.freq > 0 ? Math.sin(2 * Math.PI * seg.freq * (i / sr)) * 0.55 * env : 0;
      const s = Math.max(-32768, Math.min(32767, Math.round(raw * 32767)));
      const u = s < 0 ? s + 65536 : s;
      bytes[44 + idx * 2] = u & 0xff;
      bytes[44 + idx * 2 + 1] = (u >> 8) & 0xff;
      idx++;
    }
  }
  let bin = "";
  for (let i = 0; i < bytes.byteLength; i++) bin += String.fromCharCode(bytes[i]);
  return typeof btoa !== "undefined" ? btoa(bin) : Buffer.from(bin, "binary").toString("base64");
}

async function writeTone(name: string, b64: string): Promise<string> {
  const uri = `${FileSystem.cacheDirectory}${name}.wav`;
  await FileSystem.writeAsStringAsync(uri, b64, { encoding: "base64" as any });
  return uri;
}

let activeSound: Audio.Sound | null = null;

export async function stopCallTone() {
  if (activeSound) {
    try { await activeSound.stopAsync(); await activeSound.unloadAsync(); } catch {}
    activeSound = null;
  }
}

async function playTone(name: string, segments: { freq: number; dur: number }[]) {
  if (Platform.OS === "web") return;
  await stopCallTone();
  try {
    await Audio.setAudioModeAsync({ playsInSilentModeIOS: true, staysActiveInBackground: true });
    const uri = await writeTone(name, makeWav(segments));
    const { sound } = await Audio.Sound.createAsync(
      { uri },
      { shouldPlay: true, isLooping: true, volume: 1.0 }
    );
    activeSound = sound;
  } catch (e) {
    console.warn(`${name} error:`, e);
  }
}

export const playRingTone = () => playTone("ring", [
  { freq: 860, dur: 0.4 },
  { freq: 0,   dur: 0.15 },
  { freq: 860, dur: 0.4 },
  { freq: 0,   dur: 2.05 },
]);

export const playDialTone = () => playTone("dial", [
  { freq: 440, dur: 0.5 },
  { freq: 0,   dur: 0.2 },
  { freq: 440, dur: 0.5 },
  { freq: 0,   dur: 2.3 },
]);
