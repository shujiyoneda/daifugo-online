import { SUITS, RANKS, SUIT_SYMBOL, SUIT_ORDER, RANK_LABEL } from './constants.js';

/**
 * Create a standard 52-card deck plus 0, 1, or 2 Jokers.
 */
export function createDeck(jokerCount = 1) {
  const deck = [];
  for (const suit of SUITS) {
    for (const rank of RANKS) {
      deck.push({
        id: `${suit}${rank}`,
        suit,
        rank,
        isJoker: false,
      });
    }
  }
  const safeJokers = Math.max(0, Math.min(2, Number(jokerCount) || 0));
  for (let i = 1; i <= safeJokers; i++) {
    deck.push({
      id: `JKR${i}`,
      suit: 'J',
      rank: 16,
      isJoker: true,
    });
  }
  return deck;
}

/**
 * Fisher-Yates shuffle (returns a new array).
 */
export function shuffleDeck(deck, rng = Math.random) {
  const arr = [...deck];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Card strength for single/group comparison.
 * Joker is always strongest (100), even during Revolution / 11-back.
 */
export function getCardStrength(cardOrRank, reversed = false) {
  const rank = typeof cardOrRank === 'number' ? cardOrRank : cardOrRank.rank;
  if (rank === 16) return 100;
  return reversed ? 18 - rank : rank;
}

/**
 * Sort hand cards by effective strength (ascending = weak->strong by default).
 */
export function sortHand(cards, { reversed = false, descending = false } = {}) {
  return [...cards].sort((a, b) => {
    const sa = getCardStrength(a, reversed);
    const sb = getCardStrength(b, reversed);
    if (sa !== sb) return descending ? sb - sa : sa - sb;
    const oa = SUIT_ORDER[a.suit] ?? 9;
    const ob = SUIT_ORDER[b.suit] ?? 9;
    if (oa !== ob) return oa - ob;
    return a.id.localeCompare(b.id);
  });
}

export function formatCardShort(card) {
  if (card.isJoker) return 'JKR';
  return `${SUIT_SYMBOL[card.suit]}${RANK_LABEL[card.rank]}`;
}

export function formatCardsShort(cards) {
  return cards.map(formatCardShort).join(' ');
}

export function isRedSuit(suit) {
  return suit === 'H' || suit === 'D';
}
