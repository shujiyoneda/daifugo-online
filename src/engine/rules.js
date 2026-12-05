import { getCardStrength } from './cards.js';

/**
 * Determine whether effective card strength is currently reversed.
 */
export function isEffectiveReversed(state) {
  return Boolean(state.isRevolution) !== Boolean(state.isElevenBack);
}

/**
 * Evaluate whether a set of cards forms a valid stairs (sequence) combination,
 * returning all valid [startRank..endRank] interpretations when Jokers are present.
 */
function getStairsInterpretations(cards) {
  const len = cards.length;
  if (len < 3) return [];

  const nonJokers = cards.filter((c) => !c.isJoker);
  const jokerCount = len - nonJokers.length;

  // Must have at least 1 non-joker card so stairs has a definite suit
  if (nonJokers.length === 0) return [];

  const suit = nonJokers[0].suit;
  if (!nonJokers.every((c) => c.suit === suit)) return [];

  const ranks = nonJokers.map((c) => c.rank).sort((a, b) => a - b);
  // All non-joker ranks must be unique
  for (let i = 1; i < ranks.length; i++) {
    if (ranks[i] === ranks[i - 1]) return [];
  }

  const minR = ranks[0];
  const maxR = ranks[ranks.length - 1];
  const span = maxR - minR + 1;
  if (span > len) return [];

  const neededInside = span - nonJokers.length;
  if (neededInside > jokerCount) return [];

  const extraJokers = jokerCount - neededInside;
  const interpretations = [];

  // Distribute extraJokers to low end (0..extraJokers) and high end (rest)
  for (let lowExt = 0; lowExt <= extraJokers; lowExt++) {
    const highExt = extraJokers - lowExt;
    const startRank = minR - lowExt;
    const endRank = maxR + highExt;
    if (startRank >= 3 && endRank <= 15 && endRank - startRank + 1 === len) {
      interpretations.push({
        type: 'stairs',
        count: len,
        suit,
        suits: [suit],
        startRank,
        endRank,
        hasJoker: jokerCount > 0,
        isPureJoker: false,
      });
    }
  }

  return interpretations;
}

/**
 * Evaluate whether cards form a valid single or same-rank group.
 */
function getGroupInterpretation(cards) {
  const len = cards.length;
  if (len === 0) return null;

  const nonJokers = cards.filter((c) => !c.isJoker);
  const jokerCount = len - nonJokers.length;

  if (len === 1) {
    const c = cards[0];
    return {
      type: 'single',
      count: 1,
      rank: c.rank,
      suits: c.isJoker ? [] : [c.suit],
      hasJoker: c.isJoker,
      isPureJoker: c.isJoker,
    };
  }

  // Multiple cards: all jokers (2 jokers) or all non-jokers share same rank
  if (nonJokers.length === 0) {
    return {
      type: 'group',
      count: len,
      rank: 16,
      suits: [],
      hasJoker: true,
      isPureJoker: true,
    };
  }

  const rank = nonJokers[0].rank;
  if (!nonJokers.every((c) => c.rank === rank)) return null;

  // Ensure no duplicate suits among non-jokers
  const suits = nonJokers.map((c) => c.suit).sort();
  return {
    type: 'group',
    count: len,
    rank,
    suits,
    hasJoker: jokerCount > 0,
    isPureJoker: false,
  };
}

/**
 * Check if a play satisfies an active suitLock.
 * - Single pure Joker always passes suitLock (acts as wildcard).
 * - For stairs: suit must equal suitLock[0].
 * - For single/group: every non-joker suit must belong to suitLock,
 *   and jokers can fill the remaining required suits.
 */
function satisfiesSuitLock(play, suitLock) {
  if (!suitLock || suitLock.length === 0) return true;
  if (play.isPureJoker) return true;

  if (play.type === 'stairs') {
    return suitLock.length === 1 && play.suit === suitLock[0];
  }

  // Single or group: each non-joker suit must be inside suitLock without exceeding multiset
  const required = [...suitLock];
  for (const s of play.suits) {
    const idx = required.indexOf(s);
    if (idx === -1) return false;
    required.splice(idx, 1);
  }
  // Remaining required suits must be covered by jokers
  const jokerCount = play.count - play.suits.length;
  return required.length <= jokerCount;
}

/**
 * Compute comparable strength for a play interpretation.
 */
export function getPlayStrength(play, reversed) {
  if (play.type === 'stairs') {
    // Normal: higher startRank is stronger (3-4-5=3 < 4-5-6=4 ... K-A-2=13)
    // Reversed: lower endRank is stronger (K-A-2=3 < ... < 4-5-6=12 < 3-4-5=13)
    return reversed ? 18 - play.endRank : play.startRank;
  }
  return getCardStrength(play.rank, reversed);
}

/**
 * Check if playing `cards` as a finishing move triggers Foul Finish (反則上がり).
 */
export function getFoulReason(cards, playMeta, state) {
  const { rules } = state;
  if (!rules.foulFinish) return null;

  const reversed = isEffectiveReversed(state);

  if (cards.some((c) => c.isJoker)) {
    return 'ジョーカー上がりは反則';
  }
  if (playMeta.isSpade3Return) {
    return 'スペ3返し上がりは反則';
  }
  if (rules.eightCut && cards.some((c) => c.rank === 8)) {
    return '8切り上がりは反則';
  }

  const strongestRank = reversed ? 3 : 15; // 2 in normal, 3 in reversed
  if (cards.some((c) => !c.isJoker && c.rank === strongestRank)) {
    return reversed ? '革命中の3上がりは反則' : '2上がりは反則';
  }

  return null;
}

/**
 * Validate whether `cards` can legally be played given the current game state.
 * Returns { valid: true, play, triggers, foulReason } or { valid: false, reason }.
 */
export function validatePlay(cards, state, handSizeAfterPlay = null) {
  if (!cards || cards.length === 0) {
    return { valid: false, reason: 'カードを選択してください' };
  }

  const { rules, table } = state;
  const reversed = isEffectiveReversed(state);
  const lastPlay = table.plays.length > 0 ? table.plays[table.plays.length - 1] : null;

  // Special case: Spade 3 return against a single pure Joker
  if (
    rules.spade3 &&
    lastPlay &&
    lastPlay.type === 'single' &&
    lastPlay.isPureJoker &&
    cards.length === 1 &&
    !cards[0].isJoker &&
    cards[0].suit === 'S' &&
    cards[0].rank === 3
  ) {
    const play = {
      type: 'single',
      count: 1,
      rank: 3,
      suits: ['S'],
      hasJoker: false,
      isPureJoker: false,
      isSpade3Return: true,
      strength: 101,
    };
    const isFinishing = handSizeAfterPlay === 0;
    const foulReason = isFinishing ? getFoulReason(cards, play, state) : null;
    return {
      valid: true,
      play,
      triggers: {
        revolution: false,
        eightCut: false,
        elevenBack: false,
        spade3: true,
        suitLockTriggered: null,
        clearsTable: true,
      },
      foulReason,
    };
  }

  // Gather candidate interpretations (group/single, and stairs if enabled)
  const candidates = [];
  const groupInterp = getGroupInterpretation(cards);
  if (groupInterp) candidates.push(groupInterp);
  if (rules.stairs && cards.length >= 3) {
    candidates.push(...getStairsInterpretations(cards));
  }

  if (candidates.length === 0) {
    return {
      valid: false,
      reason: rules.stairs
        ? '同じ数字か、同じマークの3枚以上の連番を選んでください'
        : '同じ数字のカードを選んでください',
    };
  }

  // Filter candidates against current table state
  let bestCandidate = null;
  let lastRejectReason = '場に出せません';

  for (const cand of candidates) {
    const strength = getPlayStrength(cand, reversed);

    if (lastPlay) {
      if (cand.type !== lastPlay.type) {
        lastRejectReason =
          lastPlay.type === 'stairs'
            ? '階段には階段で出してください'
            : lastPlay.type === 'single'
              ? '1枚出しには1枚で出してください'
              : `${lastPlay.count}枚出しには${lastPlay.count}枚で出してください`;
        continue;
      }
      if (cand.count !== lastPlay.count) {
        lastRejectReason = `${lastPlay.count}枚で出してください`;
        continue;
      }
      if (rules.suitLock && table.suitLock && !satisfiesSuitLock(cand, table.suitLock)) {
        lastRejectReason = 'マーク縛りに違反しています';
        continue;
      }
      const prevStrength = getPlayStrength(lastPlay, reversed);
      if (strength <= prevStrength) {
        lastRejectReason = reversed
          ? '革命/11バック中：場より数字が小さい札を出してください'
          : '場より強いカードを出してください';
        continue;
      }
    }

    // Prefer the interpretation with lowest winning strength when beating a table
    // (or strongest direction when leading so e.g. 4-5-JKR is intuitive)
    const enriched = { ...cand, strength, isSpade3Return: false };
    if (!bestCandidate) {
      bestCandidate = enriched;
    } else if (lastPlay) {
      if (enriched.strength < bestCandidate.strength) {
        bestCandidate = enriched;
      }
    } else {
      if (enriched.strength > bestCandidate.strength) {
        bestCandidate = enriched;
      }
    }
  }

  if (!bestCandidate) {
    return { valid: false, reason: lastRejectReason };
  }

  // Determine triggered local rules
  const triggersRevolution =
    Boolean(rules.revolution) &&
    ((bestCandidate.type === 'group' && bestCandidate.count >= 4) ||
      (bestCandidate.type === 'stairs' && bestCandidate.count >= 4));

  const triggersEightCut =
    Boolean(rules.eightCut) && cards.some((c) => !c.isJoker && c.rank === 8);

  const triggersElevenBack =
    Boolean(rules.elevenBack) && cards.some((c) => !c.isJoker && c.rank === 11);

  // Check if Suit Lock newly triggers (requires previous play in same trick, no existing suitLock,
  // and exact matching non-joker suits with no wildcards muddying the suit)
  let suitLockTriggered = null;
  if (
    rules.suitLock &&
    lastPlay &&
    !table.suitLock &&
    !lastPlay.hasJoker &&
    !bestCandidate.hasJoker
  ) {
    const prevSuits = lastPlay.suits;
    const currSuits = bestCandidate.suits;
    if (
      prevSuits.length > 0 &&
      prevSuits.length === currSuits.length &&
      prevSuits.every((s, idx) => s === currSuits[idx])
    ) {
      suitLockTriggered = [...currSuits];
    }
  }

  const clearsTable = triggersEightCut;
  const isFinishing = handSizeAfterPlay === 0;
  const foulReason = isFinishing ? getFoulReason(cards, bestCandidate, state) : null;

  return {
    valid: true,
    play: bestCandidate,
    triggers: {
      revolution: triggersRevolution,
      eightCut: triggersEightCut,
      elevenBack: triggersElevenBack,
      spade3: false,
      suitLockTriggered,
      clearsTable,
    },
    foulReason,
  };
}

/**
 * Enumerate all legal moves from a player's hand given the current state.
 * Used by the CPU AI and optionally for UI hints ("パスしかできない").
 */
export function findAllLegalMoves(hand, state) {
  const { rules, table } = state;
  const lastPlay = table.plays.length > 0 ? table.plays[table.plays.length - 1] : null;
  const moves = [];
  const seenKeys = new Set();

  const tryAdd = (cards) => {
    const key = cards
      .map((c) => c.id)
      .sort()
      .join(',');
    if (seenKeys.has(key)) return;
    const res = validatePlay(cards, state, hand.length - cards.length);
    if (res.valid) {
      seenKeys.add(key);
      moves.push({ cards, ...res });
    }
  };

  const jokers = hand.filter((c) => c.isJoker);
  const nonJokers = hand.filter((c) => !c.isJoker);

  // 1. Singles
  if (!lastPlay || lastPlay.type === 'single') {
    for (const c of hand) {
      tryAdd([c]);
    }
  }

  // 2. Groups (same rank + optional jokers)
  if (!lastPlay || lastPlay.type === 'group') {
    const byRank = new Map();
    for (const c of nonJokers) {
      if (!byRank.has(c.rank)) byRank.set(c.rank, []);
      byRank.get(c.rank).push(c);
    }

    const targetCounts = lastPlay ? [lastPlay.count] : [2, 3, 4, 5];

    for (const rankCards of byRank.values()) {
      for (const targetCount of targetCounts) {
        if (rankCards.length + jokers.length < targetCount) continue;
        // Choose combinations of non-jokers (at least 1) + jokers
        const minNonJoker = Math.max(1, targetCount - jokers.length);
        const maxNonJoker = Math.min(rankCards.length, targetCount);
        for (let k = minNonJoker; k <= maxNonJoker; k++) {
          const neededJokers = targetCount - k;
          const combos = chooseCombinations(rankCards, k);
          for (const combo of combos) {
            tryAdd([...combo, ...jokers.slice(0, neededJokers)]);
          }
        }
      }
    }

    // Pure joker pair (if 2 jokers and count 2 allowed)
    if (jokers.length >= 2 && (!lastPlay || lastPlay.count === 2)) {
      tryAdd(jokers.slice(0, 2));
    }
  }

  // 3. Stairs (if enabled)
  if (rules.stairs && (!lastPlay || lastPlay.type === 'stairs')) {
    const bySuit = new Map();
    for (const c of nonJokers) {
      if (!bySuit.has(c.suit)) bySuit.set(c.suit, []);
      bySuit.get(c.suit).push(c);
    }

    for (const suitCards of bySuit.values()) {
      const rankMap = new Map(suitCards.map((c) => [c.rank, c]));
      const minLen = lastPlay ? lastPlay.count : 3;
      const maxLen = lastPlay ? lastPlay.count : Math.min(suitCards.length + jokers.length, 6);

      for (let len = minLen; len <= maxLen; len++) {
        for (let start = 3; start <= 15 - len + 1; start++) {
          const picked = [];
          let missing = 0;
          for (let r = start; r < start + len; r++) {
            if (rankMap.has(r)) {
              picked.push(rankMap.get(r));
            } else {
              missing++;
            }
          }
          if (picked.length > 0 && missing <= jokers.length) {
            tryAdd([...picked, ...jokers.slice(0, missing)]);
          }
        }
      }
    }
  }

  return moves;
}

function chooseCombinations(arr, k) {
  const result = [];
  function backtrack(start, current) {
    if (current.length === k) {
      result.push([...current]);
      return;
    }
    for (let i = start; i <= arr.length - (k - current.length); i++) {
      current.push(arr[i]);
      backtrack(i + 1, current);
      current.pop();
    }
  }
  backtrack(0, []);
  return result;
}
