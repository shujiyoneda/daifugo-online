import { RULE_ITEMS, RULE_PRESETS } from '../engine/constants.js';
import { escapeHtml } from './cardView.js';

export function renderLobby({ mode, roomCode, view, isHost, netStatus = 'local' }) {
  const players = view.players || [];
  const rules = view.rules;
  const canStart = isHost && players.length >= 2;
  const canAddCpu = isHost && players.length < 5;

  const netBadge =
    mode === 'solo'
      ? '<span class="round-pill">CPU対戦ロビー</span>'
      : netStatus === 'online'
        ? `<button type="button" class="round-pill" data-action="resync-net" title="タップで再同期">● オンライン</button>`
        : `<button type="button" class="round-pill" style="border-color:rgba(240,177,75,0.7);color:var(--amber-warn);" data-action="resync-net">⟳ 再接続中…</button>`;

  const rulesHtml = RULE_ITEMS.map((item) => {
    const isOn = Boolean(rules[item.key]);
    return `
      <div class="rule-item">
        <div class="rule-item-text">
          <div class="rule-item-name">${item.name}</div>
          <div class="rule-item-desc">${item.desc}</div>
        </div>
        <button
          id="toggle-rule-${item.key}"
          type="button"
          class="toggle-switch ${isOn ? 'on' : ''}"
          role="switch"
          aria-checked="${isOn}"
          aria-label="${item.name}"
          data-action="toggle-rule"
          data-rule="${item.key}"
          ${!isHost ? 'disabled' : ''}
        ></button>
      </div>
    `;
  }).join('');

  const jokerHtml = [0, 1, 2]
    .map(
      (n) => `
      <button
        id="btn-joker-${n}"
        type="button"
        class="seg-btn ${Number(rules.jokerCount) === n ? 'active' : ''}"
        data-action="set-joker"
        data-count="${n}"
        ${!isHost ? 'disabled' : ''}
      >${n}枚</button>
    `
    )
    .join('');

  const presetsHtml = isHost
    ? `
      <div class="preset-row">
        ${Object.entries(RULE_PRESETS)
          .map(
            ([key, preset]) => `
            <button
              type="button"
              class="preset-btn"
              data-action="apply-preset"
              data-preset="${key}"
            >${preset.label}</button>
          `
          )
          .join('')}
      </div>
    `
    : '';

  const playersHtml = players
    .map((p) => {
      const dotClass = p.isCpu ? 'cpu' : p.connected ? '' : 'offline';
      const isMe = p.id === view.myId;
      const canRemove = isHost && !p.isHost;
      return `
        <div class="player-row">
          <div class="player-row-left">
            <span class="status-dot ${dotClass}" aria-hidden="true"></span>
            <span class="player-name">${escapeHtml(p.name)}${isMe ? '（あなた）' : ''}</span>
            ${p.isHost ? '<span class="tag-chip">ホスト</span>' : ''}
            ${p.isCpu ? '<span class="tag-chip cpu">CPU</span>' : ''}
            ${!p.isCpu && !p.connected ? '<span class="tag-chip" style="color:#ff9c9c;background:rgba(214,69,69,0.2);">切断</span>' : ''}
          </div>
          ${
            canRemove
              ? `<button type="button" class="btn btn-ghost btn-sm" data-action="remove-player" data-player-id="${escapeHtml(p.id)}">削除</button>`
              : ''
          }
        </div>
      `;
    })
    .join('');

  return `
    <main class="page-shell">
      <div class="row-gap" style="justify-content:space-between;">
        <button id="btn-leave-lobby" type="button" class="btn btn-secondary btn-sm" data-action="leave-room">
          ← 退出
        </button>
        ${netBadge}
      </div>

      ${
        mode !== 'solo'
          ? `
        <section class="panel">
          <div class="room-code-card">
            <span class="room-code-label">ルームコード（仲間に共有）</span>
            <div id="lobby-room-code" class="room-code-value">${escapeHtml(roomCode)}</div>
            <div class="room-share-actions">
              <button id="btn-copy-code" type="button" class="btn btn-secondary btn-sm" data-action="copy-code">
                コードコピー
              </button>
              <button id="btn-copy-link" type="button" class="btn btn-primary btn-sm" data-action="share-link">
                招待リンク共有
              </button>
            </div>
          </div>
        </section>
      `
          : ''
      }

      <section class="panel">
        <div class="panel-header">
          <h2 class="panel-title">参加プレイヤー（${players.length} / 5人）</h2>
          ${
            canAddCpu
              ? `<button id="btn-add-cpu" type="button" class="btn btn-secondary btn-sm" data-action="add-cpu">＋ CPU追加</button>`
              : ''
          }
        </div>
        <div class="player-list">
          ${playersHtml}
        </div>
        ${
          players.length < 2
            ? `<p class="muted-note" style="margin-top:10px;">あと1人参加するか「CPU追加」するとゲームを開始できます。</p>`
            : ''
        }
      </section>

      <section class="panel">
        <div class="panel-header">
          <h2 class="panel-title">ローカルルール設定</h2>
          ${!isHost ? '<span class="muted-note">ホストが変更できます</span>' : ''}
        </div>
        ${presetsHtml}
        <div class="rule-list">
          <div class="rule-item">
            <div class="rule-item-text">
              <div class="rule-item-name">ジョーカー枚数</div>
              <div class="rule-item-desc">最強のワイルドカードとして使える枚数</div>
            </div>
            <div class="segmented" role="group" aria-label="ジョーカー枚数">
              ${jokerHtml}
            </div>
          </div>
          ${rulesHtml}
        </div>
      </section>

      ${
        isHost
          ? `
        <button
          id="btn-start-game"
          type="button"
          class="btn btn-primary btn-full"
          data-action="start-game"
          ${!canStart ? 'disabled' : ''}
        >
          ゲーム開始（${players.length}人）
        </button>
      `
          : `
        <div class="panel" style="text-align:center;">
          <p class="muted-note" style="font-size:13.5px;color:var(--gold-bright);">
            ホストがゲームを開始するのを待っています…
          </p>
        </div>
      `
      }
    </main>
  `;
}
