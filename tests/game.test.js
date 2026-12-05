import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DaifugoGame } from '../src/engine/game.js';
import { chooseCpuMove, chooseCpuExchangeCards } from '../src/engine/cpu.js';

function create4PlayerGame(rules = {}) {
  const game = new DaifugoGame(rules);
  game.addPlayer({ id: 'p1', name: 'P1', isHost: true });
  game.addPlayer({ id: 'p2', name: 'P2', isCpu: true });
  game.addPlayer({ id: 'p3', name: 'P3', isCpu: true });
  game.addPlayer({ id: 'p4', name: 'P4', isCpu: true });
  return game;
}

describe('DaifugoGame full lifecycle', () => {
  it('completes 3 full rounds with CPU AI including card exchange without deadlocks', () => {
    const game = create4PlayerGame();

    for (let r = 1; r <= 3; r++) {
      const startRes = game.startRound();
      assert.equal(startRes.ok, true);

      if (game.phase === 'exchange') {
        for (const [giverId, task] of Object.entries({ ...game.exchange.pending })) {
          const giver = game.getPlayer(giverId);
          const pick = chooseCpuExchangeCards(giver.hand, task.count);
          const exRes = game.submitExchange(giverId, pick);
          assert.equal(exRes.ok, true);
        }
      }

      assert.equal(game.phase, 'playing');

      let steps = 0;
      while (game.phase === 'playing' && steps < 600) {
        steps++;
        const current = game.getCurrentPlayer();
        assert.ok(current);
        assert.equal(current.finishReason, null);

        const moveIds = chooseCpuMove(current.hand, game);
        if (moveIds) {
          const res = game.playCards(current.id, moveIds);
          assert.equal(res.ok, true, `Step ${steps}: ${res.error}`);
        } else {
          const res = game.passTurn(current.id);
          assert.equal(res.ok, true, `Pass step ${steps}: ${res.error}`);
        }
      }

      assert.equal(game.phase, 'round_end', `Round ${r} should finish cleanly (steps=${steps})`);
      const ranks = game.players.map((p) => p.rank).sort();
      assert.deepEqual(ranks, ['daifugo', 'daihinmin', 'fugo', 'hinmin']);
    }
  });

  it('triggers Miyako-Ochi when reigning Daifugo fails to place 1st in Round 2', () => {
    const game = create4PlayerGame({ cardExchange: false, miyakoOchi: true, foulFinish: false });
    // Simulate Round 1 ended with p1 as daifugo
    game.round = 1;
    game.players[0].rank = 'daifugo';
    game.players[1].rank = 'fugo';
    game.players[2].rank = 'hinmin';
    game.players[3].rank = 'daihinmin';

    game.startRound();
    assert.equal(game.phase, 'playing');
    // Force turn to p4 (daihinmin) with a single card so p4 wins 1st immediately
    const p4 = game.getPlayer('p4');
    const p1 = game.getPlayer('p1');
    p4.hand = [{ id: 'H10', suit: 'H', rank: 10, isJoker: false }];
    game.turnIndex = 3;

    const res = game.playCards('p4', ['H10']);
    assert.equal(res.ok, true);
    assert.equal(p4.finishReason, 'normal');
    assert.equal(p1.finishReason, 'miyako');
    assert.equal(p1.hand.length, 0);
    assert.deepEqual(game.bottomFinishIds, ['p1']);
  });

  it('handles pass-around table clear after a player finishes cleanly', () => {
    const game = create4PlayerGame({ foulFinish: false });
    game.startRound();
    // Give p1 a single Ace, set turn to p1
    game.turnIndex = 0;
    game.players[0].hand = [{ id: 'SA', suit: 'S', rank: 14, isJoker: false }];

    assert.equal(game.playCards('p1', ['SA']).ok, true);
    assert.equal(game.players[0].finishReason, 'normal');
    assert.equal(game.getCurrentPlayer().id, 'p2');

    // p2, p3, p4 all pass -> table clears and p2 (next active after p1) gets lead!
    assert.equal(game.passTurn('p2').ok, true);
    assert.equal(game.passTurn('p3').ok, true);
    assert.equal(game.passTurn('p4').ok, true);

    assert.equal(game.table.plays.length, 0);
    assert.equal(game.getCurrentPlayer().id, 'p2');
  });

  it('never leaks opponent hands in getViewForPlayer', () => {
    const game = create4PlayerGame();
    game.startRound();
    const view = game.getViewForPlayer('p1');
    assert.ok(view.myHand.length > 0);
    for (const p of view.players) {
      assert.equal('hand' in p, false);
      assert.ok(p.cardCount > 0);
    }
  });
});
