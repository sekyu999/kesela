// フォームまわりの小さな部品
import { esc } from '../lib/util.js';
import { t } from '../lib/i18n.js';

/**
 * ± ボタン付きの数値入力の HTML。
 * ボタンの動きは bindSteppers() で付ける。
 */
export function stepperField({ name, label, value = 0 }) {
  return `
    <div class="field">
      <label for="f-${name}">${esc(label)}</label>
      <div class="stepper">
        <button type="button" class="stepper-btn" data-step="-1" data-target="${name}" aria-label="${esc(t('{label}を1減らす', { label }))}">−</button>
        <input id="f-${name}" name="${name}" type="text" inputmode="decimal"
               value="${esc(value)}" autocomplete="off">
        <button type="button" class="stepper-btn" data-step="1" data-target="${name}" aria-label="${esc(t('{label}を1増やす', { label }))}">&#xFF0B;</button>
      </div>
      <p class="field-error" data-error-for="${name}"></p>
    </div>
  `;
}

/** フォーム内の ± ボタンを動くようにする */
export function bindSteppers(form) {
  form.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-step]');
    if (!btn) return;
    const input = form.elements.namedItem(btn.dataset.target);
    const n = parseFloat(input.value);
    const next = Math.min(999, Math.max(0, (Number.isNaN(n) ? 0 : n) + Number(btn.dataset.step)));
    input.value = String(Math.round(next * 100) / 100);
    clearError(form, input.name);
    input.dispatchEvent(new Event('input', { bubbles: true })); // 自動保存・計算の表示を動かす
  });
}

/** 項目を直したら、その項目のエラー表示を消す */
export function bindErrorClear(form) {
  const handler = (e) => e.target.name && clearError(form, e.target.name);
  form.addEventListener('input', handler);
  form.addEventListener('change', handler);
}

/** 1項目分のエラー表示を消す */
export function clearError(form, name) {
  const p = form.querySelector(`[data-error-for="${name}"]`);
  if (p) p.textContent = '';
  form.elements.namedItem(name)?.removeAttribute?.('aria-invalid');
}

/** 項目ごとのエラーメッセージを表示（errors が空なら全部消す） */
export function showErrors(form, errors = {}, { focus = true } = {}) {
  form.querySelectorAll('[data-error-for]').forEach((p) => {
    const msg = errors[p.dataset.errorFor] ?? '';
    // 検証メッセージは日本語の定数なので、表示の時に今の言語にする
    p.textContent = msg ? t(msg) : '';
    const input = form.elements.namedItem(p.dataset.errorFor);
    if (input && 'setAttribute' in input) {
      if (msg) input.setAttribute('aria-invalid', 'true');
      else input.removeAttribute('aria-invalid');
    }
  });
  if (focus) form.querySelector('[aria-invalid="true"]')?.focus();
}

/** フォームの値をオブジェクトにする */
export function formValues(form) {
  return Object.fromEntries(new FormData(form).entries());
}
