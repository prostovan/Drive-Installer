export type StickerPack = {
  id: string;
  name: string;
  cover: string;
  stickers: string[];
};

export function isChpicUrl(url: string): boolean {
  return url.startsWith("https://data.chpic.su/");
}

const build = (id: string, name: string, count: number, start = 1): StickerPack => {
  const first = id[0].toLowerCase();
  const stickers = Array.from({ length: count }, (_, i) => {
    const num = String(i + start).padStart(3, "0");
    return `https://data.chpic.su/stickers/${first}/${id}/${id}_${num}.webp`;
  });
  return { id, name, cover: stickers[0], stickers };
};

export const STICKER_PACKS: StickerPack[] = [
  build("Zaychello",           "Зайчелло",         24),
  build("AnimatedBananero",    "Бананеро",          32),
  build("AnimatedPandaMAX",    "Панда",             28),
  build("LihoyOgurchik",       "Лихой огурчик",     32),
  build("StakanchikKofe",      "Стаканчик Кофе",    20),
  build("AnimatedCapybara",    "Капибара",          19),
  build("AnimatedZhabka",      "Жабка",             22),
  build("ZhabaIvanovna",       "Жаба Ивановна",     39),
  build("ZUBR_iK",             "ЗУБР",              12),
  build("TigrusMAX",           "Тигрус",            30),
  build("AlienMAX",            "Инопланетянин",     43),
  build("KoreyskayaZhabka",    "Корейская жабка",   41),
  build("AnimatedRaccoon",     "Енот",              22),
  build("AnimatedGoat",        "Козёл",             26),
  build("AnimatedWolfCartoon", "Волк из «Ну, погоди!»", 17),
  build("AnimatedProfessions", "Профессии",         18),
  build("AnimatedGreat",       "Великие люди",      19),
  build("AnimatedEdinorozhek", "Единорожек",        25),
  build("AnimatedLenivec",     "Ленивец",           21),
  build("AnimatedMonti",       "Монти",             26),
  build("PizzaMax",            "Пицца",             25),
  build("GirlsMAX",            "Я сама",            24),
  build("AnimatedBelkaStrelka","Белка и Стрелка",   29),
  build("AnimatedSyoma",       "Сёма",              16),
  build("strawberry_lola_vk",  "Леля",              37),
  build("ula_the_tiger_vk",    "Тигр Уля",          37),
  build("fun_postcards_vk",    "Открытки",          20),
  build("HotCherry",           "Вишня",             23, 2),
];

export const isStickerUrl = (content: string) =>
  content.startsWith("https://data.chpic.su/");
