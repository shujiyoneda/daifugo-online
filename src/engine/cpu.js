import { getCardStrength } from './cards.js';
import { findAllLegalMoves, isEffectiveReversed } from './rules.js';

/**
 * Choose card IDs for a CPU winner (daifugo/fugo) to give back during card exchange.
 * Picks the weakest non-joker cards (in normal strength order).
 */
export function chooseCpuExchangeCards(hand, count) {
  const sortedAsc = [...hand].sort(
    (a, b) => getCardStrength(a, false) - getCardStrength(b, false)
  );
  return sortedAsc.slice(0, count).map((c) => c.id);
}

/**
 * Choose a smart move (or null for PASS) for a CPU player.
 */
export function chooseCpuMove(hand, state) {
  const moves = findAllLegalMoves(hand, state);
  const isLeading = state.table.plays.length === 0;

  if (moves.length === 0) {
    return null; // Must pass
  }

  // Filter out foul finishes whenever a non-foul move exists (or pass if not leading)
  const safeMoves = moves.filter((m) => !m.foulReason);
  if (safeMoves.length === 0) {
    // Only foul moves available: pass if allowed, otherwise forced to play one
    return isLeading ? moves[0].cards.map((c) => c.id) : null;
  }

  const reversed = isEffectiveReversed(state);

  // Instant win check: if any safe move empties the hand, take it immediately!
  const winningMove = safeMoves.find((m) => m.cards.length === hand.length);
  if (winningMove) {
    return winningMove.cards.map((c) => c.id);
  }

  // Score each move (higher score = better)
  const scored = safeMoves.map((m) => {
    let score = 0;

    // Prefer shedding more cards when leading (stairs / pairs / triples)
    if (isLeading) {
      score += m.cards.length * 14;
      if (m.play.type === 'stairs') score += 8;
    }

    // Prefer weaker strength cards first to conserve strong cards
    const strength = m.play.strength;
    score -= strength * 2.4;

    // Penalize spending Jokers unnecessarily when hand still has many cards
    const jokersUsed = m.cards.filter((c) => c.isJoker).length;
    if (jokersUsed > 0) {
      score -= hand.length > 4 ? 42 * jokersUsed : 12 * jokersUsed;
    }

    // Penalize spending 2 (normal) or 3 (reversed) too early unless hand is small
    const strongestRank = reversed ? 3 : 15;
    if (m.cards.some((c) => !c.isJoker && c.rank === strongestRank) && hand.length > 4) {
      score -= 18;
    }

    // Bonus for Spade 3 return against Joker!
    if (m.triggers.spade3) {
      score += 45;
    }

    // Bonus for 8-cut when hand is small or clearing a tough table
    if (m.triggers.eightCut) {
      score += hand.length <= 5 ? 24 : isLeading ? -6 : 12;
    }

    // Revolution evaluation: count low cards vs high cards remaining
    if (m.triggers.revolution) {
      const rem = hand.filter((c) => !m.cards.some((mc) => mc.id === c.id) && !c.isJoker);
      const avgRank = rem.length ? rem.reduce((sum, c) => sum + c.rank, 0) / rem.length : 9;
      const willBeReversed = !state.isRevolution;
      if ((willBeReversed && avgRank < 8.5) || (!willBeReversed && avgRank > 9.5)) {
        score += 30;
      } else {
        score -= 18;
      }
    }

    // Bonus for triggering suit lock when CPU holds more cards of that suit
    if (m.triggers.suitLockTriggered && m.triggers.suitLockTriggered.length === 1) {
      const s = m.triggers.suitLockTriggered[0];
      const sameSuitRem = hand.filter(
        (c) => !c.isJoker && c.suit === s && !m.cards.some((mc) => mc.id === c.id)
      ).length;
      score += sameSuitRem * 4;
    }

    return { move: m, score };
  });

  scored.sort((a, b) => b.score - a.score);
  const best = scored[0];

  // If NOT leading, consider strategically passing if best move wastes a Joker on a low/mid table
  if (!isLeading) {
    const usesJoker = best.move.cards.some((c) => c.isJoker);
    if (usesJoker && hand.length >= 6 && best.score < -35) {
      return null;
    }
  }

  return best.move.cards.map((c) => c.id);
}
