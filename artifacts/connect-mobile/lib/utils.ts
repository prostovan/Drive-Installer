export function formatTime(dateStr: string): string {
  const date = new Date(dateStr);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

  if (diffDays === 0) {
    return date.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  } else if (diffDays === 1) {
    return "Вчера";
  } else if (diffDays < 7) {
    return date.toLocaleDateString("ru-RU", { weekday: "short" });
  } else {
    return date.toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
  }
}

export function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export function getInitials(firstName: string, lastName?: string): string {
  const first = firstName.charAt(0).toUpperCase();
  const last = lastName ? lastName.charAt(0).toUpperCase() : "";
  return first + last;
}

export function getChatName(chat: any, currentUserId: number): string {
  if (chat.name) return chat.name;
  if (chat.type === "direct" && chat.members) {
    const other = chat.members.find((m: any) => m.userId !== currentUserId);
    if (other?.user) {
      return `${other.user.firstName} ${other.user.lastName || ""}`.trim();
    }
  }
  return "Неизвестный чат";
}

export function getChatUser(chat: any, currentUserId: number): any {
  if (chat.type === "direct" && chat.members) {
    return chat.members.find((m: any) => m.userId !== currentUserId)?.user;
  }
  return null;
}

const AVATAR_COLORS = [
  "#FF6B6B", "#4ECDC4", "#45B7D1", "#FED766", "#2AB7CA",
  "#F4A261", "#E76F51", "#264653", "#2A9D8F", "#E9C46A",
];

export function getAvatarColor(id: number): string {
  return AVATAR_COLORS[id % AVATAR_COLORS.length];
}

export function formatLastSeen(lastSeen: string | Date | null | undefined): string {
  if (!lastSeen) return "";
  const date = new Date(lastSeen);
  if (isNaN(date.getTime())) return "";
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffSec = Math.floor(diffMs / 1000);
  const diffMin = Math.floor(diffSec / 60);
  const diffHour = Math.floor(diffMin / 60);
  const diffDay = Math.floor(diffHour / 24);

  if (diffMin < 1) return "был(а) только что";
  if (diffMin < 60) return `был(а) ${diffMin} мин. назад`;
  if (diffHour < 24) return `был(а) ${diffHour} ч. назад`;
  if (diffDay === 1) return "был(а) вчера";
  if (diffDay < 7) return `был(а) ${diffDay} д. назад`;
  return `был(а) ${date.toLocaleDateString("ru-RU", { day: "numeric", month: "long" })}`;
}

export async function compressImage(uri: string): Promise<string> {
  try {
    if (uri.toLowerCase().endsWith(".gif")) return uri;
    const ImageManipulator = await import("expo-image-manipulator");
    const result = await ImageManipulator.manipulateAsync(
      uri,
      [{ resize: { width: 1080 } }],
      { compress: 0.82, format: ImageManipulator.SaveFormat.JPEG }
    );
    return result.uri;
  } catch {
    return uri;
  }
}
