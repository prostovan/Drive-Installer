import React, { useCallback } from "react";
import { StyleSheet, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  runOnJS,
  interpolate,
  Extrapolation,
} from "react-native-reanimated";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";

const SWIPE_THRESHOLD = 30;
const MAX_TRANSLATE = 44;
const RESISTANCE = 0.6;

type Props = {
  children: React.ReactNode;
  onReply: () => void;
  disabled?: boolean;
};

export function SwipeReply({ children, onReply, disabled }: Props) {
  const translateX = useSharedValue(0);
  const hapticFired = useSharedValue(false);

  const fireHaptic = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
  }, []);

  const triggerReply = useCallback(() => {
    onReply();
  }, [onReply]);

  const pan = Gesture.Pan()
    .enabled(!disabled)
    .activeOffsetX([-9999, -8])
    .failOffsetY([-12, 12])
    .onUpdate((e) => {
      if (e.translationX < 0) {
        translateX.value = Math.max(e.translationX * RESISTANCE, -MAX_TRANSLATE);
        const abs = Math.abs(translateX.value);
        if (abs >= SWIPE_THRESHOLD && !hapticFired.value) {
          hapticFired.value = true;
          runOnJS(fireHaptic)();
        }
        if (abs < SWIPE_THRESHOLD) {
          hapticFired.value = false;
        }
      }
    })
    .onEnd(() => {
      if (Math.abs(translateX.value) >= SWIPE_THRESHOLD) {
        runOnJS(triggerReply)();
      }
      translateX.value = withSpring(0, { damping: 22, stiffness: 300 });
      hapticFired.value = false;
    });

  const msgStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }],
  }));

  const iconStyle = useAnimatedStyle(() => {
    const abs = Math.abs(translateX.value);
    const opacity = interpolate(
      abs,
      [0, SWIPE_THRESHOLD * 0.4, SWIPE_THRESHOLD],
      [0, 0.4, 1],
      Extrapolation.CLAMP
    );
    const scale = interpolate(
      abs,
      [SWIPE_THRESHOLD * 0.6, SWIPE_THRESHOLD, MAX_TRANSLATE],
      [0.6, 1, 1.15],
      Extrapolation.CLAMP
    );
    return { opacity, transform: [{ scale }] };
  });

  return (
    <GestureDetector gesture={pan}>
      <View style={styles.outer}>
        <Animated.View style={[styles.iconWrap, iconStyle]}>
          <View style={styles.iconCircle}>
            <Ionicons name="arrow-undo" size={16} color="#fff" />
          </View>
        </Animated.View>
        <Animated.View style={msgStyle}>
          {children}
        </Animated.View>
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  outer: {
    overflow: "visible",
  },
  iconWrap: {
    position: "absolute",
    right: 6,
    top: "50%",
    marginTop: -15,
    zIndex: 2,
  },
  iconCircle: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: "#8E8E93",
    alignItems: "center",
    justifyContent: "center",
  },
});
