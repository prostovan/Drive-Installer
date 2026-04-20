import { NativeModules, Keyboard, Platform } from "react-native";
import { useSharedValue, useAnimatedStyle, withTiming, Easing, useDerivedValue, interpolate, Extrapolation } from "react-native-reanimated";
import { useEffect } from "react";

const HAS_KEYBOARD_CONTROLLER = !!NativeModules.KeyboardControllerNative;

const TG_EASING_IN = Easing.bezier(0.22, 1, 0.36, 1);
const TG_EASING_OUT = Easing.bezier(0.4, 0, 1, 1);

function useKeyboardHeightSVNative() {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { useReanimatedKeyboardAnimation } = require("react-native-keyboard-controller");
  const { height } = useReanimatedKeyboardAnimation();
  // height.value is negative when keyboard is open; convert to positive height
  return useDerivedValue(() => -height.value);
}

function useKeyboardHeightSVFallback() {
  const keyboardHeight = useSharedValue(0);

  useEffect(() => {
    const showEvt = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvt = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";

    const showSub = Keyboard.addListener(showEvt, (e: any) => {
      const sysDur = Platform.OS === "ios" ? (e?.duration || 250) : 180;
      const dur = Math.max(160, Math.min(sysDur, 220));
      keyboardHeight.value = withTiming(e.endCoordinates.height, {
        duration: dur,
        easing: TG_EASING_IN,
      });
    });

    const hideSub = Keyboard.addListener(hideEvt, (e: any) => {
      const sysDur = Platform.OS === "ios" ? (e?.duration || 220) : 180;
      const dur = Math.max(150, Math.min(sysDur, 200));
      keyboardHeight.value = withTiming(0, {
        duration: dur,
        easing: TG_EASING_OUT,
      });
    });

    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  return keyboardHeight;
}

const useKeyboardHeightSV = HAS_KEYBOARD_CONTROLLER
  ? useKeyboardHeightSVNative
  : useKeyboardHeightSVFallback;

export function useKeyboardMargin() {
  const h = useKeyboardHeightSV();
  return useAnimatedStyle(() => ({ marginBottom: h.value }));
}

/**
 * Animated paddingBottom for the input bar: smoothly collapses the
 * safe-area inset as the keyboard rises, so the bar doesn't snap heights
 * mid-animation (avoids the "jerky first open" feel).
 */
export function useKeyboardBarPadding(insetBottom: number, basePadding = 8) {
  const h = useKeyboardHeightSV();
  return useAnimatedStyle(() => {
    // 0 = closed, 1 = fully open. Use first 60px of keyboard travel for the
    // collapse so the inset is gone almost as soon as the keyboard starts.
    const t = interpolate(h.value, [0, 60], [0, 1], Extrapolation.CLAMP);
    return { paddingBottom: basePadding + insetBottom * (1 - t) };
  });
}
