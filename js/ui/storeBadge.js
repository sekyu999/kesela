// お店の色と頭文字のバッジ（価格・買い物リストで使う）
// 色だけだと見分けにくく、名前を全部出すと行が長くなるため、色の丸に頭文字を1文字入れる。
import { esc } from '../lib/util.js';

/** 店名の頭1文字（絵文字などもそのまま1文字として扱う） */
export function storeInitial(name) {
  return Array.from(String(name ?? '').trim())[0] ?? '?';
}

/**
 * @param {{name:string, colorIndex?:number}} store
 * @param {{ withName?: boolean }} [opts] withName で名前も横に出す
 */
export function storeBadgeHtml(store, opts = {}) {
  if (!store) return '';
  const n = (store.colorIndex ?? 0) + 1;
  return `<span class="store-badge" style="--swatch: var(--swatch-${n})">
    <span class="store-initial" aria-hidden="true">${esc(storeInitial(store.name))}</span>
    ${opts.withName ? `<span class="store-badge-name">${esc(store.name)}</span>` : `<span class="visually-hidden">${esc(store.name)}</span>`}
  </span>`;
}

/** 色を選ぶボタンの並び（店舗の編集シートで使う） */
export function colorPickerHtml(selected = 0, size = 10) {
  return `<div class="color-pick" role="radiogroup">
    ${Array.from({ length: size }, (_, i) => i)
      .map(
        (i) => `<button type="button" class="color-swatch" role="radio" data-color="${i}"
          aria-checked="${String(i === selected)}" style="background: var(--swatch-${i + 1})"></button>`
      )
      .join('')}
  </div>`;
}

/** 同じ値段のお店が複数ある時：頭文字を出さず、色の丸だけを1店分の幅に収める（最大4件） */
export function storeDotsHtml(stores) {
  return `<span class="store-dots">${stores
    .slice(0, 4)
    .map((s) => `<i style="background:var(--swatch-${(s.colorIndex ?? 0) + 1})"></i>`)
    .join('')}</span><span class="visually-hidden">${esc(stores.map((s) => s.name).join(' / '))}</span>`;
}

/**
 * 色を選ぶボタンを、フォームの hidden（name="colorIndex"）とつなぐ
 * @param {(index:number) => void} [onChange]
 */
export function bindColorPicker(form, onChange) {
  const input = form.elements.namedItem('colorIndex');
  form.querySelector('.color-pick').addEventListener('click', (e) => {
    const b = e.target.closest('[data-color]');
    if (!b) return;
    input.value = b.dataset.color;
    form.querySelectorAll('[data-color]').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
    input.dispatchEvent(new Event('input', { bubbles: true }));
    onChange?.(Number(b.dataset.color));
  });
}
