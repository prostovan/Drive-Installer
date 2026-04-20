import React, { useState, useEffect, useCallback } from "react";
import {
  View, Text, StyleSheet, Modal, Pressable, FlatList,
  Image, Dimensions, ActivityIndicator, useColorScheme,
  Platform, Alert,
} from "react-native";
import * as MediaLibrary from "expo-media-library";
import { Ionicons, Feather, MaterialIcons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Colors from "@/constants/colors";
import * as Haptics from "expo-haptics";

const { width: SCREEN_W } = Dimensions.get("window");
const CELL = (SCREEN_W - 3) / 3;

type Props = {
  visible: boolean;
  onClose: () => void;
  onSendPhoto: (uri: string, mimeType?: string) => void;
  onSendVideo: (uri: string) => void;
  onPickFile: () => void;
  onPickDocument?: () => void;
};

type Tab = "gallery" | "file";

type Asset = MediaLibrary.Asset & { _localUri?: string };

export function MediaPickerSheet({
  visible, onClose, onSendPhoto, onSendVideo, onPickFile,
}: Props) {
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? "light"];
  const insets = useSafeAreaInsets();

  const [permission, requestPermission] = MediaLibrary.usePermissions();
  const [assets, setAssets] = useState<Asset[]>([]);
  const [loading, setLoading] = useState(false);
  const [endCursor, setEndCursor] = useState<string | undefined>();
  const [hasMore, setHasMore] = useState(true);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const loadAssets = useCallback(async (after?: string) => {
    if (!permission?.granted || loading || (!hasMore && after)) return;
    setLoading(true);
    try {
      const result = await MediaLibrary.getAssetsAsync({
        first: 30,
        after,
        sortBy: [MediaLibrary.SortBy.creationTime],
        mediaType: [MediaLibrary.MediaType.photo, MediaLibrary.MediaType.video],
      });
      setAssets(prev => after ? [...prev, ...result.assets] : result.assets);
      setEndCursor(result.endCursor);
      setHasMore(result.hasNextPage);
    } finally {
      setLoading(false);
    }
  }, [permission, loading, hasMore]);

  useEffect(() => {
    if (visible && permission?.granted) {
      setAssets([]);
      setEndCursor(undefined);
      setHasMore(true);
      loadAssets();
    }
  }, [visible, permission?.granted]);

  useEffect(() => {
    if (visible && permission && !permission.granted) {
      requestPermission();
    }
  }, [visible, permission]);

  const handleSelect = async (asset: Asset) => {
    Haptics.selectionAsync();
    try {
      const info = await MediaLibrary.getAssetInfoAsync(asset.id);
      const uri = info.localUri ?? asset.uri;
      if (asset.mediaType === "video") {
        onSendVideo(uri);
      } else {
        onSendPhoto(uri, "image/jpeg");
      }
      onClose();
    } catch {
      Alert.alert("Ошибка", "Не удалось открыть файл");
    }
  };

  const bottomActions = [
    {
      icon: "image-outline",
      label: "Галерея",
      iconLib: "Ionicons",
      color: "#AF52DE",
      onPress: () => { onClose(); onPickFile(); },
    },
    {
      icon: "document-outline",
      label: "Файл",
      iconLib: "Ionicons",
      color: "#FF9500",
      onPress: () => { onClose(); onPickFile(); },
    },
    {
      icon: "location-outline",
      label: "Геопозиция",
      iconLib: "Ionicons",
      color: "#34C759",
      onPress: () => { onClose(); Alert.alert("Скоро", "Геолокация в разработке"); },
    },
    {
      icon: "musical-notes-outline",
      label: "Музыка",
      iconLib: "Ionicons",
      color: "#FF2D55",
      onPress: () => { onClose(); onPickFile(); },
    },
  ];

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <View style={styles.overlay}>
        <Pressable style={styles.backdrop} onPress={onClose} />
        <View style={[styles.sheet, {
          backgroundColor: colorScheme === "dark" ? "#1C1C1E" : "#F2F2F7",
          paddingBottom: insets.bottom + 8,
        }]}>
          <View style={[styles.header, { borderBottomColor: colors.separator }]}>
            <Pressable onPress={onClose} style={styles.closeBtn}>
              <Ionicons name="close" size={20} color={colors.text} />
            </Pressable>
            <Text style={[styles.headerTitle, { color: colors.text }]}>Последние</Text>
            <View style={{ width: 32 }} />
          </View>

          {!permission?.granted ? (
            <View style={styles.noPermission}>
              <Ionicons name="images-outline" size={52} color={colors.textSecondary} />
              <Text style={[styles.noPermText, { color: colors.text }]}>Нет доступа к галерее</Text>
              <Pressable
                style={[styles.grantBtn, { backgroundColor: colors.primary }]}
                onPress={requestPermission}
              >
                <Text style={styles.grantBtnText}>Разрешить доступ</Text>
              </Pressable>
            </View>
          ) : (
            <FlatList
              data={assets}
              numColumns={3}
              keyExtractor={item => item.id}
              style={styles.grid}
              contentContainerStyle={{ gap: 1.5 }}
              columnWrapperStyle={{ gap: 1.5 }}
              onEndReached={() => hasMore && !loading && loadAssets(endCursor)}
              onEndReachedThreshold={0.3}
              ListFooterComponent={loading ? <ActivityIndicator style={{ padding: 20 }} color={colors.primary} /> : null}
              renderItem={({ item }) => (
                <Pressable
                  style={[styles.cell, { width: CELL, height: CELL }]}
                  onPress={() => handleSelect(item)}
                >
                  <Image
                    source={{ uri: item.uri }}
                    style={styles.cellImage}
                    resizeMode="cover"
                  />
                  {item.mediaType === "video" && (
                    <View style={styles.videoBadge}>
                      <Ionicons name="play" size={10} color="#fff" />
                      <Text style={styles.videoDuration}>
                        {formatDuration(Math.round(item.duration))}
                      </Text>
                    </View>
                  )}
                </Pressable>
              )}
            />
          )}

          <View style={[styles.actions, { borderTopColor: colors.separator }]}>
            {bottomActions.map(action => (
              <Pressable
                key={action.label}
                style={styles.actionItem}
                onPress={action.onPress}
              >
                <View style={[styles.actionIcon, { backgroundColor: action.color }]}>
                  <Ionicons name={action.icon as any} size={22} color="#fff" />
                </View>
                <Text style={[styles.actionLabel, { color: colors.text }]}>{action.label}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      </View>
    </Modal>
  );
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

const styles = StyleSheet.create({
  overlay: { flex: 1, justifyContent: "flex-end" },
  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: "rgba(0,0,0,0.45)" },
  sheet: {
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    overflow: "hidden",
    maxHeight: "82%",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: 0.5,
  },
  closeBtn: {
    width: 32, height: 32, borderRadius: 16,
    backgroundColor: "rgba(120,120,128,0.18)",
    alignItems: "center", justifyContent: "center",
  },
  headerTitle: { fontSize: 16, fontWeight: "600" },
  noPermission: {
    alignItems: "center", justifyContent: "center",
    paddingVertical: 60, gap: 16,
  },
  noPermText: { fontSize: 16, fontWeight: "500" },
  grantBtn: { paddingHorizontal: 24, paddingVertical: 12, borderRadius: 20 },
  grantBtnText: { color: "#fff", fontSize: 15, fontWeight: "600" },
  grid: { flex: 1 },
  cell: { position: "relative", overflow: "hidden" },
  cellImage: { width: "100%", height: "100%" },
  videoBadge: {
    position: "absolute", bottom: 5, right: 5,
    flexDirection: "row", alignItems: "center", gap: 3,
    backgroundColor: "rgba(0,0,0,0.55)", borderRadius: 8,
    paddingHorizontal: 5, paddingVertical: 2,
  },
  videoDuration: { color: "#fff", fontSize: 10, fontWeight: "500" },
  actions: {
    flexDirection: "row",
    justifyContent: "space-around",
    paddingVertical: 12,
    paddingHorizontal: 8,
    borderTopWidth: 0.5,
  },
  actionItem: { alignItems: "center", gap: 6, width: 64 },
  actionIcon: { width: 50, height: 50, borderRadius: 25, alignItems: "center", justifyContent: "center" },
  actionLabel: { fontSize: 11, fontWeight: "400", textAlign: "center" },
});
