import { RULE_ITEMS } from '../engine/constants.js';
import { escapeHtml } from './cardView.js';

export function renderInfoModal({ view, tab = 'rules' }) {
  const rules = view.rules;
  const activeRules = RULE_ITEMS.filter((r) => rules[r.key]);
  const inactiveRules = RULE_ITEMS.filter((r) => !rules[r.key]);

  const rulesContent = `
    <div class="rule-list" style="margin-top:12px;">
      <div class="rule-item">
        <div class="rule-item-text">
          <div class="rule-item-name">ジョーカー枚数</div>
        </div>
        <span class="tag-chip">${rules.jokerCount}枚</span>
      </div>
      ${activeRules
        .map(
          (r) => `
          <div class="rule-item">
            <div class="rule-item-text">
              <div class="rule-item-name">${r.name}</div>
              <div class="rule-item-desc">${r.desc}</div>
            </div>
            <span class="tag-chip" style="background:rgba(78,196,139,0.2);color:#7ee8b4;">ON</span>
          </div>
        `
        )
        .join('')}
      ${inactiveRules
        .map(
          (r) => `
          <div class="rule-item" style="opacity:0.55;">
            <div class="rule-item-text">
              <div class="rule-item-name">${r.name}</div>
              <div class="rule-item-desc">${r.desc}</div>
            </div>
            <span class="tag-chip cpu">OFF</span>
          </div>
        `
        )
        .join('')}
    </div>
  `;

  const logItems = [...(view.log || [])].reverse();
  const logContent = `
    <div class="log-list">
      ${
        logItems.length
          ? logItems.map((entry) => `<div class="log-item">${escapeHtml(entry.text)}</div>`).join('')
          : '<div class="log-item">まだログはありません</div>'
      }
    </div>
  `;

  return `
    <div class="modal-backdrop" data-action="close-modal">
      <div class="modal-card" role="dialog" aria-modal="true" aria-label="ルールと対戦ログ" data-stop-propagation="true">
        <div class="panel-header" style="margin-bottom:10px;">
          <div class="segmented">
            <button type="button" class="seg-btn ${tab === 'rules' ? 'active' : ''}" data-action="switch-modal-tab" data-tab="rules">ルール一覧</button>
            <button type="button" class="seg-btn ${tab === 'log' ? 'active' : ''}" data-action="switch-modal-tab" data-tab="log">対戦ログ</button>
          </div>
          <button type="button" class="btn btn-ghost btn-sm" data-action="close-modal">閉じる</button>
        </div>
        ${tab === 'rules' ? rulesContent : logContent}
      </div>
    </div>
  `;
}
