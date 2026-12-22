// ① 買い物リスト
// ・不足品は在庫タブの「買い物リストを更新」で入る
// ・お店を選ぶと、ほかのお店の方が安い物が薄くなる
// ・左の丸をタップで購入済み（リストから消える。取り消し可）
// ・右下の「＋ 追加」で商品マスタにない物も追加できる
import { watch } from '../ui/live.js';
import { openSheet } from '../ui/sheet.js';
import { stepperField, bindSteppers, bindErrorClear, showErrors, formValues } from '../ui/form.js';
import { bindAutosave } from '../ui/autosave.js';
import { bindCatNav } from '../ui/catNav.js';
import { toast } from '../ui/toast.js';
import { getMeta, setMeta, META } from '../data/metaRepo.js';
import { listStores } from '../data/storeRepo.js';
import { listCategories } from '../data/categoryRepo.js';
import { listProducts, getProduct } from '../data/productRepo.js';
import {
  listItems,
  addManualItem,
  updateItem,
  markPurchased,
  undoPurchased,
} from '../data/shoppingRepo.js';
import { groupByCategory } from '../domain/shelf.js';
import { listAllRecords } from '../data/priceRepo.js';
import { compareStores } from '../domain/pricing.js';
import { storeBadgeHtml } from '../ui/storeBadge.js';
import { openPriceSheet } from './priceSheet.js';
import { mountProductPrices } from './prices.js';
import { esc } from '../lib/util.js';
import { t } from '../lib/i18n.js';

export const title = '買い物リスト';

/** これ以上バックアップしていないと催促する（日） */
const BACKUP_REMIND_DAYS = 14;

export function mount(el) {
  el.innerHTML = `
    <div class="stack">
      <div id="backup-notice"></div>
      <div class="toolbar">
        <label for="store-select" class="toolbar-label">${t('お店')}</label>
        <select id="store-select" class="select"></select>
      </div>
      <nav class="cat-nav" data-cat-nav hidden></nav>
      <div id="list-groups" class="stack"></div>
    </div>
    <button type="button" class="fab" data-action="add">${t('＋ 追加')}</button>
  `;
  const groupsEl = el.querySelector('#list-groups');
  const storeSelect = el.querySelector('#store-select');
  const noticeEl = el.querySelector('#backup-notice');
  const nav = bindCatNav(el);

  let state = { items: [], categories: [], storeId: null };

  storeSelect.addEventListener('change', () => setMeta(META.selectedStoreId, storeSelect.value || null));

  el.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const id = btn.dataset.id;
    switch (btn.dataset.action) {
      case 'buy':
        buy(id, state);
        break;
      case 'edit':
        openItemSheet(state.items.find((i) => i.id === id), state);
        break;
      case 'add':
        openAddSheet(state);
        break;
    }
  });

  const stop = watch(
    async () => {
      const storeId = await getMeta(META.selectedStoreId);
      const [items, stores, categories, products, lastBackupAt, records] = await Promise.all([
        listItems(),
        listStores(),
        listCategories(),
        listProducts(),
        getMeta(META.lastBackupAt),
        listAllRecords(),
      ]);
      return { items, stores, categories, products, storeId, lastBackupAt, records };
    },
    ({ items, stores, categories, products, storeId, lastBackupAt, records }) => {
      state = { items, categories, storeId };

      // バックアップの催促
      const days = lastBackupAt ? Math.floor((Date.now() - Date.parse(lastBackupAt)) / 86400000) : null;
      noticeEl.innerHTML =
        products.length && (days === null || days >= BACKUP_REMIND_DAYS)
          ? `<a class="notice notice-link" href="#/settings">${
              days === null
                ? t('まだバックアップがありません ›')
                : t('最後のバックアップから{days}日 ›', { days })
            }</a>`
          : '';

      // お店の選択肢
      storeSelect.innerHTML =
        `<option value="">${t('指定なし')}</option>` +
        stores.map((s) => `<option value="${s.id}" ${s.id === storeId ? 'selected' : ''}>${esc(s.name)}</option>`).join('');

      if (items.length === 0) {
        nav.update([]);
        groupsEl.innerHTML = `<div class="placeholder">${t('リストは空です')}</div>`;
        return;
      }

      // 商品ごとの最安店（「どこで買うといいか」の表示用）
      const storeById = new Map(stores.map((s) => [s.id, s]));
      const byProduct = new Map();
      for (const r of records) {
        if (!byProduct.has(r.productId)) byProduct.set(r.productId, []);
        byProduct.get(r.productId).push(r);
      }
      const bestStores = new Map();
      for (const [productId, rs] of byProduct) {
        const cmp = compareStores(rs);
        if (cmp.mode !== 'none') bestStores.set(productId, [...new Set(cmp.rows.filter((r) => r.cheapest).map((r) => r.storeId))]);
      }

      const productById = new Map(products.map((p) => [p.id, p]));
      // 同じ売り場の中は、在庫で並べた順（手動追加の物は後ろに名前順）
      const order = (it) => productById.get(it.productId)?.sortOrder ?? 1e9;
      const groups = groupByCategory(items, categories, (a, b) => order(a) - order(b) || a.name.localeCompare(b.name, 'ja'));
      nav.update(groups.map((g) => ({ id: g.categoryId ?? '', name: g.name })));
      groupsEl.innerHTML =
        `<p class="note">${t('{n}品目', { n: items.length })}</p>` +
        groups
          .map(
            (g) => `
          <section data-cat="${g.categoryId ?? ''}">
            <h2 class="section-title">${esc(t(g.name))}</h2>
            <ul class="list">${g.items
              .map((it) => itemRowHtml(it, productById.get(it.productId), { bestStores, storeById, storeId }))
              .join('')}</ul>
          </section>`
          )
          .join('');
    }
  );
  return () => {
    stop();
    nav.destroy();
  };
}

/** チェックの丸とレ点（SVG で描く。疑似要素の位置合わせは端末で崩れやすいため） */
const CHECK_SVG =
  '<svg class="check-icon" viewBox="0 0 24 24" aria-hidden="true"><circle class="check-ring" cx="12" cy="12" r="10"/><path class="check-mark" d="M7.2 12.4l3.2 3.2 6.4-6.8"/></svg>';

/**
 * リストの1行。
 * その商品の最安店を色＋頭文字のバッジで右に出し、
 * お店を選んでいて、そのお店が最安でない時は行を薄くする（「ここでは買わない方がいい」が分かるように）。
 */
function itemRowHtml(it, product, { bestStores, storeById, storeId } = {}) {
  const badges = [];
  if (it.source === 'manual' && !it.productId) badges.push(`<span class="badge badge-muted">${t('手動')}</span>`);
  if (it.source === 'health') badges.push(`<span class="badge badge-muted">${t('健康提案')}</span>`);

  const best = (it.productId && bestStores?.get(it.productId)) || [];
  const elsewhere = storeId && best.length && !best.includes(storeId);
  const bestHtml = best.length
    ? `<span class="item-best" title="${esc(t('最安のお店'))}">${best
        .slice(0, 2)
        .map((sid) => storeBadgeHtml(storeById.get(sid)))
        .join('')}</span>`
    : '';

  return `
    <li class="item-row ${elsewhere ? 'is-elsewhere' : ''}">
      <button type="button" class="check" data-action="buy" data-id="${it.id}" aria-label="${t('{name}を購入済みにする', { name: esc(it.name) })}">${CHECK_SVG}</button>
      <button type="button" class="item-main" data-action="edit" data-id="${it.id}">
        <span class="item-name">${esc(it.name)}</span>
        ${badges.length ? `<span class="stock-meta">${badges.join('')}</span>` : ''}
      </button>
      ${bestHtml}
      <span class="item-qty">${it.quantity}</span>
    </li>`;
}

async function buy(id, state) {
  const row = document.querySelector(`.check[data-id="${id}"]`)?.closest('li');
  row?.classList.add('done');
  // チェックが付いたのが見えるよう少し待ってから消す
  await new Promise((r) => setTimeout(r, 180));
  const undo = await markPurchased(id);
  if (!undo) return;
  const actions = [];
  if (undo.item.productId) {
    actions.push({
      label: t('価格を記録'),
      onClick: () =>
        openPriceSheet({ productId: undo.item.productId, storeId: state.storeId ?? undefined, quantity: undo.item.quantity }),
    });
  }
  actions.push({ label: t('元に戻す'), onClick: () => undoPurchased(undo) });
  toast(t('「{name}」購入済み', { name: undo.item.name }), { actions });
}

/**
 * リストの項目を編集するシート。直した時点で保存する。
 * リストから外す時は、一覧でチェックを付ける
 */
function openItemSheet(item, state) {
  if (!item) return;
  const isTemp = !item.productId;
  const body = `
    <form novalidate>
      ${stepperField({ name: 'quantity', label: t('数量'), value: item.quantity })}
      ${isTemp ? categorySelect(state.categories, item.categoryId) : ''}
    </form>
    <div class="stack" style="margin-top:18px" ${isTemp ? '' : 'data-prices'}>
      ${isTemp ? `<button type="button" class="btn btn-block" data-add-price>${t('＋ 価格を記録')}</button>` : ''}
    </div>`;
  let stopPrices = null;
  const sheet = openSheet({
    title: item.name,
    body,
    onClose: () => {
      stopPrices?.();
      auto.flush();
    },
  });
  const form = sheet.el.querySelector('form');
  bindSteppers(form);
  const auto = bindAutosave(form, () => updateItem(item.id, formValues(form)), { onEnter: () => sheet.close() });

  // 商品に紐づく項目なら、お店ごとの価格をその場で見て直せるようにする
  const priceBox = sheet.el.querySelector('[data-prices]');
  if (priceBox) stopPrices = mountProductPrices(priceBox, item.productId, { addClass: 'btn btn-block' });

  // 手動で足した項目（商品マスタにない物）からも価格を記録できるようにする。カテゴリはリストで選んだ物を引き継ぐ
  sheet.el.querySelector('[data-add-price]')?.addEventListener('click', () => {
    const categoryId = form.elements.namedItem('categoryId')?.value ?? item.categoryId;
    sheet.close();
    openPriceSheet({
      productName: item.name,
      categoryId,
      storeId: state.storeId ?? undefined,
      onSaved: async (record) => {
        const p = await getProduct(record.productId);
        await updateItem(item.id, { productId: record.productId, categoryId: p?.categoryId ?? categoryId });
      },
    });
  });
}

/** 手動で追加するシート */
async function openAddSheet(state) {
  const body = `
    <form novalidate>
      <div class="field">
        <label for="f-name">${t('商品名')}</label>
        <input id="f-name" name="name" class="input" autocomplete="off" enterkeyhint="done">
        <p class="field-error" data-error-for="name"></p>
      </div>
      ${stepperField({ name: 'quantity', label: t('数量'), value: 1 })}
      ${categorySelect(state.categories, '')}
      <div class="form-actions">
        <button type="submit" class="btn btn-primary btn-block">${t('リストに追加')}</button>
      </div>
    </form>`;
  const sheet = openSheet({ title: t('リストに追加'), body });
  const form = sheet.el.querySelector('form');
  bindSteppers(form);
  bindErrorClear(form);
  form.elements.namedItem('name').focus();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = formValues(form);
    if (!v.name.trim()) {
      showErrors(form, { name: t('商品名を入力してください') });
      return;
    }
    const r = await addManualItem({ ...v, source: 'manual' });
    if (r.status === 'exists') {
      showErrors(form, { name: t('「{name}」はすでにリストにあります', { name: r.item.name }) });
      return;
    }
    sheet.close();
    toast(t('「{name}」を追加しました', { name: r.item.name }));
  });
}

function categorySelect(categories, selected) {
  return `
    <div class="field">
      <label for="f-categoryId">${t('カテゴリ')}</label>
      <select id="f-categoryId" name="categoryId" class="select">
        <option value="">${t('指定なし')}</option>
        ${categories.map((c) => `<option value="${c.id}" ${c.id === selected ? 'selected' : ''}>${esc(t(c.name))}</option>`).join('')}
      </select>
    </div>`;
}
