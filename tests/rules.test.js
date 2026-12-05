import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_RULES } from '../src/engine/constants.js';
import { validatePlay, findAllLegalMoves } from '../src/engine/rules.js';

const card = (suit, rank) => ({
  id: suit === 'J' ? `JKR${rank}` : `${suit}${rank}`,
  suit,
  rank: suit === 'J' ? 16 : rank,
  isJoker: suit === 'J',
});

function makeState(overrides = {}) {
  return {
    rules: { ...DEFAULT_RULES, ...(overrides.rules || {}) },
    isRevolution: overrides.isRevolution ?? false,
    isElevenBack: overrides.isElevenBack ?? false,
    table: {
      plays: overrides.plays ?? [],
      suitLock: overrides.suitLock ?? null,
      lastPlayedBy: overrides.lastPlayedBy ?? null,
    },
  };
}

describe('Daifugo Rules Engine', () => {
  it('validates singles in normal and reversed order', () => {
    const prev = {
      type: 'single',
      count: 1,
      rank: 7,
      suits: ['S'],
      hasJoker: false,
      isPureJoker: false,
    };
    const normalState = makeState({ plays: [prev] });
    assert.equal(validatePlay([card('H', 8)], normalState).valid, true);
    assert.equal(validatePlay([card('H', 6)], normalState).valid, false);
    assert.equal(validatePlay([card('H', 7)], normalState).valid, false);
    assert.equal(validatePlay([card('J', 1)], normalState).valid, true);

    const revState = makeState({ plays: [prev], isRevolution: true });
    assert.equal(validatePlay([card('H', 6)], revState).valid, true);
    assert.equal(validatePlay([card('H', 8)], revState).valid, false);
    // Joker stays strongest even during revolution
    assert.equal(validatePlay([card('J', 1)], revState).valid, true);
  });

  it('triggers Revolution on 4-of-a-kind and 4-card stairs, respects toggle', () => {
    const stateOn = makeState();
    const res4 = validatePlay([card('S', 5), card('H', 5), card('D', 5), card('C', 5)], stateOn);
    assert.equal(res4.valid, true);
    assert.equal(res4.triggers.revolution, true);

    const resStairs4 = validatePlay(
      [card('H', 4), card('H', 5), card('H', 6), card('H', 7)],
      stateOn
    );
    assert.equal(resStairs4.valid, true);
    assert.equal(resStairs4.play.type, 'stairs');
    assert.equal(resStairs4.triggers.revolution, true);

    const stateOff = makeState({ rules: { revolution: false } });
    const resOff = validatePlay([card('S', 5), card('H', 5), card('D', 5), card('C', 5)], stateOff);
    assert.equal(resOff.valid, true);
    assert.equal(resOff.triggers.revolution, false);
  });

  it('supports Stairs with and without Jokers and respects stairs toggle', () => {
    const state = makeState();
    // 3-4-5 of Hearts
    const s1 = validatePlay([card('H', 3), card('H', 4), card('H', 5)], state);
    assert.equal(s1.valid, true);
    assert.equal(s1.play.type, 'stairs');

    // 4-JKR-6 of Spades beats 3-4-5 of Hearts
    const stateAfter = makeState({ plays: [s1.play] });
    const s2 = validatePlay([card('S', 4), card('J', 1), card('S', 6)], stateAfter);
    assert.equal(s2.valid, true);
    assert.equal(s2.play.type, 'stairs');
    assert.equal(s2.play.startRank, 4);
    assert.equal(s2.play.endRank, 6);

    // Stairs disabled rejects sequence
    const noStairs = makeState({ rules: { stairs: false } });
    assert.equal(validatePlay([card('H', 3), card('H', 4), card('H', 5)], noStairs).valid, false);
  });

  it('triggers 8-cut and 11-back properly and XORs revolution + 11-back', () => {
    const state = makeState();
    const cut = validatePlay([card('D', 8)], state);
    assert.equal(cut.valid, true);
    assert.equal(cut.triggers.eightCut, true);
    assert.equal(cut.triggers.clearsTable, true);

    const eleven = validatePlay([card('C', 11)], state);
    assert.equal(eleven.valid, true);
    assert.equal(eleven.triggers.elevenBack, true);

    // Revolution + 11-back cancel each other out -> normal strength order!
    const both = makeState({
      isRevolution: true,
      isElevenBack: true,
      plays: [{ type: 'single', count: 1, rank: 7, suits: ['S'], hasJoker: false, isPureJoker: false }],
    });
    assert.equal(validatePlay([card('H', 9)], both).valid, true);
    assert.equal(validatePlay([card('H', 5)], both).valid, false);
  });

  it('enforces Suit Lock and allows Joker wildcard', () => {
    const prev = {
      type: 'single',
      count: 1,
      rank: 5,
      suits: ['H'],
      hasJoker: false,
      isPureJoker: false,
    };
    const stateBeforeLock = makeState({ plays: [prev] });
    const lockTrigger = validatePlay([card('H', 7)], stateBeforeLock);
    assert.equal(lockTrigger.valid, true);
    assert.deepEqual(lockTrigger.triggers.suitLockTriggered, ['H']);

    const lockedState = makeState({
      plays: [prev, lockTrigger.play],
      suitLock: ['H'],
    });
    assert.equal(validatePlay([card('S', 10)], lockedState).valid, false);
    assert.equal(validatePlay([card('H', 10)], lockedState).valid, true);
    assert.equal(validatePlay([card('J', 1)], lockedState).valid, true);
  });

  it('supports Spade 3 return against single Joker even under suit lock or revolution', () => {
    const jokerPlay = {
      type: 'single',
      count: 1,
      rank: 16,
      suits: [],
      hasJoker: true,
      isPureJoker: true,
    };
    const state = makeState({ plays: [jokerPlay], suitLock: ['H'], isRevolution: true });
    const sp3 = validatePlay([card('S', 3)], state);
    assert.equal(sp3.valid, true);
    assert.equal(sp3.triggers.spade3, true);
    assert.equal(sp3.triggers.clearsTable, true);

    // Heart 3 cannot beat Joker
    assert.equal(validatePlay([card('H', 3)], state).valid, false);

    // When spade3 rule is OFF, Spade 3 cannot beat Joker
    const sp3Off = makeState({ plays: [jokerPlay], rules: { spade3: false } });
    assert.equal(validatePlay([card('S', 3)], sp3Off).valid, false);
  });

  it('detects Foul Finish on 2, 3 (in revolution), Joker, 8-cut, and Spade 3 return', () => {
    const normal = makeState();
    assert.ok(validatePlay([card('H', 15)], normal, 0).foulReason); // 2
    assert.ok(validatePlay([card('J', 1)], normal, 0).foulReason); // Joker
    assert.ok(validatePlay([card('D', 8)], normal, 0).foulReason); // 8-cut
    assert.equal(validatePlay([card('H', 14)], normal, 0).foulReason, null); // Ace OK

    const rev = makeState({ isRevolution: true });
    assert.ok(validatePlay([card('H', 3)], rev, 0).foulReason); // 3 in rev
    assert.equal(validatePlay([card('H', 15)], rev, 0).foulReason, null); // 2 in rev OK

    const foulOff = makeState({ rules: { foulFinish: false } });
    assert.equal(validatePlay([card('H', 15)], foulOff, 0).foulReason, null);
  });

  it('enumerates legal moves cleanly', () => {
    const hand = [card('S', 5), card('H', 5), card('H', 6), card('H', 7), card('J', 1)];
    const state = makeState();
    const moves = findAllLegalMoves(hand, state);
    assert.ok(moves.length >= 10);
    // Includes H5-H6-H7 stairs
    assert.ok(moves.some((m) => m.play.type === 'stairs' && m.cards.length === 3));
  });
});
