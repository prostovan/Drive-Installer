import React, { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, forwardRef } from "react";
import {
  View, Text, Pressable, StyleSheet, Dimensions,
  ScrollView, useColorScheme,
} from "react-native";
import Reanimated, {
  useSharedValue, useAnimatedStyle, withTiming, withSpring,
  withDelay, runOnJS, interpolate, Extrapolation, useAnimatedReaction, SharedValue,
} from "react-native-reanimated";
import { BlurView } from "expo-blur";
import { Image as ExpoImage } from "expo-image";
import { Feather, Ionicons } from "@expo/vector-icons";
import { getMediaUrl } from "@/lib/api";
import Colors from "@/constants/colors";
import * as Haptics from "expo-haptics";
import { useSafeAreaInsets } from "react-native-safe-area-context";

const { width: SW, height: SH } = Dimensions.get("window");

const EMOJIS   = ["👍", "❤️", "🔥", "😂", "😮", "😢", "🎉", "💯"];
const PILL_H   = 54;
const PILL_W   = Math.min(360, SW - 16);
const MENU_W   = Math.min(252, SW - 24);
const EMOJI_SLOT = Math.floor((PILL_W - 12) / EMOJIS.length);
const ITEM_H   = 65;

type IoniconName = React.ComponentProps<typeof Ionicons>["name"];
type ActionDef = { icon: IoniconName; label: string; onPress: () => void; danger?: boolean };

export type MessageContextMenuHandle = {
  commitHover: () => boolean;  // returns true if an item was committed
};

interface Props {
  msg: any;
  msgPageX: number;
  msgPageY: number;
  msgWidth: number;
  msgHeight: number;
  snapshotUri?: string;
  isMine: boolean;
  pinLabel?: string;
  fingerX: SharedValue<number>;
  fingerY: SharedValue<number>;
  gestureActive: SharedValue<number>; // 1 while finger is still down on the initiating long-press
  onClose: () => void;
  onReact: (emoji: string) => void;
  onReply: () => void;
  onCopy?: () => void;
  onEdit?: () => void;
  onPin?: () => void;
  onForward: () => void;
  onDeleteSelf: () => void;
  onDeleteAll?: () => void;
}

export const MessageContextMenu = forwardRef<MessageContextMenuHandle, Props>(function MessageContextMenu({
  msg, msgPageX, msgPageY, msgWidth, msgHeight, snapshotUri, isMine, pinLabel,
  fingerX, fingerY, gestureActive,
  onClose, onReact, onReply, onCopy, onEdit, onPin, onForward, onDeleteSelf, onDeleteAll,
}, ref) {
  const colorScheme = useColorScheme();
  const dark = colorScheme === "dark";
  const colors = Colors[dark ? "dark" : "light"];
  const insets = useSafeAreaInsets();

  // ── Action list (text only gets copy/edit) ────────────────────────────────
  const actions: ActionDef[] = useMemo(() => {
    const a: ActionDef[] = [
      { icon: "arrow-undo-outline", label: "Ответить", onPress: onReply },
    ];
    if (msg.type === "text") {
      a.push({ icon: "copy-outline", label: "Скопировать", onPress: () => onCopy?.() });
      if (isMine) a.push({ icon: "create-outline", label: "Изменить", onPress: () => onEdit?.() });
    }
    a.push({ icon: (pinLabel === "Открепить" ? "pin" : "pin-outline"), label: pinLabel ?? "Закрепить", onPress: () => onPin?.() });
    a.push({ icon: "arrow-redo-outline", label: "Переслать", onPress: onForward });
    if (isMine) {
      a.push({ icon: "trash-outline", label: "Удалить у меня", onPress: onDeleteSelf, danger: true });
      if (onDeleteAll) a.push({ icon: "trash", label: "Удалить у всех", onPress: onDeleteAll, danger: true });
    } else {
      if (onDeleteAll) a.push({ icon: "trash", label: "Удалить у всех", onPress: onDeleteAll, danger: true });
      else a.push({ icon: "trash-outline", label: "Удалить", onPress: onDeleteSelf, danger: true });
    }
    return a;
  }, [msg.type, isMine, pinLabel, onReply, onCopy, onEdit, onPin, onForward, onDeleteSelf, onDeleteAll]);

  // ── Geometry: pill above bubble, menu below. Smart clamping near edges ────
  const pillLeft = isMine ? Math.max(8, msgPageX + msgWidth - PILL_W) : Math.min(SW - PILL_W - 8, msgPageX);
  const menuLeft = isMine ? Math.max(8, msgPageX + msgWidth - MENU_W) : Math.min(SW - MENU_W - 8, msgPageX);

  const estimatedMenuH = actions.length * ITEM_H + 8;
  const SAFE_TOP = insets.top + 8;
  const SAFE_BOTTOM = SH - (insets.bottom || 16) - 8;

  // Constrain ghost height: if bubble would not fit between pill and menu,
  // we cap its visible height and let the user scroll inside (Telegram-like).
  const MAX_GHOST_W = SW - 16;
  const ghostScaleW = msgWidth > MAX_GHOST_W ? MAX_GHOST_W / msgWidth : 1;
  const ghostFullW = Math.round(msgWidth * ghostScaleW);
  const ghostFullH = Math.round(msgHeight * ghostScaleW);
  // Hard fit: total vertical budget after pill + menu + paddings (top/between/bottom = 12*2)
  const fitH = Math.max(0, SAFE_BOTTOM - SAFE_TOP - PILL_H - estimatedMenuH - 24);
  // Comfortable minimum, but never larger than fitH (so we never overflow on tiny screens)
  const minPreviewH = Math.min(140, fitH);
  const isScrollable = ghostFullH > fitH && fitH > 0;
  const displayGhostH = isScrollable ? Math.max(minPreviewH, fitH) : ghostFullH;

  // Vertical bounds for the preview's top edge (pill above, menu below — no overlap)
  const minTop = SAFE_TOP + PILL_H + 12;
  const maxTop = Math.max(minTop, SAFE_BOTTOM - estimatedMenuH - displayGhostH - 12);

  // Pick a desired ghost top (centered when scrollable, original position otherwise),
  // then clamp into [minTop, maxTop] so pill/menu always fit.
  let ghostTop = isScrollable
    ? Math.round((minTop + (SAFE_BOTTOM - estimatedMenuH - 12 - displayGhostH)) / 2)
    : msgPageY;
  if (ghostTop < minTop) ghostTop = minTop;
  else if (ghostTop > maxTop) ghostTop = maxTop;

  const ghostShift = ghostTop - msgPageY;
  const pillTop = ghostTop - PILL_H - 12;
  const menuTop = ghostTop + displayGhostH + 12;

  // ── Animation state ───────────────────────────────────────────────────────
  const blurOp = useSharedValue(0);
  const pillOp = useSharedValue(0);
  const pillScale = useSharedValue(0.9);
  const menuOp = useSharedValue(0);
  const menuScale = useSharedValue(0.88);
  const ghostScale = useSharedValue(1);
  const ghostTranslate = useSharedValue(0);
  const eps = EMOJIS.map(() => useSharedValue(0));

  const closingRef = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // ── Item hit-testing ─────────────────────────────────────────────────────
  // Each item reports its page rect via onLayout
  type Rect = { x: number; y: number; w: number; h: number };
  const emojiRects = useRef<(Rect | null)[]>(EMOJIS.map(() => null));
  const menuRects = useRef<(Rect | null)[]>(actions.map(() => null));
  const emojiRectsSV = useSharedValue<Rect[]>([]);
  const menuRectsSV = useSharedValue<Rect[]>([]);

  const hoveredKind = useSharedValue<"none" | "emoji" | "menu">("none" as any);
  const hoveredIndex = useSharedValue(-1);
  const [hoverUI, setHoverUI] = useState<{ kind: "none" | "emoji" | "menu"; index: number }>({ kind: "none", index: -1 });

  const setHoverJS = useCallback((kind: "none" | "emoji" | "menu", index: number) => {
    setHoverUI(prev => {
      if (prev.kind === kind && prev.index === index) return prev;
      if (!(prev.kind === "none" && kind === "none")) {
        Haptics.selectionAsync();
      }
      return { kind, index };
    });
  }, []);

  // Watch finger position, compute hovered item
  useAnimatedReaction(
    () => ({ x: fingerX.value, y: fingerY.value, act: gestureActive.value }),
    (cur, prev) => {
      if (cur.act !== 1) return;  // only hover while finger is still down from long-press
      const x = cur.x, y = cur.y;
      let found = false;
      const er = emojiRectsSV.value;
      for (let i = 0; i < er.length; i++) {
        const r = er[i];
        if (r && x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) {
          if (hoveredKind.value !== "emoji" || hoveredIndex.value !== i) {
            hoveredKind.value = "emoji" as any;
            hoveredIndex.value = i;
            runOnJS(setHoverJS)("emoji", i);
          }
          found = true; break;
        }
      }
      if (!found) {
        const mr = menuRectsSV.value;
        for (let i = 0; i < mr.length; i++) {
          const r = mr[i];
          if (r && x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) {
            if (hoveredKind.value !== "menu" || hoveredIndex.value !== i) {
              hoveredKind.value = "menu" as any;
              hoveredIndex.value = i;
              runOnJS(setHoverJS)("menu", i);
            }
            found = true; break;
          }
        }
      }
      if (!found && (hoveredKind.value !== "none" || hoveredIndex.value !== -1)) {
        hoveredKind.value = "none" as any;
        hoveredIndex.value = -1;
        runOnJS(setHoverJS)("none", -1);
      }
    },
    []
  );

  // ── Commit hovered (called from parent gesture onFinalize) ────────────────
  const animClose = useCallback((after?: () => void) => {
    if (closingRef.current) return;
    closingRef.current = true;
    pillOp.value = withTiming(0, { duration: 130 });
    pillScale.value = withTiming(0.9, { duration: 130 });
    menuOp.value = withTiming(0, { duration: 130 });
    menuScale.value = withTiming(0.88, { duration: 150 });
    eps.forEach(sv => { sv.value = withTiming(0, { duration: 100 }); });
    ghostScale.value = withTiming(1, { duration: 180 });
    ghostTranslate.value = withTiming(0, { duration: 180 });
    blurOp.value = withTiming(0, { duration: 220 }, () => {
      if (after) runOnJS(after)();
      runOnJS(onCloseRef.current)();
    });
  }, []);

  useImperativeHandle(ref, () => ({
    commitHover: () => {
      const kind = hoveredKind.value;
      const idx = hoveredIndex.value;
      if (kind === "emoji" && idx >= 0) {
        const emoji = EMOJIS[idx];
        animClose(() => onReact(emoji));
        return true;
      }
      if (kind === "menu" && idx >= 0) {
        const action = actions[idx];
        animClose(() => action.onPress());
        return true;
      }
      return false;
    },
  }), [actions, onReact, animClose]);

  // ── Animate in ────────────────────────────────────────────────────────────
  useEffect(() => {
    closingRef.current = false;
    blurOp.value = withTiming(1, { duration: 180 });
    ghostScale.value = withTiming(isScrollable ? 1 : 1.04, { duration: 220 });
    ghostTranslate.value = withTiming(ghostShift, { duration: 240 });
    pillOp.value = withTiming(1, { duration: 180 });
    pillScale.value = withTiming(1, { duration: 200 });
    menuOp.value = withDelay(60, withTiming(1, { duration: 160 }));
    menuScale.value = withDelay(60, withTiming(1, { duration: 200 }));
    eps.forEach((sv, i) => {
      sv.value = withDelay(i * 22, withTiming(1, { duration: 180 }));
    });
  }, [msg.id]);

  // ── Animated styles ───────────────────────────────────────────────────────
  const blurStyle = useAnimatedStyle(() => ({ opacity: blurOp.value }));
  const ghostStyle = useAnimatedStyle(() => ({
    transform: [
      { translateY: ghostTranslate.value },
      { scale: ghostScale.value },
    ],
  }));
  const pillStyle = useAnimatedStyle(() => ({
    opacity: pillOp.value,
    transform: [
      { scale: pillScale.value },
      { translateY: interpolate(pillOp.value, [0, 1], [12, 0], Extrapolation.CLAMP) },
    ],
  }));
  const menuStyle = useAnimatedStyle(() => ({
    opacity: menuOp.value,
    transform: [
      { scale: menuScale.value },
      { translateY: interpolate(menuOp.value, [0, 1], [-10, 0], Extrapolation.CLAMP) },
    ],
    // scale origin: top for mine (anchor right-top), top-left otherwise
    transformOrigin: isMine ? "top right" : "top left" as any,
  }));

  // Layout capture helpers — measure each item in window to get true page coords
  const emojiItemRefs = useRef<any[]>([]);
  const menuItemRefs = useRef<any[]>([]);

  const refreshEmojiRect = (i: number) => {
    const node = emojiItemRefs.current[i];
    node?.measureInWindow?.((x: number, y: number, w: number, h: number) => {
      emojiRects.current[i] = { x, y, w, h };
      emojiRectsSV.value = emojiRects.current.filter(Boolean) as Rect[];
    });
  };
  const refreshMenuRect = (i: number) => {
    const node = menuItemRefs.current[i];
    node?.measureInWindow?.((x: number, y: number, w: number, h: number) => {
      menuRects.current[i] = { x, y, w, h };
      menuRectsSV.value = menuRects.current.filter(Boolean) as Rect[];
    });
  };

  const onEmojiLayout = (i: number) => () => { refreshEmojiRect(i); };
  const onMenuItemLayout = (i: number) => () => { refreshMenuRect(i); };

  // ── Render ───────────────────────────────────────────────────────────────
  return (
    <View style={StyleSheet.absoluteFillObject} pointerEvents="box-none">
      {/* Blurred backdrop */}
      <Reanimated.View style={[StyleSheet.absoluteFillObject, blurStyle]}>
        <BlurView intensity={28} tint="dark" style={StyleSheet.absoluteFillObject} />
        <View style={[StyleSheet.absoluteFillObject, { backgroundColor: "rgba(0,0,0,0.28)" }]} />
        <Pressable style={StyleSheet.absoluteFillObject} onPress={() => animClose()} />
      </Reanimated.View>

      {/* Ghost message bubble — rendered ABOVE the blur at original position.
          Cap width to screen-minus-padding, keep aspect ratio, clamp left so
          nothing pokes past the edges (incl. after scale-up). For very tall
          bubbles, height is capped and content scrolls (Telegram-like). */}
      {(() => {
        const ghostLeft = Math.max(8, Math.min(msgPageX, SW - ghostFullW - 8));
        const inner = snapshotUri ? (
          <ExpoImage
            source={{ uri: snapshotUri }}
            style={{ width: ghostFullW, height: ghostFullH }}
            contentFit="fill"
            transition={0}
          />
        ) : (
          <GhostBubble msg={msg} isMine={isMine} width={ghostFullW} height={ghostFullH} />
        );
        return (
          <Reanimated.View
            style={[
              {
                position: "absolute",
                top: msgPageY,
                left: ghostLeft,
                width: ghostFullW,
                height: displayGhostH,
                transformOrigin: "center" as any,
                borderRadius: 18,
                overflow: "hidden",
              },
              ghostStyle,
            ]}
            pointerEvents={isScrollable ? "auto" : "none"}
          >
            {isScrollable ? (
              <ScrollView
                style={{ flex: 1 }}
                contentContainerStyle={{ width: ghostFullW }}
                showsVerticalScrollIndicator
                bounces
                overScrollMode="always"
              >
                {inner}
              </ScrollView>
            ) : (
              inner
            )}
          </Reanimated.View>
        );
      })()}

      {/* Emoji pill */}
      <Reanimated.View
        style={[
          styles.pill,
          pillStyle,
          { top: pillTop, left: pillLeft, width: PILL_W },
        ]}
        pointerEvents="box-none"
      >
        {EMOJIS.map((emoji, i) => {
          const hovered = hoverUI.kind === "emoji" && hoverUI.index === i;
          return (
            <EmojiBtn
              key={emoji}
              emoji={emoji}
              sv={eps[i]}
              hovered={hovered}
              nodeRef={(r: any) => { emojiItemRefs.current[i] = r; }}
              onLayout={onEmojiLayout(i)}
              onPress={() => { animClose(() => onReact(emoji)); }}
            />
          );
        })}
      </Reanimated.View>

      {/* Menu panel — matches "Новый чат" iOS 26 glass menu */}
      <Reanimated.View
        style={[
          styles.menu,
          menuStyle,
          {
            top: menuTop,
            left: menuLeft,
            width: MENU_W,
            shadowColor: "#000",
            shadowOffset: { width: 0, height: 10 },
            shadowOpacity: dark ? 0.55 : 0.18,
            shadowRadius: 28,
            elevation: 20,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: colors.separator,
          },
        ]}
        pointerEvents="box-none"
      >
        <BlurView intensity={100} tint={dark ? "dark" : "light"} style={styles.menuBlur}>
          <View
            style={[
              StyleSheet.absoluteFill,
              { backgroundColor: dark ? "rgba(30,30,32,0.35)" : "rgba(255,255,255,0.35)", borderRadius: 22 },
            ]}
            pointerEvents="none"
          />
          {actions.map((a, i) => {
            const hovered = hoverUI.kind === "menu" && hoverUI.index === i;
            return (
              <View key={i}>
                {i > 0 && (
                  <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.separator, marginHorizontal: 16 }} />
                )}
                <MenuRow
                  icon={a.icon}
                  label={a.label}
                  danger={a.danger}
                  hovered={hovered}
                  dark={dark}
                  primary={colors.primary}
                  textColor={colors.text}
                  nodeRef={(r: any) => { menuItemRefs.current[i] = r; }}
                  onLayout={onMenuItemLayout(i)}
                  onPress={() => { animClose(() => a.onPress()); }}
                />
              </View>
            );
          })}
        </BlurView>
      </Reanimated.View>
    </View>
  );
});

// ─── Ghost bubble (rendered above blur at original position) ────────────────
function GhostBubble({ msg, isMine, width, height }: { msg: any; isMine: boolean; width: number; height: number }) {
  const bg = isMine ? "#4C1D95" : "#1C1C1E";
  const textColor = "#FFFFFF";

  if (msg.type === "image" || msg.type === "video") {
    const uri = msg.mediaUrl ? getMediaUrl(msg.mediaUrl) : undefined;
    return (
      <View style={[ghostStyles.mediaWrap, { width, height, backgroundColor: "#000" }]}>
        {uri && (
          <ExpoImage
            source={{ uri }}
            style={StyleSheet.absoluteFillObject}
            contentFit="cover"
            placeholder={msg.mediaBlurhash ? { blurhash: msg.mediaBlurhash } : undefined}
            transition={0}
          />
        )}
        {msg.content ? (
          <View style={[ghostStyles.captionStrip, { backgroundColor: isMine ? "#4C1D95" : "#1C1C1E" }]}>
            <Text numberOfLines={2} style={ghostStyles.captionText}>{msg.content}</Text>
          </View>
        ) : null}
        {msg.type === "video" && (
          <View style={ghostStyles.playBadge}>
            <Feather name="play" size={22} color="#fff" />
          </View>
        )}
      </View>
    );
  }

  if (msg.type === "sticker" || msg.type === "animated_sticker") {
    const uri = msg.mediaUrl ? getMediaUrl(msg.mediaUrl) : undefined;
    return (
      <View style={{ width, height }}>
        {uri ? (
          <ExpoImage source={{ uri }} style={{ width, height }} contentFit="contain" transition={0} />
        ) : null}
      </View>
    );
  }

  // Default: text bubble
  return (
    <View style={[ghostStyles.textBubble, { backgroundColor: bg, minWidth: Math.min(width, 60) }]}>
      <Text style={[ghostStyles.textContent, { color: textColor }]}>
        {msg.content || ""}
      </Text>
    </View>
  );
}

const ghostStyles = StyleSheet.create({
  mediaWrap: {
    borderRadius: 18,
    overflow: "hidden",
  },
  playBadge: {
    position: "absolute",
    top: "50%", left: "50%",
    marginLeft: -22, marginTop: -22,
    width: 44, height: 44, borderRadius: 22,
    backgroundColor: "rgba(0,0,0,0.55)",
    alignItems: "center", justifyContent: "center",
  },
  textBubble: {
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 8,
    paddingBottom: 6,
    alignSelf: "flex-start",
  },
  captionStrip: {
    position: "absolute",
    left: 0, right: 0, bottom: 0,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  captionText: {
    fontSize: 15,
    color: "#FFFFFF",
    fontFamily: "Inter_400Regular",
  },
  textContent: {
    fontSize: 16,
    fontFamily: "Inter_400Regular",
    lineHeight: 21,
  },
});

// ─── Emoji button ────────────────────────────────────────────────────────────
function EmojiBtn({ emoji, sv, hovered, nodeRef, onLayout, onPress }: {
  emoji: string; sv: SharedValue<number>; hovered: boolean;
  nodeRef?: (r: any) => void; onLayout: (e: any) => void; onPress: () => void;
}) {
  const ps = useSharedValue(1);
  useEffect(() => {
    ps.value = withSpring(hovered ? 1.45 : 1, { damping: 9, stiffness: 320 });
  }, [hovered]);
  const style = useAnimatedStyle(() => ({
    opacity: sv.value,
    transform: [
      { translateY: interpolate(sv.value, [0, 1], [-14, 0], Extrapolation.CLAMP) },
      { scale: ps.value },
    ],
  }));
  return (
    <Reanimated.View ref={nodeRef as any} style={style} onLayout={onLayout}>
      <Pressable onPress={onPress} style={styles.emojiBtn}>
        <Text style={styles.emojiText}>{emoji}</Text>
      </Pressable>
    </Reanimated.View>
  );
}

// ─── Menu row (matches iOS 26 glass menu) ───────────────────────────────────
function MenuRow({ icon, label, danger, hovered, dark, primary, textColor, nodeRef, onLayout, onPress }: {
  icon: IoniconName; label: string; danger?: boolean; hovered: boolean;
  dark: boolean; primary: string; textColor: string;
  nodeRef?: (r: any) => void;
  onLayout: (e: any) => void; onPress: () => void;
}) {
  const iconBg = danger ? "#FF453A" : primary;
  const labelColor = danger ? "#FF453A" : textColor;
  const hoverBg = dark ? "rgba(255,255,255,0.14)" : "rgba(0,0,0,0.07)";
  return (
    <Pressable
      ref={nodeRef as any}
      onPress={onPress}
      onLayout={onLayout}
      style={({ pressed }) => [
        {
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: 16,
          paddingVertical: 15,
          gap: 14,
          minHeight: 65,
          backgroundColor: (pressed || hovered) ? hoverBg : "transparent",
        },
      ]}
    >
      <View
        style={{
          width: 34, height: 34, borderRadius: 9,
          backgroundColor: iconBg,
          alignItems: "center", justifyContent: "center",
          transform: [{ scale: hovered ? 1.08 : 1 }],
        }}
      >
        <Ionicons name={icon} size={18} color="#fff" />
      </View>
      <Text
        style={{
          color: labelColor,
          fontSize: 15,
          flex: 1,
          fontFamily: hovered ? "Inter_700Bold" : "Inter_500Medium",
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────
const styles = StyleSheet.create({
  pill: {
    position: "absolute",
    height: PILL_H,
    borderRadius: PILL_H / 2,
    backgroundColor: "rgba(33,33,38,0.97)",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-evenly",
    paddingHorizontal: 6,
    shadowColor: "#000",
    shadowOpacity: 0.45,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 4 },
    elevation: 12,
  },
  emojiBtn: {
    width: EMOJI_SLOT,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 20,
  },
  emojiText: { fontSize: 28 },
  menu: {
    position: "absolute",
    borderRadius: 22,
    overflow: "hidden",
  },
  menuBlur: {
    width: "100%",
    borderRadius: 22,
    overflow: "hidden",
  },
});
