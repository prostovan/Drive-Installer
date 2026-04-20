import { useAnimatedStyle } from "react-native-reanimated";

export function useKeyboardMargin() {
  return useAnimatedStyle(() => ({}));
}

export function useKeyboardBarPadding(insetBottom: number, basePadding = 8) {
  return useAnimatedStyle(() => ({ paddingBottom: basePadding + insetBottom }));
}
