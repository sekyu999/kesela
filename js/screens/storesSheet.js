// お店の追加・編集（設定から開く。お店が1つもない時は価格の画面からも開く）
import { watch } from '../ui/live.js';
import { openSheet } from '../ui/sheet.js';
import { showErrors, bindErrorClear, formValues } from '../ui/form.js';
import { bindAutosave } from '../ui/autosave.js';
import { toast } from '../ui/toast.js';
import { ValidationError } from '../data/productRepo.js';
import {
  listStores,
  getStore,
  createStore,
  renameStore,
  deleteStore,
  countPriceRecordsOfStore,
  setStoreColor,
} from '../data/storeRepo.js';
import { storeBadgeHtml, colorPickerHtml } from '../ui/storeBadge.js';
import { PALETTE_SIZE } from '../domain/kakeibo.js';
import { esc } from '../lib/util.js';
import { t } from '../lib/i18n.js';

/** お店の一覧と追加 */
export function openStoresSheet() {
  let stop = null;
  const sheet = openSheet({
    title: t('お店'),
    body: `${addFormHtml()}<ul class="list" data-stores style="margin-top:20px" hidden></ul>`,
    onClose: () => stop?.(),
  });
  const listEl = sheet.el.querySelector('[data-stores]');
  bindAddForm(sheet.el.querySelector('form'));
  listEl.addEventListener('click', (e) => {
    const b = e.target.closest('[data-store]');
    if (b) openStoreSheet(b.dataset.store);
  });
  stop = watch(listStores, (stores) => {
    listEl.hidden = !stores.length;
    listEl.innerHTML = stores
      .map(
        (s) => `<li><button type="button" class="row-button" data-store="${s.id}">
          ${storeBadgeHtml(s)}<span class="grow">${esc(s.name)}</span><span class="note">›</span></button></li>`
      )
      .join('');
  });
}

/** お店を1つ足すだけのシート（価格の画面で、お店がまだない時） */
export function openAddStoreSheet({ onSaved } = {}) {
  const sheet = openSheet({ title: t('お店を追加'), body: addFormHtml() });
  const form = sheet.el.querySelector('form');
  bindAddForm(form, (store) => {
    sheet.close();
    onSaved?.(store);
  });
  form.elements.namedItem('name').focus();
}

function addFormHtml() {
  return `
    <form novalidate>
      <div class="field">
        <label for="f-storename">${t('店舗名')}</label>
        <div class="row">
          <input id="f-storename" name="name" class="input grow" autocomplete="off" enterkeyhint="done">
          <button type="submit" class="btn">${t('追加')}</button>
        </div>
        <p class="field-error" data-error-for="name"></p>
      </div>
    </form>`;
}

function bindAddForm(form, onSaved) {
  bindErrorClear(form);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const store = await createStore(formValues(form).name);
      form.reset();
      toast(t('「{name}」を追加しました', { name: store.name }));
      onSaved?.(store);
    } catch (err) {
      if (err instanceof ValidationError) showErrors(form, err.errors);
      else throw err;
    }
  });
}

/** 店舗の編集：名前・色・削除（直した時点で保存する） */
async function openStoreSheet(storeId) {
  const store = await getStore(storeId);
  if (!store) return;
  const sheet = openSheet({
    title: store.name,
    body: `
      <form novalidate>
        <div class="field">
          <label for="f-name">${t('店舗名')}</label>
          <input id="f-name" name="name" class="input" value="${esc(store.name)}" autocomplete="off" enterkeyhint="done">
          <p class="field-error" data-error-for="name"></p>
        </div>
      </form>
      <section style="margin-top:18px">
        <h3 class="section-title">${t('お店の色')}</h3>
        ${colorPickerHtml(store.colorIndex ?? 0, PALETTE_SIZE)}
      </section>
      <div class="form-actions"><button type="button" class="btn-danger-text" data-delete-store>${t('この店舗を削除')}</button></div>`,
    onClose: () => auto.flush(),
  });

  const form = sheet.el.querySelector('form');
  bindErrorClear(form);
  let deleted = false;
  const auto = bindAutosave(
    form,
    async () => {
      if (deleted) return;
      const { name } = formValues(form);
      await renameStore(storeId, name);
      sheet.el.querySelector('.sheet-header h2').textContent = name.trim();
    },
    { onEnter: () => sheet.close() }
  );

  sheet.el.querySelector('.color-pick').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-color]');
    if (!b) return;
    await setStoreColor(storeId, Number(b.dataset.color));
    sheet.el.querySelectorAll('[data-color]').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
  });

  sheet.el.querySelector('[data-delete-store]').addEventListener('click', async () => {
    const n = await countPriceRecordsOfStore(storeId);
    const msg =
      t('「{name}」を削除しますか？', { name: store.name }) +
      (n ? '\n' + t('この店舗の価格記録 {n}件も削除されます。', { n }) : '') +
      '\n' +
      t('この操作は取り消せません。');
    if (!window.confirm(msg)) return;
    deleted = true;
    await deleteStore(storeId);
    sheet.close();
    toast(t('店舗を削除しました'));
  });
}
