import './styles/tokens.css';
import './styles/base.css';
import './styles/game.css';

import { CPU_NAMES, RULE_PRESETS } from './engine/constants.js';
import { DaifugoGame } from './engine/game.js';
import { chooseCpuMove, chooseCpuExchangeCards } from './engine/cpu.js';
import { HostRoom, GuestRoom, normalizeRoomCode } from './net/mqttRoom.js';
import { sfx } from './net/sound.js';
import { renderHome } from './ui/renderHome.js';
import { renderLobby } from './ui/renderLobby.js';
import { renderGame } from './ui/renderGame.js';
import { renderInfoModal } from './ui/renderModals.js';
import { escapeHtml } from './ui/cardView.js';

function getOrCreateClientId() {
  let id = sessionStorage.getItem('dfg_client_id');
  if (!id) {
    id = 'p_' + Math.random().toString(36).slice(2, 10);
    sessionStorage.setItem('dfg_client_id', id);
  }
  return id;
}

class DaifugoApp {
  constructor(rootEl) {
    this.rootEl = rootEl;
    this.clientId = getOrCreateClientId();
    this.playerName = localStorage.getItem('dfg_name') || '';

    const params = new URLSearchParams(window.location.search);
    const inviteCode = normalizeRoomCode(params.get('room') || '');
    this.inviteCode = inviteCode.length >= 4 ? inviteCode : '';
    this.roomCodeInput = this.inviteCode;

    // Session state
    this.mode = 'home'; // 'home' | 'solo' | 'host' | 'guest'
    this.roomCode = '';
    this.game = null; // DaifugoGame instance (only for solo & host)
    this.hostRoom = null;
    this.guestRoom = null;
    this.view = null; // Latest sanitized view for local player

    // Network status
    this.connectedBrokers = 0;
    this.hostStale = false;

    // UI state
    this.isBusy = false;
    this.busyMessage = '';
    this.selectedIds = [];
    this.sortDesc = false;
    this.infoModal = null; // null | { tab: 'rules' | 'log' }
    this.cutIn = null;
    this.cutInTimer = null;
    this.lastProcessedEventSeq = 0;
    this.cpuTimer = null;
    this.toasts = [];

    this._bindEvents();
    this.render();
  }

  _bindEvents() {
    this.rootEl.addEventListener('input', (e) => {
      const target = e.target;
      if (target.id === 'input-player-name') {
        this.playerName = target.value;
        localStorage.setItem('dfg_name', this.playerName);
      } else if (target.id === 'input-room-code') {
        const cleaned = normalizeRoomCode(target.value);
        this.roomCodeInput = cleaned;
        if (target.value !== cleaned) target.value = cleaned;
      }
    });

    this.rootEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.id === 'input-room-code') {
        this.joinOnlineRoom();
      }
    });

    this.rootEl.addEventListener('click', (e) => {
      const stopEl = e.target.closest('[data-stop-propagation]');
      const actionEl = e.target.closest('[data-action]');
      if (!actionEl) return;
      if (stopEl && actionEl.classList.contains('modal-backdrop')) return;

      const action = actionEl.dataset.action;
      this._handleAction(action, actionEl);
    });
  }

  _handleAction(action, el) {
    switch (action) {
      case 'create-room':
        this.createOnlineRoom();
        break;
      case 'join-room':
        this.joinOnlineRoom();
        break;
      case 'cancel-connect':
        this.cancelPendingConnect();
        break;
      case 'resync-net':
        this.forceResync();
        break;
      case 'start-solo-lobby':
        this.startSoloLobby();
        break;
      case 'leave-room':
        this.leaveRoom();
        break;
      case 'copy-code':
        this.copyRoomCode();
        break;
      case 'share-link':
        this.shareInviteLink();
        break;
      case 'add-cpu':
        this.addCpuPlayer();
        break;
      case 'remove-player':
        this.removeLobbyPlayer(el.dataset.playerId);
        break;
      case 'toggle-rule':
        this.toggleRule(el.dataset.rule);
        break;
      case 'set-joker':
        this.setJokerCount(Number(el.dataset.count));
        break;
      case 'apply-preset':
        this.applyRulePreset(el.dataset.preset);
        break;
      case 'start-game':
        this.startGame();
        break;
      case 'toggle-card':
        this.toggleCardSelection(el.dataset.cardId);
        break;
      case 'clear-selection':
        this.selectedIds = [];
        this.render();
        break;
      case 'toggle-sort':
        this.sortDesc = !this.sortDesc;
        sfx.tap();
        this.render();
        break;
      case 'play-cards':
        this.submitPlayCards();
        break;
      case 'pass-turn':
        this.submitPassTurn();
        break;
      case 'submit-exchange':
        this.submitExchangeCards();
        break;
      case 'next-round':
        this.startNextRound();
        break;
      case 'back-to-lobby':
        this.returnToLobby();
        break;
      case 'takeover-cpu':
        this.takeoverWithCpu(el.dataset.playerId);
        break;
      case 'toggle-mute':
        sfx.toggleMute();
        this.render();
        break;
      case 'open-info':
        this.infoModal = { tab: 'rules' };
        this.render();
        break;
      case 'switch-modal-tab':
        if (this.infoModal) {
          this.infoModal.tab = el.dataset.tab;
          this.render();
        }
        break;
      case 'close-modal':
        this.infoModal = null;
        this.render();
        break;
    }
  }

  _getDisplayName() {
    const trimmed = (this.playerName || '').trim();
    return trimmed || 'プレイヤー';
  }

  _getNetStatus() {
    if (this.mode === 'solo' || this.mode === 'home') return 'local';
    if (this.connectedBrokers === 0) return 'reconnecting';
    if (this.mode === 'guest' && this.hostStale) return 'stale';
    return 'online';
  }

  showToast(message, isError = false) {
    const id = Date.now() + Math.random();
    this.toasts.push({ id, message, isError });
    this._renderToasts();
    setTimeout(() => {
      this.toasts = this.toasts.filter((t) => t.id !== id);
      this._renderToasts();
    }, 3200);
  }

  _renderToasts() {
    let container = document.getElementById('toast-root');
    if (!container) {
      container = document.createElement('div');
      container.id = 'toast-root';
      container.className = 'toast-container';
      document.body.appendChild(container);
    }
    container.innerHTML = this.toasts
      .map((t) => `<div class="toast ${t.isError ? 'error' : ''}">${escapeHtml(t.message)}</div>`)
      .join('');
  }

  // ==================== ROOM SETUP ====================

  startSoloLobby() {
    this._cleanupSession();
    this.mode = 'solo';
    this.roomCode = '';
    this.game = new DaifugoGame();
    this.game.addPlayer({
      id: this.clientId,
      name: this._getDisplayName(),
      isHost: true,
      isCpu: false,
    });
    for (let i = 0; i < 3; i++) {
      this._addCpuInternal();
    }
    this.lastProcessedEventSeq = 0;
    this._syncLocalFromGame();
  }

  async createOnlineRoom() {
    if (this.isBusy) return;
    this._cleanupSession();
    this.isBusy = true;
    this.busyMessage = 'ルームを作成中…';
    this.render();

    const hostRoom = new HostRoom({
      onGuestMessage: (playerId, data) => this._onHostReceive(playerId, data),
      onGuestDisconnect: (playerId) => this._onGuestDisconnect(playerId),
      onStatusChange: (count) => {
        this.connectedBrokers = count;
        if (this.mode === 'host') this.render();
      },
      onResume: () => {
        // Host returned from LINE / background -> push fresh state to all guests immediately!
        if (this.mode === 'host' && this.game) {
          this._broadcastState();
        }
      },
    });
    this.hostRoom = hostRoom;

    try {
      const code = await hostRoom.open();
      if (this.hostRoom !== hostRoom) return; // cancelled
      this.mode = 'host';
      this.roomCode = code;
      this.connectedBrokers = hostRoom.bus?.getConnectedCount() || 1;
      this.game = new DaifugoGame();
      this.game.addPlayer({
        id: this.clientId,
        name: this._getDisplayName(),
        isHost: true,
        isCpu: false,
      });
      this.lastProcessedEventSeq = 0;
      this.isBusy = false;
      this.busyMessage = '';
      this._broadcastState();
      this.showToast(`ルーム ${code} を作成しました！`);
    } catch (err) {
      if (this.hostRoom === hostRoom) {
        hostRoom.destroy();
        this.hostRoom = null;
      }
      this.isBusy = false;
      this.busyMessage = '';
      this.showToast(err.message || 'ルーム作成に失敗しました', true);
      this.render();
    }
  }

  async joinOnlineRoom() {
    if (this.isBusy) return;
    const code = normalizeRoomCode(this.roomCodeInput);
    if (code.length < 4) {
      this.showToast('4文字のルームコードを入力してください', true);
      return;
    }

    this._cleanupSession();
    this.isBusy = true;
    this.busyMessage = `ルーム ${code} へ接続中…`;
    this.hostStale = false;
    this.render();

    const guestRoom = new GuestRoom({
      onMessage: (data) => this._onGuestReceive(data),
      onStatusChange: (count) => {
        this.connectedBrokers = count;
        if (this.mode === 'guest') this.render();
      },
      onHostStale: (isStale) => {
        if (this.hostStale !== isStale) {
          this.hostStale = isStale;
          if (this.mode === 'guest') this.render();
        }
      },
    });
    this.guestRoom = guestRoom;

    try {
      await guestRoom.connect(
        code,
        {
          clientId: this.clientId,
          name: this._getDisplayName(),
        },
        {
          onProgress: (msg) => {
            if (this.guestRoom !== guestRoom || !this.isBusy) return;
            this.busyMessage = msg;
            this.render();
          },
        }
      );
      if (this.guestRoom !== guestRoom) return; // cancelled
      this.mode = 'guest';
      this.roomCode = code;
      this.connectedBrokers = guestRoom.bus?.getConnectedCount() || 1;
      this.isBusy = false;
      this.busyMessage = '';
      if (window.location.search.includes('room=')) {
        window.history.replaceState({}, '', window.location.pathname);
        this.inviteCode = '';
      }
      this.render();
    } catch (err) {
      const wasCancelled = this.guestRoom !== guestRoom;
      if (this.guestRoom === guestRoom) {
        guestRoom.destroy(false);
        this.guestRoom = null;
      }
      this.isBusy = false;
      this.busyMessage = '';
      if (!wasCancelled) {
        this.showToast(err.message || 'ルームに参加できませんでした', true);
      }
      this.render();
    }
  }

  cancelPendingConnect() {
    this._cleanupSession();
    this.isBusy = false;
    this.busyMessage = '';
    this.render();
  }

  forceResync() {
    if (this.mode === 'host' && this.hostRoom) {
      this.hostRoom.poke();
      this._broadcastState();
      this.showToast('通信を再同期しました');
    } else if (this.mode === 'guest' && this.guestRoom) {
      this.guestRoom.requestSync();
      this.showToast('ホストへ再同期をリクエストしました');
    }
  }

  leaveRoom(askConfirm = true) {
    if (
      askConfirm &&
      this.view &&
      (this.view.phase === 'playing' || this.view.phase === 'exchange')
    ) {
      if (!window.confirm('対戦を終了してトップへ戻りますか？')) return;
    }
    this._cleanupSession(true);
    this.mode = 'home';
    this.roomCode = '';
    this.view = null;
    this.selectedIds = [];
    this.infoModal = null;
    this.hostStale = false;
    this.render();
  }

  _cleanupSession(notifyLeave = false) {
    this._clearCpuTimer();
    if (this.cutInTimer) {
      clearTimeout(this.cutInTimer);
      this.cutInTimer = null;
    }
    this.cutIn = null;
    if (this.hostRoom) {
      this.hostRoom.destroy();
      this.hostRoom = null;
    }
    if (this.guestRoom) {
      this.guestRoom.destroy(notifyLeave);
      this.guestRoom = null;
    }
    this.connectedBrokers = 0;
    this.hostStale = false;
    this.game = null;
  }

  // ==================== HOST MESSAGE HANDLING ====================

  _onHostReceive(playerId, data) {
    if (!this.game) return;

    if (data.type === 'JOIN' || data.type === 'SYNC') {
      const existing = this.game.getPlayer(playerId);
      if (existing) {
        const wasOffline = !existing.connected;
        existing.connected = true;
        existing.isCpu = false;
        if (data.name) existing.name = String(data.name).trim().slice(0, 12) || existing.name;
        if (wasOffline) {
          this.showToast(`${existing.name} が再接続しました`);
          this._broadcastState();
        } else {
          // Send fresh state directly to requesting guest (and broadcast if lobby)
          this.hostRoom?.sendTo(playerId, {
            type: 'STATE',
            view: this.game.getViewForPlayer(playerId),
          });
        }
        return;
      }

      if (data.type === 'SYNC') {
        this.hostRoom?.sendTo(playerId, {
          type: 'KICKED',
          message: 'ルームが見つからないか、退出済みです',
        });
        return;
      }

      if (this.game.phase !== 'lobby') {
        this.hostRoom?.sendTo(playerId, {
          type: 'KICKED',
          message: 'このルームはすでに対戦中のため参加できません',
        });
        return;
      }

      const res = this.game.addPlayer({
        id: playerId,
        name: data.name || 'ゲスト',
        isHost: false,
        isCpu: false,
        connected: true,
      });

      if (!res.ok) {
        this.hostRoom?.sendTo(playerId, { type: 'KICKED', message: res.error });
        return;
      }

      this.showToast(`${this.game.getPlayer(playerId)?.name} が参加しました`);
      this._broadcastState();
      return;
    }

    if (data.type === 'PLAY') {
      const res = this.game.playCards(playerId, data.cardIds);
      if (!res.ok) {
        this.hostRoom?.sendTo(playerId, { type: 'ERROR', message: res.error });
        return;
      }
      this._broadcastState();
      this._scheduleCpuIfNeeded();
      return;
    }

    if (data.type === 'PASS') {
      const res = this.game.passTurn(playerId);
      if (!res.ok) {
        this.hostRoom?.sendTo(playerId, { type: 'ERROR', message: res.error });
        return;
      }
      this._broadcastState();
      this._scheduleCpuIfNeeded();
      return;
    }

    if (data.type === 'EXCHANGE') {
      const res = this.game.submitExchange(playerId, data.cardIds);
      if (!res.ok) {
        this.hostRoom?.sendTo(playerId, { type: 'ERROR', message: res.error });
        return;
      }
      this._broadcastState();
      this._scheduleCpuIfNeeded();
    }
  }

  _onGuestDisconnect(playerId) {
    if (!this.game) return;
    const p = this.game.getPlayer(playerId);
    if (!p || p.isCpu) return;

    if (this.game.phase === 'lobby') {
      this.game.removePlayer(playerId);
      this.showToast(`${p.name} が退出しました`);
    } else if (p.connected) {
      this.game.setPlayerConnected(playerId, false);
      this.showToast(`${p.name} の接続が不安定です（CPU交代できます）`, true);
    }
    this._broadcastState();
  }

  _onGuestReceive(data) {
    if (data.type === 'STATE' && data.view) {
      this._applyView(data.view);
    } else if (data.type === 'ERROR' && data.message) {
      this.showToast(data.message, true);
    } else if (data.type === 'KICKED') {
      this.showToast(data.message || 'ルームから退出されました', true);
      this.leaveRoom(false);
    }
  }

  // ==================== LOBBY ACTIONS ====================

  _addCpuInternal() {
    if (!this.game || this.game.players.length >= 5) return false;
    const usedNames = new Set(this.game.players.map((p) => p.name));
    const baseName = CPU_NAMES.find((n) => !usedNames.has(n)) || `CPU${this.game.players.length}`;
    const res = this.game.addPlayer({
      id: 'cpu_' + Math.random().toString(36).slice(2, 8),
      name: baseName,
      isHost: false,
      isCpu: true,
      connected: true,
    });
    return res.ok;
  }

  addCpuPlayer() {
    if (!this._isHostMode() || !this.game) return;
    if (this._addCpuInternal()) {
      sfx.tap();
      this._broadcastState();
    }
  }

  removeLobbyPlayer(playerId) {
    if (!this._isHostMode() || !this.game || this.game.phase !== 'lobby') return;
    const p = this.game.getPlayer(playerId);
    if (!p || p.isHost) return;
    if (!p.isCpu) {
      this.hostRoom?.kick(playerId);
    }
    this.game.removePlayer(playerId);
    sfx.tap();
    this._broadcastState();
  }

  toggleRule(ruleKey) {
    if (!this._isHostMode() || !this.game || this.game.phase !== 'lobby') return;
    this.game.setRules({ [ruleKey]: !this.game.rules[ruleKey] });
    sfx.tap();
    this._broadcastState();
  }

  setJokerCount(count) {
    if (!this._isHostMode() || !this.game || this.game.phase !== 'lobby') return;
    this.game.setRules({ jokerCount: count });
    sfx.tap();
    this._broadcastState();
  }

  applyRulePreset(presetKey) {
    if (!this._isHostMode() || !this.game || this.game.phase !== 'lobby') return;
    const preset = RULE_PRESETS[presetKey];
    if (!preset) return;
    this.game.setRules(preset.rules);
    sfx.tap();
    this.showToast(`「${preset.label}」ルールを適用しました`);
    this._broadcastState();
  }

  async copyRoomCode() {
    if (!this.roomCode) return;
    try {
      await navigator.clipboard.writeText(this.roomCode);
      this.showToast(`ルームコード ${this.roomCode} をコピーしました`);
    } catch {
      this.showToast(`ルームコード: ${this.roomCode}`);
    }
  }

  async shareInviteLink() {
    if (!this.roomCode) return;
    const url = `${window.location.origin}${window.location.pathname}?room=${this.roomCode}`;
    if (navigator.share) {
      try {
        await navigator.share({
          title: '大富豪オンライン',
          text: `大富豪で遊ぼう！ルームコード: ${this.roomCode}`,
          url,
        });
        return;
      } catch {
        // user cancelled share -> fallback to copy
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      this.showToast('招待リンクをコピーしました！LINE等で送れます');
    } catch {
      this.showToast(url);
    }
  }

  // ==================== GAME ACTIONS ====================

  startGame() {
    if (!this._isHostMode() || !this.game) return;
    const res = this.game.startRound();
    if (!res.ok) {
      this.showToast(res.error, true);
      return;
    }
    this.selectedIds = [];
    this._broadcastState();
    this._scheduleCpuIfNeeded();
  }

  startNextRound() {
    if (!this._isHostMode() || !this.game) return;
    const res = this.game.startRound();
    if (!res.ok) {
      this.showToast(res.error, true);
      return;
    }
    this.selectedIds = [];
    this._broadcastState();
    this._scheduleCpuIfNeeded();
  }

  returnToLobby() {
    if (!this._isHostMode() || !this.game) return;
    this._clearCpuTimer();
    this.game.phase = 'lobby';
    this.game.round = 0;
    for (const p of this.game.players) {
      p.rank = null;
      p.prevRank = null;
      p.score = 0;
      p.hand = [];
      p.finishedOrder = null;
      p.finishReason = null;
    }
    this.selectedIds = [];
    this._broadcastState();
  }

  takeoverWithCpu(playerId) {
    if (!this._isHostMode() || !this.game) return;
    if (this.game.convertPlayerToCpu(playerId)) {
      this._broadcastState();
      this._scheduleCpuIfNeeded();
    }
  }

  toggleCardSelection(cardId) {
    if (!cardId) return;
    const idx = this.selectedIds.indexOf(cardId);
    if (idx >= 0) {
      this.selectedIds.splice(idx, 1);
    } else {
      this.selectedIds.push(cardId);
    }
    sfx.tap();
    this.render();
  }

  submitPlayCards() {
    if (this.selectedIds.length === 0) return;
    const cardIds = [...this.selectedIds];

    if (this._isHostMode() && this.game) {
      const res = this.game.playCards(this.clientId, cardIds);
      if (!res.ok) {
        this.showToast(res.error, true);
        return;
      }
      this.selectedIds = [];
      this._broadcastState();
      this._scheduleCpuIfNeeded();
    } else if (this.mode === 'guest' && this.guestRoom) {
      const ok = this.guestRoom.send({ type: 'PLAY', cardIds });
      if (!ok) {
        this.showToast('通信を再接続中です。少し待ってからもう一度押してください', true);
        this.guestRoom.requestSync();
        return;
      }
      this.selectedIds = [];
      this.render();
    }
  }

  submitPassTurn() {
    if (this._isHostMode() && this.game) {
      const res = this.game.passTurn(this.clientId);
      if (!res.ok) {
        this.showToast(res.error, true);
        return;
      }
      this.selectedIds = [];
      this._broadcastState();
      this._scheduleCpuIfNeeded();
    } else if (this.mode === 'guest' && this.guestRoom) {
      const ok = this.guestRoom.send({ type: 'PASS' });
      if (!ok) {
        this.showToast('通信を再接続中です。少し待ってからもう一度押してください', true);
        this.guestRoom.requestSync();
        return;
      }
      this.selectedIds = [];
      this.render();
    }
  }

  submitExchangeCards() {
    const cardIds = [...this.selectedIds];
    if (this._isHostMode() && this.game) {
      const res = this.game.submitExchange(this.clientId, cardIds);
      if (!res.ok) {
        this.showToast(res.error, true);
        return;
      }
      this.selectedIds = [];
      this._broadcastState();
      this._scheduleCpuIfNeeded();
    } else if (this.mode === 'guest' && this.guestRoom) {
      const ok = this.guestRoom.send({ type: 'EXCHANGE', cardIds });
      if (!ok) {
        this.showToast('通信を再接続中です。少し待ってからもう一度押してください', true);
        this.guestRoom.requestSync();
        return;
      }
      this.selectedIds = [];
      this.render();
    }
  }

  // ==================== CPU SCHEDULING (HOST / SOLO) ====================

  _clearCpuTimer() {
    if (this.cpuTimer) {
      clearTimeout(this.cpuTimer);
      this.cpuTimer = null;
    }
  }

  _scheduleCpuIfNeeded() {
    this._clearCpuTimer();
    if (!this._isHostMode() || !this.game) return;

    if (this.game.phase === 'exchange' && this.game.exchange) {
      const cpuTaskEntry = Object.entries(this.game.exchange.pending).find(([pid]) => {
        const p = this.game.getPlayer(pid);
        return p && p.isCpu;
      });
      if (cpuTaskEntry) {
        const [cpuId, task] = cpuTaskEntry;
        this.cpuTimer = setTimeout(() => {
          if (!this.game || this.game.phase !== 'exchange') return;
          const cpu = this.game.getPlayer(cpuId);
          if (!cpu) return;
          const cardIds = chooseCpuExchangeCards(cpu.hand, task.count);
          this.game.submitExchange(cpuId, cardIds);
          this._broadcastState();
          this._scheduleCpuIfNeeded();
        }, 700);
      }
      return;
    }

    if (this.game.phase === 'playing') {
      const current = this.game.getCurrentPlayer();
      if (current && current.isCpu) {
        const delay = 650 + Math.floor(Math.random() * 400);
        this.cpuTimer = setTimeout(() => {
          if (!this.game || this.game.phase !== 'playing') return;
          const actor = this.game.getCurrentPlayer();
          if (!actor || !actor.isCpu) return;

          const moveIds = chooseCpuMove(actor.hand, this.game);
          if (moveIds) {
            this.game.playCards(actor.id, moveIds);
          } else {
            this.game.passTurn(actor.id);
          }
          this._broadcastState();
          this._scheduleCpuIfNeeded();
        }, delay);
      }
    }
  }

  // ==================== STATE SYNC & EVENTS ====================

  _isHostMode() {
    return this.mode === 'solo' || this.mode === 'host';
  }

  _broadcastState() {
    if (!this.game) return;
    if (this.mode === 'host' && this.hostRoom) {
      for (const p of this.game.players) {
        if (!p.isHost && !p.isCpu) {
          this.hostRoom.sendTo(p.id, {
            type: 'STATE',
            view: this.game.getViewForPlayer(p.id),
          });
        }
      }
    }
    this._syncLocalFromGame();
  }

  _syncLocalFromGame() {
    if (!this.game) return;
    this._applyView(this.game.getViewForPlayer(this.clientId));
  }

  _applyView(nextView) {
    this.view = nextView;

    const handIds = new Set((nextView.myHand || []).map((c) => c.id));
    this.selectedIds = this.selectedIds.filter((id) => handIds.has(id));

    const ev = nextView.lastEvent;
    if (ev && ev.seq > this.lastProcessedEventSeq) {
      this.lastProcessedEventSeq = ev.seq;
      this._triggerEventFeedback(ev);
    }

    this.render();
  }

  _triggerEventFeedback(ev) {
    const cutInTypes = new Set([
      'revolution',
      'eight_cut',
      'spade3',
      'eleven_back',
      'suit_lock',
      'foul_finish',
      'miyako_ochi',
      'finish',
    ]);

    switch (ev.type) {
      case 'play':
        sfx.play();
        break;
      case 'pass':
        sfx.pass();
        break;
      case 'table_clear':
        sfx.clear();
        break;
      case 'revolution':
        sfx.revolution();
        break;
      case 'eight_cut':
      case 'spade3':
      case 'eleven_back':
      case 'suit_lock':
        sfx.special();
        break;
      case 'foul_finish':
      case 'miyako_ochi':
        sfx.foul();
        break;
      case 'finish':
      case 'round_end':
        sfx.win();
        break;
    }

    if (cutInTypes.has(ev.type)) {
      if (this.cutInTimer) clearTimeout(this.cutInTimer);
      this.cutIn = ev;
      this.cutInTimer = setTimeout(() => {
        this.cutIn = null;
        this.render();
      }, 1350);
    }
  }

  // ==================== RENDER ====================

  render() {
    let html = '';
    const netStatus = this._getNetStatus();

    if (this.mode === 'home' || !this.view) {
      html = renderHome({
        playerName: this.playerName,
        roomCodeInput: this.roomCodeInput,
        isBusy: this.isBusy,
        busyMessage: this.busyMessage,
        inviteCode: this.inviteCode,
      });
    } else if (this.view.phase === 'lobby') {
      html = renderLobby({
        mode: this.mode,
        roomCode: this.roomCode,
        view: this.view,
        isHost: this._isHostMode(),
        netStatus,
      });
    } else {
      html = renderGame({
        mode: this.mode,
        roomCode: this.roomCode,
        view: this.view,
        isHost: this._isHostMode(),
        selectedIds: this.selectedIds,
        sortDesc: this.sortDesc,
        cutIn: this.cutIn,
        isMuted: sfx.isMuted(),
        netStatus,
      });
    }

    if (this.infoModal && this.view) {
      html += renderInfoModal({ view: this.view, tab: this.infoModal.tab });
    }

    const activeId = document.activeElement?.id;
    const selStart = document.activeElement?.selectionStart;
    this.rootEl.innerHTML = html;

    if (activeId && (activeId === 'input-player-name' || activeId === 'input-room-code')) {
      const restored = document.getElementById(activeId);
      if (restored) {
        restored.focus();
        if (typeof selStart === 'number') {
          try {
            restored.setSelectionRange(selStart, selStart);
          } catch {
            // ignore
          }
        }
      }
    }
  }
}

new DaifugoApp(document.getElementById('app'));
