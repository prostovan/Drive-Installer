import React, { useLayoutEffect, useImperativeHandle, forwardRef, useState, useCallback } from "react";
import { Dimensions, StyleSheet, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withTiming,
  runOnJS,
  runOnUI,
  Easing,
} from "react-native-reanimated";
import { useRouter, useNavigation } from "expo-router";
import { swipeState } from "@/lib/swipeState";

const SCREEN_W = Dimensions.get("window").width;
const THRESHOLD = SCREEN_W * 0.35;
const VELOCITY_THRESHOLD = 450;

export interface SwipeBackHandle {
  triggerExit: () => void;
}

interface Props {
  children: React.ReactNode;
  enabled?: boolean;
  onReady?: () => void;
}

export const SwipeBack = forwardRef<SwipeBackHandle, Props>(function SwipeBack(
  { children, enabled = true, onReady },
  ref,
) {
  const router = useRouter();
  const navigation = useNavigation();

  const translateX = useSharedValue(SCREEN_W);
  const [isBlocking, setIsBlocking] = useState(false);
  // While true, the moving screen view is collapsed into a single GPU texture
  // (`shouldRasterizeIOS` / `renderToHardwareTextureAndroid`). Native composition
  // then moves ONE bitmap across the screen instead of recomposing dozens of
  // sub-views (FlashList cells, video circles, avatar video, etc.) every frame.
  // This is what eliminates the lag during exit on heavy chats / profiles.
  const [rasterize, setRasterize] = useState(false);

  const startSwiping = useCallback(() => { swipeState.start(); setIsBlocking(true); setRasterize(true); }, []);
  const stopSwiping = useCallback(() => { swipeState.stop(); setIsBlocking(false); setRasterize(false); }, []);
  const startEdgeTouching = useCallback(() => { swipeState.touchEdge(); setIsBlocking(true); }, []);
  const stopEdgeTouching = useCallback(() => { swipeState.releaseEdge(); setIsBlocking(false); }, []);

  const notifyReady = useCallback(() => {
    onReady?.();
  }, [onReady]);

  useLayoutEffect(() => {
    runOnUI(() => {
      "worklet";
      translateX.value = withSpring(0, {
        damping: 32,
        stiffness: 300,
        mass: 1.0,
        overshootClamping: true,
      }, (finished) => {
        if (finished) runOnJS(notifyReady)();
      });
    })();
  }, []);

  const goBack = () => {
    (navigation as any).setOptions({ animation: "none" });
    router.back();
  };

  useImperativeHandle(ref, () => ({
    triggerExit: () => {
      // Flip rasterize on BEFORE the animation starts so the GPU has the
      // texture ready by the time translateX begins moving.
      setRasterize(true);
      requestAnimationFrame(() => {
        runOnUI(() => {
          "worklet";
          translateX.value = withTiming(
            SCREEN_W,
            { duration: 140, easing: Easing.in(Easing.quad) },
            (done) => {
              if (done) runOnJS(goBack)();
            },
          );
        })();
      });
    },
  }));

  const startedAtEdge = useSharedValue(false);
  // Touch-tracking state for manual activation. We need this because Telegram's
  // back-swipe behavior depends on WHERE the gesture started AND on the angle
  // of the very first finger movement — neither of which can be expressed with
  // a single declarative activeOffsetX / failOffsetY pair.
  const startX = useSharedValue(0);
  const startY = useSharedValue(0);
  const decided = useSharedValue(false);
  const EDGE_ZONE = 25;          // "eager" zone, like the iOS native pop edge
  const EDGE_ACTIVATE_X = 6;     // px of horizontal motion in edge zone
  const FULL_ACTIVATE_X = 22;    // px of horizontal motion outside edge zone
  const FULL_MAX_Y_FOR_ACT = 10; // max abs(dy) allowed by the time we activate
  const ANGLE_TAN = 0.55;        // |dy| must be < |dx| * ANGLE_TAN (≈29°)

  const swipe = Gesture.Pan()
    .manualActivation(true)
    .onBegin((e) => {
      "worklet";
      startX.value = e.x;
      startY.value = e.y;
      decided.value = false;
      startedAtEdge.value = e.x < EDGE_ZONE;
      // Block child taps the moment a finger lands in the edge zone — this
      // matches Telegram's "edge owns the touch" feel.
      if (startedAtEdge.value) runOnJS(startEdgeTouching)();
    })
    .onTouchesMove((e, state) => {
      "worklet";
      if (decided.value) return;
      const t = e.allTouches[0];
      if (!t) return;
      const dx = t.x - startX.value;
      const dy = t.y - startY.value;
      const adx = Math.abs(dx);
      const ady = Math.abs(dy);

      // Going left or barely moved → keep waiting / let scroll win
      if (dx < 0 && adx > 4) { decided.value = true; state.fail(); return; }

      // Vertical-dominant move → this is a scroll, not a back-swipe
      if (ady > adx * 1.0 && ady > 6) { decided.value = true; state.fail(); return; }

      if (startedAtEdge.value) {
        // Edge zone: activate eagerly, just need a few px of horizontal motion.
        if (dx > EDGE_ACTIVATE_X) { decided.value = true; state.activate(); }
      } else {
        // Full-screen zone: be picky. Require more X travel, almost no Y drift,
        // AND the horizontal component has to clearly dominate.
        if (
          dx > FULL_ACTIVATE_X &&
          ady < FULL_MAX_Y_FOR_ACT &&
          ady < adx * ANGLE_TAN
        ) {
          decided.value = true;
          state.activate();
        }
      }
    })
    .onStart(() => {
      "worklet";
      runOnJS(startSwiping)();
    })
    .onUpdate((e) => {
      "worklet";
      if (e.translationX >= 0) translateX.value = e.translationX;
    })
    .onEnd((e) => {
      "worklet";
      const shouldClose =
        e.translationX > THRESHOLD || e.velocityX > VELOCITY_THRESHOLD;

      if (shouldClose) {
        const remaining = SCREEN_W - translateX.value;
        const duration = Math.max(
          60,
          Math.min(200, (remaining / Math.max(e.velocityX, 500)) * 1000),
        );
        translateX.value = withTiming(SCREEN_W, { duration }, () => {
          runOnJS(goBack)();
        });
      } else {
        translateX.value = withSpring(0, {
          damping: 26,
          stiffness: 260,
          mass: 0.7,
        });
      }
    })
    .onFinalize(() => {
      "worklet";
      runOnJS(stopEdgeTouching)();
      runOnJS(stopSwiping)();
    });

  const screenStyle = useAnimatedStyle(() => ({
    ...StyleSheet.absoluteFillObject,
    transform: [{ translateX: translateX.value }],
  }));

  if (!enabled) return <>{children}</>;

  return (
    <GestureDetector gesture={swipe}>
      <Animated.View style={styles.root}>
        <Animated.View
          style={screenStyle}
          shouldRasterizeIOS={rasterize}
          renderToHardwareTextureAndroid={rasterize}
        >
          {children}
          {isBlocking && (
            <View
              style={StyleSheet.absoluteFillObject}
              pointerEvents="box-only"
            />
          )}
        </Animated.View>
      </Animated.View>
    </GestureDetector>
  );
});

const styles = StyleSheet.create({
  root: { flex: 1 },
});
