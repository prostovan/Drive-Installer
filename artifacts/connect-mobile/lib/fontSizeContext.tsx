import React, { createContext, useContext, useState, useEffect, useCallback } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";

export type FontSizeLevel = "small" | "medium" | "large";

const FONT_SCALE: Record<FontSizeLevel, number> = {
  small: 0.85,
  medium: 1.0,
  large: 1.2,
};

const FONT_SIZE_KEY = "connect_font_size";

type FontSizeContextType = {
  fontSize: FontSizeLevel;
  fontScale: number;
  setFontSize: (size: FontSizeLevel) => void;
  fs: (base: number) => number;
};

const FontSizeContext = createContext<FontSizeContextType>({
  fontSize: "medium",
  fontScale: 1.0,
  setFontSize: () => {},
  fs: (n) => n,
});

export function FontSizeProvider({ children }: { children: React.ReactNode }) {
  const [fontSize, _setFontSize] = useState<FontSizeLevel>("medium");

  useEffect(() => {
    AsyncStorage.getItem(FONT_SIZE_KEY).then((v) => {
      if (v === "small" || v === "medium" || v === "large") {
        _setFontSize(v);
      }
    });
  }, []);

  const setFontSize = useCallback((size: FontSizeLevel) => {
    _setFontSize(size);
    AsyncStorage.setItem(FONT_SIZE_KEY, size);
  }, []);

  const fontScale = FONT_SCALE[fontSize];
  const fs = useCallback((base: number) => Math.round(base * fontScale), [fontScale]);

  return (
    <FontSizeContext.Provider value={{ fontSize, fontScale, setFontSize, fs }}>
      {children}
    </FontSizeContext.Provider>
  );
}

export function useFontSize() {
  return useContext(FontSizeContext);
}
