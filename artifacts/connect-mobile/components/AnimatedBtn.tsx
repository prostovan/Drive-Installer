import React, { useRef } from "react";
import { Animated, PressableProps, StyleProp, ViewStyle, Platform } from "react-native";
import * as Haptics from "expo-haptics";
import { SwipeAwarePressable } from "./SwipeAwarePressable";

interface AnimatedBtnProps extends Omit<PressableProps, "style"> {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  pressedScale?: number;
  haptic?: Haptics.ImpactFeedbackStyle | null;
}

export function AnimatedBtn({
  children,
  style,
  pressedScale = 0.93,
  haptic = Haptics.ImpactFeedbackStyle.Light,
  onPressIn,
  onPressOut,
  ...rest
}: AnimatedBtnProps) {
  const scale = useRef(new Animated.Value(1)).current;

  const handlePressIn = (e: any) => {
    Animated.spring(scale, {
      toValue: pressedScale,
      useNativeDriver: true,
      speed: 60,
      bounciness: 0,
    }).start();
    if (Platform.OS !== "web" && haptic !== null) {
      Haptics.impactAsync(haptic ?? Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
    onPressIn?.(e);
  };

  const handlePressOut = (e: any) => {
    Animated.spring(scale, {
      toValue: 1,
      useNativeDriver: true,
      speed: 28,
      bounciness: 10,
    }).start();
    onPressOut?.(e);
  };

  return (
    <Animated.View style={[{ transform: [{ scale }] }, style]}>
      <SwipeAwarePressable {...rest} onPressIn={handlePressIn} onPressOut={handlePressOut}>
        {children}
      </SwipeAwarePressable>
    </Animated.View>
  );
}
