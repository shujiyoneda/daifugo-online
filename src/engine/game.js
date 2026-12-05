import {
  DEFAULT_RULES,
  PLAYER_RANKS_BY_COUNT,
  RANK_META,
  SUIT_SYMBOL,
} from './constants.js';
import { createDeck, shuffleDeck, sortHand, formatCardsShort, getCardStrength } from './cards.js';
import { validatePlay, isEffectiveReversed } from './rules.js';

export class DaifugoGame {
  constructor(initialRules = {}) {
    this.rules = { ...DEFAULT_RULES, ...initialRules };
    this.phase = 'lobby'; // 'lobby' | 'exchange' | 'playing' | 'round_end'
    this.round = 0;
    this.players = [];
    this.turnIndex = 0;
    this.isRevolution = false;
    this.isElevenBack = false;
    this.table = {
      plays: [], // { playerId, playerName, cards, play }
      suitLock: null,
      lastPlayedBy: null,
    };
    this.passedIds = [];
    this.topFinishIds = [];
    this.bottomFinishIds = [];
    this.exchange = null; // { pending: { [giverId]: { toId, toName, count, receivedCards } }, notices: { [playerId]: ... } }
    this.log = [];
    this.eventSeq = 0;
    this.lastEvent = null;
  }

  setRules(nextRules) {
    this.rules = {
      ...this.rules,
      ...nextRules,
      jokerCount: Math.max(0, Math.min(2, Number(nextRules.jokerCount ?? this.rules.jokerCount) || 0)),
    };
  }

  addPlayer({ id, name, isHost = false, isCpu = false, connected = true }) {
    if (this.players.length >= 5) return { ok: false, error: '定員（5名）に達しています' };
    if (this.players.some((p) => p.id === id)) return { ok: false, error: 'すでに参加しています' };

    this.players.push({
      id,
      name: (name || 'プレイヤー').trim().slice(0, 12) || 'プレイヤー',
      isHost,
      isCpu,
      connected,
      hand: [],
      rank: null,
      prevRank: null,
      finishedOrder: null,
      finishReason: null,
      score: 0,
    });
    return { ok: true };
  }

  removePlayer(playerId) {
    const idx = this.players.findIndex((p) => p.id === playerId);
    if (idx === -1) return false;
    this.players.splice(idx, 1);
    return true;
  }

  setPlayerConnected(playerId, connected) {
    const p = this.players.find((pl) => pl.id === playerId);
    if (p) p.connected = connected;
  }

  convertPlayerToCpu(playerId) {
    const p = this.players.find((pl) => pl.id === playerId);
    if (!p || p.isHost) return false;
    p.isCpu = true;
    p.connected = true;
    if (!p.name.endsWith('(CPU)')) {
      p.name = `${p.name.slice(0, 7)}(CPU)`;
    }
    this._addLog(`${p.name} がCPUに交代しました`);
    return true;
  }

  getPlayer(playerId) {
    return this.players.find((p) => p.id === playerId) || null;
  }

  getActivePlayers() {
    return this.players.filter((p) => p.finishReason === null);
  }

  getCurrentPlayer() {
    return this.players[this.turnIndex] || null;
  }

  _emitEvent(type, title, detail = '', actorId = null) {
    this.eventSeq += 1;
    this.lastEvent = {
      seq: this.eventSeq,
      type,
      title,
      detail,
      actorId,
    };
  }

  _addLog(text) {
    this.log.push({ seq: this.log.length + 1, text });
    if (this.log.length > 60) {
      this.log.shift();
    }
  }

  startRound(rng = Math.random) {
    if (this.players.length < 2) {
      return { ok: false, error: '2人以上でゲームを開始できます' };
    }

    this.round += 1;
    this.isRevolution = false;
    this.isElevenBack = false;
    this.table = { plays: [], suitLock: null, lastPlayedBy: null };
    this.passedIds = [];
    this.topFinishIds = [];
    this.bottomFinishIds = [];
    this.exchange = null;

    // Save previous rank & reset per-round fields
    for (const p of this.players) {
      p.prevRank = this.round > 1 ? p.rank : null;
      p.hand = [];
      p.finishedOrder = null;
      p.finishReason = null;
    }

    // Deal cards evenly; extra cards go starting from daihinmin (or index 0 in round 1)
    const deck = shuffleDeck(createDeck(this.rules.jokerCount), rng);
    const daihinminIdx = this.players.findIndex((p) => p.prevRank === 'daihinmin');
    const dealStartIdx = daihinminIdx !== -1 ? daihinminIdx : 0;

    for (let i = 0; i < deck.length; i++) {
      const target = this.players[(dealStartIdx + i) % this.players.length];
      target.hand.push(deck[i]);
    }

    for (const p of this.players) {
      p.hand = sortHand(p.hand, { reversed: false });
    }

    this._addLog(`━━ 第${this.round}ゲーム開始 ━━`);

    // Check if card exchange applies
    if (this.round > 1 && this.rules.cardExchange && this.players.every((p) => p.prevRank)) {
      const pairs = this._buildExchangePairs();
      if (pairs.length > 0) {
        const pending = {};
        const notices = {};

        for (const { winner, loser, count } of pairs) {
          // Take `count` strongest cards automatically from loser (normal strength)
          const sortedDesc = [...loser.hand].sort(
            (a, b) => getCardStrength(b, false) - getCardStrength(a, false)
          );
          const gifted = sortedDesc.slice(0, count);
          const giftedIds = new Set(gifted.map((c) => c.id));
          loser.hand = loser.hand.filter((c) => !giftedIds.has(c.id));
          winner.hand = sortHand([...winner.hand, ...gifted], { reversed: false });

          pending[winner.id] = {
            toId: loser.id,
            toName: loser.name,
            toRankLabel: RANK_META[loser.prevRank]?.label || '',
            count,
            receivedCards: gifted,
          };
          notices[loser.id] = {
            role: 'loser',
            partnerName: winner.name,
            partnerRankLabel: RANK_META[winner.prevRank]?.label || '',
            count,
            givenCards: gifted,
            receivedCards: null,
          };
        }

        this.exchange = { pending, notices };
        this.phase = 'exchange';
        this._emitEvent('exchange_start', 'カード交換', '最強カードが献上されました');
        this._addLog('カード交換フェーズに入りました');
        return { ok: true };
      }
    }

    this._beginPlayingPhase();
    return { ok: true };
  }

  _buildExchangePairs() {
    const byRank = new Map(this.players.map((p) => [p.prevRank, p]));
    const pairs = [];
    const daifugo = byRank.get('daifugo');
    const daihinmin = byRank.get('daihinmin');
    const fugo = byRank.get('fugo');
    const hinmin = byRank.get('hinmin');

    if (daifugo && daihinmin) {
      pairs.push({
        winner: daifugo,
        loser: daihinmin,
        count: this.players.length === 2 ? 1 : 2,
      });
    }
    if (fugo && hinmin) {
      pairs.push({
        winner: fugo,
        loser: hinmin,
        count: 1,
      });
    }
    return pairs;
  }

  submitExchange(playerId, cardIds) {
    if (this.phase !== 'exchange' || !this.exchange) {
      return { ok: false, error: '現在はカード交換フェーズではありません' };
    }
    const task = this.exchange.pending[playerId];
    if (!task) {
      return { ok: false, error: 'あなたの交換は完了しています' };
    }
    const uniqueIds = [...new Set(cardIds || [])];
    if (uniqueIds.length !== task.count) {
      return { ok: false, error: `${task.count}枚選んでください` };
    }

    const giver = this.getPlayer(playerId);
    const receiver = this.getPlayer(task.toId);
    if (!giver || !receiver) return { ok: false, error: 'プレイヤーが見つかりません' };

    const selectedCards = [];
    for (const cid of uniqueIds) {
      const card = giver.hand.find((c) => c.id === cid);
      if (!card) return { ok: false, error: '手札にないカードです' };
      selectedCards.push(card);
    }

    const idSet = new Set(uniqueIds);
    giver.hand = giver.hand.filter((c) => !idSet.has(c.id));
    receiver.hand = sortHand([...receiver.hand, ...selectedCards], { reversed: false });

    if (this.exchange.notices[receiver.id]) {
      this.exchange.notices[receiver.id].receivedCards = selectedCards;
    }
    this.exchange.notices[giver.id] = {
      role: 'winner',
      partnerName: receiver.name,
      partnerRankLabel: task.toRankLabel,
      count: task.count,
      givenCards: selectedCards,
      receivedCards: task.receivedCards,
    };

    delete this.exchange.pending[playerId];
    this._addLog(`${giver.name} が ${receiver.name} へ不要札を返却しました`);

    if (Object.keys(this.exchange.pending).length === 0) {
      this._beginPlayingPhase();
    }

    return { ok: true };
  }

  _beginPlayingPhase() {
    this.phase = 'playing';

    // Determine who starts:
    // Round 2+: daihinmin leads. Round 1: holder of ♦3 leads (fallback 0).
    let starterIdx = -1;
    if (this.round > 1) {
      starterIdx = this.players.findIndex((p) => p.prevRank === 'daihinmin');
    }
    if (starterIdx === -1) {
      starterIdx = this.players.findIndex((p) => p.hand.some((c) => c.id === 'D3'));
    }
    if (starterIdx === -1) starterIdx = 0;

    this.turnIndex = starterIdx;
    const starter = this.players[starterIdx];
    const startReason =
      this.round > 1 && starter.prevRank === 'daihinmin'
        ? `${starter.name}（大貧民）からスタート`
        : `${starter.name}（♦3所持）からスタート`;

    this._addLog(startReason);
    this._emitEvent('round_start', `第${this.round}ゲーム`, startReason, starter.id);
  }

  playCards(playerId, cardIds) {
    if (this.phase !== 'playing') {
      return { ok: false, error: '現在はプレイ中ではありません' };
    }
    const current = this.getCurrentPlayer();
    if (!current || current.id !== playerId) {
      return { ok: false, error: 'あなたのターンではありません' };
    }

    const uniqueIds = [...new Set(cardIds || [])];
    const cards = [];
    for (const cid of uniqueIds) {
      const card = current.hand.find((c) => c.id === cid);
      if (!card) return { ok: false, error: '手札にないカードが含まれています' };
      cards.push(card);
    }

    const handRemaining = current.hand.length - cards.length;
    const validation = validatePlay(cards, this, handRemaining);
    if (!validation.valid) {
      return { ok: false, error: validation.reason };
    }

    // Remove played cards from hand
    const idSet = new Set(uniqueIds);
    current.hand = current.hand.filter((c) => !idSet.has(c.id));

    // Order played cards nicely for display
    const displayCards = sortHand(cards, { reversed: false });
    const playRecord = {
      playerId: current.id,
      playerName: current.name,
      cards: displayCards,
      ...validation.play,
    };
    this.table.plays.push(playRecord);
    this._addLog(`${current.name}: ${formatCardsShort(displayCards)}`);

    const { triggers, foulReason } = validation;
    const eventBadges = [];

    // Apply Revolution
    if (triggers.revolution) {
      this.isRevolution = !this.isRevolution;
      const revLabel = this.isRevolution ? '革命！' : '革命返し！';
      eventBadges.push(revLabel);
      this._addLog(`🔥 ${current.name} が ${revLabel} を起こした！`);
    }

    // Apply Eleven Back
    if (triggers.elevenBack) {
      this.isElevenBack = true;
      eventBadges.push('11バック！');
      this._addLog(`🔄 11バック発動（場が流れるまで逆転）`);
    }

    // Apply Suit Lock
    if (triggers.suitLockTriggered) {
      this.table.suitLock = triggers.suitLockTriggered;
      const sym = triggers.suitLockTriggered.map((s) => SUIT_SYMBOL[s]).join('');
      eventBadges.push(`${sym}縛り！`);
      this._addLog(`🔒 ${sym}縛り発生！`);
    }

    // Apply Spade 3 Return / 8-Cut notices
    if (triggers.spade3) {
      eventBadges.push('スペ3返し！');
      this._addLog(`⚡ ${current.name} のスペ3返し！場が流れます`);
    } else if (triggers.eightCut) {
      eventBadges.push('8切り！');
      this._addLog(`✂️ ${current.name} の8切り！場が流れます`);
    }

    // Emit play event (may be overridden by finish/foul/miyako below)
    if (eventBadges.length > 0) {
      const primaryType = triggers.revolution
        ? 'revolution'
        : triggers.spade3
          ? 'spade3'
          : triggers.eightCut
            ? 'eight_cut'
            : triggers.elevenBack
              ? 'eleven_back'
              : 'suit_lock';
      this._emitEvent(primaryType, eventBadges.join(' '), `${current.name}: ${formatCardsShort(displayCards)}`, current.id);
    } else {
      this._emitEvent('play', formatCardsShort(displayCards), current.name, current.id);
    }

    // Check if player emptied their hand
    const playerIndex = this.turnIndex;
    let isFoul = false;
    if (current.hand.length === 0) {
      if (foulReason) {
        isFoul = true;
        current.finishReason = 'foul';
        this.bottomFinishIds.push(current.id);
        this._addLog(`💥 ${current.name} は反則上がり！（${foulReason}）`);
        this._emitEvent('foul_finish', '反則上がり！', `${current.name}（${foulReason}）`, current.id);
      } else {
        current.finishReason = 'normal';
        this.topFinishIds.push(current.id);
        const place = this.topFinishIds.length;
        this._addLog(`🎉 ${current.name} が ${place}位で上がり！`);
        this._emitEvent('finish', `${place}位 上がり！`, current.name, current.id);

        // Check Miyako-Ochi (都落ち): if 1st place finished and reigning daifugo is someone else still active
        if (this.rules.miyakoOchi && this.round > 1 && place === 1) {
          const reigningDaifugo = this.players.find(
            (p) => p.prevRank === 'daifugo' && p.id !== current.id && p.finishReason === null
          );
          if (reigningDaifugo) {
            reigningDaifugo.hand = [];
            reigningDaifugo.finishReason = 'miyako';
            this.bottomFinishIds.push(reigningDaifugo.id);
            this._addLog(`👑💔 ${reigningDaifugo.name} が都落ち！`);
            this._emitEvent(
              'miyako_ochi',
              '都落ち！',
              `大富豪 ${reigningDaifugo.name} が最下位に転落`,
              reigningDaifugo.id
            );
          }
        }
      }
    }

    // Check if round is over
    const activeAfter = this.getActivePlayers();
    if (activeAfter.length <= 1) {
      this._finishRound();
      return { ok: true, roundEnded: true };
    }

    // Advance turn / clear table
    if (isFoul) {
      this._clearTable();
      this.turnIndex = this._findNextActiveIndex(playerIndex);
    } else if (triggers.clearsTable) {
      this._clearTable();
      if (current.finishReason === null) {
        // Same player leads again!
        this.turnIndex = playerIndex;
      } else {
        this.turnIndex = this._findNextActiveIndex(playerIndex);
      }
    } else {
      this.table.lastPlayedBy = current.id;
      this._advanceTurnAfterAction(playerIndex);
    }

    return { ok: true, roundEnded: false };
  }

  passTurn(playerId) {
    if (this.phase !== 'playing') {
      return { ok: false, error: '現在はプレイ中ではありません' };
    }
    const current = this.getCurrentPlayer();
    if (!current || current.id !== playerId) {
      return { ok: false, error: 'あなたのターンではありません' };
    }
    if (this.table.plays.length === 0) {
      return { ok: false, error: '親のターンはパスできません' };
    }

    if (!this.passedIds.includes(playerId)) {
      this.passedIds.push(playerId);
    }
    this._addLog(`${current.name}: パス`);
    this._emitEvent('pass', 'パス', current.name, current.id);

    this._advanceTurnAfterAction(this.turnIndex);
    return { ok: true };
  }

  _clearTable() {
    this.table = {
      plays: [],
      suitLock: null,
      lastPlayedBy: null,
    };
    this.isElevenBack = false;
    this.passedIds = [];
  }

  _findNextActiveIndex(fromIndex) {
    const n = this.players.length;
    for (let step = 1; step <= n; step++) {
      const idx = (fromIndex + step) % n;
      if (this.players[idx].finishReason === null) {
        return idx;
      }
    }
    return fromIndex;
  }

  _advanceTurnAfterAction(fromIndex) {
    const n = this.players.length;
    const passedSet = new Set(this.passedIds);
    const lastId = this.table.lastPlayedBy;

    // Look clockwise for next active player who has NOT passed
    for (let step = 1; step <= n; step++) {
      const idx = (fromIndex + step) % n;
      const cand = this.players[idx];
      if (cand.finishReason !== null) continue;
      if (passedSet.has(cand.id)) continue;

      if (cand.id === lastId) {
        // Turn came all the way back to the last player who played -> table clears, they lead!
        this._clearTable();
        this.turnIndex = idx;
        this._addLog(`🌊 場が流れました（${cand.name} が親）`);
        this._emitEvent('table_clear', '場が流れた！', `${cand.name} からスタート`, cand.id);
        return;
      }

      // Normal next turn
      this.turnIndex = idx;
      return;
    }

    // Nobody active & unpassed remains (meaning lastPlayedBy already finished and all remaining active players passed)
    this._clearTable();
    const lastIdx = this.players.findIndex((p) => p.id === lastId);
    const nextIdx = this._findNextActiveIndex(lastIdx !== -1 ? lastIdx : fromIndex);
    this.turnIndex = nextIdx;
    const leader = this.players[nextIdx];
    this._addLog(`🌊 場が流れました（${leader.name} が親）`);
    this._emitEvent('table_clear', '場が流れた！', `${leader.name} からスタート`, leader.id);
  }

  _finishRound() {
    const active = this.getActivePlayers();
    for (const p of active) {
      p.finishReason = 'last';
      this.topFinishIds.push(p.id);
    }

    const finalOrderIds = [...this.topFinishIds, ...[...this.bottomFinishIds].reverse()];
    const rankList = PLAYER_RANKS_BY_COUNT[this.players.length] || PLAYER_RANKS_BY_COUNT[4];

    finalOrderIds.forEach((pid, idx) => {
      const p = this.getPlayer(pid);
      if (!p) return;
      p.finishedOrder = idx + 1;
      p.rank = rankList[idx] || 'heimin';
      p.score += RANK_META[p.rank]?.points ?? 0;
    });

    this.phase = 'round_end';
    const winner = this.getPlayer(finalOrderIds[0]);
    this._addLog(`🏆 第${this.round}ゲーム終了！ 大富豪: ${winner?.name || ''}`);
    this._emitEvent('round_end', 'ゲーム終了！', `新・大富豪：${winner?.name || ''}`, winner?.id || null);
  }

  /**
   * Build a privacy-safe view for a specific player (never leaks other players' hands).
   */
  getViewForPlayer(viewerId) {
    const reversed = isEffectiveReversed(this);
    const viewer = this.getPlayer(viewerId);
    const current = this.getCurrentPlayer();

    let myExchange = null;
    if (this.phase === 'exchange' && this.exchange) {
      const pendingTask = this.exchange.pending[viewerId] || null;
      const notice = this.exchange.notices[viewerId] || null;
      const waitingNames = Object.keys(this.exchange.pending)
        .map((id) => this.getPlayer(id)?.name)
        .filter(Boolean);
      myExchange = {
        pendingTask,
        notice,
        waitingNames,
      };
    }

    return {
      phase: this.phase,
      round: this.round,
      rules: { ...this.rules },
      isRevolution: this.isRevolution,
      isElevenBack: this.isElevenBack,
      effectiveReversed: reversed,
      turnPlayerId: this.phase === 'playing' ? current?.id || null : null,
      table: {
        plays: this.table.plays.slice(-4), // Keep last few plays for stack visual
        totalPlays: this.table.plays.length,
        suitLock: this.table.suitLock ? [...this.table.suitLock] : null,
        lastPlayedBy: this.table.lastPlayedBy,
      },
      passedIds: [...this.passedIds],
      players: this.players.map((p) => ({
        id: p.id,
        name: p.name,
        isHost: p.isHost,
        isCpu: p.isCpu,
        connected: p.connected,
        cardCount: p.hand.length,
        rank: p.rank,
        prevRank: p.prevRank,
        finishedOrder: p.finishedOrder,
        finishReason: p.finishReason,
        score: p.score,
      })),
      myId: viewerId,
      myHand: viewer ? [...viewer.hand] : [],
      myExchange,
      lastEvent: this.lastEvent ? { ...this.lastEvent } : null,
      log: this.log.slice(-25),
    };
  }
}
