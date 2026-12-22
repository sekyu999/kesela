// ② 在庫・商品管理
// ・カテゴリ別に商品を表示し、± で現在庫をその場で変える
// ・商品名をタップすると編集シート、右下の「＋ 商品」で登録シート
import { watch } from '../ui/live.js';
import { toast } from '../ui/toast.js';
import { listCategories } from '../data/categoryRepo.js';
import { listProducts, changeStock, clearAllSuppression, saveProductOrder } from '../data/productRepo.js';
import { makeSortable, dragHandle } from '../ui/sortable.js';
import { bindCatNav } from '../ui/catNav.js';
import { groupByCategory } from '../domain/shelf.js';
import { refreshFromStock } from '../data/shoppingRepo.js';
import { shortage } from '../domain/product.js';
import { formatStock } from '../domain/consumption.js';
import { openProductSheet } from './productSheet.js';
import { categoryHeading } from '../ui/iconPicker.js';
import { esc } from '../lib/util.js';
import { t } from '../lib/i18n.js';

export const title = '在庫';

/** @param {{ onListUpdated: () => void }} opts 買い物リストを更新した後に呼ぶ（リストに切り替える） */
export function mount(el, { onListUpdated }) {
  el.innerHTML = `
    <div class="stack">
      <nav class="cat-nav" data-cat-nav hidden></nav>
      <div id="stock-groups" class="stack"></div>
      <div id="review-done" hidden>
        <button type="button" class="btn btn-primary btn-block" data-action="review-done">${t('買い物リストを更新')}</button>
      </div>
    </div>
    <button type="button" class="fab" data-action="add">${t('＋ 商品')}</button>
  `;
  const groupsEl = el.querySelector('#stock-groups');
  const reviewEl = el.querySelector('#review-done');
  const nav = bindCatNav(el);

  el.addEventListener('click', async (e) => {
    const target = e.target.closest('[data-action]');
    if (!target) return;
    const id = target.dataset.id;
    switch (target.dataset.action) {
      case 'add':
        openProductSheet();
        break;
      case 'edit':
        openProductSheet(id);
        break;
      case 'inc':
        changeStock(id, 1);
        break;
      case 'dec':
        changeStock(id, -1);
        break;
      case 'review-done':
        await reviewDone();
        onListUpdated();
        break;
    }
  });

  const stop = watch(
    () => Promise.all([listCategories(), listProducts()]),
    ([cats, allProducts]) => {
      // 「在庫を管理しない商品」（価格だけ記録する物）は在庫画面に出さない
      const products = allProducts.filter((p) => p.trackStock !== false);
      reviewEl.hidden = products.length === 0;
      if (products.length === 0) {
        nav.update([]);
        groupsEl.innerHTML = `<div class="placeholder">${t('まだ商品がありません')}</div>`;
        return;
      }

      const groups = groupByCategory(products, cats);
      nav.update(groups);

      groupsEl.innerHTML = groups
        .map(
          (g) => `
          <section data-cat="${g.categoryId ?? ''}">
            ${categoryHeading(g)}
            <ul class="list sortable">${g.items.map((p) => rowHtml(p)).join('')}</ul>
          </section>`
        )
        .join('');
      // カテゴリの中で ≡ を押さえて並べ替え
      groupsEl.querySelectorAll('ul.sortable').forEach((ul) => makeSortable(ul, { onSort: saveProductOrder }));
    }
  );
  return () => {
    stop();
    nav.destroy();
  };
}

/** 見直し完了：購入済みの印をすべて外し、リストを更新する */
async function reviewDone() {
  await clearAllSuppression();
  const r = await refreshFromStock();
  toast(r.added || r.updated ? t('リストを更新しました（追加 {n}品目）', { n: r.added }) : t('足りない物はありません'));
}

/** 商品1行分の HTML */
function rowHtml(p) {
  const short = shortage(p);
  const meta = [`<span>${t('目標 {n}', { n: p.targetStock })}</span>`];
  if (short) meta.push(`<span class="badge badge-short">${t('あと{n}', { n: short })}</span>`);
  return `
    <li class="stock-row" data-id="${p.id}">
      ${dragHandle(esc(p.name))}
      <button type="button" class="stock-main" data-action="edit" data-id="${p.id}">
        <div class="stock-name">${esc(p.name)}</div>
        <div class="stock-meta">${meta.join('')}</div>
      </button>
      <div class="qty">
        <button type="button" class="stepper-btn" data-action="dec" data-id="${p.id}"
                aria-label="${t('{name}を1減らす', { name: esc(p.name) })}" ${p.currentStock <= 0 ? 'disabled' : ''}>−</button>
        <div class="qty-value" aria-label="${t('現在庫 {n}', { n: formatStock(p.currentStock) })}">${formatStock(p.currentStock)}</div>
        <button type="button" class="stepper-btn" data-action="inc" data-id="${p.id}"
                aria-label="${t('{name}を1増やす', { name: esc(p.name) })}">${t('＋')}</button>
      </div>
    </li>`;
}
