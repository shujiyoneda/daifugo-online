import Peer from 'peerjs';

const CODE_CHARS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const PEER_PREFIX = 'dfg-v1-';

const PEER_CONFIG = {
  debug: 0,
  config: {
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun.cloudflare.com:3478' },
    ],
  },
};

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

/**
 * HostRoom manages a PeerJS peer bound to `dfg-v1-<roomCode>` and accepts
 * DataConnections from guest browsers.
 */
export class HostRoom {
  constructor(callbacks) {
    this.callbacks = callbacks; // { onReady, onGuestMessage, onGuestDisconnect, onError }
    this.peer = null;
    this.roomCode = null;
    this.connections = new Map(); // playerId -> DataConnection
    this.connToPlayer = new Map(); // DataConnection -> playerId
    this.destroyed = false;
  }

  async open(preferredCode = null, retries = 3) {
    const code = preferredCode ? normalizeRoomCode(preferredCode) : generateRoomCode();
    return new Promise((resolve, reject) => {
      const peerId = `${PEER_PREFIX}${code}`;
      const peer = new Peer(peerId, PEER_CONFIG);
      let settled = false;

      const timeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          peer.destroy();
          reject(new Error('シグナリングサーバーへの接続がタイムアウトしました'));
        }
      }, 12000);

      peer.on('open', () => {
        if (settled || this.destroyed) return;
        settled = true;
        clearTimeout(timeout);
        this.peer = peer;
        this.roomCode = code;
        this._attachHostListeners(peer);
        this.callbacks.onReady?.(code);
        resolve(code);
      });

      peer.on('error', (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          peer.destroy();
          if (err?.type === 'unavailable-id' && !preferredCode && retries > 0) {
            this.open(null, retries - 1).then(resolve, reject);
          } else {
            reject(new Error(translatePeerError(err)));
          }
        } else {
          this.callbacks.onError?.(translatePeerError(err));
        }
      });
    });
  }

  _attachHostListeners(peer) {
    peer.on('connection', (conn) => {
      conn.on('data', (data) => {
        if (!data || typeof data !== 'object') return;
        if (data.type === 'PING') {
          this._safeSend(conn, { type: 'PONG' });
          return;
        }
        if (data.type === 'JOIN' && data.clientId) {
          const prevConn = this.connections.get(data.clientId);
          if (prevConn && prevConn !== conn) {
            this.connToPlayer.delete(prevConn);
            try {
              prevConn.close();
            } catch {
              // ignore
            }
          }
          this.connections.set(data.clientId, conn);
          this.connToPlayer.set(conn, data.clientId);
        }
        const playerId = this.connToPlayer.get(conn) || data.clientId;
        this.callbacks.onGuestMessage?.(playerId, data, conn);
      });

      const handleDrop = () => {
        const playerId = this.connToPlayer.get(conn);
        if (playerId && this.connections.get(playerId) === conn) {
          this.connections.delete(playerId);
          this.connToPlayer.delete(conn);
          this.callbacks.onGuestDisconnect?.(playerId);
        }
      };

      conn.on('close', handleDrop);
      conn.on('error', handleDrop);
    });

    peer.on('disconnected', () => {
      if (!this.destroyed && this.peer && !this.peer.destroyed) {
        try {
          this.peer.reconnect();
        } catch {
          // ignore
        }
      }
    });
  }

  sendTo(playerId, payload) {
    const conn = this.connections.get(playerId);
    if (conn) this._safeSend(conn, payload);
  }

  sendToConn(conn, payload) {
    this._safeSend(conn, payload);
  }

  kick(playerId, message = 'ホストによりルームから退出されました') {
    const conn = this.connections.get(playerId);
    if (conn) {
      this._safeSend(conn, { type: 'KICKED', message });
      setTimeout(() => {
        try {
          conn.close();
        } catch {
          // ignore
        }
      }, 150);
      this.connections.delete(playerId);
      this.connToPlayer.delete(conn);
    }
  }

  _safeSend(conn, payload) {
    if (conn && conn.open) {
      try {
        conn.send(payload);
      } catch {
        // ignore send errors on closing channel
      }
    }
  }

  destroy() {
    this.destroyed = true;
    for (const conn of this.connections.values()) {
      try {
        conn.close();
      } catch {
        // ignore
      }
    }
    this.connections.clear();
    this.connToPlayer.clear();
    if (this.peer) {
      try {
        this.peer.destroy();
      } catch {
        // ignore
      }
      this.peer = null;
    }
  }
}

/**
 * GuestRoom connects to `dfg-v1-<roomCode>` and exchanges messages with the Host.
 */
export class GuestRoom {
  constructor(callbacks) {
    this.callbacks = callbacks; // { onMessage, onDisconnect, onError }
    this.peer = null;
    this.conn = null;
    this.roomCode = null;
    this.pingTimer = null;
    this.destroyed = false;
  }

  async connect(rawCode, { clientId, name }) {
    const code = normalizeRoomCode(rawCode);
    if (code.length < 4) {
      throw new Error('4文字のルームコードを入力してください');
    }
    this.roomCode = code;

    return new Promise((resolve, reject) => {
      const peer = new Peer(undefined, PEER_CONFIG);
      let settled = false;

      const timeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          this.destroy();
          reject(new Error('ルームが見つからないか、接続がタイムアウトしました'));
        }
      }, 12000);

      peer.on('open', () => {
        if (this.destroyed) return;
        this.peer = peer;
        const conn = peer.connect(`${PEER_PREFIX}${code}`, {
          reliable: true,
          serialization: 'json',
        });
        this.conn = conn;

        conn.on('open', () => {
          if (settled || this.destroyed) return;
          settled = true;
          clearTimeout(timeout);
          this._startHeartbeat();
          this.send({ type: 'JOIN', clientId, name });
          resolve(code);
        });

        conn.on('data', (data) => {
          if (!data || typeof data !== 'object') return;
          if (data.type === 'PONG') return;
          this.callbacks.onMessage?.(data);
        });

        conn.on('close', () => {
          this._stopHeartbeat();
          if (!settled) {
            settled = true;
            clearTimeout(timeout);
            reject(new Error('ホストとの接続が切断されました'));
          } else if (!this.destroyed) {
            this.callbacks.onDisconnect?.('ホストとの接続が切れました');
          }
        });

        conn.on('error', (err) => {
          if (!settled) {
            settled = true;
            clearTimeout(timeout);
            this.destroy();
            reject(new Error(translatePeerError(err)));
          } else if (!this.destroyed) {
            this.callbacks.onError?.(translatePeerError(err));
          }
        });
      });

      peer.on('error', (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          this.destroy();
          reject(new Error(translatePeerError(err)));
        } else if (!this.destroyed) {
          this.callbacks.onError?.(translatePeerError(err));
        }
      });
    });
  }

  send(payload) {
    if (this.conn && this.conn.open) {
      try {
        this.conn.send(payload);
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  _startHeartbeat() {
    this._stopHeartbeat();
    this.pingTimer = setInterval(() => {
      this.send({ type: 'PING' });
    }, 10000);
  }

  _stopHeartbeat() {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  destroy() {
    this.destroyed = true;
    this._stopHeartbeat();
    if (this.conn) {
      try {
        this.conn.close();
      } catch {
        // ignore
      }
      this.conn = null;
    }
    if (this.peer) {
      try {
        this.peer.destroy();
      } catch {
        // ignore
      }
      this.peer = null;
    }
  }
}

function translatePeerError(err) {
  const type = err?.type || '';
  if (type === 'peer-unavailable') {
    return 'ルームが見つかりませんでした。コードを確認してください';
  }
  if (type === 'unavailable-id') {
    return 'このルームコードは既に使われています';
  }
  if (type === 'network' || type === 'server-error' || type === 'socket-error') {
    return '通信エラーが発生しました。ネットワークを確認してください';
  }
  return err?.message || '通信エラーが発生しました';
}
