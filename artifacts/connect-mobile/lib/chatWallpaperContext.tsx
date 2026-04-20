import React, { createContext, useContext, useState, useEffect, useCallback } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Image } from "expo-image";
import type { PatternKey } from "../components/PatternBackground";

export type Wallpaper = {
  id: string;
  label: string;
  colors: string[];
  category: string;
  image?: any;
  customUri?: string;      // User-picked photo from gallery
  patternKey?: PatternKey; // SVG pattern background
  patternBg?: string;      // Background color for pattern
};

export const WALLPAPERS: Wallpaper[] = [
  // Connect
  {
    id: "w_connect",
    label: "Connect",
    colors: ["#1a1a1a", "#2d2d2d"],
    category: "Connect",
    image: require("../assets/wallpaper-connect.jpg"),
  },
  // ─── Паттерны (Telegram-style) ─────────────────────────────────────────────
  { id: "wp_animals",  label: "Животные", colors: ["#111118","#111118"], category: "Паттерны", patternKey: "animals",  patternBg: "#111118" },
  { id: "wp_space",    label: "Космос",   colors: ["#0E0E1A","#0E0E1A"], category: "Паттерны", patternKey: "space",    patternBg: "#0E0E1A" },
  { id: "wp_science",  label: "Наука",    colors: ["#0B160B","#0B160B"], category: "Паттерны", patternKey: "science",  patternBg: "#0B160B" },
  { id: "wp_gaming",   label: "Игры",     colors: ["#0D0D1E","#0D0D1E"], category: "Паттерны", patternKey: "gaming",   patternBg: "#0D0D1E" },
  { id: "wp_flowers",  label: "Цветы",    colors: ["#130D14","#130D14"], category: "Паттерны", patternKey: "flowers",  patternBg: "#130D14" },
  { id: "wp_fantasy",  label: "Фэнтези",  colors: ["#130C18","#130C18"], category: "Паттерны", patternKey: "fantasy",  patternBg: "#130C18" },
  { id: "wp_sea",      label: "Море",     colors: ["#0A1320","#0A1320"], category: "Паттерны", patternKey: "sea",      patternBg: "#0A1320" },
  { id: "wp_food",     label: "Еда",      colors: ["#150E00","#150E00"], category: "Паттерны", patternKey: "food",     patternBg: "#150E00" },
  { id: "wp_music",    label: "Музыка",   colors: ["#160B08","#160B08"], category: "Паттерны", patternKey: "music",    patternBg: "#160B08" },
  { id: "wp_winter",   label: "Зима",     colors: ["#0B1020","#0B1020"], category: "Паттерны", patternKey: "winter",   patternBg: "#0B1020" },
  { id: "wp_tech",     label: "Техно",    colors: ["#080E08","#080E08"], category: "Паттерны", patternKey: "tech",     patternBg: "#080E08" },
  { id: "wp_fashion",  label: "Мода",     colors: ["#160A12","#160A12"], category: "Паттерны", patternKey: "fashion",  patternBg: "#160A12" },
  // ─── Фото (Telegram-style) ────────────────────────────────────────────────
  { id: "w_photo_nebula",   label: "Туманность", colors: ["#0a1535","#0a1535"], category: "Фото", image: require("../assets/wallpaper-nebula.jpg") },
  { id: "w_photo_milkyway", label: "Млечный путь", colors: ["#0a0a1a","#0a0a1a"], category: "Фото", image: require("../assets/wallpaper-milkyway.jpg") },
  { id: "w_photo_aurora",   label: "Северное сияние", colors: ["#071a14","#071a14"], category: "Фото", image: require("../assets/wallpaper-aurora.jpg") },
  { id: "w_photo_forest",   label: "Лес",        colors: ["#0d1a0a","#0d1a0a"], category: "Фото", image: require("../assets/wallpaper-forest.jpg") },
  { id: "w_photo_coffee",   label: "Кофе",       colors: ["#1a0d00","#1a0d00"], category: "Фото", image: require("../assets/wallpaper-coffee.jpg") },
  { id: "w_photo_gradient", label: "Градиент",   colors: ["#FF6B35","#F7931E"], category: "Фото", image: require("../assets/wallpaper-gradient.jpg") },
  // ─── Минимальные ──────────────────────────────────────────────────────────
  { id: "w_plain_white", label: "Чистый", colors: ["#EFF3F8", "#EFF3F8"], category: "Минимальные" },
  { id: "w_plain_dark", label: "Тёмный", colors: ["#0A0A0A", "#1C1C1E"], category: "Минимальные" },
  { id: "w_light_gray", label: "Светлый", colors: ["#F7F7F7", "#EBEBEB"], category: "Минимальные" },
  { id: "w_warm_white", label: "Тёплый", colors: ["#FFF8F0", "#FFEEDD"], category: "Минимальные" },
  { id: "w_cool_white", label: "Холодный", colors: ["#F0F4FF", "#E8EEFF"], category: "Минимальные" },
  // Телеграм
  { id: "w_tg_blue", label: "Telegram", colors: ["#2AABEE", "#1A8CCF"], category: "Telegram" },
  { id: "w_tg_night", label: "Ночной TG", colors: ["#17212B", "#0D1117"], category: "Telegram" },
  { id: "w_tg_purple", label: "Фиолетовый", colors: ["#6C3BD5", "#4B23A0"], category: "Telegram" },
  { id: "w_tg_green", label: "Зелёный", colors: ["#2BA565", "#1A7A4A"], category: "Telegram" },
  // Закат
  { id: "w_sunset1", label: "Закат", colors: ["#FF6B6B", "#FFD93D"], category: "Закат" },
  { id: "w_sunset2", label: "Малиновый", colors: ["#C0392B", "#E74C3C", "#F39C12"], category: "Закат" },
  { id: "w_sunset3", label: "Апельсин", colors: ["#F7971E", "#FFD200"], category: "Закат" },
  { id: "w_sunset4", label: "Персик", colors: ["#FFBE76", "#FF6B81"], category: "Закат" },
  { id: "w_sunset5", label: "Коралл", colors: ["#F8B195", "#F67280"], category: "Закат" },
  { id: "w_sunset6", label: "Золото", colors: ["#F7D547", "#E8A020"], category: "Закат" },
  { id: "w_sunset7", label: "Рассвет", colors: ["#FFB347", "#FFCC70", "#FF6B6B"], category: "Закат" },
  // Океан
  { id: "w_ocean1", label: "Глубина", colors: ["#2193B0", "#6DD5FA"], category: "Океан" },
  { id: "w_ocean2", label: "Лазурь", colors: ["#00B4DB", "#0083B0"], category: "Океан" },
  { id: "w_ocean3", label: "Бирюза", colors: ["#43C6AC", "#191654"], category: "Океан" },
  { id: "w_ocean4", label: "Волна", colors: ["#1A2980", "#26D0CE"], category: "Океан" },
  { id: "w_ocean5", label: "Аква", colors: ["#1CB5E0", "#000046"], category: "Океан" },
  { id: "w_ocean6", label: "Море", colors: ["#56CCF2", "#2F80ED"], category: "Океан" },
  { id: "w_ocean7", label: "Морской", colors: ["#0099F7", "#F11712"], category: "Океан" },
  { id: "w_ocean8", label: "Мятный", colors: ["#0ABFBC", "#FC354C"], category: "Океан" },
  // Природа
  { id: "w_nature1", label: "Лес", colors: ["#134E5E", "#71B280"], category: "Природа" },
  { id: "w_nature2", label: "Зелень", colors: ["#56AB2F", "#A8E063"], category: "Природа" },
  { id: "w_nature3", label: "Луг", colors: ["#396A3B", "#72AA6A"], category: "Природа" },
  { id: "w_nature4", label: "Листья", colors: ["#3D7A3D", "#A3BE8C"], category: "Природа" },
  { id: "w_nature5", label: "Весна", colors: ["#ACFFAD", "#6BE585"], category: "Природа" },
  { id: "w_nature6", label: "Лето", colors: ["#F9D423", "#F83600"], category: "Природа" },
  { id: "w_nature7", label: "Осень", colors: ["#C94B4B", "#4B134F"], category: "Природа" },
  { id: "w_nature8", label: "Зима", colors: ["#8EC5FC", "#E0C3FC"], category: "Природа" },
  // Ночь
  { id: "w_night1", label: "Ночь", colors: ["#0F0C29", "#302B63", "#24243E"], category: "Ночь" },
  { id: "w_night2", label: "Галактика", colors: ["#20002C", "#CBC8E1"], category: "Ночь" },
  { id: "w_night3", label: "Cosmos", colors: ["#1A1A2E", "#16213E", "#0F3460"], category: "Ночь" },
  { id: "w_night4", label: "Звёзды", colors: ["#000428", "#004E92"], category: "Ночь" },
  { id: "w_night5", label: "Туманность", colors: ["#3C1053", "#AD5389"], category: "Ночь" },
  { id: "w_night6", label: "Чёрный", colors: ["#1A1A1A", "#2D2D2D"], category: "Ночь" },
  { id: "w_night7", label: "Тёмно-синий", colors: ["#0D1B2A", "#1B2A41"], category: "Ночь" },
  // Розовый
  { id: "w_pink1", label: "Розовый", colors: ["#FF9A9E", "#FECFEF"], category: "Розовый" },
  { id: "w_pink2", label: "Сакура", colors: ["#FDDB92", "#D1FDFF"], category: "Розовый" },
  { id: "w_pink3", label: "Фламинго", colors: ["#F093FB", "#F5576C"], category: "Розовый" },
  { id: "w_pink4", label: "Малина", colors: ["#FF758C", "#FF7EB3"], category: "Розовый" },
  { id: "w_pink5", label: "Лаванда", colors: ["#E0C3FC", "#8EC5FC"], category: "Розовый" },
  { id: "w_pink6", label: "Магнолия", colors: ["#FFECD2", "#FCB69F"], category: "Розовый" },
  { id: "w_pink7", label: "Пионы", colors: ["#D4145A", "#FBB03B"], category: "Розовый" },
  // Фиолетовый
  { id: "w_purple1", label: "Аметист", colors: ["#8E2DE2", "#4A00E0"], category: "Фиолетовый" },
  { id: "w_purple2", label: "Слива", colors: ["#DA22FF", "#9733EE"], category: "Фиолетовый" },
  { id: "w_purple3", label: "Виноград", colors: ["#5C258D", "#4389A2"], category: "Фиолетовый" },
  { id: "w_purple4", label: "Королевский", colors: ["#4776E6", "#8E54E9"], category: "Фиолетовый" },
  { id: "w_purple5", label: "Сирень", colors: ["#C471ED", "#12C2E9"], category: "Фиолетовый" },
  { id: "w_purple6", label: "Индиго", colors: ["#4B0082", "#7B2FBE"], category: "Фиолетовый" },
  { id: "w_purple7", label: "Ультрафиолет", colors: ["#6A0572", "#AB83A1"], category: "Фиолетовый" },
  // Женские
  { id: "w_fem1", label: "Конфетти", colors: ["#FF9A9E", "#FAD0C4", "#FFD1FF"], category: "Женские" },
  { id: "w_fem2", label: "Розовый", colors: ["#FFDDE1", "#EE9CA7"], category: "Женские" },
  { id: "w_fem3", label: "Вишня", colors: ["#B5EAD7", "#FFDAC1"], category: "Женские" },
  { id: "w_fem4", label: "Перламутр", colors: ["#F8F4FF", "#E8D5FF"], category: "Женские" },
  { id: "w_fem5", label: "Персик", colors: ["#FFCBA4", "#FF9A76"], category: "Женские" },
  // Мужские
  { id: "w_masc1", label: "Форест", colors: ["#1A3A2A", "#2D5A3D"], category: "Мужские" },
  { id: "w_masc2", label: "Маренго", colors: ["#2E2E2E", "#4A4A4A"], category: "Мужские" },
  { id: "w_masc3", label: "Нави", colors: ["#001F5B", "#003380"], category: "Мужские" },
  { id: "w_masc4", label: "Хаки", colors: ["#6B6B2A", "#9A9A3A"], category: "Мужские" },
  { id: "w_masc5", label: "Смола", colors: ["#0D0D0D", "#1A1A1A"], category: "Мужские" },
];

const WALLPAPER_KEY = "connect_wallpaper";
const WALLPAPER_CUSTOM_URI_KEY = "connect_wallpaper_custom_uri";
const DEFAULT_WALLPAPER: Wallpaper = WALLPAPERS[0];

// ── Module-level eager load ─────────────────────────────────────────────────
let _cachedId: string | null = null;
let _cachedCustomUri: string | null = null;
let _resolved = false;

const _eagerLoad = AsyncStorage.multiGet([WALLPAPER_KEY, WALLPAPER_CUSTOM_URI_KEY]).then(([[, id], [, uri]]) => {
  _cachedId = id;
  _cachedCustomUri = uri;
  _resolved = true;
}).catch(() => { _resolved = true; });

function getInitialWallpaper(): Wallpaper {
  if (_resolved) {
    if (_cachedId === "w_custom" && _cachedCustomUri) {
      return { id: "w_custom", label: "Из галереи", colors: ["#1a1a1a", "#2d2d2d"], category: "Мои", customUri: _cachedCustomUri };
    }
    if (_cachedId) {
      return WALLPAPERS.find((w) => w.id === _cachedId) ?? DEFAULT_WALLPAPER;
    }
  }
  return DEFAULT_WALLPAPER;
}

export function getWallpaperBgColor(): string {
  const w = getInitialWallpaper();
  return w.colors[0] ?? "#1a1a1a";
}

type ChatWallpaperContextType = {
  wallpaper: Wallpaper;
  setWallpaper: (w: Wallpaper) => void;
  setCustomWallpaper: (uri: string) => void;
};

const ChatWallpaperContext = createContext<ChatWallpaperContextType>({
  wallpaper: DEFAULT_WALLPAPER,
  setWallpaper: () => {},
  setCustomWallpaper: () => {},
});

export function ChatWallpaperProvider({ children }: { children: React.ReactNode }) {
  const [wallpaper, _setWallpaper] = useState<Wallpaper>(getInitialWallpaper);

  useEffect(() => {
    if (_resolved) {
      if (_cachedId === "w_custom" && _cachedCustomUri) {
        _setWallpaper({ id: "w_custom", label: "Из галереи", colors: ["#1a1a1a", "#2d2d2d"], category: "Мои", customUri: _cachedCustomUri });
      } else if (_cachedId) {
        const found = WALLPAPERS.find((w) => w.id === _cachedId);
        if (found) _setWallpaper(found);
      }
    } else {
      _eagerLoad.then(() => {
        if (_cachedId === "w_custom" && _cachedCustomUri) {
          _setWallpaper({ id: "w_custom", label: "Из галереи", colors: ["#1a1a1a", "#2d2d2d"], category: "Мои", customUri: _cachedCustomUri });
        } else if (_cachedId) {
          const found = WALLPAPERS.find((w) => w.id === _cachedId);
          if (found) _setWallpaper(found);
        }
      });
    }
  }, []);

  const setWallpaper = useCallback((w: Wallpaper) => {
    _cachedId = w.id;
    _cachedCustomUri = null;
    _setWallpaper(w);
    AsyncStorage.setItem(WALLPAPER_KEY, w.id);
    AsyncStorage.removeItem(WALLPAPER_CUSTOM_URI_KEY);
    if (w.image) {
      Image.prefetch(w.image).catch(() => {});
    }
  }, []);

  const setCustomWallpaper = useCallback((uri: string) => {
    const custom: Wallpaper = { id: "w_custom", label: "Из галереи", colors: ["#1a1a1a", "#2d2d2d"], category: "Мои", customUri: uri };
    _cachedId = "w_custom";
    _cachedCustomUri = uri;
    _setWallpaper(custom);
    AsyncStorage.setItem(WALLPAPER_KEY, "w_custom");
    AsyncStorage.setItem(WALLPAPER_CUSTOM_URI_KEY, uri);
  }, []);

  return (
    <ChatWallpaperContext.Provider value={{ wallpaper, setWallpaper, setCustomWallpaper }}>
      {children}
    </ChatWallpaperContext.Provider>
  );
}

export function useChatWallpaper() {
  return useContext(ChatWallpaperContext);
}
