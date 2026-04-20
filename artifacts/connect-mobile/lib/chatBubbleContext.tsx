import React, { createContext, useContext, useState, useEffect } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";

export type BubbleTheme = {
  id: string;
  label: string;
  mine: string;
  their: string;
  mineText: string;
  theirText: string;
};

export const BUBBLE_THEMES: BubbleTheme[] = [
  { id: "standard", label: "Стандарт", mine: "#2AABEE", their: "#FFFFFF", mineText: "#FFFFFF", theirText: "#000000" },
  { id: "ocean", label: "Океан", mine: "#0066CC", their: "#E8F4FD", mineText: "#FFFFFF", theirText: "#1A1A2E" },
  { id: "forest", label: "Лес", mine: "#27AE60", their: "#F0FFF4", mineText: "#FFFFFF", theirText: "#1A2E1A" },
  { id: "sunset", label: "Закат", mine: "#E74C3C", their: "#FFF5F5", mineText: "#FFFFFF", theirText: "#2E1A1A" },
  { id: "violet", label: "Фиолет", mine: "#8E44AD", their: "#F5F0FF", mineText: "#FFFFFF", theirText: "#1A1A2E" },
  { id: "gold", label: "Золото", mine: "#F39C12", their: "#FFFBF0", mineText: "#FFFFFF", theirText: "#2E2A1A" },
  { id: "teal", label: "Бирюза", mine: "#1ABC9C", their: "#F0FFFA", mineText: "#FFFFFF", theirText: "#1A2E28" },
  { id: "midnight", label: "Полночь", mine: "#2C3E50", their: "#F8F9FA", mineText: "#FFFFFF", theirText: "#2C3E50" },
];

export type BubbleStyle = "rounded" | "sharp" | "pill";

type BubbleContextType = {
  bubbleTheme: BubbleTheme;
  setBubbleTheme: (t: BubbleTheme) => void;
  bubbleStyle: BubbleStyle;
  setBubbleStyle: (s: BubbleStyle) => void;
};

const BubbleContext = createContext<BubbleContextType>({
  bubbleTheme: BUBBLE_THEMES[0],
  setBubbleTheme: () => {},
  bubbleStyle: "rounded",
  setBubbleStyle: () => {},
});

export function ChatBubbleProvider({ children }: { children: React.ReactNode }) {
  const [bubbleTheme, _setBubbleTheme] = useState<BubbleTheme>(BUBBLE_THEMES[0]);
  const [bubbleStyle, _setBubbleStyle] = useState<BubbleStyle>("rounded");

  useEffect(() => {
    AsyncStorage.multiGet(["bubble_theme_id", "bubble_style"]).then(([[, tid], [, bs]]) => {
      if (tid) {
        const found = BUBBLE_THEMES.find(t => t.id === tid);
        if (found) _setBubbleTheme(found);
      }
      if (bs) _setBubbleStyle(bs as BubbleStyle);
    });
  }, []);

  const setBubbleTheme = (t: BubbleTheme) => {
    _setBubbleTheme(t);
    AsyncStorage.setItem("bubble_theme_id", t.id);
  };

  const setBubbleStyle = (s: BubbleStyle) => {
    _setBubbleStyle(s);
    AsyncStorage.setItem("bubble_style", s);
  };

  return (
    <BubbleContext.Provider value={{ bubbleTheme, setBubbleTheme, bubbleStyle, setBubbleStyle }}>
      {children}
    </BubbleContext.Provider>
  );
}

export function useChatBubble() {
  return useContext(BubbleContext);
}
