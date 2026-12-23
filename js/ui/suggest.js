// 入力欄の下に出す入力候補（キーボードの上に出る候補ではなく、画面の中に出す）
//
// ・入力中の文字に合わせてその場で絞り込む
// ・出すのは最大3件（多いと入力の邪魔になるため）
// ・押すとその文字が入る
import { esc } from '../lib/util.js';

/** 一度に出す候補の数 */
export const SUGGEST_MAX = 3;

/**
 * 入力中の文字に合う候補を選ぶ（前に一致する物を先に、次に途中に含む物）
 * @param {Array<string>} items 候補のもと
 * @param {string} text 入力中の文字
 */
export function pickSuggestions(items, text, max = SUGGEST_MAX) {
  const q = String(text ?? '').trim().toLowerCase();
  const list = [...new Set((items ?? []).filter(Boolean).map(String))].filter((x) => x.toLowerCase() !== q);
  if (!q) return list.slice(0, max);
  const starts = list.filter((x) => x.toLowerCase().startsWith(q));
  const rest = list.filter((x) => !starts.includes(x) && x.toLowerCase().includes(q));
  return [...starts, ...rest].slice(0, max);
}

/**
 * 入力欄の下に候補を出す。
 * @param {HTMLInputElement|HTMLTextAreaElement} input
 * @param {() => Array|Promise<Array>} getItems 候補のもとを返す関数
 * @param {{ pick?: (items:Array, text:string) => string[], box?: HTMLElement, onPick?: (value:string) => void, idle?: boolean }} [opts]
 *   pick … 候補の選び方（既定は文字の一致）／ box … 候補を出す場所（既定は入力欄のすぐ下）／ onPick … 候補を押した後に呼ぶ
 *   idle … 入力欄が空の間は、触っていなくても候補を出す
 * @returns {{ refresh: () => void, destroy: () => void }}
 */
export function bindSuggest(input, getItems, { pick = pickSuggestions, box: place = null, onPick, idle = false } = {}) {
  if (!input) return { refresh() {}, update() {}, destroy() {} };
  input.setAttribute('autocomplete', 'off');
  input.removeAttribute('list');

  const box = document.createElement('div');
  box.className = 'suggest';
  box.hidden = true;
  if (place) place.append(box);
  else input.insertAdjacentElement('afterend', box);

  let items = [];
  let open = false;
  let composing = false;

  function paint() {
    const list = open || (idle && !input.value.trim()) ? pick(items, input.value) : [];
    box.innerHTML = list.map((x) => `<button type="button" class="suggest-item" data-suggest="${esc(x)}">${esc(x)}</button>`).join('');
    box.hidden = !list.length;
  }

  async function load() {
    try {
      items = (await getItems()) ?? [];
    } catch (e) {
      console.error(e);
      items = [];
    }
    paint();
  }

  const onInput = () => {
    open = true;
    paint();
  };
  const onCompose = (e) => (composing = e.type !== 'compositionend');
  const onFocus = () => {
    open = true;
    paint();
  };
  const onBlur = () => {
    // 候補を押した時は blur が先に来るので、少し待ってから閉じる
    setTimeout(() => {
      open = false;
      paint();
    }, 150);
  };

  input.addEventListener('input', onInput);
  input.addEventListener('focus', onFocus);
  input.addEventListener('blur', onBlur);
  input.addEventListener('compositionstart', onCompose);
  input.addEventListener('compositionend', onCompose);
  // 押した時に入力欄のフォーカスを外さない
  box.addEventListener('mousedown', (e) => e.preventDefault());
  box.addEventListener('click', (e) => {
    const b = e.target.closest('[data-suggest]');
    if (!b) return;
    const value = b.dataset.suggest;
    const converting = composing;
    // 変換の途中で押した時は、先に変換を終わらせる（終わらせないと、打ちかけの文字が後ろに残る）
    if (converting) input.blur();
    const fill = () => {
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      open = false;
      paint();
    };
    fill();
    if (converting) setTimeout(() => input.value !== value && fill(), 0);
    else if (document.activeElement === input) input.focus();
    onPick?.(value);
  });

  load();

  return {
    refresh: load,
    /** ほかの欄が変わった時に、候補を選び直す */
    update: paint,
    destroy() {
      input.removeEventListener('input', onInput);
      input.removeEventListener('focus', onFocus);
      input.removeEventListener('blur', onBlur);
      input.removeEventListener('compositionstart', onCompose);
      input.removeEventListener('compositionend', onCompose);
      box.remove();
    },
  };
}
