import React, { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { swipeState } from "@/lib/swipeState";

export function GlobalSwipeBlocker() {
  const [blocking, setBlocking] = useState(false);

  useEffect(() => {
    const unsub = swipeState.subscribe(() => {
      setBlocking(swipeState.isBlocking);
    });
    return unsub;
  }, []);

  if (!blocking) return null;

  return (
    <View
      style={StyleSheet.absoluteFillObject}
      pointerEvents="box-only"
    />
  );
}
