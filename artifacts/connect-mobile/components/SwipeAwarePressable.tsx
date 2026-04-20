import React, { useRef, useCallback } from "react";
import { Pressable, PressableProps, GestureResponderEvent } from "react-native";

const SWIPE_THRESHOLD = 8;

export const SwipeAwarePressable = React.forwardRef<
  React.ElementRef<typeof Pressable>,
  PressableProps
>(function SwipeAwarePressable({ onPress, onPressIn, onTouchStart, onTouchMove, ...rest }, ref) {
  const startX = useRef(0);
  const startY = useRef(0);
  const didSwipe = useRef(false);

  const handleTouchStart = useCallback((e: GestureResponderEvent) => {
    startX.current = e.nativeEvent.pageX;
    startY.current = e.nativeEvent.pageY;
    didSwipe.current = false;
    onTouchStart?.(e);
  }, [onTouchStart]);

  const handleTouchMove = useCallback((e: GestureResponderEvent) => {
    const dx = Math.abs(e.nativeEvent.pageX - startX.current);
    const dy = Math.abs(e.nativeEvent.pageY - startY.current);
    if (dx > SWIPE_THRESHOLD && dx > dy) {
      didSwipe.current = true;
    }
    onTouchMove?.(e);
  }, [onTouchMove]);

  const handlePress = useCallback((e: GestureResponderEvent) => {
    if (!didSwipe.current && onPress) {
      onPress(e);
    }
  }, [onPress]);

  return (
    <Pressable
      ref={ref}
      {...rest}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onPress={handlePress}
    />
  );
});
