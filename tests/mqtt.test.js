import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  encodeRemainingLength,
  decodeRemainingLength,
  buildConnectPacket,
  buildSubscribePacket,
  buildPublishPacket,
  parseMqttPackets,
} from '../src/net/mqttClient.js';
import { MessageDeduper } from '../src/net/mqttRoom.js';

describe('MQTT 3.1.1 wire codec', () => {
  it('encodes and decodes single-byte and multi-byte remaining lengths', () => {
    for (const val of [0, 1, 127, 128, 321, 16383, 16384, 65535]) {
      const encoded = new Uint8Array(encodeRemainingLength(val));
      const decoded = decodeRemainingLength(encoded, 0);
      assert.equal(decoded.value, val);
      assert.equal(decoded.bytesUsed, encoded.length);
    }
  });

  it('builds valid CONNECT and SUBSCRIBE packets', () => {
    const conn = buildConnectPacket('dfg_test123', 30);
    assert.equal(conn[0], 0x10);
    // Protocol name "MQTT" starts at byte 4
    assert.equal(String.fromCharCode(conn[4], conn[5], conn[6], conn[7]), 'MQTT');
    assert.equal(conn[8], 4); // MQTT 3.1.1

    const sub = buildSubscribePacket(7, 'shujiyoneda-daifugo-v2/3ZVB/h');
    assert.equal(sub[0], 0x82);
  });

  it('round-trips Japanese UTF-8 PUBLISH packets including large payloads and fragmented chunks', () => {
    const topic = 'shujiyoneda-daifugo-v2/3ZVB/c/p_abc';
    const payloadObj = {
      type: 'STATE',
      message: '革命！スペ3返し！大富豪オンライン',
      cards: Array.from({ length: 40 }, (_, i) => ({ id: `S${i}`, label: `♠${i}` })),
    };
    const payloadStr = JSON.stringify(payloadObj);
    const pkt1 = buildPublishPacket(topic, payloadStr);
    const pkt2 = buildPublishPacket(topic, JSON.stringify({ type: 'PONG' }));

    // Combine both packets and split at an arbitrary mid-packet boundary
    const combined = new Uint8Array(pkt1.length + pkt2.length);
    combined.set(pkt1, 0);
    combined.set(pkt2, pkt1.length);

    const cut = 55;
    const partA = combined.subarray(0, cut);
    const partB = combined.subarray(cut);

    const first = parseMqttPackets(partA);
    assert.equal(first.packets.length, 0);
    assert.equal(first.rest.length, cut);

    const merged = new Uint8Array(first.rest.length + partB.length);
    merged.set(first.rest, 0);
    merged.set(partB, first.rest.length);

    const second = parseMqttPackets(merged);
    assert.equal(second.packets.length, 2);
    assert.equal(second.rest.length, 0);
    assert.equal(second.packets[0].type, 'PUBLISH');
    assert.equal(second.packets[0].topic, topic);
    assert.deepEqual(JSON.parse(second.packets[0].payload), payloadObj);
    assert.deepEqual(JSON.parse(second.packets[1].payload), { type: 'PONG' });
  });

  it('deduplicates active-active multi-broker messages and evicts old IDs', () => {
    const deduper = new MessageDeduper(3);
    assert.equal(deduper.isDuplicate('m1'), false);
    assert.equal(deduper.isDuplicate('m1'), true);
    assert.equal(deduper.isDuplicate('m2'), false);
    assert.equal(deduper.isDuplicate('m3'), false);
    assert.equal(deduper.isDuplicate('m4'), false); // evicts m1
    assert.equal(deduper.isDuplicate('m1'), false);
  });
});
