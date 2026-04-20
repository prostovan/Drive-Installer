import React, { useEffect, useState, useRef } from "react";
import {
  View, Text, ScrollView, Pressable, TextInput,
  useColorScheme, ActivityIndicator, Alert, Animated,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import { api, getMediaUrl } from "@/lib/api";
import { Image as ExpoImage } from "expo-image";

interface BoostChannel {
  id: number; name?: string; username?: string; avatarUrl?: string; subscriberCount?: number;
}

function BoostCard({ title, subtitle, color, icon, children }: {
  title: string; subtitle: string; color: string; icon: string; children: React.ReactNode;
}) {
  const colorScheme = useColorScheme();
  const dark = colorScheme === "dark";
  const card = dark ? "#1C1C28" : "#fff";
  const border = dark ? "rgba(255,255,255,0.07)" : "rgba(0,0,0,0.06)";
  return (
    <View style={{ backgroundColor: card, borderRadius: 18, padding: 16, marginBottom: 12, borderWidth: 1, borderColor: border, shadowColor: color, shadowOpacity: 0.12, shadowRadius: 12, shadowOffset: { width: 0, height: 3 }, elevation: 3 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 14 }}>
        <View style={{ width: 42, height: 42, borderRadius: 13, backgroundColor: color + "18", alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: color + "30" }}>
          <Ionicons name={icon as any} size={20} color={color} />
        </View>
        <View>
          <Text style={{ fontSize: 16, fontWeight: "700", color: dark ? "#fff" : "#000" }}>{title}</Text>
          <Text style={{ fontSize: 12, color: dark ? "rgba(255,255,255,0.5)" : "rgba(0,0,0,0.45)", marginTop: 1 }}>{subtitle}</Text>
        </View>
      </View>
      {children}
    </View>
  );
}

export default function AdminBoostScreen() {
  const colorScheme = useColorScheme();
  const dark = colorScheme === "dark";
  const insets = useSafeAreaInsets();

  const [channels, setChannels] = useState<BoostChannel[]>([]);
  const [loadingChannels, setLoadingChannels] = useState(true);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [searchQuery, setSearchQuery] = useState("");

  const [subAmount, setSubAmount] = useState("1000");
  const [viewAmount, setViewAmount] = useState("10000");
  const [viewMsgCount, setViewMsgCount] = useState("10");
  const [reactionAmount, setReactionAmount] = useState("500");
  const [reactionMsgCount, setReactionMsgCount] = useState("10");

  const [loading, setLoading] = useState<Record<string, boolean>>({});
  const [results, setResults] = useState<Record<string, { ok: boolean; text: string } | null>>({});

  const bg = dark ? "#0A0A0F" : "#F2F2F7";
  const card = dark ? "#1C1C28" : "#fff";
  const text = dark ? "#fff" : "#000";
  const textSub = dark ? "rgba(255,255,255,0.5)" : "rgba(0,0,0,0.45)";
  const border = dark ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.07)";
  const inputBg = dark ? "#0A0A0F" : "#F2F2F7";

  useEffect(() => {
    api.get<BoostChannel[]>("/admin/boost/channels")
      .then(setChannels)
      .catch(e => Alert.alert("Ошибка", e?.message || "Не удалось загрузить каналы"))
      .finally(() => setLoadingChannels(false));
  }, []);

  const selected = channels.find(c => c.id === selectedId);
  const filtered = channels.filter(c =>
    !searchQuery ||
    c.name?.toLowerCase().includes(searchQuery.toLowerCase()) ||
    c.username?.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const boost = async (type: "subscribers" | "views" | "reactions") => {
    if (!selectedId) return Alert.alert("Выберите канал");
    const body: any = { channelId: selectedId };
    if (type === "subscribers") body.amount = parseInt(subAmount) || 0;
    if (type === "views") { body.amount = parseInt(viewAmount) || 0; body.messageCount = parseInt(viewMsgCount) || 10; }
    if (type === "reactions") { body.amount = parseInt(reactionAmount) || 0; body.messageCount = parseInt(reactionMsgCount) || 10; }
    if (!body.amount || body.amount < 1) return Alert.alert("Ошибка", "Введите корректное количество");

    setLoading(l => ({ ...l, [type]: true }));
    setResults(r => ({ ...r, [type]: null }));
    try {
      const res = await api.post<any>(`/admin/boost/${type}`, body);
      if (type === "subscribers") {
        setResults(r => ({ ...r, [type]: { ok: true, text: `Подписчиков теперь: ${res.subscriberCount?.toLocaleString("ru-RU")}` } }));
        setChannels(ch => ch.map(c => c.id === selectedId ? { ...c, subscriberCount: res.subscriberCount } : c));
      } else if (type === "views") {
        setResults(r => ({ ...r, [type]: { ok: true, text: `+${parseInt(viewAmount).toLocaleString("ru-RU")} просм. на ${res.updatedMessages} сообщ.` } }));
      } else {
        setResults(r => ({ ...r, [type]: { ok: true, text: `+${res.placed} реакций добавлено` } }));
      }
    } catch (e: any) {
      setResults(r => ({ ...r, [type]: { ok: false, text: e?.message || "Ошибка" } }));
    } finally {
      setLoading(l => ({ ...l, [type]: false }));
    }
  };

  const NumInput = ({ label, value, onChange, flex = true }: { label: string; value: string; onChange: (v: string) => void; flex?: boolean }) => (
    <View style={flex ? { flex: 1 } : { width: 88 }}>
      <Text style={{ fontSize: 12, color: textSub, marginBottom: 5, fontWeight: "500" }}>{label}</Text>
      <TextInput
        style={{ backgroundColor: inputBg, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15, color: text, borderWidth: 1, borderColor: border, fontWeight: "600" }}
        keyboardType="numeric"
        value={value}
        onChangeText={onChange}
        placeholderTextColor={textSub}
      />
    </View>
  );

  const ResultBanner = ({ type }: { type: string }) => {
    const r = results[type];
    if (!r) return null;
    return (
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: r.ok ? "#34C75916" : "#FF3B3016", borderRadius: 12, padding: 12, marginTop: 10, borderWidth: 1, borderColor: r.ok ? "#34C75930" : "#FF3B3030" }}>
        <Ionicons name={r.ok ? "checkmark-circle" : "close-circle"} size={18} color={r.ok ? "#34C759" : "#FF3B30"} />
        <Text style={{ fontSize: 13, fontWeight: "600", color: r.ok ? "#34C759" : "#FF3B30", flex: 1 }}>{r.text}</Text>
      </View>
    );
  };

  return (
    <View style={{ flex: 1, backgroundColor: bg }}>
      <LinearGradient
        colors={dark ? ["#1A1A2E", "#0A0A0F"] : ["#FF2D55", "#D91A3C"]}
        style={{ paddingTop: insets.top + 4, paddingBottom: 20, paddingHorizontal: 16 }}
      >
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          <Pressable onPress={() => router.back()} style={{ marginRight: 10, padding: 4 }}>
            <Ionicons name="chevron-back" size={26} color="#fff" />
          </Pressable>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 20, fontWeight: "800", color: "#fff" }}>Накрутка</Text>
            <Text style={{ fontSize: 12, color: "rgba(255,255,255,0.7)", marginTop: 1 }}>Boost stats</Text>
          </View>
          <View style={{ backgroundColor: "rgba(255,255,255,0.2)", borderRadius: 20, paddingHorizontal: 12, paddingVertical: 5, borderWidth: 1, borderColor: "rgba(255,255,255,0.3)" }}>
            <Text style={{ color: "#fff", fontSize: 12, fontWeight: "700" }}>BETA</Text>
          </View>
        </View>
      </LinearGradient>

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 16, paddingBottom: insets.bottom + 32 }}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {/* Channel picker */}
        <Text style={{ fontSize: 12, fontWeight: "700", color: textSub, textTransform: "uppercase", letterSpacing: 0.8, marginBottom: 12 }}>
          Выберите канал
        </Text>

        <View style={{ flexDirection: "row", alignItems: "center", backgroundColor: card, borderRadius: 14, paddingHorizontal: 12, marginBottom: 10, height: 44, borderWidth: 1, borderColor: border }}>
          <Ionicons name="search" size={18} color={textSub} style={{ marginRight: 8 }} />
          <TextInput
            style={{ flex: 1, color: text, fontSize: 15, height: "100%" }}
            placeholder="Поиск канала..."
            placeholderTextColor={textSub}
            value={searchQuery}
            onChangeText={setSearchQuery}
          />
        </View>

        {loadingChannels ? (
          <View style={{ alignItems: "center", paddingVertical: 24 }}>
            <ActivityIndicator color="#FF2D55" />
          </View>
        ) : filtered.length === 0 ? (
          <View style={{ alignItems: "center", paddingVertical: 32, gap: 8 }}>
            <Ionicons name="megaphone-outline" size={40} color={textSub} />
            <Text style={{ color: textSub, fontSize: 15 }}>Каналов не найдено</Text>
          </View>
        ) : filtered.map(ch => {
          const isSelected = ch.id === selectedId;
          const avatarUrl = ch.avatarUrl ? getMediaUrl(ch.avatarUrl) : null;
          return (
            <Pressable
              key={ch.id}
              onPress={() => setSelectedId(ch.id)}
              style={{
                flexDirection: "row", alignItems: "center", gap: 12,
                backgroundColor: isSelected ? "#FF2D5512" : card,
                borderRadius: 16, padding: 12, marginBottom: 8,
                borderWidth: 1.5, borderColor: isSelected ? "#FF2D5540" : border,
              }}
            >
              {avatarUrl ? (
                <ExpoImage source={{ uri: avatarUrl }} style={{ width: 44, height: 44, borderRadius: 13 }} contentFit="cover" cachePolicy="memory-disk" />
              ) : (
                <View style={{ width: 44, height: 44, borderRadius: 13, backgroundColor: "#FF2D5520", alignItems: "center", justifyContent: "center" }}>
                  <Ionicons name="megaphone" size={22} color="#FF2D55" />
                </View>
              )}
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 15, fontWeight: "700", color: text }}>{ch.name || "Без названия"}</Text>
                <Text style={{ fontSize: 12, color: textSub, marginTop: 1 }}>
                  {ch.username ? `@${ch.username}` : "—"} · {(ch.subscriberCount ?? 0).toLocaleString("ru-RU")} подп.
                </Text>
              </View>
              {isSelected && (
                <View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: "#FF2D55", alignItems: "center", justifyContent: "center" }}>
                  <Ionicons name="checkmark" size={14} color="#fff" />
                </View>
              )}
            </Pressable>
          );
        })}

        {/* Tools */}
        {selectedId ? (
          <>
            {/* Selected banner */}
            <View style={{ flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: "#FF2D5512", borderRadius: 16, padding: 14, marginTop: 8, marginBottom: 16, borderWidth: 1, borderColor: "#FF2D5530" }}>
              <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: "#FF2D5520", alignItems: "center", justifyContent: "center" }}>
                <Ionicons name="megaphone" size={20} color="#FF2D55" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 15, fontWeight: "700", color: text }}>{selected?.name || "Канал"}</Text>
                <Text style={{ fontSize: 12, color: textSub, marginTop: 1 }}>{(selected?.subscriberCount ?? 0).toLocaleString("ru-RU")} подписчиков</Text>
              </View>
              <Pressable onPress={() => setSelectedId(null)}>
                <View style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: border, alignItems: "center", justifyContent: "center" }}>
                  <Ionicons name="close" size={16} color={textSub} />
                </View>
              </Pressable>
            </View>

            <Text style={{ fontSize: 12, fontWeight: "700", color: textSub, textTransform: "uppercase", letterSpacing: 0.8, marginBottom: 12 }}>
              Инструменты
            </Text>

            {/* Subscribers */}
            <BoostCard title="Подписчики" subtitle="Увеличить счётчик подписчиков" color="#2AABEE" icon="people">
              <View style={{ flexDirection: "row", gap: 10 }}>
                <NumInput label="Количество" value={subAmount} onChange={setSubAmount} />
                <View style={{ alignSelf: "flex-end" }}>
                  <Pressable
                    onPress={() => boost("subscribers")}
                    disabled={loading["subscribers"]}
                    style={{ backgroundColor: "#2AABEE", borderRadius: 12, paddingHorizontal: 18, paddingVertical: 12, alignItems: "center", justifyContent: "center", minWidth: 110 }}
                  >
                    {loading["subscribers"] ? <ActivityIndicator color="#fff" size="small" /> : <Text style={{ color: "#fff", fontSize: 14, fontWeight: "700" }}>Накрутить</Text>}
                  </Pressable>
                </View>
              </View>
              <ResultBanner type="subscribers" />
            </BoostCard>

            {/* Views */}
            <BoostCard title="Просмотры" subtitle="Добавить просмотры к сообщениям" color="#34C759" icon="eye">
              <View style={{ flexDirection: "row", gap: 10, marginBottom: 10 }}>
                <NumInput label="Просмотров" value={viewAmount} onChange={setViewAmount} />
                <NumInput label="Сообщений" value={viewMsgCount} onChange={setViewMsgCount} flex={false} />
              </View>
              <Pressable
                onPress={() => boost("views")}
                disabled={loading["views"]}
                style={{ backgroundColor: "#34C759", borderRadius: 12, paddingVertical: 13, alignItems: "center" }}
              >
                {loading["views"] ? <ActivityIndicator color="#fff" /> : <Text style={{ color: "#fff", fontSize: 15, fontWeight: "700" }}>Накрутить просмотры</Text>}
              </Pressable>
              <ResultBanner type="views" />
            </BoostCard>

            {/* Reactions */}
            <BoostCard title="Реакции" subtitle="Добавить реакции 🔥 к сообщениям" color="#FF9500" icon="flame">
              <View style={{ flexDirection: "row", gap: 10, marginBottom: 10 }}>
                <NumInput label="Реакций" value={reactionAmount} onChange={setReactionAmount} />
                <NumInput label="Сообщений" value={reactionMsgCount} onChange={setReactionMsgCount} flex={false} />
              </View>
              <Pressable
                onPress={() => boost("reactions")}
                disabled={loading["reactions"]}
                style={{ backgroundColor: "#FF9500", borderRadius: 12, paddingVertical: 13, alignItems: "center" }}
              >
                {loading["reactions"] ? <ActivityIndicator color="#fff" /> : <Text style={{ color: "#fff", fontSize: 15, fontWeight: "700" }}>Накрутить реакции</Text>}
              </Pressable>
              <ResultBanner type="reactions" />
            </BoostCard>
          </>
        ) : !loadingChannels && (
          <View style={{ alignItems: "center", paddingVertical: 40, gap: 10 }}>
            <View style={{ width: 72, height: 72, borderRadius: 22, backgroundColor: "#FF2D5520", alignItems: "center", justifyContent: "center" }}>
              <Ionicons name="trending-up" size={36} color="#FF2D55" />
            </View>
            <Text style={{ fontSize: 18, fontWeight: "800", color: text }}>Накрутка метрик</Text>
            <Text style={{ fontSize: 14, color: textSub, textAlign: "center", lineHeight: 20 }}>
              Выберите канал выше, чтобы накручивать подписчиков, просмотры и реакции
            </Text>
          </View>
        )}
      </ScrollView>
    </View>
  );
}
