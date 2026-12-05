const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * Encode MQTT 3.1.1 Remaining Length variable byte integer.
 */
export function encodeRemainingLength(length) {
  const bytes = [];
  let x = length;
  do {
    let encoded = x % 128;
    x = Math.floor(x / 128);
    if (x > 0) encoded |= 0x80;
    bytes.push(encoded);
  } while (x > 0);
  return bytes;
}

/**
 * Decode MQTT 3.1.1 Remaining Length starting at `offset`.
 * Returns { value, bytesUsed } or null if buffer doesn't have enough bytes yet.
 */
export function decodeRemainingLength(buf, offset) {
  let multiplier = 1;
  let value = 0;
  let bytesUsed = 0;

  while (true) {
    if (offset + bytesUsed >= buf.length) return null;
    const encoded = buf[offset + bytesUsed];
    bytesUsed += 1;
    value += (encoded & 0x7f) * multiplier;
    if ((encoded & 0x80) === 0) {
      return { value, bytesUsed };
    }
    if (bytesUsed >= 4) {
      throw new Error('Malformed MQTT remaining length');
    }
    multiplier *= 128;
  }
}

function encodeMqttString(str) {
  const utf8 = encoder.encode(str);
  const out = new Uint8Array(2 + utf8.length);
  out[0] = (utf8.length >> 8) & 0xff;
  out[1] = utf8.length & 0xff;
  out.set(utf8, 2);
  return out;
}

function concatBytes(parts) {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

export function buildConnectPacket(clientId, keepAliveSec = 30) {
  const varHeader = new Uint8Array([
    0x00, 0x04, 0x4d, 0x51, 0x54, 0x54, // "MQTT"
    0x04, // Protocol Level 4 (3.1.1)
    0x02, // Clean Session
    (keepAliveSec >> 8) & 0xff,
    keepAliveSec & 0xff,
  ]);
  const payload = encodeMqttString(clientId);
  const body = concatBytes([varHeader, payload]);
  const header = new Uint8Array([0x10, ...encodeRemainingLength(body.length)]);
  return concatBytes([header, body]);
}

export function buildSubscribePacket(packetId, topic) {
  const varHeader = new Uint8Array([(packetId >> 8) & 0xff, packetId & 0xff]);
  const topicBytes = encodeMqttString(topic);
  const qosByte = new Uint8Array([0x00]); // QoS 0
  const body = concatBytes([varHeader, topicBytes, qosByte]);
  const header = new Uint8Array([0x82, ...encodeRemainingLength(body.length)]);
  return concatBytes([header, body]);
}

export function buildPublishPacket(topic, payloadStr) {
  const topicBytes = encodeMqttString(topic);
  const payloadBytes = encoder.encode(payloadStr);
  const body = concatBytes([topicBytes, payloadBytes]);
  const header = new Uint8Array([0x30, ...encodeRemainingLength(body.length)]);
  return concatBytes([header, body]);
}

export function buildPubackPacket(packetId) {
  return new Uint8Array([0x40, 0x02, (packetId >> 8) & 0xff, packetId & 0xff]);
}

export function buildPingreqPacket() {
  return new Uint8Array([0xc0, 0x00]);
}

export function buildDisconnectPacket() {
  return new Uint8Array([0xe0, 0x00]);
}

/**
 * Parse complete MQTT packets out of a streaming Uint8Array buffer.
 * Returns { packets, rest }.
 */
export function parseMqttPackets(buffer) {
  const packets = [];
  let offset = 0;

  while (offset + 2 <= buffer.length) {
    const firstByte = buffer[offset];
    const rem = decodeRemainingLength(buffer, offset + 1);
    if (!rem) break;

    const totalLen = 1 + rem.bytesUsed + rem.value;
    if (offset + totalLen > buffer.length) break;

    const bodyStart = offset + 1 + rem.bytesUsed;
    const bodyEnd = offset + totalLen;
    const type = firstByte >> 4;

    if (type === 2) {
      // CONNACK
      packets.push({
        type: 'CONNACK',
        returnCode: bodyEnd - bodyStart >= 2 ? buffer[bodyStart + 1] : 0xff,
      });
    } else if (type === 3) {
      // PUBLISH
      const qos = (firstByte >> 1) & 0x03;
      const topicLen = (buffer[bodyStart] << 8) | buffer[bodyStart + 1];
      const topicStart = bodyStart + 2;
      const topicEnd = topicStart + topicLen;
      const topic = decoder.decode(buffer.subarray(topicStart, topicEnd));
      let payloadStart = topicEnd;
      let packetId = null;
      if (qos > 0) {
        packetId = (buffer[payloadStart] << 8) | buffer[payloadStart + 1];
        payloadStart += 2;
      }
      const payload = decoder.decode(buffer.subarray(payloadStart, bodyEnd));
      packets.push({ type: 'PUBLISH', qos, packetId, topic, payload });
    } else if (type === 9) {
      // SUBACK
      const packetId =
        bodyEnd - bodyStart >= 2 ? (buffer[bodyStart] << 8) | buffer[bodyStart + 1] : 0;
      packets.push({ type: 'SUBACK', packetId });
    } else if (type === 13) {
      // PINGRESP
      packets.push({ type: 'PINGRESP' });
    }

    offset += totalLen;
  }

  return {
    packets,
    rest: offset === 0 ? buffer : buffer.slice(offset),
  };
}

/**
 * Lightweight, zero-dependency MQTT 3.1.1 client over browser WebSocket (WSS).
 * Designed for mobile resilience: auto-reconnect, keepalive ping watchdog,
 * and instant reconnect on network/visibility recovery.
 */
export class MiniMqttClient {
  constructor(url, { onReady, onClose, onMessage } = {}) {
    this.url = url;
    this.onReady = onReady;
    this.onClose = onClose;
    this.onMessage = onMessage;

    this.ws = null;
    this.connected = false; // true after CONNACK + all initial subscriptions SUBACKed
    this.connAcked = false;
    this.destroyed = false;
    this.subscriptions = new Set();
    this.pendingSubAcks = new Set();
    this.packetId = 1;
    this.recvBuf = new Uint8Array(0);

    this.pingTimer = null;
    this.pongTimeout = null;
    this.reconnectTimer = null;
    this.connectWatchdog = null;
    this.backoffMs = 1000;
  }

  subscribe(topic) {
    this.subscriptions.add(topic);
    if (this.connAcked && this.ws?.readyState === WebSocket.OPEN) {
      this._sendSubscribe(topic);
    }
  }

  connect() {
    if (this.destroyed) return;
    if (
      this.ws &&
      (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    this._clearTimers();
    this.connAcked = false;
    this.connected = false;
    this.recvBuf = new Uint8Array(0);
    this.pendingSubAcks.clear();

    let ws;
    try {
      ws = new WebSocket(this.url, 'mqtt');
      ws.binaryType = 'arraybuffer';
    } catch {
      this._scheduleReconnect();
      return;
    }
    this.ws = ws;

    // Abort hung TLS/WS handshakes after 6s so we retry cleanly
    this.connectWatchdog = setTimeout(() => {
      if (!this.connAcked && this.ws === ws) {
        try {
          ws.close();
        } catch {
          // ignore
        }
      }
    }, 6000);

    ws.onopen = () => {
      if (this.destroyed || this.ws !== ws) return;
      const clientId = 'dfg_' + Math.random().toString(36).slice(2, 14);
      this._sendRaw(buildConnectPacket(clientId, 30));
    };

    ws.onmessage = (event) => {
      if (this.destroyed || this.ws !== ws) return;
      if (!(event.data instanceof ArrayBuffer)) return;

      const chunk = new Uint8Array(event.data);
      this.recvBuf = concatBytes([this.recvBuf, chunk]);

      let parsed;
      try {
        parsed = parseMqttPackets(this.recvBuf);
      } catch {
        try {
          ws.close();
        } catch {
          // ignore
        }
        return;
      }
      this.recvBuf = parsed.rest;

      for (const pkt of parsed.packets) {
        this._handlePacket(pkt);
      }
    };

    ws.onerror = () => {
      // onclose will follow and trigger reconnect
    };

    ws.onclose = () => {
      if (this.ws !== ws) return;
      const wasConnected = this.connected;
      this.ws = null;
      this.connAcked = false;
      this.connected = false;
      this._clearTimers();
      if (wasConnected) {
        this.onClose?.();
      }
      if (!this.destroyed) {
        this._scheduleReconnect();
      }
    };
  }

  /**
   * Called on mobile app resume / network online event.
   */
  poke() {
    if (this.destroyed) return;
    if (!this.ws || this.ws.readyState === WebSocket.CLOSED || this.ws.readyState === WebSocket.CLOSING) {
      this.backoffMs = 1000;
      this.connect();
      return;
    }
    if (this.connAcked && this.ws.readyState === WebSocket.OPEN) {
      this._sendPing();
    }
  }

  publish(topic, payloadStr) {
    if (!this.connAcked || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    return this._sendRaw(buildPublishPacket(topic, payloadStr));
  }

  destroy() {
    this.destroyed = true;
    this._clearTimers();
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      if (ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(buildDisconnectPacket());
        } catch {
          // ignore
        }
      }
      try {
        ws.close();
      } catch {
        // ignore
      }
    }
    this.connAcked = false;
    this.connected = false;
  }

  _handlePacket(pkt) {
    // Any incoming packet proves the socket is alive
    if (this.pongTimeout) {
      clearTimeout(this.pongTimeout);
      this.pongTimeout = null;
    }

    if (pkt.type === 'CONNACK') {
      if (this.connectWatchdog) {
        clearTimeout(this.connectWatchdog);
        this.connectWatchdog = null;
      }
      if (pkt.returnCode !== 0) {
        try {
          this.ws?.close();
        } catch {
          // ignore
        }
        return;
      }
      this.connAcked = true;
      this.backoffMs = 1000;
      this._startPingLoop();

      if (this.subscriptions.size === 0) {
        this.connected = true;
        this.onReady?.();
      } else {
        for (const topic of this.subscriptions) {
          this._sendSubscribe(topic);
        }
      }
      return;
    }

    if (pkt.type === 'SUBACK') {
      this.pendingSubAcks.delete(pkt.packetId);
      if (!this.connected && this.pendingSubAcks.size === 0) {
        this.connected = true;
        this.onReady?.();
      }
      return;
    }

    if (pkt.type === 'PUBLISH') {
      if (pkt.qos === 1 && pkt.packetId != null) {
        this._sendRaw(buildPubackPacket(pkt.packetId));
      }
      this.onMessage?.(pkt.topic, pkt.payload);
    }
  }

  _sendSubscribe(topic) {
    const pid = this.packetId;
    this.packetId = (this.packetId % 65535) + 1;
    this.pendingSubAcks.add(pid);
    this._sendRaw(buildSubscribePacket(pid, topic));
  }

  _sendRaw(bytes) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    try {
      this.ws.send(bytes);
      return true;
    } catch {
      return false;
    }
  }

  _startPingLoop() {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = setInterval(() => this._sendPing(), 18000);
  }

  _sendPing() {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this._sendRaw(buildPingreqPacket());
    if (this.pongTimeout) clearTimeout(this.pongTimeout);
    this.pongTimeout = setTimeout(() => {
      // Socket silently died (common on mobile 4G) -> force close to reconnect
      try {
        this.ws?.close();
      } catch {
        // ignore
      }
    }, 8000);
  }

  _scheduleReconnect() {
    if (this.destroyed || this.reconnectTimer) return;
    const delay = this.backoffMs;
    this.backoffMs = Math.min(this.backoffMs * 1.7, 8000);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  _clearTimers() {
    if (this.connectWatchdog) {
      clearTimeout(this.connectWatchdog);
      this.connectWatchdog = null;
    }
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.pongTimeout) {
      clearTimeout(this.pongTimeout);
      this.pongTimeout = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }
}
