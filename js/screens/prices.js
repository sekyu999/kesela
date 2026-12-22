// ③ 価格：商品ごとのいちばん安いお店 → タップで店舗ごとの価格
import { watch } from '../ui/live.js';
import { openSheet } from '../ui/sheet.js';
import { stepperField, bindSteppers, bindErrorClear, formValues } from '../ui/form.js';
import { bindAutosave } from '../ui/autosave.js';
import { bindCatNav } from '../ui/catNav.js';
import { toast } from '../ui/toast.js';
import {
  listProducts,
  getProduct,
  saveProductOrder,
  saveProductBasics,
  startStockTracking,
  saveStockCounts,
  deleteProduct,
  countRelated,
} from '../data/productRepo.js';
import { listStores } from '../data/storeRepo.js';
import { listAllRecords, listByProduct, deletePriceRecord } from '../data/priceRepo.js';
import { listCategories } from '../data/categoryRepo.js';
import { compareStores, UNIT_BASE } from '../domain/pricing.js';
import { groupByCategory } from '../domain/shelf.js';
import { makeSortable, dragHandle } from '../ui/sortable.js';
import { openPriceSheet } from './priceSheet.js';
import { openAddStoreSheet } from './storesSheet.js';
import { storeBadgeHtml, storeDotsHtml } from '../ui/storeBadge.js';
import { esc } from '../lib/util.js';
import { t, money } from '../lib/i18n.js';

/** 価格の画面（買い物タブのセグメントから呼ばれる） */
export function mount(el) {
  el.innerHTML = `
    <div class="stack">
      <nav class="cat-nav" data-cat-nav hidden></nav>
      <div class="stack" data-body></div>
    </div>
    <button type="button" class="fab" data-action="add-product">${t('＋ 商品')}</button>`;
  const body = el.querySelector('[data-body]');
  const nav = bindCatNav(el);

  el.addEventListener('click', (e) => {
    const target = e.target.closest('[data-action]');
    if (!target) return;
    switch (target.dataset.action) {
      case 'detail':
        openProductPriceSheet(target.dataset.id);
        break;
      case 'add-product':
        openPriceSheet();
        break;
      case 'add-store':
        openAddStoreSheet();
        break;
    }
  });

  const stop = watch(
    () => Promise.all([listProducts(), listStores(), listAllRecords(), listCategories()]),
    ([products, stores, records, categories]) => {
      if (!stores.length || !products.length) {
        nav.update([]);
        body.innerHTML = stores.length
          ? `<div class="placeholder">${t('まだ商品がありません')}</div>`
          : `<button type="button" class="btn btn-block" data-action="add-store">${t('＋ お店')}</button>`;
        return;
      }

      const storeById = new Map(stores.map((s) => [s.id, s]));
      const byProduct = new Map();
      for (const r of records) {
        if (!byProduct.has(r.productId)) byProduct.set(r.productId, []);
        byProduct.get(r.productId).push(r);
      }

      const rowHtml = (p) => {
        const best = compareStores(byProduct.get(p.id) ?? []).rows.filter((r) => r.cheapest);
        const ids = [...new Set(best.map((r) => r.storeId))];
        const marks = ids.map((id) => storeById.get(id) ?? { name: t('削除された店舗'), colorIndex: 0 });
        // 最安のお店は商品名の前に出す。同じ値段のお店が何件あっても（価格がなくても）幅は同じにして、商品名の位置をそろえる
        return `<li data-id="${p.id}">
          ${dragHandle(esc(p.name))}
          <button type="button" class="row-button grow" data-action="detail" data-id="${p.id}">
            <span class="best-mark" title="${esc(t('最安のお店'))}">${marks.length > 1 ? storeDotsHtml(marks) : storeBadgeHtml(marks[0])}</span>
            <span class="grow compare-main"><span class="item-name item-name-sm">${esc(p.name)}</span></span>
            ${best.length ? priceBlock(best[0]) : `<span class="note">${t('記録なし')}</span>`}
            <span class="note">›</span></button></li>`;
      };

      // カテゴリごとにまとめ、カテゴリの中だけ並べ替えられるようにする
      const groups = groupByCategory(products, categories);
      nav.update(groups.map((g) => ({ id: g.categoryId ?? '', name: g.name })));
      body.innerHTML = groups
        .map(
          (g) => `<section data-cat="${g.categoryId ?? ''}">
            <h2 class="section-title">${esc(t(g.name))}</h2>
            <ul class="list price-list" data-sortable>${g.items.map(rowHtml).join('')}</ul>
          </section>`
        )
        .join('');
      body.querySelectorAll('[data-sortable]').forEach((list) => makeSortable(list, { onSort: saveProductOrder }));
    }
  );
  return () => {
    stop();
    nav.destroy();
  };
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
      const storeName = new Map(stores.map((s) => [s.id, s.name]));
      const { rows } = compareStores(records);
      const rowHtml = (r) => {
        const name = storeName.get(r.storeId) ?? t('削除された店舗');
        // メモと内容量は店名の下に小さく並べる（同じ店舗の複数の記録を見分けるため）
        const sub = [r.record.memo ? esc(r.record.memo) : '', r.record.packageContent ? contentLabel(r.record) : '']
          .filter(Boolean)
          .join(' · ');
        return `<li class="compare-row record-row ${r.cheapest ? 'is-cheapest' : ''}">
          <button type="button" class="row-button grow" data-record-edit="${esc(r.id)}" aria-label="${esc(t('{store}の価格を直す', { store: name }))}">
            <span class="grow compare-main">
              <span class="item-name item-name-sm">${esc(name)}${r.cheapest ? `<span class="badge">${t('最安')}</span>` : ''}</span>
              ${sub ? `<span class="note">${sub}</span>` : ''}
            </span>
            ${priceBlock(r)}
          </button>
          <button type="button" class="icon-btn" data-record-del="${esc(r.id)}" aria-label="${esc(t('{store}の価格を削除', { store: name }))}">${t('削除')}</button>
        </li>`;
      };
      box.innerHTML = `
        ${
          rows.length
            ? `<section>
                <h3 class="section-title">${t('店舗ごとの価格')}</h3>
                <ul class="list">${rows.map(rowHtml).join('')}</ul>
              </section>`
            : ''
        }
        <button type="button" class="${addClass}" data-record-add>${t('＋ 価格を記録')}</button>`;
    }
  );
}

/** 商品の価格シート。名前・カテゴリは直した時点で保存する */
export async function openProductPriceSheet(productId) {
  const [product, categories] = await Promise.all([getProduct(productId), listCategories()]);
  if (!product) return;
  let stop = null;
  const autos = [];
  // 在庫を管理しない商品は在庫タブに出てこないので、ここから在庫管理を始める・消すことができるようにする
  const priceOnly = product.trackStock === false;
  const sheet = openSheet({
    title: t('{name}の価格', { name: product.name }),
    body: `<form novalidate class="product-basics">
        <div class="field">
          <label for="f-pname">${t('商品名')}</label>
          <input id="f-pname" name="name" class="input" value="${esc(product.name)}" autocomplete="off" enterkeyhint="done">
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
      </form>
      <div class="stack" id="price-detail" style="margin-top:24px"></div>
      ${
        priceOnly
          ? `<div class="form-actions" data-price-only>
              <button type="button" class="btn btn-block" data-start-stock>${t('在庫管理を始める')}</button>
              <button type="button" class="btn-danger-text" data-del-product>${t('この商品を削除')}</button>
            </div>`
          : ''
      }`,
    onClose: () => {
      stop?.();
      autos.forEach((a) => a.flush());
    },
  });

  const basics = sheet.el.querySelector('form.product-basics');
  bindErrorClear(basics);
  autos.push(
    bindAutosave(
      basics,
      async () => {
        const v = formValues(basics);
        await saveProductBasics(productId, v);
        sheet.el.querySelector('.sheet-header h2').textContent = t('{name}の価格', { name: v.name.trim() });
      },
      { onEnter: () => sheet.close() }
    )
  );

  // 在庫管理を始めたら、ボタンの場所で現在・目標をそのまま入れられるようにする
  sheet.el.querySelector('[data-start-stock]')?.addEventListener('click', async () => {
    await startStockTracking(productId);
    const p = await getProduct(productId);
    const form = document.createElement('form');
    form.noValidate = true;
    form.style.marginTop = '24px';
    form.innerHTML = `<div class="stepper-pair">
      ${stepperField({ name: 'currentStock', label: t('現在'), value: p.currentStock })}
      ${stepperField({ name: 'targetStock', label: t('目標'), value: p.targetStock })}
    </div>`;
    sheet.el.querySelector('[data-price-only]').replaceWith(form);
    bindSteppers(form);
    bindErrorClear(form);
    autos.push(bindAutosave(form, () => saveStockCounts(productId, formValues(form)), { onEnter: () => sheet.close() }));
    toast(t('「{name}」を在庫に追加しました', { name: p.name }));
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
    await Promise.all(autos.splice(0).map((a) => a.flush())); // 削除のあとに保存が走らないように、先に終わらせる
    await deleteProduct(productId);
    sheet.close();
    toast(t('削除しました'));
  });

  stop = mountProductPrices(sheet.el.querySelector('#price-detail'), productId, { onMissing: () => sheet.close() });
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
 * 価格の表示：そのままの値段「780円」が大きく、内容量があれば「78円/100g」を小さく下に。
 * row は compareStores() の行（perItem・unit）。v1.10 までの記録（合計＋数量）も perItem で1つあたりになる
 */
function priceBlock(row) {
  return `<span class="compare-price">
    <span class="compare-main-price">${money(Math.round(row.perItem))}</span>
    ${row.unit ? `<span class="compare-sub">${money(row.unit.value)}${esc(slashUnit(row.unit))}</span>` : ''}</span>`;
}
