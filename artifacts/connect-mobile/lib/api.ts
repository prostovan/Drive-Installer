import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";
import * as FileSystem from "expo-file-system/legacy";
import * as Device from "expo-device";
import Constants from "expo-constants";

const TOKEN_KEY = "connect_token";
let _memToken: string | null | undefined = undefined;

// Called by auth.tsx to register logout handler.
// When the server tells us our session was revoked, we call this.
let _onSessionRevoked: (() => void) | null = null;
export function registerSessionRevokedHandler(fn: () => void) {
  _onSessionRevoked = fn;
}
export function triggerSessionRevoked() {
  _onSessionRevoked?.();
}

const getBase = () => {
  const apiDomain = process.env.EXPO_PUBLIC_API_DOMAIN;
  if (apiDomain) return `https://${apiDomain}/api`;
  const domain = process.env.EXPO_PUBLIC_DOMAIN;
  if (domain) return `https://${domain}:8080/api`;
  if (Platform.OS === "web") return "http://localhost:8080/api";
  return "http://localhost:8080/api";
};

export function getMediaUrl(objectPath: string): string {
  if (!objectPath) return "";
  if (objectPath.startsWith("file://") || objectPath.startsWith("content://")) return objectPath;
  // Handle JSON-encoded format: {"objectPath":"/objects/...","url":"..."}
  if (objectPath.trim().startsWith("{")) {
    try {
      const parsed = JSON.parse(objectPath);
      if (parsed?.objectPath) objectPath = parsed.objectPath as string;
    } catch {}
  }
  const apiDomain = process.env.EXPO_PUBLIC_API_DOMAIN;
  const domain = process.env.EXPO_PUBLIC_DOMAIN;
  const base = apiDomain ? `https://${apiDomain}` : domain ? `https://${domain}:8080` : "http://localhost:8080";
  // Full URL from an old/different domain — extract path and rebuild with current base
  if (objectPath.startsWith("http")) {
    try {
      const u = new URL(objectPath);
      const path = u.pathname.replace(/^\/api\/storage/, "");
      return `${base}/api/storage${path}`;
    } catch {}
    return objectPath;
  }
  if (objectPath.startsWith("/static/")) return `${base}${objectPath}`;
  return `${base}/api/storage${objectPath}`;
}

export async function getToken(): Promise<string | null> {
  if (_memToken !== undefined) return _memToken;
  const stored = await AsyncStorage.getItem(TOKEN_KEY);
  _memToken = stored;
  return stored;
}

export async function setToken(token: string): Promise<void> {
  _memToken = token;
  AsyncStorage.setItem(TOKEN_KEY, token).catch(() => {});
}

export async function removeToken(): Promise<void> {
  _memToken = null;
  AsyncStorage.removeItem(TOKEN_KEY).catch(() => {});
}

/** Encode a string so it's safe to use in an HTTP header (ASCII only). */
function headerSafe(value: string): string {
  // If already ASCII-printable — no encoding needed (avoids %20 etc.)
  if (/^[\x20-\x7E]*$/.test(value)) return value;
  // Non-ASCII (Cyrillic, emoji…) — encode safely
  return encodeURIComponent(value);
}

function getDeviceHeaders(): Record<string, string> {
  const h: Record<string, string> = {};
  try {
    const name = Device.deviceName || Device.modelName || "Mobile Device";
    const os   = Platform.OS === "ios" ? "iOS" : Platform.OS === "android" ? "Android" : Platform.OS;
    const osV  = Platform.Version ? String(Platform.Version) : "";
    h["x-device-name"]  = headerSafe(name);
    h["x-platform"]     = headerSafe(`${os}${osV ? " " + osV : ""}`);
    h["x-os-version"]   = osV;
    const appV = Constants.expoConfig?.version || (Constants.manifest as any)?.version || "1.0.0";
    h["x-app-version"]  = appV;
  } catch {}
  return h;
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = await getToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...getDeviceHeaders(),
    ...(options.headers as Record<string, string>),
  };
  if (token) headers["Authorization"] = `Bearer ${token}`;

  const res = await fetch(`${getBase()}${path}`, { ...options, headers });
  const data = await res.json().catch(() => ({}));

  // Session was terminated remotely — force logout
  if (res.status === 401 && data?.error === "SESSION_REVOKED") {
    await removeToken();
    triggerSessionRevoked();
    throw new Error("SESSION_REVOKED");
  }

  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  return data as T;
}

async function normalizeUri(uri: string): Promise<string> {
  if (Platform.OS === "ios" && (uri.startsWith("ph://") || uri.startsWith("assets-library://"))) {
    const parts = uri.split(".");
    const ext = parts.length > 1 ? parts[parts.length - 1].split("?")[0].split("/")[0] : "jpg";
    const dest = `${FileSystem.cacheDirectory}upload_${Date.now()}.${ext}`;
    await FileSystem.copyAsync({ from: uri, to: dest });
    return dest;
  }
  return uri;
}

export async function uploadAudio(
  fileUri: string
): Promise<{ objectPath: string; url: string }> {
  const token = await getToken();
  const ext = fileUri.split(".").pop()?.toLowerCase() || "m4a";
  const mimeMap: Record<string, string> = {
    m4a: "audio/mp4",
    m4r: "audio/mp4",
    "3gp": "audio/3gpp",
    "3gpp": "audio/3gpp",
    aac: "audio/aac",
    mp3: "audio/mpeg",
    wav: "audio/wav",
  };
  const mimeType = mimeMap[ext] || "audio/mp4";
  const fileName = `voice_${Date.now()}.${ext}`;
  const uploadUrl = `${getBase()}/upload`;

  const result = await FileSystem.uploadAsync(uploadUrl, fileUri, {
    httpMethod: "POST",
    uploadType: FileSystem.FileSystemUploadType.MULTIPART,
    fieldName: "file",
    mimeType,
    parameters: {},
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });

  if (result.status < 200 || result.status >= 300) {
    let errMsg = `HTTP ${result.status}`;
    try {
      const body = JSON.parse(result.body);
      errMsg = body?.error || errMsg;
    } catch {}
    throw new Error(errMsg);
  }

  const data = JSON.parse(result.body);
  return { objectPath: data.objectPath, url: getMediaUrl(data.objectPath) };
}

export async function uploadFile(
  fileUri: string,
  mimeType: string,
  fileName: string,
  type?: string,
  extraParams?: Record<string, string | number>,
  onProgress?: (percent: number) => void
): Promise<{ objectPath: string; url: string; blurhash: string | null; thumbData: string | null }> {
  const token = await getToken();
  const normalizedUri = await normalizeUri(fileUri);
  const params = new URLSearchParams();
  if (type) params.set("type", type);
  if (extraParams) Object.entries(extraParams).forEach(([k, v]) => params.set(k, String(v)));
  const qs = params.toString();
  const uploadUrl = `${getBase()}/upload${qs ? `?${qs}` : ""}`;

  return new Promise((resolve, reject) => {
    const formData = new FormData();
    formData.append("file", { uri: normalizedUri, type: mimeType, name: fileName } as any);

    const xhr = new XMLHttpRequest();
    xhr.open("POST", uploadUrl);
    if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`);

    // Track upload progress (0-85%); server processing takes it to 100%
    if (onProgress) {
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) {
          onProgress(Math.round((e.loaded / e.total) * 85));
        }
      };
    }

    xhr.onload = () => {
      try {
        const data = JSON.parse(xhr.responseText);
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve({ objectPath: data.objectPath, url: getMediaUrl(data.objectPath), blurhash: data.blurhash ?? null, thumbData: data.thumbData ?? null });
        } else {
          reject(new Error(data?.error || `HTTP ${xhr.status}`));
        }
      } catch {
        reject(new Error(`HTTP ${xhr.status}`));
      }
    };
    xhr.onerror = () => reject(new Error("Ошибка сети при загрузке файла"));
    xhr.ontimeout = () => reject(new Error("Время ожидания загрузки истекло"));
    xhr.timeout = 300000; // 5 min — server may re-encode large videos
    xhr.send(formData);
  });
}

export const api = {
  post: <T>(path: string, body: unknown) =>
    request<T>(path, { method: "POST", body: JSON.stringify(body) }),
  get: <T>(path: string) => request<T>(path),
  put: <T>(path: string, body: unknown) =>
    request<T>(path, { method: "PUT", body: JSON.stringify(body) }),
  delete: <T>(path: string) => request<T>(path, { method: "DELETE" }),
};

export type ApiUser = {
  id: number;
  firstName: string;
  lastName?: string;
  username?: string;
  bio?: string;
  avatarUrl?: string;
  avatarVideoUrl?: string;
  phone?: string;
  isBot?: boolean;
  isVerified?: boolean;
  isScam?: boolean;
  isAdmin?: boolean;
  isSuperAdmin?: boolean;
  isOnline?: boolean;
  lastSeen?: string;
  phonePrivacy?: string;
  onlinePrivacy?: string;
  isBanned?: boolean;
  banReason?: string;
};

export type ApiMessage = {
  id: number;
  chatId: number;
  senderId: number;
  sender?: ApiUser;
  content?: string;
  type: string;
  mediaUrl?: string;
  mediaBlurhash?: string | null;
  isEdited: boolean;
  isDeleted: boolean;
  status: string;
  replyToId?: number;
  replyTo?: ApiMessage;
  forwardedFrom?: ApiUser | null;
  forwardedFromChat?: { id: number; name?: string; avatarUrl?: string; type?: string } | null;
  reactions?: { emoji: string; count: number; userIds: number[] }[];
  viewCount?: number;
  commentCount?: number;
  transcription?: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ApiStory = {
  id: number;
  mediaUrl: string;
  blurhash?: string | null;
  thumbData?: string | null;
  type: "image" | "video";
  caption?: string | null;
  expiresAt: string;
  createdAt: string;
  viewed: boolean;
  viewCount: number;
};

export type ApiUserStories = {
  userId: number;
  user: { id: number; firstName: string; lastName?: string | null; username?: string | null; avatarUrl?: string | null };
  stories: ApiStory[];
};

export type ApiChat = {
  id: number;
  type: "direct" | "group" | "channel";
  name?: string;
  username?: string | null;
  description?: string | null;
  avatarUrl?: string;
  isVerified?: boolean;
  isScam?: boolean;
  isPinned: boolean;
  isArchived: boolean;
  isMuted?: boolean;
  isMember?: boolean;
  unreadCount: number;
  lastMessage?: ApiMessage;
  pinnedMessageId?: number | null;
  pinnedMessage?: { id: number; content?: string; type: string; sender?: ApiUser } | null;
  members?: { userId: number; role: string; user: ApiUser }[];
  subscriberCount?: number | null;
  isPrivate?: boolean;
  inviteHash?: string | null;
  discussionEnabled?: boolean;
};
