import { RANK_LABEL, SUIT_SYMBOL } from '../engine/constants.js';
import { isRedSuit } from '../engine/cards.js';

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderCardHtml(card, { size = '', selectable = false, selected = false, zIndex = 1 } = {}) {
  const isRed = !card.isJoker && isRedSuit(card.suit);
  const cls = [
    'playing-card',
    size,
    isRed ? 'red' : '',
    card.isJoker ? 'joker' : '',
    selectable ? 'selectable' : '',
    selected ? 'selected' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const rankText = card.isJoker ? 'JKR' : RANK_LABEL[card.rank];
  const suitGlyph = card.isJoker ? '♛' : SUIT_SYMBOL[card.suit];
  const tag = selectable ? 'button' : 'div';
  const extraAttrs = selectable
    ? `type="button" data-action="toggle-card" data-card-id="${escapeHtml(card.id)}" aria-pressed="${selected}" aria-label="${escapeHtml(card.isJoker ? 'ジョーカー' : `${SUIT_SYMBOL[card.suit]}${rankText}`)}"`
    : '';

  return `
    <${tag} class="${cls}" style="z-index:${zIndex}" ${extraAttrs}>
      <span class="card-corner">
        <span class="card-rank">${rankText}</span>
        <span class="card-suit-sm">${suitGlyph}</span>
      </span>
      <span class="card-center-suit" aria-hidden="true">${suitGlyph}</span>
    </${tag}>
  `;
}
