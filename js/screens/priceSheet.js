// 価格を記録するシート（買い物リスト・価格画面の両方から開く）
// v1.20：1つの店舗に何件でも記録できる。1つあたりの金額とメモを入れる（日付・買った数は入れない）
// v1.22：直す時は保存ボタンなし。直した時点で保存し、閉じれば終わり
import { openSheet } from '../ui/sheet.js';
import { bindErrorClear, showErrors, formValues } from '../ui/form.js';
import { bindAutosave } from '../ui/autosave.js';
import { bindSuggest } from '../ui/suggest.js';
import { toast } from '../ui/toast.js';
import { listProducts, getProduct, createProduct, ValidationError } from '../data/productRepo.js';
import { listCategories } from '../data/categoryRepo.js';
import { nameKey } from '../domain/product.js';
import { listStores } from '../data/storeRepo.js';
import { savePrice, getPriceRecord, listAllRecords } from '../data/priceRepo.js';
import { INPUT_UNITS } from '../domain/units.js';
import { newestFirst, validatePriceInput } from '../domain/pricing.js';
import { openAddStoreSheet } from './storesSheet.js';
import { esc, todayLocal } from '../lib/util.js';
import { t } from '../lib/i18n.js';

/**
 * 価格の記録シート。
 * recordId があればその1件を直す（自動保存）。なければ新しく足す（同じ店舗に何件でも足せる）
 * categoryId は、新しい商品を作る時に選んでおくカテゴリ（買い物リストで選んだ物を引き継ぐ）
 * @param {{ productId?: string, storeId?: string, recordId?: string, productName?: string, categoryId?: string,
 *           onSaved?: (record: object) => void }} [preset]
 */
export async function openPriceSheet(preset = {}) {
  const [products, stores, categories, editing, allRecords] = await Promise.all([
    listProducts(),
    listStores(),
    listCategories(),
    preset.recordId ? getPriceRecord(preset.recordId) : null,
    listAllRecords(),
  ]);
  // メモの候補は、これまでに自分が書いたメモから（新しい順）
  const memoSuggestions = [...new Set([...allRecords].sort(newestFirst).map((r) => r.memo).filter(Boolean))].slice(0, 20);

  if (stores.length === 0) {
    // お店が1つもない時は、その場で足してから続ける
    openAddStoreSheet({ onSaved: (store) => openPriceSheet({ ...preset, storeId: store.id }) });
    return;
  }

  const productId = editing?.productId ?? preset.productId ?? '';
  const storeId = editing?.storeId ?? preset.storeId ?? stores[0].id;
  const product = productId ? await getProduct(productId) : null;

  const body = `
    <form novalidate>
      <div class="field">
        <label for="f-productName">${t('商品')}</label>
        ${
          product
            ? `<input id="f-productName" class="input" value="${esc(product.name)}" disabled>
               <input type="hidden" name="productId" value="${product.id}">`
            : `<input id="f-productName" name="productName" class="input" autocomplete="off" value="${esc(preset.productName ?? '')}" enterkeyhint="next">`
        }
        <p class="field-error" data-error-for="productName"></p>
        <p class="field-error" data-error-for="productId"></p>
      </div>

      ${
        product
          ? ''
          : `<div data-new-product hidden>
               <div class="field">
                 <label for="f-newCategoryId">${t('カテゴリ')}</label>
                 <select id="f-newCategoryId" name="newCategoryId" class="select">
                   <option value="">${t('選んでください')}</option>
                   ${categories
                     .map((c) => `<option value="${c.id}" ${c.id === preset.categoryId ? 'selected' : ''}>${esc(t(c.name))}</option>`)
                     .join('')}
                 </select>
                 <p class="field-error" data-error-for="newCategoryId"></p>
               </div>
             </div>`
      }

      <div class="field">
        <label for="f-storeId">${t('店舗')}</label>
        <select id="f-storeId" name="storeId" class="select">
          ${stores.map((s) => `<option value="${s.id}" ${s.id === storeId ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}
        </select>
        <p class="field-error" data-error-for="storeId"></p>
      </div>

      <div class="field">
        <label for="f-price">${t('金額（税込）')}</label>
        <div class="row" style="align-items:center">
          <input id="f-price" name="price" class="input grow" inputmode="numeric" pattern="[0-9]*" autocomplete="off" placeholder="${t('例：228')}">
          <span>${t('円')}</span>
        </div>
        <p class="field-error" data-error-for="price"></p>
      </div>

      <div class="field">
        <label for="f-packageContent">${t('入っている量')} <span class="optional">${t('任意')}</span></label>
        <div class="row">
          <input id="f-packageContent" name="packageContent" class="input grow" inputmode="decimal" autocomplete="off">
          <select name="packageContentUnit" class="select" style="width:96px" aria-label="${t('内容量の単位')}">
            ${INPUT_UNITS.map((u) => `<option value="${u}">${esc(t(u))}</option>`).join('')}
          </select>
        </div>
        <p class="field-error" data-error-for="packageContent"></p>
      </div>

      <div class="field">
        <label for="f-priceMemo">${t('メモ')} <span class="optional">${t('任意')}</span></label>
        <input id="f-priceMemo" name="memo" class="input" autocomplete="off" maxlength="40"
               placeholder="${t('例：200gの方・特売')}" enterkeyhint="done">
        <p class="field-error" data-error-for="memo"></p>
      </div>

      ${
        editing
          ? ''
          : `<div class="form-actions">
               <button type="submit" class="btn btn-primary btn-block">${t('記録する')}</button>
             </div>`
      }
    </form>
  `;

  const title = editing ? t('価格を直す') : product ? t('{name}の価格', { name: product.name }) : t('商品と価格を追加');
  let auto = null;
  const sheet = openSheet({ title, body, onClose: () => auto?.flush() });
  const form = sheet.el.querySelector('form');
  bindErrorClear(form);

  const field = (name) => form.elements.namedItem(name);
  const nameInput = field('productName');
  const newBox = form.querySelector('[data-new-product]');
  // 候補は入力欄の下に出す（キーボードの上ではなく、画面の中に最大3件）
  bindSuggest(field('memo'), () => memoSuggestions);
  if (nameInput) bindSuggest(nameInput, () => products.map((p) => p.name));

  // ---- 直す：その記録の内容を入れて、直した時点で保存する ----
  if (editing) {
    // v1.10 までの記録は合計額＋数量なので、1つあたりに直して出す
    field('price').value = Math.round(editing.price / (editing.quantity || 1));
    field('packageContent').value = editing.packageContent ?? '';
    field('packageContentUnit').value = editing.packageContentUnit ?? product?.packageContentUnit ?? 'g';
    field('memo').value = editing.memo ?? '';
    auto = bindAutosave(
      form,
      async () => {
        await savePrice(formValues(form), editing.id);
      },
      { onEnter: () => sheet.close() }
    );
    return;
  }

  // ---- 新しく足す ----
  /** 入れた名前に合う商品（無ければ null） */
  function findByName(name) {
    const key = nameKey(name ?? '');
    return key ? (products.find((p) => nameKey(p.name) === key) ?? null) : null;
  }

  /** 商品に合わせて、内容量（商品に登録した量）と、新しい商品のカテゴリの欄を出し入れする */
  function syncProduct() {
    const p = product ?? findByName(nameInput.value);
    if (p && !field('price').value) {
      field('packageContent').value = p.packageContent ?? '';
      field('packageContentUnit').value = p.packageContentUnit ?? 'g';
    }
    if (newBox) newBox.hidden = !nameInput.value.trim() || !!p;
  }
  nameInput?.addEventListener('input', syncProduct);
  syncProduct();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const values = formValues(form);
      if (!values.productId) {
        const name = String(values.productName ?? '').trim();
        const found = findByName(name);
        if (found) values.productId = found.id;
        else {
          // 名前が未登録なら「在庫を管理しない商品」としてその場で作る。
          // 価格が不正な時に商品だけ残らないよう、全部の欄を確かめてから作る
          const checked = validatePriceInput({ ...values, productId: 'new', quantity: 1, purchasedAt: todayLocal() });
          const errors = checked.ok ? {} : { ...checked.errors };
          if (!name) errors.productName = '商品名を入力してください';
          else if (!values.newCategoryId) errors.newCategoryId = 'カテゴリを選んでください';
          if (Object.keys(errors).length) throw new ValidationError(errors);
          const made = await createProduct({
            name,
            categoryId: values.newCategoryId,
            currentStock: 0,
            targetStock: 0,
            trackStock: false,
            packageContent: values.packageContent,
            packageContentUnit: values.packageContentUnit,
          }).catch((err) => {
            if (err instanceof ValidationError && err.errors.name) throw new ValidationError({ productName: err.errors.name });
            throw err;
          });
          values.productId = made.id;
        }
      }
      const record = await savePrice(values);
      sheet.close();
      toast(t('価格を記録しました'));
      preset.onSaved?.(record);
    } catch (err) {
      if (err instanceof ValidationError) showErrors(form, err.errors);
      else {
        console.error(err);
        toast(t('記録できませんでした'));
      }
    }
  });
}
