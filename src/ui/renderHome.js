import { escapeHtml } from './cardView.js';

export function renderHome({ playerName, roomCodeInput, isBusy, busyMessage, inviteCode }) {
  return `
    <main class="page-shell">
      <header class="brand-hero">
        <div class="brand-emblem" aria-hidden="true"><span>♠</span></div>
        <h1 class="brand-title">大富豪</h1>
        <p class="brand-sub">ルームコードで仲間と対戦・ローカルルール自由設定</p>
      </header>

      <section class="panel stack-sm">
        <div>
          <label class="field-label" for="input-player-name">プレイヤー名</label>
          <input
            id="input-player-name"
            class="text-input"
            type="text"
            maxlength="12"
            placeholder="なまえを入力"
            value="${escapeHtml(playerName)}"
            ${isBusy ? 'disabled' : ''}
          />
        </div>

        ${
          inviteCode && !isBusy
            ? `<p class="muted-note" style="color:var(--gold-bright);">招待リンクのルームコード <strong>${escapeHtml(inviteCode)}</strong> が入力されています。</p>`
            : ''
        }

        ${
          isBusy
            ? `
          <div class="room-code-card" style="padding:14px;">
            <p class="muted-note" style="color:var(--gold-bright);font-weight:700;text-align:center;">
              ${escapeHtml(busyMessage || '接続中…')}
            </p>
            <button id="btn-cancel-connect" type="button" class="btn btn-secondary btn-sm" data-action="cancel-connect">
              キャンセル
            </button>
          </div>
        `
            : `
          <button
            id="btn-create-room"
            type="button"
            class="btn btn-primary btn-full"
            data-action="create-room"
          >
            ルームを作って招待する
          </button>

          <div class="divider-label">またはコードで参加</div>

          <div class="row-gap">
            <input
              id="input-room-code"
              class="text-input room-code-input"
              type="text"
              inputmode="latin"
              autocomplete="off"
              autocapitalize="characters"
              maxlength="6"
              placeholder="ABCD"
              value="${escapeHtml(roomCodeInput)}"
            />
            <button
              id="btn-join-room"
              type="button"
              class="btn btn-secondary"
              style="min-width:96px;"
              data-action="join-room"
            >
              参加
            </button>
          </div>

          <div class="divider-label">ひとりですぐ遊ぶ</div>

          <button
            id="btn-solo-mode"
            type="button"
            class="btn btn-secondary btn-full"
            data-action="start-solo-lobby"
          >
            CPU対戦（ルール設定・練習）
          </button>
        `
        }
      </section>

      <p class="helper-center">
        アカウント登録不要・4G/5G・Wi-Fi対応（2〜5人）
      </p>
    </main>
  `;
}
