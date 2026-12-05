import { RANK_META, SUIT_SYMBOL } from '../engine/constants.js';
import { sortHand, formatCardsShort } from '../engine/cards.js';
import { validatePlay, findAllLegalMoves } from '../engine/rules.js';
import { renderCardHtml, escapeHtml } from './cardView.js';

function getOrderedOpponents(players, myId) {
  const myIdx = players.findIndex((p) => p.id === myId);
  if (myIdx === -1) return players;
  const result = [];
  for (let step = 1; step < players.length; step++) {
    result.push(players[(myIdx + step) % players.length]);
  }
  return result;
}

function getOverlapPx(rowCount) {
  if (rowCount <= 5) return -6;
  if (rowCount === 6) return -10;
  if (rowCount === 7) return -14;
  if (rowCount === 8) return -18;
  return -22;
}

export function renderGame({
  mode,
  roomCode,
  view,
  isHost,
  selectedIds,
  sortDesc,
  cutIn,
  isMuted,
  netStatus = 'local',
}) {
  const me = view.players.find((p) => p.id === view.myId);
  const opponents = getOrderedOpponents(view.players, view.myId);
  const isMyTurn = view.phase === 'playing' && view.turnPlayerId === view.myId;
  const isExchangeMyTask = Boolean(view.phase === 'exchange' && view.myExchange?.pendingTask);
  const passedSet = new Set(view.passedIds || []);

  const sortedHand = sortHand(view.myHand || [], {
    reversed: view.effectiveReversed,
    descending: sortDesc,
  });

  const selectedSet = new Set(selectedIds);
  const selectedCards = sortedHand.filter((c) => selectedSet.has(c.id));

  // Real-time validation for playing phase
  let validation = null;
  let hasAnyLegalMove = true;
  if (isMyTurn) {
    if (selectedCards.length > 0) {
      validation = validatePlay(selectedCards, view, sortedHand.length - selectedCards.length);
    } else {
      hasAnyLegalMove = findAllLegalMoves(sortedHand, view).length > 0;
    }
  }

  // Opponents seats
  const opponentsHtml = opponents
    .map((p) => {
      const isTurn = view.phase === 'playing' && view.turnPlayerId === p.id;
      const isPassed = passedSet.has(p.id) && p.finishReason === null;
      const isFinished = p.finishReason !== null;
      const rankKey = p.rank || p.prevRank;
      const rankLabel = rankKey ? RANK_META[rankKey]?.short : '';

      let statusTag = '';
      if (p.finishReason === 'normal') {
        statusTag = `<span class="seat-status-tag win">上がり</span>`;
      } else if (p.finishReason === 'foul') {
        statusTag = `<span class="seat-status-tag foul">反則</span>`;
      } else if (p.finishReason === 'miyako') {
        statusTag = `<span class="seat-status-tag foul">都落ち</span>`;
      } else if (isPassed) {
        statusTag = `<span class="seat-status-tag pass">パス</span>`;
      } else if (!p.isCpu && !p.connected) {
        statusTag = `<span class="seat-status-tag foul">切断</span>`;
      }

      const showTakeover = isHost && !p.isCpu && !p.connected && view.phase !== 'round_end';

      return `
        <div class="seat-card ${isTurn ? 'active-turn' : ''} ${isFinished ? 'finished' : ''} ${isPassed ? 'passed' : ''}">
          <div class="seat-top">
            <span class="seat-name">${escapeHtml(p.name)}</span>
            ${rankLabel ? `<span class="seat-rank-badge">${rankLabel}</span>` : ''}
          </div>
          <div class="seat-meta">
            <span class="seat-cards-count">
              <span class="mini-card-glyph" aria-hidden="true"></span>
              ${p.cardCount}枚
            </span>
            ${statusTag}
          </div>
          ${
            showTakeover
              ? `<button type="button" class="seat-cpu-takeover" data-action="takeover-cpu" data-player-id="${escapeHtml(p.id)}">CPU交代</button>`
              : ''
          }
        </div>
      `;
    })
    .join('');

  // Arena active badges
  const badges = [];
  if (view.isRevolution) {
    badges.push('<span class="state-badge rev">革命中（3最強）</span>');
  }
  if (view.isElevenBack) {
    badges.push('<span class="state-badge eleven">11バック中</span>');
  }
  if (view.table.suitLock && view.table.suitLock.length > 0) {
    const syms = view.table.suitLock.map((s) => SUIT_SYMBOL[s]).join('');
    badges.push(`<span class="state-badge lock">${syms} 縛り中</span>`);
  }

  // Arena main center content
  let arenaCenterHtml = '';
  if (view.phase === 'exchange' && view.myExchange) {
    const { pendingTask, notice, waitingNames } = view.myExchange;
    if (pendingTask) {
      arenaCenterHtml = `
        <div class="exchange-panel">
          <h2 class="exchange-title">カード交換（${pendingTask.count}枚返却）</h2>
          <p class="muted-note">
            ${escapeHtml(pendingTask.toName)}（${pendingTask.toRankLabel}）から最強札を受け取りました。<br/>
            手札から不要なカードを <strong>${pendingTask.count}枚</strong> 選んで返してください。
          </p>
          <div class="exchange-cards-preview">
            ${pendingTask.receivedCards.map((c) => renderCardHtml(c, { size: 'mini-size' })).join('')}
          </div>
        </div>
      `;
    } else if (notice && notice.role === 'loser') {
      arenaCenterHtml = `
        <div class="exchange-panel">
          <h2 class="exchange-title">カード交換中…</h2>
          <p class="muted-note">
            ${escapeHtml(notice.partnerName)}（${notice.partnerRankLabel}）へ最強札 ${notice.count}枚を献上しました。<br/>
            返却を待っています…
          </p>
          <div class="exchange-cards-preview">
            ${notice.givenCards.map((c) => renderCardHtml(c, { size: 'mini-size' })).join('')}
          </div>
        </div>
      `;
    } else {
      arenaCenterHtml = `
        <div class="exchange-panel">
          <h2 class="exchange-title">カード交換中…</h2>
          <p class="muted-note">${escapeHtml(waitingNames.join('・'))} の選択を待っています</p>
        </div>
      `;
    }
  } else {
    const plays = view.table.plays || [];
    const topPlay = plays.length > 0 ? plays[plays.length - 1] : null;
    const prevPlay = plays.length > 1 ? plays[plays.length - 2] : null;

    if (!topPlay) {
      arenaCenterHtml = `
        <div class="table-pile">
          <div class="table-empty-hint">
            場にカードなし<br/>
            <span style="font-size:11.5px;font-weight:500;">好きな組み合わせでスタート</span>
          </div>
        </div>
      `;
    } else {
      arenaCenterHtml = `
        <div class="table-pile">
          ${
            prevPlay
              ? `<div class="pile-layer ghost">${prevPlay.cards.map((c) => renderCardHtml(c, { size: 'table-size' })).join('')}</div>`
              : ''
          }
          <div class="pile-layer top">
            ${topPlay.cards.map((c, idx) => renderCardHtml(c, { size: 'table-size', zIndex: idx + 1 })).join('')}
          </div>
        </div>
      `;
    }
  }

  // Turn label under table cards
  let turnBannerHtml = '';
  if (view.phase === 'playing') {
    const turnPlayer = view.players.find((p) => p.id === view.turnPlayerId);
    if (isMyTurn) {
      turnBannerHtml = `<div class="arena-turn-label my-turn">あなたのターン</div>`;
    } else if (turnPlayer) {
      turnBannerHtml = `<div class="arena-turn-label">${escapeHtml(turnPlayer.name)} が考え中…</div>`;
    }
  }

  // Cut-in banner
  let cutInHtml = '';
  if (cutIn) {
    const isDanger = cutIn.type === 'foul_finish' || cutIn.type === 'miyako_ochi' || cutIn.type === 'revolution';
    cutInHtml = `
      <div class="cutin-banner ${isDanger ? 'danger' : ''}" data-cutin-seq="${cutIn.seq}">
        <div class="cutin-title">${escapeHtml(cutIn.title)}</div>
        ${cutIn.detail ? `<div class="cutin-detail">${escapeHtml(cutIn.detail)}</div>` : ''}
      </div>
    `;
  }

  // Hint message & primary action button state
  let hintText = '';
  let hintClass = '';
  let playBtnLabel = '出す';
  let playBtnDisabled = true;
  let playBtnClass = 'btn btn-primary btn-play-main';
  let passBtnDisabled = true;

  if (isExchangeMyTask) {
    const needed = view.myExchange.pendingTask.count;
    const picked = selectedCards.length;
    playBtnLabel = `返却する (${picked}/${needed})`;
    playBtnDisabled = picked !== needed;
    hintText =
      picked === needed
        ? `${formatCardsShort(selectedCards)} を返却します`
        : `不要なカードをあと ${Math.max(0, needed - picked)} 枚選んでください`;
    hintClass = picked === needed ? 'ok' : '';
  } else if (me?.finishReason === 'normal') {
    hintText = '上がり！他のプレイヤーの決着を待っています';
    hintClass = 'ok';
  } else if (me?.finishReason === 'foul') {
    hintText = '反則上がりで脱落しました';
    hintClass = 'error';
  } else if (me?.finishReason === 'miyako') {
    hintText = '都落ちで最下位になりました';
    hintClass = 'error';
  } else if (isMyTurn) {
    passBtnDisabled = (view.table.plays?.length || 0) === 0;
    if (selectedCards.length === 0) {
      if (!hasAnyLegalMove) {
        hintText = '出せる札がありません（パスしてください）';
        hintClass = 'warn';
      } else if (passBtnDisabled) {
        hintText = '親のターン：好きな札を選んで出せます';
        hintClass = 'ok';
      } else {
        hintText = '出すカードをタップして選択';
      }
    } else if (validation?.valid) {
      playBtnDisabled = false;
      if (validation.foulReason) {
        playBtnLabel = '反則上がり！';
        playBtnClass = 'btn btn-play-main foul-warning';
        hintText = `⚠ ${validation.foulReason}`;
        hintClass = 'error';
      } else if (validation.triggers.revolution) {
        playBtnLabel = view.isRevolution ? '革命返し！' : '革命！';
        hintText = `${formatCardsShort(selectedCards)} で革命発動`;
        hintClass = 'ok';
      } else if (validation.triggers.spade3) {
        playBtnLabel = 'スペ3返し！';
        hintText = 'ジョーカーを返して場を流せます';
        hintClass = 'ok';
      } else if (validation.triggers.eightCut) {
        playBtnLabel = '8切りで出す';
        hintText = `${formatCardsShort(selectedCards)} で場を流せます`;
        hintClass = 'ok';
      } else if (validation.play.type === 'stairs') {
        playBtnLabel = '階段で出す';
        hintText = `${formatCardsShort(selectedCards)}（階段）`;
        hintClass = 'ok';
      } else {
        playBtnLabel = `出す (${selectedCards.length}枚)`;
        hintText = `${formatCardsShort(selectedCards)} を出せます`;
        hintClass = 'ok';
      }
    } else {
      hintText = validation?.reason || 'この組み合わせは出せません';
      hintClass = 'error';
    }
  } else if (view.phase === 'playing') {
    hintText = passedSet.has(view.myId)
      ? 'パス済み（場が流れるまで待機）'
      : '相手のターン中（カードは先に選べます）';
  }

  // Build 1-row or 2-row responsive hand
  const handRows =
    sortedHand.length >= 8
      ? [
          sortedHand.slice(0, Math.floor(sortedHand.length / 2)),
          sortedHand.slice(Math.floor(sortedHand.length / 2)),
        ]
      : [sortedHand];

  const canSelectCards =
    (view.phase === 'playing' && me?.finishReason === null) || isExchangeMyTask;

  const handHtml =
    sortedHand.length === 0
      ? `<div class="muted-note" style="padding:20px 0;">手札はありません</div>`
      : handRows
          .map((row, rowIdx) => {
            const overlap = getOverlapPx(row.length);
            return `
              <div class="hand-row" style="--card-overlap:${overlap}px">
                ${row
                  .map((card, idx) =>
                    renderCardHtml(card, {
                      selectable: canSelectCards,
                      selected: selectedSet.has(card.id),
                      zIndex: rowIdx * 20 + idx + 1,
                    })
                  )
                  .join('')}
              </div>
            `;
          })
          .join('');

  const myRankKey = me?.rank || me?.prevRank;
  const myRankLabel = myRankKey ? RANK_META[myRankKey]?.label : '';

  // Round End Modal Overlay
  let roundEndHtml = '';
  if (view.phase === 'round_end') {
    const rankedPlayers = [...view.players].sort(
      (a, b) => (a.finishedOrder || 99) - (b.finishedOrder || 99)
    );
    const rowsHtml = rankedPlayers
      .map((p) => {
        const meta = RANK_META[p.rank] || { label: '' };
        const note =
          p.finishReason === 'foul'
            ? '反則上がり'
            : p.finishReason === 'miyako'
              ? '都落ち'
              : p.finishedOrder === 1
                ? '1位フィニッシュ'
                : '';
        return `
          <div class="result-row ${p.finishedOrder === 1 ? 'first' : ''}">
            <div class="result-place">${p.finishedOrder}</div>
            <div class="result-info">
              <div class="result-name">${escapeHtml(p.name)}${p.id === view.myId ? '（あなた）' : ''}</div>
              <div class="result-sub">${meta.label}${note ? `・${note}` : ''}</div>
            </div>
            <div class="result-score">${p.score} pt</div>
          </div>
        `;
      })
      .join('');

    roundEndHtml = `
      <div class="modal-backdrop">
        <div class="modal-card" role="dialog" aria-modal="true" aria-label="ゲーム結果">
          <div class="panel-header" style="margin-bottom:4px;">
            <h2 class="panel-title" style="font-size:18px;">第${view.round}ゲーム 結果</h2>
            <span class="round-pill">階級決定</span>
          </div>
          <p class="muted-note">
            ${view.rules.cardExchange ? '次のゲームは階級に応じてカード交換から始まります。' : '次のゲームは大貧民からスタートします。'}
          </p>
          <div class="result-list">
            ${rowsHtml}
          </div>
          ${
            isHost
              ? `
            <div class="stack-sm">
              <button id="btn-next-round" type="button" class="btn btn-primary btn-full" data-action="next-round">
                次のゲームへ（第${view.round + 1}戦）
              </button>
              <button id="btn-back-lobby" type="button" class="btn btn-secondary btn-full" data-action="back-to-lobby">
                ロビーへ戻る（ルール変更・メンバー調整）
              </button>
            </div>
          `
              : `<p class="helper-center">ホストの操作を待っています…</p>`
          }
        </div>
      </div>
    `;
  }

  return `
    <main class="game-shell ${view.isRevolution ? 'revolution-mode' : ''}">
      <header class="game-topbar">
        <div class="topbar-left">
          <span class="round-pill">第${view.round}戦</span>
          ${
            mode !== 'solo' && roomCode
              ? `<button type="button" class="room-mini-pill" data-action="resync-net" title="タップで再同期" style="${
                  netStatus === 'online' ? '' : 'color:var(--amber-warn);border:1px solid rgba(240,177,75,0.6);'
                }">${netStatus === 'online' ? `● ${escapeHtml(roomCode)}` : '⟳ 再同期'}</button>`
              : ''
          }
        </div>
        <div class="topbar-actions">
          <button id="btn-toggle-mute" type="button" class="icon-btn" data-action="toggle-mute" aria-label="効果音切替">
            ${isMuted ? '🔇' : '🔊'}
          </button>
          <button id="btn-open-info" type="button" class="icon-btn" data-action="open-info">
            ルール
          </button>
          <button id="btn-leave-game" type="button" class="icon-btn" data-action="leave-room">
            退出
          </button>
        </div>
      </header>

      <section class="opponents-row" aria-label="対戦相手">
        ${opponentsHtml}
      </section>

      <section class="arena" aria-label="場">
        <div class="arena-badges">${badges.join('')}</div>
        ${arenaCenterHtml}
        ${turnBannerHtml}
        ${cutInHtml}
      </section>

      <section class="player-dock" aria-label="自分の手札と操作">
        <div class="action-hint-bar">
          <span class="hint-message ${hintClass}">${escapeHtml(hintText)}</span>
          ${myRankLabel ? `<span class="my-rank-inline">${myRankLabel}</span>` : ''}
        </div>

        <div class="action-bar">
          <button
            id="btn-pass"
            type="button"
            class="btn btn-secondary"
            data-action="pass-turn"
            ${passBtnDisabled ? 'disabled' : ''}
          >
            パス
          </button>
          <button
            id="btn-play"
            type="button"
            class="${playBtnClass}"
            data-action="${isExchangeMyTask ? 'submit-exchange' : 'play-cards'}"
            ${playBtnDisabled ? 'disabled' : ''}
          >
            ${escapeHtml(playBtnLabel)}
          </button>
          <button
            id="btn-clear-sel"
            type="button"
            class="btn-mini-util"
            data-action="clear-selection"
            ${selectedIds.length === 0 ? 'disabled' : ''}
          >
            解除
          </button>
          <button
            id="btn-sort-hand"
            type="button"
            class="btn-mini-util"
            data-action="toggle-sort"
            title="手札の並び順を切替"
          >
            ${sortDesc ? '強→弱' : '弱→強'}
          </button>
        </div>

        <div class="hand-zone">
          ${handHtml}
        </div>
      </section>
    </main>
    ${roundEndHtml}
  `;
}
