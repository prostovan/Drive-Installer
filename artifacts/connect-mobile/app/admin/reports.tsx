import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  View, Text, ScrollView, Pressable, ActivityIndicator,
  RefreshControl, Alert, useColorScheme, Modal, TouchableWithoutFeedback, StyleSheet,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { Image as ExpoImage } from "expo-image";
import { router } from "expo-router";
import { api, getMediaUrl } from "@/lib/api";

const TABS = [
  { key: "user", label: "Пользователи", icon: "person" },
  { key: "chat", label: "Чаты", icon: "chatbubbles" },
  { key: "channel", label: "Каналы", icon: "megaphone" },
] as const;

type TabKey = "user" | "chat" | "channel";

const REASON_LABELS: Record<string, string> = {
  spam: "Спам", violence: "Насилие", fake: "Фейковый аккаунт",
  fraud: "Мошенничество / скам", drugs: "Наркотики",
  illegal: "Незаконная деятельность", offensive: "Оскорбительный контент",
  harassment: "Преследование", threats: "Угрозы",
  copyright: "Нарушение авторских прав", pornography: "Порно / для взрослых",
  extremism: "Экстремизм / терроризм", illegal_goods: "Нелегальные товары",
  hate: "Ненависть / дискриминация", other: "Другое",
};

const STATUS_CONFIG: Record<string, { label: string; color: string; icon: string }> = {
  pending: { label: "Ожидает", color: "#FF9500", icon: "time" },
  reviewed: { label: "Просмотрена", color: "#34C759", icon: "checkmark-circle" },
  dismissed: { label: "Отклонена", color: "#8E8E93", icon: "close-circle" },
};

interface Report {
  id: number; reason: string; comment: string | null; targetType: string;
  targetUserId: number | null; targetChatId: number | null; status: string;
  createdAt: string; reporterUserId: number;
  reporterFirstName: string | null; reporterLastName: string | null; reporterUsername: string | null;
  targetFirstName: string | null; targetLastName: string | null; targetUsername: string | null;
  targetAvatarUrl: string | null; chatTitle: string | null; chatUsername: string | null;
  chatAvatarUrl: string | null; targetIsBanned?: boolean | null;
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleString("ru-RU", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

const AVATAR_COLORS = ["#2AABEE","#34C759","#FF9500","#AF52DE","#FF3B30","#5856D6","#FF2D55","#00C7BE"];

function ReportAvatar({ url, name, id, size = 44 }: { url?: string | null; name?: string | null; id: number; size?: number }) {
  const initials = (name ?? "?")[0]?.toUpperCase() ?? "?";
  const bgColor = AVATAR_COLORS[id % AVATAR_COLORS.length];
  if (url) {
    return (
      <ExpoImage
        source={{ uri: getMediaUrl(url) }}
        style={{ width: size, height: size, borderRadius: size / 2 }}
        contentFit="cover"
        cachePolicy="memory-disk"
        transition={200}
      />
    );
  }
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: bgColor, alignItems: "center", justifyContent: "center" }}>
      <Text style={{ color: "#fff", fontSize: size * 0.38, fontWeight: "700" }}>{initials}</Text>
    </View>
  );
}

export default function AdminReportsScreen() {
  const colorScheme = useColorScheme();
  const dark = colorScheme === "dark";
  const insets = useSafeAreaInsets();

  const [tab, setTab] = useState<TabKey>("user");
  const [reports, setReports] = useState<Report[]>([]);
  const [total, setTotal] = useState(0);
  const [pendingCount, setPendingCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [selectedReport, setSelectedReport] = useState<Report | null>(null);
  const [actionLoading, setActionLoading] = useState(false);
  const [banLoading, setBanLoading] = useState(false);

  const bg = dark ? "#0A0A0F" : "#F2F2F7";
  const card = dark ? "#1C1C28" : "#fff";
  const text = dark ? "#fff" : "#000";
  const textSub = dark ? "rgba(255,255,255,0.5)" : "rgba(0,0,0,0.45)";
  const border = dark ? "rgba(255,255,255,0.07)" : "rgba(0,0,0,0.07)";

  const fetchReports = useCallback(async (type: TabKey, status: string) => {
    try {
      const params = new URLSearchParams({ targetType: type, limit: "50" });
      if (status) params.set("status", status);
      const data = await api.get<{ reports: Report[]; total: number; pendingCount: number }>(`/admin/reports?${params}`);
      setReports(data.reports);
      setTotal(data.total);
      setPendingCount(data.pendingCount);
    } catch (e: any) {
      Alert.alert("Ошибка", e?.message || "Не удалось загрузить жалобы");
    } finally { setLoading(false); setRefreshing(false); }
  }, []);

  useEffect(() => {
    setLoading(true); setReports([]);
    fetchReports(tab, statusFilter);
  }, [tab, statusFilter, fetchReports]);

  const updateStatus = async (reportId: number, status: string) => {
    setActionLoading(true);
    try {
      await api.put(`/admin/reports/${reportId}`, { status });
      setSelectedReport(null);
      setReports(prev => prev.map(r => r.id === reportId ? { ...r, status } : r));
    } catch (e: any) { Alert.alert("Ошибка", e?.message || "Не удалось обновить статус"); }
    setActionLoading(false);
  };

  const handleBan = (report: Report) => {
    const userName = [report.targetFirstName, report.targetLastName].filter(Boolean).join(" ") || "пользователя";
    Alert.alert("Заблокировать аккаунт", `Заблокировать ${userName}?\nПричина: ${REASON_LABELS[report.reason] ?? report.reason}`, [
      { text: "Отмена", style: "cancel" },
      {
        text: "Заблокировать", style: "destructive", onPress: async () => {
          if (!report.targetUserId) return;
          setBanLoading(true);
          try {
            await api.post(`/admin/users/${report.targetUserId}/ban`, { banReason: REASON_LABELS[report.reason] ?? report.reason, reportId: report.id });
            setSelectedReport(prev => prev ? { ...prev, targetIsBanned: true, status: "reviewed" } : null);
            setReports(prev => prev.map(r => r.id === report.id ? { ...r, targetIsBanned: true, status: "reviewed" } : r));
            Alert.alert("Готово", `${userName} заблокирован`);
          } catch (e: any) { Alert.alert("Ошибка", e?.message); }
          setBanLoading(false);
        },
      },
    ]);
  };

  const handleUnban = (report: Report) => {
    const userName = [report.targetFirstName, report.targetLastName].filter(Boolean).join(" ") || "пользователя";
    Alert.alert("Разблокировать", `Разблокировать ${userName}?`, [
      { text: "Отмена", style: "cancel" },
      {
        text: "Разблокировать", onPress: async () => {
          if (!report.targetUserId) return;
          setBanLoading(true);
          try {
            await api.post(`/admin/users/${report.targetUserId}/unban`, {});
            setSelectedReport(prev => prev ? { ...prev, targetIsBanned: false } : null);
            setReports(prev => prev.map(r => r.id === report.id ? { ...r, targetIsBanned: false } : r));
          } catch (e: any) { Alert.alert("Ошибка", e?.message); }
          setBanLoading(false);
        },
      },
    ]);
  };

  const FILTERS = [
    { value: "", label: "Все", icon: "apps" },
    { value: "pending", label: "Ожидают", icon: "time" },
    { value: "reviewed", label: "Просмотрены", icon: "checkmark-circle" },
    { value: "dismissed", label: "Отклонены", icon: "close-circle" },
  ];

  const targetName = (r: Report) => {
    if (r.targetType === "user") return [r.targetFirstName, r.targetLastName].filter(Boolean).join(" ") || `ID ${r.targetUserId}`;
    return r.chatTitle || `ID ${r.targetChatId}`;
  };
  const targetUsername = (r: Report) => {
    if (r.targetType === "user") return r.targetUsername ? `@${r.targetUsername}` : null;
    return r.chatUsername ? `@${r.chatUsername}` : null;
  };
  const targetAvatar = (r: Report) => r.targetType === "user" ? r.targetAvatarUrl : r.chatAvatarUrl;
  const reporterName = (r: Report) => [r.reporterFirstName, r.reporterLastName].filter(Boolean).join(" ") || `ID ${r.reporterUserId}`;

  return (
    <View style={{ flex: 1, backgroundColor: bg }}>
      {/* Header */}
      <LinearGradient
        colors={dark ? ["#1A1A2E", "#0A0A0F"] : ["#FF3B30", "#D62C22"]}
        style={{ paddingTop: insets.top + 4, paddingBottom: 0, paddingHorizontal: 16 }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", paddingBottom: 14 }}>
          <Pressable onPress={() => router.back()} style={{ marginRight: 10, padding: 4 }}>
            <Ionicons name="chevron-back" size={26} color="#fff" />
          </Pressable>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 20, fontWeight: "800", color: "#fff" }}>Жалобы</Text>
            {!loading && total > 0 && (
              <Text style={{ fontSize: 12, color: "rgba(255,255,255,0.7)", marginTop: 1 }}>Всего: {total}</Text>
            )}
          </View>
          {pendingCount > 0 && (
            <View style={{ backgroundColor: "rgba(255,255,255,0.25)", borderRadius: 14, paddingHorizontal: 10, paddingVertical: 4, borderWidth: 1, borderColor: "rgba(255,255,255,0.35)" }}>
              <Text style={{ color: "#fff", fontSize: 12, fontWeight: "700" }}>{pendingCount} ожидают</Text>
            </View>
          )}
        </View>

        {/* Tabs in header */}
        <View style={{ flexDirection: "row", backgroundColor: "rgba(0,0,0,0.18)", borderRadius: 14, padding: 4, marginBottom: 16 }}>
          {TABS.map(t => (
            <Pressable
              key={t.key}
              onPress={() => setTab(t.key)}
              style={{
                flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center",
                gap: 5, paddingVertical: 8, borderRadius: 11,
                backgroundColor: tab === t.key ? "rgba(255,255,255,0.22)" : "transparent",
              }}
            >
              <Ionicons name={t.icon as any} size={14} color={tab === t.key ? "#fff" : "rgba(255,255,255,0.6)"} />
              <Text style={{ fontSize: 13, fontWeight: "700", color: tab === t.key ? "#fff" : "rgba(255,255,255,0.6)" }}>{t.label}</Text>
            </Pressable>
          ))}
        </View>
      </LinearGradient>

      {/* Status filter */}
      <View style={{ paddingHorizontal: 12, paddingVertical: 10 }}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          {FILTERS.map(f => {
            const active = statusFilter === f.value;
            const cfg = f.value ? STATUS_CONFIG[f.value] : null;
            const color = cfg?.color ?? "#2AABEE";
            return (
              <Pressable
                key={f.value}
                onPress={() => setStatusFilter(f.value)}
                style={{
                  flexDirection: "row", alignItems: "center", gap: 5,
                  borderRadius: 20, paddingHorizontal: 12, paddingVertical: 7,
                  backgroundColor: active ? color + "20" : card,
                  borderWidth: 1, borderColor: active ? color + "50" : border,
                }}
              >
                <Ionicons name={f.icon as any} size={13} color={active ? color : textSub} />
                <Text style={{ fontSize: 12, fontWeight: "600", color: active ? color : textSub }}>{f.label}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {/* Content */}
      {loading ? (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 12 }}>
          <ActivityIndicator size="large" color="#FF3B30" />
          <Text style={{ color: textSub, fontSize: 14 }}>Загрузка жалоб...</Text>
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: insets.bottom + 20, gap: 10, paddingTop: 4 }}
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); fetchReports(tab, statusFilter); }} tintColor="#FF3B30" />}
        >
          {reports.length === 0 ? (
            <View style={{ alignItems: "center", paddingTop: 70, gap: 10 }}>
              <Ionicons name="flag-outline" size={52} color={textSub} />
              <Text style={{ color: textSub, fontSize: 16, fontWeight: "700" }}>Жалоб нет</Text>
              <Text style={{ color: textSub, fontSize: 13 }}>В этой категории пусто</Text>
            </View>
          ) : reports.map(r => {
            const statusCfg = STATUS_CONFIG[r.status] ?? STATUS_CONFIG.dismissed;
            return (
              <Pressable
                key={r.id}
                onPress={() => setSelectedReport(r)}
                style={({ pressed }) => ({
                  backgroundColor: card, borderRadius: 18, padding: 14,
                  borderWidth: 1, borderColor: border,
                  shadowColor: "#FF3B30", shadowOpacity: 0.06, shadowRadius: 8, shadowOffset: { width: 0, height: 2 },
                  elevation: 2, opacity: pressed ? 0.92 : 1,
                })}
              >
                {/* Target info */}
                <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 10 }}>
                  <ReportAvatar
                    url={targetAvatar(r)}
                    name={targetName(r)}
                    id={r.targetUserId ?? r.targetChatId ?? r.id}
                    size={46}
                  />
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 15, fontWeight: "700", color: text }} numberOfLines={1}>{targetName(r)}</Text>
                    {targetUsername(r) && <Text style={{ fontSize: 12, color: textSub, marginTop: 1 }}>{targetUsername(r)}</Text>}
                  </View>
                  {/* Status badge */}
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: statusCfg.color + "18", borderRadius: 10, paddingHorizontal: 8, paddingVertical: 4, borderWidth: 1, borderColor: statusCfg.color + "35" }}>
                    <Ionicons name={statusCfg.icon as any} size={11} color={statusCfg.color} />
                    <Text style={{ fontSize: 10, fontWeight: "700", color: statusCfg.color }}>{statusCfg.label}</Text>
                  </View>
                </View>

                {/* Reason */}
                <View style={{ marginTop: 10, flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <View style={{ backgroundColor: "#FF3B3015", borderRadius: 8, paddingHorizontal: 9, paddingVertical: 4, borderWidth: 1, borderColor: "#FF3B3025" }}>
                    <Text style={{ fontSize: 11, fontWeight: "700", color: "#FF3B30" }}>{REASON_LABELS[r.reason] ?? r.reason}</Text>
                  </View>
                  <Text style={{ fontSize: 11, color: textSub }}>{formatDate(r.createdAt)}</Text>
                </View>

                {/* Comment */}
                {r.comment && (
                  <View style={{ backgroundColor: dark ? "rgba(255,255,255,0.05)" : "rgba(0,0,0,0.04)", borderRadius: 10, padding: 9, marginTop: 8, borderWidth: 1, borderColor: border }}>
                    <Text style={{ fontSize: 12, color: textSub, fontStyle: "italic" }} numberOfLines={2}>
                      "{r.comment}"
                    </Text>
                  </View>
                )}

                {/* Reporter */}
                <View style={{ flexDirection: "row", alignItems: "center", gap: 5, marginTop: 9, paddingTop: 9, borderTopWidth: StyleSheet.hairlineWidth || 1, borderTopColor: border }}>
                  <Ionicons name="person-outline" size={11} color={textSub} />
                  <Text style={{ fontSize: 11, color: textSub }}>Жалоба от:</Text>
                  <Text style={{ fontSize: 11, fontWeight: "600", color: text }}>{reporterName(r)}</Text>
                  {r.reporterUsername && <Text style={{ fontSize: 11, color: textSub }}>@{r.reporterUsername}</Text>}
                </View>
              </Pressable>
            );
          })}
        </ScrollView>
      )}

      {/* Detail Modal */}
      <Modal visible={!!selectedReport} transparent animationType="slide" onRequestClose={() => setSelectedReport(null)}>
        <TouchableWithoutFeedback onPress={() => setSelectedReport(null)}>
          <View style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.55)", justifyContent: "flex-end" }}>
            <TouchableWithoutFeedback onPress={() => {}}>
              <View style={{ backgroundColor: card, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingBottom: insets.bottom + 20, maxHeight: "88%" }}>
                {/* Handle */}
                <View style={{ width: 36, height: 4, borderRadius: 2, backgroundColor: dark ? "#48484a" : "#d1d1d6", alignSelf: "center", marginTop: 14, marginBottom: 16 }} />

                {selectedReport && (
                  <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" bounces={false} contentContainerStyle={{ paddingHorizontal: 20 }}>
                    {/* Target */}
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 16 }}>
                      <ReportAvatar url={targetAvatar(selectedReport)} name={targetName(selectedReport)} id={selectedReport.targetUserId ?? selectedReport.targetChatId ?? selectedReport.id} size={52} />
                      <View style={{ flex: 1 }}>
                        <Text style={{ fontSize: 18, fontWeight: "800", color: text }} numberOfLines={1}>{targetName(selectedReport)}</Text>
                        {targetUsername(selectedReport) && <Text style={{ fontSize: 13, color: textSub, marginTop: 2 }}>{targetUsername(selectedReport)}</Text>}
                      </View>
                    </View>

                    {/* Info rows */}
                    {[
                      { label: "Причина", content: (
                        <View style={{ backgroundColor: "#FF3B3015", borderRadius: 10, paddingHorizontal: 10, paddingVertical: 5, alignSelf: "flex-start", borderWidth: 1, borderColor: "#FF3B3030" }}>
                          <Text style={{ fontSize: 13, fontWeight: "700", color: "#FF3B30" }}>{REASON_LABELS[selectedReport.reason] ?? selectedReport.reason}</Text>
                        </View>
                      )},
                      ...(selectedReport.comment ? [{ label: "Комментарий", content: (
                        <View style={{ backgroundColor: dark ? "rgba(255,255,255,0.05)" : "rgba(0,0,0,0.04)", borderRadius: 10, padding: 10, borderWidth: 1, borderColor: border }}>
                          <Text style={{ fontSize: 13, color: textSub, fontStyle: "italic", lineHeight: 19 }}>"{selectedReport.comment}"</Text>
                        </View>
                      )}] : []),
                      { label: "Жалобщик", content: (
                        <Text style={{ fontSize: 15, color: text, fontWeight: "500" }}>
                          {reporterName(selectedReport)}{selectedReport.reporterUsername ? ` (@${selectedReport.reporterUsername})` : ""}
                        </Text>
                      )},
                      { label: "Дата", content: <Text style={{ fontSize: 13, color: textSub }}>{formatDate(selectedReport.createdAt)}</Text> },
                      { label: "Статус", content: (() => {
                        const cfg = STATUS_CONFIG[selectedReport.status] ?? STATUS_CONFIG.dismissed;
                        return (
                          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: cfg.color + "18", borderRadius: 10, paddingHorizontal: 10, paddingVertical: 5, alignSelf: "flex-start", borderWidth: 1, borderColor: cfg.color + "35" }}>
                            <Ionicons name={cfg.icon as any} size={14} color={cfg.color} />
                            <Text style={{ fontSize: 13, fontWeight: "700", color: cfg.color }}>{cfg.label}</Text>
                          </View>
                        );
                      })() },
                    ].map((row, i) => (
                      <View key={i} style={{ marginBottom: 14 }}>
                        <Text style={{ fontSize: 11, fontWeight: "700", color: textSub, textTransform: "uppercase", letterSpacing: 0.7, marginBottom: 6 }}>{row.label}</Text>
                        {row.content}
                      </View>
                    ))}

                    {/* Actions */}
                    <View style={{ marginTop: 4, gap: 10, marginBottom: 8 }}>
                      {selectedReport.status === "pending" && (
                        <View style={{ flexDirection: "row", gap: 10 }}>
                          <Pressable
                            onPress={() => updateStatus(selectedReport.id, "reviewed")}
                            disabled={actionLoading}
                            style={{ flex: 1, paddingVertical: 13, borderRadius: 14, alignItems: "center", backgroundColor: "#34C759" }}
                          >
                            {actionLoading ? <ActivityIndicator color="#fff" /> : <Text style={{ fontSize: 15, fontWeight: "700", color: "#fff" }}>Просмотрена</Text>}
                          </Pressable>
                          <Pressable
                            onPress={() => updateStatus(selectedReport.id, "dismissed")}
                            disabled={actionLoading}
                            style={{ flex: 1, paddingVertical: 13, borderRadius: 14, alignItems: "center", backgroundColor: dark ? "#1C1C28" : "#F2F2F7", borderWidth: 1, borderColor: border }}
                          >
                            {actionLoading ? <ActivityIndicator color={text} /> : <Text style={{ fontSize: 15, fontWeight: "700", color: text }}>Отклонить</Text>}
                          </Pressable>
                        </View>
                      )}

                      {selectedReport.status !== "pending" && (
                        <Pressable
                          onPress={() => updateStatus(selectedReport.id, "pending")}
                          disabled={actionLoading}
                          style={{ paddingVertical: 13, borderRadius: 14, alignItems: "center", backgroundColor: "#FF9500" }}
                        >
                          {actionLoading ? <ActivityIndicator color="#fff" /> : (
                            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                              <Ionicons name="refresh" size={16} color="#fff" />
                              <Text style={{ fontSize: 15, fontWeight: "700", color: "#fff" }}>Вернуть в очередь</Text>
                            </View>
                          )}
                        </Pressable>
                      )}

                      {selectedReport.targetType === "user" && selectedReport.targetUserId && (
                        selectedReport.targetIsBanned ? (
                          <Pressable
                            onPress={() => handleUnban(selectedReport)}
                            disabled={banLoading}
                            style={{ paddingVertical: 13, borderRadius: 14, alignItems: "center", backgroundColor: "#34C75918", borderWidth: 1, borderColor: "#34C75940" }}
                          >
                            {banLoading ? <ActivityIndicator color="#34C759" /> : (
                              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                                <Ionicons name="checkmark-circle" size={16} color="#34C759" />
                                <Text style={{ fontSize: 15, fontWeight: "700", color: "#34C759" }}>Разблокировать аккаунт</Text>
                              </View>
                            )}
                          </Pressable>
                        ) : (
                          <Pressable
                            onPress={() => handleBan(selectedReport)}
                            disabled={banLoading}
                            style={{ paddingVertical: 13, borderRadius: 14, alignItems: "center", backgroundColor: "#FF3B3018", borderWidth: 1, borderColor: "#FF3B3040" }}
                          >
                            {banLoading ? <ActivityIndicator color="#FF3B30" /> : (
                              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                                <Ionicons name="ban" size={16} color="#FF3B30" />
                                <Text style={{ fontSize: 15, fontWeight: "700", color: "#FF3B30" }}>Заблокировать аккаунт</Text>
                              </View>
                            )}
                          </Pressable>
                        )
                      )}
                    </View>
                  </ScrollView>
                )}
              </View>
            </TouchableWithoutFeedback>
          </View>
        </TouchableWithoutFeedback>
      </Modal>
    </View>
  );
}

