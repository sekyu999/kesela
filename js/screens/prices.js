// ③ 店舗・価格
// 上部の切り替えで「価格比較」と「店舗」を行き来する。
// 価格比較：商品ごとの最安店舗 → タップで店舗ごとの価格（店舗ごとに1件）
// 店舗：店舗の登録・名前変更・売り場順の設定・削除
import { watch } from '../ui/live.js';
import { openSheet } from '../ui/sheet.js';
import { showErrors, bindErrorClear, formValues } from '../ui/form.js';
import { toast } from '../ui/toast.js';
import { listProducts, getProduct, saveProductOrder, saveProductBasics, deleteProduct, countRelated, ValidationError } from '../data/productRepo.js';
import {
  listStores,
  getStore,
  createStore,
  renameStore,
  deleteStore,
  countPriceRecordsOfStore,
  getOrderedCategories,
  saveShelfOrder,
  setStoreColor,
  saveStoreOrder,
} from '../data/storeRepo.js';
import { listAllRecords, listByProduct, deletePriceRecord } from '../data/priceRepo.js';
import { listCategories } from '../data/categoryRepo.js';
import { compareStores, UNIT_BASE } from '../domain/pricing.js';
import { makeSortable, dragHandle } from '../ui/sortable.js';
import { openPriceSheet } from './priceSheet.js';
import { storeBadgeHtml, colorPickerHtml } from '../ui/storeBadge.js';
import { PALETTE_SIZE } from '../domain/kakeibo.js';
import { esc } from '../lib/util.js';
import { t, money } from '../lib/i18n.js';

export const title = '店舗・価格';

/** 価格比較の画面（在庫タブのセグメントから呼ばれる） */
export function mountCompare(el) {
  el.innerHTML = `<div class="stack" id="tab-body"></div>
    <button type="button" class="fab" data-action="add-product">${t('＋ 商品')}</button>`;
  bindActions(el);
  return renderCompare(el.querySelector('#tab-body'));
}

/** お店の画面（在庫タブのセグメントから呼ばれる） */
export function mountStores(el) {
  el.innerHTML = `<div class="stack" id="tab-body"></div>
    <button type="button" class="fab" data-action="fab-store">${t('＋ 店舗')}</button>`;
  bindActions(el);
  return renderStores(el.querySelector('#tab-body'));
}

/** 両方の画面で使うタップの処理 */
function bindActions(el) {
  el.addEventListener('click', (e) => {
    const target = e.target.closest('[data-action]');
    if (!target) return;
    const id = target.dataset.id;
    switch (target.dataset.action) {
      case 'fab-store':
        openAddStoreSheet();
        break;
      case 'go-stores':
        location.hash = '#/stores';
        break;
      case 'detail':
        openProductPriceSheet(id);
        break;
      case 'store':
        openStoreSheet(id);
        break;
      case 'add-product':
        openPriceSheet();
        break;
    }
  });
}

// ===================== 価格比較 =====================

function renderCompare(body) {
  return watch(
    () => Promise.all([listProducts(), listStores(), listAllRecords(), listCategories()]),
    ([products, stores, records, categories]) => {
      if (stores.length === 0) {
        body.innerHTML = `
          <div class="placeholder">
            <p>${t('まず、よく行くお店を登録してください。')}</p>
            <p style="margin-top:12px">${t('上の「お店」から登録してください。')}</p>
          </div>`;
        return;
      }
      if (products.length === 0) {
        body.innerHTML = `<div class="placeholder">${t('「在庫」タブで商品を登録するか、右下の「＋ 商品」で在庫を管理しない商品を追加すると、ここで価格を比べられます。')}</div>`;
        return;
      }

      const storeById = new Map(stores.map((s) => [s.id, s]));
      const byProduct = new Map();
      for (const r of records) {
        if (!byProduct.has(r.productId)) byProduct.set(r.productId, []);
        byProduct.get(r.productId).push(r);
      }

      const rowHtml = (p) => {
        const cmp = compareStores(byProduct.get(p.id) ?? []);
        if (cmp.mode === 'none') {
          return `<li data-id="${p.id}">
            ${dragHandle(esc(p.name))}
            <button type="button" class="row-button grow" data-action="detail" data-id="${p.id}">
              <span class="grow">${esc(p.name)}</span><span class="note">${t('記録なし')} ›</span></button></li>`;
        }
        const best = cmp.rows.filter((r) => r.cheapest);
        const top = best[0];
        // 最安のお店は商品名の前に色＋頭文字で出す（行を増やさない）
        const marks = [...new Set(best.map((b) => b.storeId))]
          .slice(0, 2)
          .map((id) => storeBadgeHtml(storeById.get(id) ?? { name: t('削除された店舗'), colorIndex: 0 }))
          .join('');
        return `<li data-id="${p.id}">
          ${dragHandle(esc(p.name))}
          <button type="button" class="row-button grow" data-action="detail" data-id="${p.id}">
            <span class="best-mark" title="${esc(t('最安のお店'))}">${marks}</span>
            <span class="grow compare-main">
              <span class="item-name item-name-sm">${esc(p.name)}</span>
              ${cmp.rows.length > 1 ? `<span class="note">${t('{n}件の記録', { n: cmp.rows.length })}</span>` : ''}
            </span>
            ${priceBlock(top, p)}
            <span class="note">›</span></button></li>`;
      };

      // カテゴリごとにまとめ、カテゴリの中だけ並べ替えられるようにする
      const groups = categories
        .map((c) => ({ c, items: products.filter((p) => p.categoryId === c.id) }))
        .filter((g) => g.items.length);
      const known = new Set(categories.map((c) => c.id));
      const rest = products.filter((p) => !known.has(p.categoryId));

      body.innerHTML = `
        ${groups
          .map(
            (g) => `<section>
              <h2 class="section-title list-head">${esc(g.c.name)}</h2>
              <ul class="list price-list" data-sortable>${g.items.map(rowHtml).join('')}</ul>
            </section>`
          )
          .join('')}
        ${
          rest.length
            ? `<section><h2 class="section-title list-head">${t('その他')}</h2>
                <ul class="list price-list" data-sortable>${rest.map(rowHtml).join('')}</ul></section>`
            : ''
        }`;

      body.querySelectorAll('[data-sortable]').forEach((list) => makeSortable(list, { onSort: saveProductOrder }));
    }
  );
}

/**
 * 店舗ごとの価格の一覧（編集・追加つき）を、渡した箱の中に描く部品。
 * 価格タブの詳細シートと、買い物リストの項目シートの両方から使う。
 * 戻り値は購読をやめる関数。
 */
export function mountProductPrices(box, productId, { onMissing, addClass = 'btn btn-primary btn-block' } = {}) {
  box.addEventListener('click', async (e) => {
    if (e.target.closest('[data-record-add]')) {
      openPriceSheet({ productId });
      return;
    }
    const edit = e.target.closest('[data-record-edit]');
    if (edit) {
      openPriceSheet({ productId, recordId: edit.dataset.recordEdit });
      return;
    }
    const del = e.target.closest('[data-record-del]');
    if (del && window.confirm(t('この価格を削除しますか？'))) {
      await deletePriceRecord(del.dataset.recordDel);
      toast(t('削除しました'));
    }
  });

  return watch(
    () => Promise.all([listByProduct(productId), listStores(), getProduct(productId)]),
    ([records, stores, p]) => {
      if (!p) {
        onMissing?.();
        return;
      }
      const unit = esc(t(p.inventoryUnit));
      const storeName = new Map(stores.map((s) => [s.id, s.name]));
      const cmp = compareStores(records);

      const modeNote =
        cmp.mode === 'unit'
          ? t('内容量をもとに<strong>{unit}</strong>の価格で比べています。', { unit: esc(unitLabel(cmp.rows[0].unit)) })
          : cmp.mode === 'item'
            ? t('<strong>1{unit}あたり</strong>の価格で比べています。', { unit }) +
              (cmp.rows.length > 1 ? t('店舗で容量が違う場合は、内容量も記録すると実質の安さで比べられます。') : '')
            : '';

      box.innerHTML = `
        ${
          cmp.mode === 'none'
            ? `<p class="placeholder">${t('まだ記録がありません。')}</p>`
            : `
          <section>
            <h3 class="section-title">${t('店舗ごとの価格')}</h3>
            <ul class="list">
              ${cmp.rows
                .map((r) => {
                  const name = storeName.get(r.storeId) ?? t('削除された店舗');
                  // メモと内容量は商品名の下に小さく並べる（同じ店舗の複数の記録を見分けるため）
                  const sub = [r.record.memo ? esc(r.record.memo) : '', r.record.packageContent ? contentLabel(r.record) : '']
                    .filter(Boolean)
                    .join(' · ');
                  return `<li class="compare-row record-row ${r.cheapest ? 'is-cheapest' : ''}">
                    <button type="button" class="row-button grow" data-record-edit="${esc(r.id)}" aria-label="${esc(t('{store}の価格を直す', { store: name }))}">
                      <span class="grow compare-main">
                        <span class="item-name item-name-sm">${esc(name)}${r.cheapest ? `<span class="badge">${t('最安')}</span>` : ''}</span>
                        ${sub ? `<span class="note">${sub}</span>` : ''}
                      </span>
                      ${priceBlock(r, p)}
                    </button>
                    <button type="button" class="icon-btn" data-record-del="${esc(r.id)}" aria-label="${esc(t('{store}の価格を削除', { store: name }))}">${t('削除')}</button>
                  </li>`;
                })
                .join('')}
            </ul>
            <p class="note" style="margin-top:6px">${modeNote}</p>
          </section>`
        }
        <button type="button" class="${addClass}" data-record-add>${t('＋ 価格を記録')}</button>`;
    }
  );
}

export async function openProductPriceSheet(productId) {
  const [product, categories] = await Promise.all([getProduct(productId), listCategories()]);
  if (!product) return;
  let stop = null;
  // 在庫を管理しない商品は在庫タブに出てこないので、ここから消せるようにする
  const canDelete = product.trackStock === false;
  const sheet = openSheet({
    title: t('{name}の価格', { name: product.name }),
    body: `<form novalidate class="product-basics">
        <div class="field">
          <label for="f-pname">${t('商品名')}</label>
          <input id="f-pname" name="name" class="input" value="${esc(product.name)}" autocomplete="off">
          <p class="field-error" data-error-for="name"></p>
        </div>
        <div class="field">
          <label for="f-pcat">${t('カテゴリ')}</label>
          <select id="f-pcat" name="categoryId" class="select">
            <option value="">${t('指定なし')}</option>
            ${categories
              .map((c) => `<option value="${c.id}" ${c.id === product.categoryId ? 'selected' : ''}>${esc(t(c.name))}</option>`)
              .join('')}
          </select>
        </div>
        <div class="field">
          <label for="f-punit">${t('数える単位')}</label>
          <input id="f-punit" name="inventoryUnit" class="input" value="${esc(product.inventoryUnit ?? '')}" autocomplete="off">
          <p class="field-error" data-error-for="inventoryUnit"></p>
        </div>
        <div class="form-actions">
          <button type="submit" class="btn btn-primary btn-block">${t('保存')}</button>
        </div>
      </form>
      <div class="stack" id="price-detail"></div>
      ${
        canDelete
          ? `<div class="form-actions"><button type="button" class="btn-danger-text" data-del-product>${t('この商品を削除')}</button></div>`
          : ''
      }`,
    onClose: () => stop?.(),
  });

  const basics = sheet.el.querySelector('form.product-basics');
  bindErrorClear(basics);
  basics.addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = formValues(basics);
    try {
      await saveProductBasics(productId, v);
      sheet.el.querySelector('.sheet-header h2').textContent = t('{name}の価格', { name: v.name.trim() });
      toast(t('保存しました'));
    } catch (err) {
      if (err instanceof ValidationError) showErrors(basics, err.errors);
      else throw err;
    }
  });

  sheet.el.querySelector('[data-del-product]')?.addEventListener('click', async () => {
    const rel = await countRelated(productId);
    const extra = [];
    if (rel.listItems) extra.push(t('買い物リストの項目 {n}件', { n: rel.listItems }));
    if (rel.priceRecords) extra.push(t('価格の記録 {n}件', { n: rel.priceRecords }));
    const msg =
      t('「{name}」を削除しますか？', { name: product.name }) +
      (extra.length ? '\n' + t('{items}も一緒に削除されます。', { items: extra.join(t('、')) }) : '') +
      '\n' +
      t('この操作は取り消せません。');
    if (!window.confirm(msg)) return;
    stop?.();
    stop = null;
    await deleteProduct(productId);
    sheet.close();
    toast(t('削除しました'));
  });

  stop = mountProductPrices(sheet.el.querySelector('#price-detail'), productId, { onMissing: () => sheet.close() });
}

/** 比べ方の説明文で使う見出し（100gあたり・1個あたり）。英語では per 100g・per pc */
function unitLabel(u) {
  const base = UNIT_BASE[u.unit];
  return base === 1 ? t('1{unit}あたり', { unit: t(u.unit) }) : t('{amount}{unit}あたり', { amount: base, unit: t(u.unit) });
}

/** 「/100g」「/個」。英語では /100g・/pc */
function slashUnit(u) {
  const base = UNIT_BASE[u.unit];
  return `/${base === 1 ? '' : base}${t(u.unit)}`;
}

/** 内容量「1,000g」 */
function contentLabel(r) {
  return `${r.packageContent.toLocaleString('ja-JP')}${esc(t(r.packageContentUnit))}`;
}

/**
 * 価格の表示：そのままの値段「780円/パック」が大きく、内容量があれば「78円/100g」を小さく下に。
 * row は compareStores() の行（perItem・unit）。v1.10 までの記録（合計＋数量）も perItem で1つあたりになる
 */
function priceBlock(row, product) {
  const per = `/${esc(t(product.inventoryUnit))}`;
  const sub = row.unit
    ? `<span class="compare-sub"><span class="cp-num">${money(row.unit.value)}</span><span class="cp-unit">${esc(slashUnit(row.unit))}</span></span>`
    : '';
  // 「780円」と「/パック」を分け、単位の幅を固定する。
  // こうしないと「個」と「パック」で数字の右端がずれる
  return `<span class="compare-price">
    <span class="compare-main-price"><span class="cp-num">${money(Math.round(row.perItem))}</span><small class="cp-unit">${per}</small></span>
    ${sub}</span>`;
}

// ===================== 店舗 =====================

function renderStores(body) {
  return watch(
    async () => {
      const stores = await listStores();
      const counts = await Promise.all(stores.map((s) => countPriceRecordsOfStore(s.id)));
      return stores.map((s, i) => ({ ...s, records: counts[i] }));
    },
    (stores) => {
      body.innerHTML = stores.length
        ? `<ul class="list store-list">${stores
            .map(
              (s) => `<li data-id="${s.id}">
                ${dragHandle(esc(s.name))}
                <button type="button" class="row-button" data-action="store" data-id="${s.id}">
                ${storeBadgeHtml(s)}
                <span class="grow">${esc(s.name)}<span class="note" style="display:block">${t('価格記録 {n}件', { n: s.records })}</span></span>
                <span class="note">›</span></button></li>`
            )
            .join('')}</ul>`
        : `<div class="placeholder">${t('右下の「＋ 店舗」から、よく行くお店を登録してください。')}</div>`;
      const list = body.querySelector('.store-list');
      if (list) makeSortable(list, { onSort: saveStoreOrder });
    }
  );
}

function openAddStoreSheet() {
  const sheet = openSheet({
    title: t('店舗を登録'),
    body: `
      <form novalidate>
        <div class="field">
          <label for="f-name">${t('店舗名')}</label>
          <input id="f-name" name="name" class="input" placeholder="${t('例：〇〇スーパー 駅前店')}" autocomplete="off" enterkeyhint="done">
          <p class="field-error" data-error-for="name"></p>
        </div>
        <div class="form-actions"><button type="submit" class="btn btn-primary btn-block">${t('登録')}</button></div>
      </form>`,
  });
  const form = sheet.el.querySelector('form');
  bindErrorClear(form);
  form.elements.namedItem('name').focus();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const store = await createStore(formValues(form).name);
      sheet.close();
      toast(t('「{name}」を登録しました', { name: store.name }));
    } catch (err) {
      if (err instanceof ValidationError) showErrors(form, err.errors);
      else throw err;
    }
  });
}

/** 店舗の編集：名前・売り場順・削除 */
async function openStoreSheet(storeId) {
  const store = await getStore(storeId);
  if (!store) return;
  let stop = null;
  const sheet = openSheet({
    title: store.name,
    body: `
      <form novalidate id="rename-form">
        <div class="field">
          <label for="f-name">${t('店舗名')}</label>
          <div class="row">
            <input id="f-name" name="name" class="input grow" value="${esc(store.name)}" autocomplete="off">
            <button type="submit" class="btn">${t('変更')}</button>
          </div>
          <p class="field-error" data-error-for="name"></p>
        </div>
      </form>
      <section style="margin-top:18px">
        <h3 class="section-title">${t('お店の色')}</h3>
        ${colorPickerHtml(store.colorIndex ?? 0, PALETTE_SIZE)}
      </section>
      <section style="margin-top:24px">
        <h3 class="section-title">${t('カテゴリの順番')}</h3>
        <ol class="list shelf-list" id="shelf"></ol>
      </section>
      <div class="form-actions"><button type="button" class="btn-danger-text" data-delete-store>${t('この店舗を削除')}</button></div>`,
    onClose: () => stop?.(),
  });

  const form = sheet.el.querySelector('#rename-form');
  bindErrorClear(form);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await renameStore(storeId, formValues(form).name);
      sheet.el.querySelector('.sheet-header h2').textContent = formValues(form).name.trim();
      toast(t('店舗名を変更しました'));
    } catch (err) {
      if (err instanceof ValidationError) showErrors(form, err.errors);
      else throw err;
    }
  });

  sheet.el.querySelector('.color-pick').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-color]');
    if (!b) return;
    await setStoreColor(storeId, Number(b.dataset.color));
    sheet.el.querySelectorAll('[data-color]').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
  });

  const shelfEl = sheet.el.querySelector('#shelf');
  makeSortable(shelfEl, { onSort: (ids) => saveShelfOrder(storeId, ids) });
  stop = watch(
    () => getOrderedCategories(storeId),
    (cats) => {
      shelfEl.innerHTML = cats
        .map(
          (c, i) => `<li data-id="${c.id}">
            ${dragHandle(esc(t(c.name)))}
            <span class="shelf-no">${i + 1}</span>
            <span class="grow">${esc(t(c.name))}</span>
          </li>`
        )
        .join('');
    }
  );

  sheet.el.querySelector('[data-delete-store]').addEventListener('click', async () => {
    const n = await countPriceRecordsOfStore(storeId);
    const msg =
      t('「{name}」を削除しますか？', { name: store.name }) +
      (n ? '\n' + t('この店舗の価格記録 {n}件も削除されます。', { n }) : '') +
      '\n' +
      t('この操作は取り消せません。');
    if (!window.confirm(msg)) return;
    await deleteStore(storeId);
    sheet.close();
    toast(t('店舗を削除しました'));
  });
}
