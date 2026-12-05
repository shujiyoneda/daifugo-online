import { MiniMqttClient } from './mqttClient.js';

const CODE_CHARS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const TOPIC_NAMESPACE = 'shujiyoneda-daifugo-v2';

/**
 * Active-active redundant public WSS MQTT brokers.
 * Messages are published across all connected brokers and deduplicated by `_mid` on arrival,
 * eliminating NAT/TURN failures on 4G/5G and surviving single-broker hiccups seamlessly.
 */
const PUBLIC_BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://test.mosquitto.org:8081/mqtt',
];

export function generateRoomCode() {
  let code = '';
  for (let i = 0; i < 4; i++) {
    code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  }
  return code;
}

export function normalizeRoomCode(raw) {
  return String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 6);
}

function makeMsgId() {
  return Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
}

/**
 * Ring-buffer message deduplicator for active-active multi-broker delivery.
 */
export class MessageDeduper {
  constructor(maxSize = 400) {
    this.maxSize = maxSize;
    this.seen = new Set();
    this.order = [];
  }

  isDuplicate(mid) {
    if (!mid) return false;
    if (this.seen.has(mid)) return true;
    this.seen.add(mid);
    this.order.push(mid);
    if (this.order.length > this.maxSize) {
      const oldest = this.order.shift();
      this.seen.delete(oldest);
    }
    return false;
  }
}

/**
 * MultiBrokerBus manages parallel connections to all PUBLIC_BROKERS,
 * handles mobile sleep/wakeup recovery, and deduplicates incoming messages.
 */
class MultiBrokerBus {
  constructor({ subscribeTopic, onMessage, onStatusChange, onResume }) {
    this.subscribeTopic = subscribeTopic;
    this.onMessage = onMessage;
    this.onStatusChange = onStatusChange;
    this.onResume = onResume;

    this.deduper = new MessageDeduper(400);
    this.clients = [];
    this.destroyed = false;
    this._readyResolvers = [];

    this._handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        this.pokeAll();
      }
    };
    this._handleOnline = () => {
      this.pokeAll();
    };
  }

  start() {
    for (const url of PUBLIC_BROKERS) {
      const client = new MiniMqttClient(url, {
        onReady: () => {
          this._notifyStatus();
          if (this._readyResolvers.length > 0) {
            const list = this._readyResolvers.splice(0);
            list.forEach((fn) => fn());
          }
          // Re-sync after a reconnect when all brokers were previously down
          if (this.getConnectedCount() === 1) {
            this.onResume?.();
          }
        },
        onClose: () => {
          this._notifyStatus();
        },
        onMessage: (topic, payloadStr) => {
          let parsed;
          try {
            parsed = JSON.parse(payloadStr);
          } catch {
            return;
          }
          if (!parsed || typeof parsed !== 'object') return;
          if (this.deduper.isDuplicate(parsed._mid)) return;
          this.onMessage?.(topic, parsed);
        },
      });
      client.subscribe(this.subscribeTopic);
      client.connect();
      this.clients.push(client);
    }

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this._handleVisibility);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('online', this._handleOnline);
    }
  }

  getConnectedCount() {
    return this.clients.filter((c) => c.connected).length;
  }

  waitUntilReady(timeoutMs = 10000) {
    if (this.getConnectedCount() > 0) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this._readyResolvers = this._readyResolvers.filter((fn) => fn !== onReady);
        reject(new Error('通信サーバーに接続できませんでした。電波状況を確認してください'));
      }, timeoutMs);

      const onReady = () => {
        clearTimeout(timer);
        resolve();
      };
      this._readyResolvers.push(onReady);
    });
  }

  publish(topic, payloadObj) {
    const packet = JSON.stringify({ ...payloadObj, _mid: makeMsgId() });
    let sent = 0;
    for (const client of this.clients) {
      if (client.connected && client.publish(topic, packet)) {
        sent += 1;
      }
    }
    return sent > 0;
  }

  pokeAll() {
    if (this.destroyed) return;
    for (const client of this.clients) {
      client.poke();
    }
    if (this.getConnectedCount() > 0) {
      this.onResume?.();
    }
  }

  _notifyStatus() {
    this.onStatusChange?.(this.getConnectedCount());
  }

  destroy() {
    this.destroyed = true;
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this._handleVisibility);
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', this._handleOnline);
    }
    for (const client of this.clients) {
      client.destroy();
    }
    this.clients = [];
    this._readyResolvers = [];
  }
}

function hostTopic(roomCode) {
  return `${TOPIC_NAMESPACE}/${roomCode}/h`;
}

function clientTopic(roomCode, clientId) {
  return `${TOPIC_NAMESPACE}/${roomCode}/c/${clientId}`;
}

/**
 * HostRoom receives guest actions on `.../h` and publishes per-player sanitized
 * views directly to `.../c/<playerId>`.
 */
export class HostRoom {
  constructor(callbacks) {
    this.callbacks = callbacks; // { onGuestMessage, onGuestDisconnect, onStatusChange, onResume }
    this.roomCode = null;
    this.sessionId = 's_' + Math.random().toString(36).slice(2, 10);
    this.bus = null;
    this.guestLastSeen = new Map(); // playerId -> timestamp
    this.presenceTimer = null;
    this.destroyed = false;
  }

  async open(preferredCode = null) {
    const code = preferredCode ? normalizeRoomCode(preferredCode) : generateRoomCode();
    this.roomCode = code;

    this.bus = new MultiBrokerBus({
      subscribeTopic: hostTopic(code),
      onMessage: (_topic, data) => this._handleIncoming(data),
      onStatusChange: (count) => this.callbacks.onStatusChange?.(count),
      onResume: () => this.callbacks.onResume?.(),
    });
    this.bus.start();

    await this.bus.waitUntilReady(10000);

    // Gentle presence check: only mark disconnected after 45s of total silence
    // so switching briefly to LINE/Messages never causes false disconnects.
    this.presenceTimer = setInterval(() => {
      const now = Date.now();
      for (const [playerId, lastSeen] of this.guestLastSeen.entries()) {
        if (now - lastSeen > 45000) {
          this.guestLastSeen.delete(playerId);
          this.callbacks.onGuestDisconnect?.(playerId);
        }
      }
    }, 5000);

    return code;
  }

  _handleIncoming(data) {
    const playerId = data.clientId;
    if (!playerId || typeof playerId !== 'string') return;

    if (data.type === 'LEAVE') {
      this.guestLastSeen.delete(playerId);
      this.callbacks.onGuestDisconnect?.(playerId);
      return;
    }

    this.guestLastSeen.set(playerId, Date.now());

    if (data.type === 'PING') {
      this.sendTo(playerId, { type: 'PONG' });
      return;
    }

    this.callbacks.onGuestMessage?.(playerId, data);
  }

  sendTo(playerId, payload) {
    if (!this.bus || !this.roomCode || this.destroyed) return false;
    return this.bus.publish(clientTopic(this.roomCode, playerId), {
      ...payload,
      _sid: this.sessionId,
    });
  }

  kick(playerId, message = 'ホストによりルームから退出されました') {
    this.guestLastSeen.delete(playerId);
    this.sendTo(playerId, { type: 'KICKED', message });
  }

  poke() {
    this.bus?.pokeAll();
  }

  destroy() {
    this.destroyed = true;
    if (this.presenceTimer) {
      clearInterval(this.presenceTimer);
      this.presenceTimer = null;
    }
    this.guestLastSeen.clear();
    if (this.bus) {
      this.bus.destroy();
      this.bus = null;
    }
  }
}

/**
 * GuestRoom subscribes to `.../c/<clientId>` and publishes intents to `.../h`.
 * Resilient against mobile 4G NAT, app switching, and host temporarily sharing invite links.
 */
export class GuestRoom {
  constructor(callbacks) {
    this.callbacks = callbacks; // { onMessage, onStatusChange, onHostStale }
    this.roomCode = null;
    this.clientId = null;
    this.name = '';
    this.hostSessionId = null;
    this.bus = null;
    this.pingTimer = null;
    this.joinRetryTimer = null;
    this.lastHostReplyAt = 0;
    this.joined = false;
    this.destroyed = false;
  }

  async connect(rawCode, { clientId, name }, { onProgress } = {}) {
    const code = normalizeRoomCode(rawCode);
    if (code.length < 4) {
      throw new Error('4文字のルームコードを入力してください');
    }
    this.roomCode = code;
    this.clientId = clientId;
    this.name = name;
    this.joined = false;
    this.hostSessionId = null;

    let resolveJoin;
    let rejectJoin;
    const joinPromise = new Promise((resolve, reject) => {
      resolveJoin = resolve;
      rejectJoin = reject;
    });

    this._pendingJoin = { resolve: resolveJoin, reject: rejectJoin };

    this.bus = new MultiBrokerBus({
      subscribeTopic: clientTopic(code, clientId),
      onMessage: (_topic, data) => this._handleIncoming(data),
      onStatusChange: (count) => {
        this.callbacks.onStatusChange?.(count);
        if (count > 0 && !this.joined && this._pendingJoin && !this.destroyed) {
          this.send({ type: 'JOIN', name: this.name });
        }
      },
      onResume: () => {
        if (this.joined) {
          this.send({ type: 'SYNC', name: this.name });
        } else if (this._pendingJoin && !this.destroyed) {
          this.send({ type: 'JOIN', name: this.name });
        }
      },
    });
    this.bus.start();

    onProgress?.('通信サーバーへ接続中…');
    try {
      await this.bus.waitUntilReady(10000);
    } catch (err) {
      this.destroy();
      throw err;
    }

    if (this.destroyed) {
      throw new Error('キャンセルされました');
    }

    onProgress?.(`ルーム ${code} のホストへ接続中…`);

    // Send JOIN immediately and retry every 1.5s while waiting (handles host briefly in LINE!)
    const sendJoin = () => {
      if (this.destroyed || this.joined) return;
      this.send({ type: 'JOIN', name: this.name });
    };
    sendJoin();

    let elapsed = 0;
    this.joinRetryTimer = setInterval(() => {
      if (this.destroyed || this.joined) {
        clearInterval(this.joinRetryTimer);
        this.joinRetryTimer = null;
        return;
      }
      elapsed += 1500;
      if (elapsed >= 25000) {
        const rej = this._pendingJoin?.reject;
        this._pendingJoin = null;
        this.destroy();
        rej?.(new Error('ホストが見つかりません。コードを確認するかホストに画面を開いてもらってください'));
        return;
      }
      if (elapsed === 3000) {
        onProgress?.('ホストの応答を待っています…（ホストがリンク共有中ならそのまま待機）');
      }
      sendJoin();
    }, 1500);

    await joinPromise;
    return code;
  }

  _handleIncoming(data) {
    if (this.destroyed) return;
    this.lastHostReplyAt = Date.now();

    if (data.type === 'KICKED') {
      if (this._pendingJoin) {
        const rej = this._pendingJoin.reject;
        this._pendingJoin = null;
        this.destroy();
        rej(new Error(data.message || 'このルームには参加できません'));
        return;
      }
      this.callbacks.onMessage?.(data);
      return;
    }

    if (data.type === 'STATE' && data.view) {
      if (!this.joined) {
        this.joined = true;
        this.hostSessionId = data._sid || null;
        if (this.joinRetryTimer) {
          clearInterval(this.joinRetryTimer);
          this.joinRetryTimer = null;
        }
        this._startHeartbeat();
        const res = this._pendingJoin?.resolve;
        this._pendingJoin = null;
        res?.(this.roomCode);
      } else if (data._sid && this.hostSessionId && data._sid !== this.hostSessionId) {
        // Ignore stale traffic from an unrelated host session
        return;
      }
      this.callbacks.onHostStale?.(false);
      this.callbacks.onMessage?.(data);
      return;
    }

    if (data.type === 'PONG') {
      this.callbacks.onHostStale?.(false);
      return;
    }

    if (data.type === 'ERROR') {
      this.callbacks.onMessage?.(data);
    }
  }

  send(payload) {
    if (!this.bus || !this.roomCode || this.destroyed) return false;
    return this.bus.publish(hostTopic(this.roomCode), {
      ...payload,
      clientId: this.clientId,
    });
  }

  requestSync() {
    this.bus?.pokeAll();
    if (this.joined) {
      this.send({ type: 'SYNC', name: this.name });
    }
  }

  _startHeartbeat() {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = setInterval(() => {
      if (this.destroyed) return;
      this.send({ type: 'PING' });
      if (this.lastHostReplyAt > 0 && Date.now() - this.lastHostReplyAt > 35000) {
        this.callbacks.onHostStale?.(true);
      }
    }, 10000);
  }

  destroy(notifyLeave = false) {
    if (notifyLeave && this.joined && this.bus && this.roomCode) {
      this.bus.publish(hostTopic(this.roomCode), {
        type: 'LEAVE',
        clientId: this.clientId,
      });
    }
    this.destroyed = true;
    if (this.joinRetryTimer) {
      clearInterval(this.joinRetryTimer);
      this.joinRetryTimer = null;
    }
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this._pendingJoin) {
      const rej = this._pendingJoin.reject;
      this._pendingJoin = null;
      rej(new Error('接続をキャンセルしました'));
    }
    if (this.bus) {
      this.bus.destroy();
      this.bus = null;
    }
  }
}
