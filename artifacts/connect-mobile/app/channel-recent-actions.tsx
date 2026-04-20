import React, { useEffect, useState, useCallback } from "react";
import {
  View, Text, StyleSheet, FlatList, Pressable, ActivityIndicator,
  useColorScheme, Platform,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import Colors from "@/constants/colors";
import { api, ApiUser } from "@/lib/api";
import { Avatar } from "@/components/Avatar";

type LogEntry = {
  id: number;
  action: string;
  details: string | null;
  createdAt: string;
  actor: ApiUser | null;
  target: ApiUser | null;
};

function actionLabel(entry: LogEntry): { icon: string; color: string; text: string } {
  let details: any = {};
  try { if (entry.details) details = JSON.parse(entry.details); } catch {}

  switch (entry.action) {
    case "kick": {
      const targetName = entry.target
        ? `${entry.target.firstName}${entry.target.lastName ? " " + entry.target.lastName : ""}`
        : (details.name || "пользователя");
      return { icon: "person-remove", color: "#FF3B30", text: `Удалил ${targetName} из канала` };
    }
    case "promote": {
      const targetName = entry.target
        ? `${entry.target.firstName}${entry.target.lastName ? " " + entry.target.lastName : ""}`
        : (details.name || "пользователя");
      return { icon: "shield-checkmark", color: "#30D158", text: `Назначил ${targetName} администратором` };
    }
    case "demote": {
      const targetName = entry.target
        ? `${entry.target.firstName}${entry.target.lastName ? " " + entry.target.lastName : ""}`
        : (details.name || "пользователя");
      return { icon: "shield-outline", color: "#FF9500", text: `Снял ${targetName} с должности администратора` };
    }
    case "channel_edited": {
      const fields: string[] = details.fields || [];
      const fieldNames: Record<string, string> = {
        name: "название", description: "описание", username: "юзернейм", avatarUrl: "аватар",
      };
      const changed = fields.map((f: string) => fieldNames[f] || f).join(", ");
      return { icon: "create", color: "#0A84FF", text: `Изменил настройки канала${changed ? ": " + changed : ""}` };
    }
    case "message_delete":
      return { icon: "trash", color: "#FF3B30", text: "Удалил сообщение" };
    default:
      return { icon: "information-circle", color: "#8E8E93", text: entry.action };
  }
}

function formatRelativeTime(dateStr: string): string {
  const date = new Date(dateStr);
  const now = new Date();
  const diff = now.getTime() - date.getTime();
  const mins = Math.floor(diff / 60000);
  const hours = Math.floor(diff / 3600000);
  const days = Math.floor(diff / 86400000);
  if (mins < 1) return "только что";
  if (mins < 60) return `${mins} мин назад`;
  if (hours < 24) return `${hours} ч назад`;
  if (days < 7) return `${days} дн назад`;
  return date.toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
}

function groupByDate(entries: LogEntry[]): { title: string; data: LogEntry[] }[] {
  const groups: Record<string, LogEntry[]> = {};
  for (const e of entries) {
    const d = new Date(e.createdAt);
    const key = d.toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric" });
    if (!groups[key]) groups[key] = [];
    groups[key].push(e);
  }
  return Object.entries(groups).map(([title, data]) => ({ title, data }));
}

export default function ChannelRecentActionsScreen() {
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? "light"];
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { chatId } = useLocalSearchParams<{ chatId: string }>();

  const [entries, setEntries] = useState<LogEntry[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const data = await api.get<LogEntry[]>(`/chats/${chatId}/admin-log`);
      setEntries(data);
    } catch {}
    setLoading(false);
  }, [chatId]);

  useEffect(() => { load(); }, [load]);

  const sections = groupByDate(entries);

  const renderItem = ({ item }: { item: LogEntry }) => {
    const { icon, color, text } = actionLabel(item);
    const actorName = item.actor
      ? `${item.actor.firstName}${item.actor.lastName ? " " + item.actor.lastName : ""}`
      : "Администратор";

    return (
      <View style={[styles.entry, { borderBottomColor: colors.separator }]}>
        <View style={[styles.iconWrap, { backgroundColor: color + "18" }]}>
          <Ionicons name={icon as any} size={20} color={color} />
        </View>
        <View style={styles.entryInfo}>
          <Text style={[styles.entryActor, { color: colors.primary }]}>{actorName}</Text>
          <Text style={[styles.entryText, { color: colors.text }]}>{text}</Text>
          <Text style={[styles.entryTime, { color: colors.textSecondary }]}>{formatRelativeTime(item.createdAt)}</Text>
        </View>
      </View>
    );
  };

  const renderSection = ({ item }: { item: { title: string; data: LogEntry[] } }) => (
    <View>
      <Text style={[styles.dateHeader, { color: colors.textSecondary }]}>{item.title}</Text>
      {item.data.map(entry => (
        <View key={entry.id}>
          {renderItem({ item: entry })}
        </View>
      ))}
    </View>
  );

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={[styles.header, { paddingTop: insets.top, backgroundColor: colors.surface, borderBottomColor: colors.separator }]}>
        <Pressable onPress={() => router.back()} hitSlop={12} style={styles.backBtn}>
          <Ionicons name={Platform.OS === "ios" ? "chevron-back" : "arrow-back"} size={24} color={colors.primary} />
        </Pressable>
        <Text style={[styles.headerTitle, { color: colors.text }]}>Недавние действия</Text>
        <View style={{ width: 40 }} />
      </View>

      {loading ? (
        <ActivityIndicator style={{ flex: 1 }} color={colors.primary} />
      ) : entries.length === 0 ? (
        <View style={styles.emptyWrap}>
          <Ionicons name="eye-outline" size={56} color={colors.textSecondary} />
          <Text style={[styles.emptyTitle, { color: colors.text }]}>Нет недавних действий</Text>
          <Text style={[styles.emptySubtitle, { color: colors.textSecondary }]}>
            Здесь будут отображаться действия администраторов за последние 30 дней
          </Text>
        </View>
      ) : (
        <FlatList
          data={sections}
          keyExtractor={item => item.title}
          renderItem={renderSection}
          contentContainerStyle={{ paddingBottom: insets.bottom + 20 }}
          ListHeaderComponent={
            <Text style={[styles.hint, { color: colors.textSecondary }]}>
              Действия администраторов за последние 30 дней
            </Text>
          }
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    paddingHorizontal: 12, paddingBottom: 12,
    borderBottomWidth: 0.5,
  },
  backBtn: { width: 40, alignItems: "flex-start" },
  headerTitle: { fontSize: 17, fontWeight: "600" },
  hint: {
    fontSize: 13, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 4, lineHeight: 18,
  },
  dateHeader: {
    fontSize: 13, fontWeight: "600", paddingHorizontal: 16,
    paddingTop: 16, paddingBottom: 6, letterSpacing: 0.2,
  },
  entry: {
    flexDirection: "row", alignItems: "flex-start",
    paddingHorizontal: 16, paddingVertical: 12,
    borderBottomWidth: 0.5, gap: 12,
  },
  iconWrap: {
    width: 40, height: 40, borderRadius: 20,
    alignItems: "center", justifyContent: "center",
  },
  entryInfo: { flex: 1 },
  entryActor: { fontSize: 15, fontWeight: "600" },
  entryText: { fontSize: 14, marginTop: 1 },
  entryTime: { fontSize: 12, marginTop: 3 },
  emptyWrap: {
    flex: 1, alignItems: "center", justifyContent: "center", padding: 40, gap: 12,
  },
  emptyTitle: { fontSize: 18, fontWeight: "600" },
  emptySubtitle: { fontSize: 14, textAlign: "center", lineHeight: 20 },
});
