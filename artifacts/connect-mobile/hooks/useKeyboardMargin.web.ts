import { useAnimatedStyle } from "react-native-reanimated";

export function useKeyboardMargin() {
  return useAnimatedStyle(() => ({}));
}

export function useKeyboardBarPadding(_insetBottom: number, _basePadding = 8) {
  return useAnimatedStyle(() => ({ paddingBottom: 34 }));
}
