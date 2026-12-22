// アイコンを横に並べて1つ選ぶ部品（商品カテゴリ・お店）と、その丸いアイコン
//
// ・横にスクロールして選ぶ。数が多い時は2段にする
// ・選んだ ID は hidden の input に入り、input・change も起きるので、普通の入力欄と同じように使える
// 使い方：フォームの HTML に iconPickerHtml({ name, items, selected }) を入れ、bindIconPickers(form) を呼ぶ
import { CATEGORY_ICONS } from './categoryIcons.js';
import { storeInitial } from './storeBadge.js';
import { categoryLook } from '../domain/categoryLook.js';
import { esc } from '../lib/util.js';
import { t } from '../lib/i18n.js';

/** これより多いと2段にする（1段でほぼ見渡せる数） */
const ONE_ROW_MAX = 6;

const swatch = (i) => `--swatch: var(--swatch-${(i ?? 0) + 1})`;

export function iconSvg(key) {
  return `<svg viewBox="0 0 24 24" aria-hidden="true">${(CATEGORY_ICONS[key] ?? CATEGORY_ICONS.tag).body}</svg>`;
}

/** カテゴリの丸いアイコン */
export function categoryMark(category) {
  const look = categoryLook(category);
  return `<span class="mark" style="${swatch(look.colorIndex)}">${iconSvg(look.icon)}</span>`;
}

/** お店の丸いアイコン（頭文字） */
export function storeMark(store) {
  return `<span class="mark is-solid" style="${swatch(store.colorIndex)}" aria-hidden="true">${esc(storeInitial(store.name))}</span>`;
}

/** 一覧の見出し（アイコン＋カテゴリ名）。group は groupByCategory() の1件 */
export function categoryHeading(category) {
  return `<h2 class="section-title cat-title">${categoryMark(category)}${esc(t(category.name))}</h2>`;
}

/**
 * @param {{ name:string, items:Array<{id:string, label:string, mark:string}>, selected?:string|null, label:string,
 *           none?: boolean, compact?: boolean }} opts none … 「なし」も選べる。compact … 文字を出さない（アイコンを選ぶ時）
 */
export function iconPickerHtml({ name, items, selected = '', label, none = false, compact = false }) {
  const all = none ? [{ id: '', label: t('なし'), mark: '<span class="mark is-none"></span>' }, ...items] : items;
  return `
    <input type="hidden" name="${name}" value="${esc(selected ?? '')}">
    <div class="icon-picker ${all.length > ONE_ROW_MAX ? 'is-two' : ''} ${compact ? 'is-compact' : ''}" role="radiogroup"
         aria-label="${esc(label)}" data-icon-picker="${name}">
      ${all
        .map(
          (x) => `<button type="button" role="radio" data-pick-id="${esc(x.id)}" aria-checked="${String(x.id === (selected ?? ''))}"
            ${compact ? `aria-label="${esc(x.label)}"` : ''}>${x.mark}${compact ? '' : `<span class="pick-name">${esc(x.label)}</span>`}</button>`
        )
        .join('')}
    </div>`;
}

/** 商品カテゴリを選ぶ欄 */
export function categoryPickerHtml(categories, selected, { name = 'categoryId', none = false } = {}) {
  return `
    <div class="field">
      <span class="label">${t('カテゴリ')}</span>
      ${iconPickerHtml({
        name,
        items: categories.map((c) => ({ id: c.id, label: t(c.name), mark: categoryMark(c) })),
        selected,
        label: t('カテゴリ'),
        none,
      })}
      <p class="field-error" data-error-for="${name}"></p>
    </div>`;
}

/** お店を選ぶ欄 */
export function storePickerHtml(stores, selected, { name = 'storeId' } = {}) {
  return `
    <div class="field">
      <span class="label">${t('お店')}</span>
      ${iconPickerHtml({
        name,
        items: stores.map((s) => ({ id: s.id, label: s.name, mark: storeMark(s) })),
        selected,
        label: t('お店'),
      })}
      <p class="field-error" data-error-for="${name}"></p>
    </div>`;
}

/** フォームの中の選ぶ部品を動くようにする */
export function bindIconPickers(form) {
  form.querySelectorAll('[data-icon-picker]').forEach((box) => {
    const input = form.elements.namedItem(box.dataset.iconPicker);
    box.addEventListener('click', (e) => {
      const b = e.target.closest('[data-pick-id]');
      if (!b || input.value === b.dataset.pickId) return;
      input.value = b.dataset.pickId;
      box.querySelectorAll('[data-pick-id]').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    showSelected(box);
  });
}

/** 選んでいる物が見える位置まで、横にスクロールしておく */
export function showSelected(box, selector = '[aria-checked="true"]', behavior = 'instant') {
  const cur = box.querySelector(selector);
  if (!cur || box.scrollWidth <= box.clientWidth) return;
  const a = box.getBoundingClientRect();
  const b = cur.getBoundingClientRect();
  if (b.left >= a.left && b.right <= a.right) return;
  box.scrollTo({ left: box.scrollLeft + b.left - a.left - (a.width - b.width) / 2, behavior });
}
