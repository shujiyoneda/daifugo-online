export const SUITS = ['S', 'H', 'D', 'C'];

export const SUIT_SYMBOL = {
  S: '♠',
  H: '♥',
  D: '♦',
  C: '♣',
  J: '★',
};

export const SUIT_NAME = {
  S: 'スペード',
  H: 'ハート',
  D: 'ダイヤ',
  C: 'クラブ',
};

export const SUIT_ORDER = {
  S: 0,
  H: 1,
  D: 2,
  C: 3,
  J: 4,
};

// Internal ranks: 3..15 (11=J, 12=Q, 13=K, 14=A, 15=2), 16=Joker
export const RANKS = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];

export const RANK_LABEL = {
  3: '3',
  4: '4',
  5: '5',
  6: '6',
  7: '7',
  8: '8',
  9: '9',
  10: '10',
  11: 'J',
  12: 'Q',
  13: 'K',
  14: 'A',
  15: '2',
  16: 'JKR',
};

export const DEFAULT_RULES = {
  revolution: true,
  stairs: true,
  eightCut: true,
  suitLock: true,
  spade3: true,
  elevenBack: true,
  miyakoOchi: true,
  foulFinish: true,
  cardExchange: true,
  jokerCount: 1, // 0, 1, or 2
};

export const RULE_PRESETS = {
  standard: {
    label: '定番',
    rules: { ...DEFAULT_RULES },
  },
  simple: {
    label: 'シンプル',
    rules: {
      revolution: true,
      stairs: true,
      eightCut: true,
      suitLock: false,
      spade3: true,
      elevenBack: false,
      miyakoOchi: false,
      foulFinish: false,
      cardExchange: true,
      jokerCount: 1,
    },
  },
  chaos: {
    label: '全部入り(J×2)',
    rules: {
      revolution: true,
      stairs: true,
      eightCut: true,
      suitLock: true,
      spade3: true,
      elevenBack: true,
      miyakoOchi: true,
      foulFinish: true,
      cardExchange: true,
      jokerCount: 2,
    },
  },
};

export const RULE_ITEMS = [
  {
    key: 'revolution',
    name: '革命',
    short: '革命',
    desc: '同数字4枚以上（階段4枚以上含む）でカードの強さが逆転',
  },
  {
    key: 'stairs',
    name: '階段',
    short: '階段',
    desc: '同じマークの連番3枚以上をまとめて出せる',
  },
  {
    key: 'eightCut',
    name: '8切り',
    short: '8切り',
    desc: '8を含む出し方で強制的に場を流せる',
  },
  {
    key: 'suitLock',
    name: '縛り',
    short: '縛り',
    desc: '同じマークが続くと場が流れるまでそのマーク限定',
  },
  {
    key: 'spade3',
    name: 'スペ3返し',
    short: 'スペ3',
    desc: 'ジョーカー単体に対して♠3を出して場を流せる',
  },
  {
    key: 'elevenBack',
    name: 'イレブンバック',
    short: '11バック',
    desc: 'J(11)を出すと場が流れるまで強さが一時逆転',
  },
  {
    key: 'miyakoOchi',
    name: '都落ち',
    short: '都落ち',
    desc: '2戦目以降、大富豪が1位以外だと強制最下位',
  },
  {
    key: 'foulFinish',
    name: '反則上がり',
    short: '反則',
    desc: '最強札(2/革命時3)・ジョーカー・8切り・スペ3での上がり禁止',
  },
  {
    key: 'cardExchange',
    name: 'カード交換',
    short: '交換',
    desc: '2戦目以降、階級間で最強札と不要札を交換して開始',
  },
];

export const PLAYER_RANKS_BY_COUNT = {
  2: ['daifugo', 'daihinmin'],
  3: ['daifugo', 'heimin', 'daihinmin'],
  4: ['daifugo', 'fugo', 'hinmin', 'daihinmin'],
  5: ['daifugo', 'fugo', 'heimin', 'hinmin', 'daihinmin'],
};

export const RANK_META = {
  daifugo: { label: '大富豪', short: '大富豪', tier: 1, points: 4 },
  fugo: { label: '富豪', short: '富豪', tier: 2, points: 3 },
  heimin: { label: '平民', short: '平民', tier: 3, points: 2 },
  hinmin: { label: '貧民', short: '貧民', tier: 4, points: 1 },
  daihinmin: { label: '大貧民', short: '大貧民', tier: 5, points: 0 },
};

export const CPU_NAMES = ['タクミ', 'ミナ', 'ケンジ', 'ハルカ', 'リョウ'];
