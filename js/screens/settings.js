// ⑤ 設定・バックアップ
// ・お店・カテゴリの管理、からだの情報
// ・バックアップの保存／復元（復元前に確認画面）
// ・すべてのデータの初期化
import { watch } from '../ui/live.js';
import { openSheet } from '../ui/sheet.js';
import { showErrors, bindErrorClear, formValues } from '../ui/form.js';
import { toast } from '../ui/toast.js';
import { getMeta, META } from '../data/metaRepo.js';
import { SYNC } from '../data/db.js';
import { syncAvailable, setSyncEnabled } from '../data/syncConfig.js';
import { syncNow, watchSyncState } from '../data/sync.js';
import { saveBackup, currentCounts, restoreBackup, resetAll } from '../data/backup.js';
import {
  listCategories,
  addCategory,
  updateCategory,
  deleteCategory,
  saveCategoryOrder,
  countProductsInCategory,
} from '../data/categoryRepo.js';
import { ValidationError } from '../data/productRepo.js';
import { parseBackup, BACKUP_TABLES } from '../domain/backupFormat.js';
import { makeSortable, dragHandle } from '../ui/sortable.js';
import { APP_VERSION } from '../lib/version.js';
import { openProfileSheet, profileSummary } from './profileSheet.js';
import { openStoresSheet } from './storesSheet.js';
import { bindAutosave } from '../ui/autosave.js';
import { iconPickerHtml, bindIconPickers, categoryMark, iconSvg } from '../ui/iconPicker.js';
import { CATEGORY_ICONS } from '../ui/categoryIcons.js';
import { colorPickerHtml, bindColorPicker } from '../ui/storeBadge.js';
import { categoryLook } from '../domain/categoryLook.js';
import { swatchColor, swatchInk, swatchVars } from '../ui/swatch.js';
import { START_OPTIONS, startScreen, setStartScreen } from '../ui/startScreen.js';
import { WEEK_OPTIONS, weekStart, setWeekStart } from '../ui/weekStart.js';
import { APP_ICONS, appIcon, setAppIcon } from '../ui/appIcon.js';
import { esc } from '../lib/util.js';
import { t, dateLong, LANG_OPTIONS, getLangPref, setLangPref } from '../lib/i18n.js';

export const title = '設定';

const TABLE_LABELS = {
  categories: 'カテゴリ',
  products: '商品',
  stores: '店舗',
  shoppingListItems: '買い物リスト',
  priceRecords: '価格記録',
  foodGroups: '食事グループ',
  plans: '家計の予定',
  transactions: '家計の記録',
  fixedCosts: '固定',
  expenseGroups: '家計のグループ',
  expenseCategories: '家計のカテゴリ',
};

export function mount(el) {
  el.innerHTML = `
    <div class="stack">
      ${syncSectionHtml()}
      <section>
        <h2 class="section-title">${t('バックアップ')}</h2>
        <ul class="list">
          <li><span class="grow">${t('最終バックアップ')}</span><span id="last-backup" class="num"></span></li>
        </ul>
        <div class="form-actions" style="margin-top:12px">
          <button type="button" class="btn btn-primary btn-block" data-action="backup">${t('バックアップを保存')}</button>
          <button type="button" class="btn btn-block" data-action="restore">${t('バックアップから復元')}</button>
          <input type="file" id="restore-file" accept="application/json,.json" hidden>
        </div>
      </section>

      <section>
        <h2 class="section-title">${t('起動時の画面')}</h2>
        <div class="segmented" role="radiogroup" aria-label="${t('起動時の画面')}">
          ${START_OPTIONS.map(
            (o) => `<button type="button" role="radio" data-start="${o.key}" aria-checked="false">${t(o.label)}</button>`
          ).join('')}
        </div>
      </section>

      <section>
        <h2 class="section-title">${t('カレンダーの始まり')}</h2>
        <div class="segmented" role="radiogroup" aria-label="${t('カレンダーの始まり')}">
          ${WEEK_OPTIONS.map((o) => `<button type="button" role="radio" data-week="${o.key}" aria-checked="false">${t(o.label)}</button>`).join('')}
        </div>
      </section>

      <section>
        <h2 class="section-title">${t('言語')}</h2>
        <div class="segmented lang-options" role="radiogroup" aria-label="${t('言語')}">
          ${LANG_OPTIONS.map(
            (o) => `<button type="button" role="radio" data-lang="${o.key}"${
              o.title ? ` title="${esc(t(o.title))}" aria-label="${esc(t(o.title))}"` : ` lang="${o.key}"`
            }>${esc(o.key === 'auto' ? t(o.label) : o.label)}</button>`
          ).join('')}
        </div>
      </section>

      <section>
        <h2 class="section-title">${t('アプリのアイコン')}</h2>
        <div class="icon-pick" role="radiogroup" aria-label="${t('アプリのアイコン')}">
          ${APP_ICONS.map(
            (o) => `<button type="button" role="radio" data-appicon="${o.key}" aria-checked="false" aria-label="${esc(t(o.label))}">
              <img src="icons/${o.key}/icon-192.png" alt="" width="56" height="56">
            </button>`
          ).join('')}
        </div>
      </section>

      <section>
        <h2 class="section-title">${t('からだの情報')}</h2>
        <ul class="list">
          <li><button type="button" class="row-button" data-action="profile">
            <span class="grow" id="profile-summary"></span><span class="note">›</span></button></li>
        </ul>
      </section>

      <section>
        <h2 class="section-title">${t('買い物')}</h2>
        <ul class="list">
          <li><button type="button" class="row-button" data-action="stores">
            <span class="grow">${t('お店')}</span><span class="note">›</span></button></li>
          <li><button type="button" class="row-button" data-action="categories">
            <span class="grow">${t('カテゴリ')}</span><span class="note">›</span></button></li>
        </ul>
      </section>

      <section>
        <h2 class="section-title">${t('初期化')}</h2>
        <button type="button" class="btn btn-block btn-danger" data-action="reset">${t('すべてのデータを消去')}</button>
      </section>

      <p class="note" style="text-align:center">KESELA ${esc(APP_VERSION)}<br>${t('健康 × 節約 × 楽')}<br>
        ${t('栄養データ：日本食品標準成分表（八訂）増補2023年（文部科学省）')}<br>
        ${t('栄養の目標：日本人の食事摂取基準（2025年版）（厚生労働省）')}</p>
    </div>
  `;

  // ---- 言語（選ぶと読み込み直して反映） ----
  const pref = getLangPref();
  el.querySelectorAll('[data-lang]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.lang === pref)));
  el.querySelector('.lang-options').addEventListener('click', (e) => {
    const b = e.target.closest('[data-lang]');
    if (b && b.dataset.lang !== pref) setLangPref(b.dataset.lang);
  });

  // ---- 起動時の画面・カレンダーの始まり・アプリのアイコン（どれも1つを選ぶボタン） ----
  const bindChoice = (attr, current, save) => {
    const buttons = [...el.querySelectorAll(`[data-${attr}]`)];
    const mark = () => buttons.forEach((b) => b.setAttribute('aria-checked', String(b.dataset[attr] === current())));
    buttons.forEach((b) =>
      b.addEventListener('click', () => {
        save(b.dataset[attr]);
        mark();
      })
    );
    mark();
  };
  bindChoice('start', startScreen, setStartScreen);
  bindChoice('week', () => (weekStart() === 1 ? 'mon' : 'sun'), setWeekStart);
  bindChoice('appicon', appIcon, setAppIcon);

  // ---- 操作 ----
  const fileInput = el.querySelector('#restore-file');
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    const result = parseBackup(await file.text());
    if (!result.ok) {
      openSheet({ title: t('読み込めませんでした'), body: `<p>${esc(t(result.key ?? result.error, result.params))}</p>` });
      return;
    }
    openRestoreConfirm(result, file.name);
  });

  el.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    switch (btn.dataset.action) {
      case 'backup':
        await doBackup();
        break;
      case 'restore':
        fileInput.click();
        break;
      case 'stores':
        openStoresSheet();
        break;
      case 'categories':
        openCategorySheet();
        break;
      case 'profile':
        openProfileSheet();
        break;
      case 'sync-start':
        openSyncStart();
        break;
      case 'sync-now':
        try {
          await syncNow();
          toast(t('同期しました'));
        } catch (err) {
          console.error(err);
          toast(t('同期できませんでした'));
        }
        break;
      case 'sync-stop':
        if (!window.confirm(t('この端末で同期をやめます。同期を始める前の、この端末のデータに戻ります（クラウドのデータは消えません）。よろしいですか？'))) return;
        setSyncEnabled(false);
        break;
      case 'reset':
        if (!window.confirm(t('すべてのデータ（商品・在庫・買い物リスト・店舗・価格記録）を消去します。よろしいですか？'))) return;
        if (!window.confirm(t('本当に消去しますか？この操作は取り消せません。') + '\n' + t('必要なら先にバックアップを保存してください。'))) return;
        await resetAll();
        toast(t('すべてのデータを消去しました'));
        break;
    }
  });

  const lastEl = el.querySelector('#last-backup');
  const stopSync = watchSyncState((st) => renderSyncState(el, st));
  const stopData = watch(
    () => Promise.all([currentCounts(), getMeta(META.lastBackupAt), getMeta(META.profile)]),
    ([counts, last, profile]) => {
      el.querySelector('#profile-summary').textContent = profileSummary(profile);
      lastEl.innerHTML = last ? esc(formatDateTime(last)) : `<span class="stale">${t('まだありません')}</span>`;
    }
  );
  return () => {
    stopSync();
    stopData();
  };
}

/** 同期の欄（データベースの URL が未設定の間は出さない） */
function syncSectionHtml() {
  if (!syncAvailable()) return '';
  if (!SYNC) {
    return `
      <section>
        <h2 class="section-title">${t('同期')}</h2>
        <div class="form-actions" style="margin-top:0">
          <button type="button" class="btn btn-primary btn-block" data-action="sync-start">${t('同期を始める')}</button>
        </div>
      </section>`;
  }
  return `
    <section>
      <h2 class="section-title">${t('同期')}</h2>
      <ul class="list">
        <li><span class="grow">${t('ログイン中')}</span><span id="sync-email" class="sub" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap"></span></li>
        <li><span class="grow">${t('状態')}</span><span id="sync-phase" class="sub" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap"></span></li>
      </ul>
      <div class="form-actions" style="margin-top:12px">
        <button type="button" class="btn btn-block" data-action="sync-now">${t('今すぐ同期')}</button>
        <button type="button" class="btn-danger-text" data-action="sync-stop">${t('この端末で同期をやめる')}</button>
      </div>
    </section>`;
}

const PHASE_LABELS = {
  'in-sync': '同期済み',
  pushing: '同期中…',
  pulling: '同期中…',
  offline: 'オフライン（つながったら同期します）',
  error: '同期できませんでした',
  initial: '準備中…',
  'not-in-sync': '同期待ち',
};

function renderSyncState(el, st) {
  const emailEl = el.querySelector('#sync-email');
  const phaseEl = el.querySelector('#sync-phase');
  if (!emailEl || !phaseEl) return;
  emailEl.textContent = st.email ?? t('ログインしていません');
  let label = t(PHASE_LABELS[st.phase] ?? '同期待ち');
  if (st.license && st.license !== 'ok') label = t('Dexie Cloud の利用期限が切れています');
  phaseEl.textContent = label;
  phaseEl.classList.toggle('stale', st.phase === 'error' || st.license !== 'ok');
  if (st.error) phaseEl.title = String(st.error.message ?? st.error);
}

/** 同期を始める前の説明 */
function openSyncStart() {
  const sheet = openSheet({
    title: t('同期を始める'),
    body: `
      <ul class="tips">
        <li>${t('クラウドにまだデータがなければ、この端末のデータをクラウドへ移します')}</li>
        <li>${t('2台目からは、クラウドのデータを使います。この端末の今のデータは消えずに残り、同期をやめると戻ります')}</li>
      </ul>
      <div class="form-actions">
        <button type="button" class="btn btn-block" data-backup-first>${t('先に今のデータをバックアップ')}</button>
        <button type="button" class="btn btn-primary btn-block" data-start>${t('ログインして同期を始める')}</button>
      </div>`,
  });
  sheet.el.querySelector('[data-backup-first]').addEventListener('click', doBackup);
  sheet.el.querySelector('[data-start]').addEventListener('click', () => setSyncEnabled(true));
}

async function doBackup() {
  try {
    const r = await saveBackup();
    if (r === 'shared') toast(t('バックアップを保存しました'));
    else if (r === 'downloaded') toast(t('バックアップをダウンロードしました'));
  } catch (err) {
    console.error(err);
    toast(t('バックアップを保存できませんでした'));
  }
}

/** 復元前の確認画面 */
async function openRestoreConfirm(result, fileName) {
  const now = await currentCounts();
  const sheet = openSheet({
    title: t('バックアップから復元'),
    body: `
      <p>${esc(t('ファイル：{name}', { name: fileName }))}</p>
      <p class="note">${esc(t('作成日時：{date}', { date: formatDateTime(result.backup.exportedAt) }))}</p>
      <table class="compare-table">
        <thead><tr><th></th><th>${t('今のデータ')}</th><th>${t('バックアップ')}</th></tr></thead>
        <tbody>
          ${BACKUP_TABLES.filter((name) => TABLE_LABELS[name]).map(
            (name) => `<tr><th>${t(TABLE_LABELS[name] ?? name)}</th><td>${now[name] ?? 0}</td><td>${result.counts[name]}</td></tr>`
          ).join('')}
        </tbody>
      </table>
      <p class="notice" style="margin-top:12px">${t('復元すると、今のデータはすべて消えてバックアップの内容に置き換わります。この操作は取り消せません。')}</p>
      ${SYNC ? `<p class="notice">${t('同期中なので、ほかの端末のデータも置き換わります。')}</p>` : ''}
      <div class="form-actions">
        <button type="button" class="btn btn-block" data-backup-first>${t('先に今のデータをバックアップ')}</button>
        <button type="button" class="btn btn-block btn-danger" data-restore>${t('上書きして復元する')}</button>
      </div>`,
  });
  sheet.el.querySelector('[data-backup-first]').addEventListener('click', doBackup);
  sheet.el.querySelector('[data-restore]').addEventListener('click', async () => {
    try {
      await restoreBackup(result.backup);
      sheet.close();
      toast(t('復元しました'));
    } catch (err) {
      console.error(err);
      toast(t('復元できませんでした。データは変更されていません'));
    }
  });
}

/** カテゴリの管理 */
function openCategorySheet() {
  let stop = null;
  const sheet = openSheet({
    title: t('カテゴリ'),
    body: `
      <form novalidate id="cat-add">
        <div class="field">
          <label for="f-name">${t('カテゴリを追加')}</label>
          <div class="row">
            <input id="f-name" name="name" class="input grow" placeholder="${t('例：冷凍食品')}" autocomplete="off">
            <button type="submit" class="btn">${t('追加')}</button>
          </div>
          <p class="field-error" data-error-for="name"></p>
        </div>
      </form>
      <section style="margin-top:20px">
        <h3 class="section-title">${t('並び順')}</h3>
        <ol class="list shelf-list" id="cat-list"></ol>
      </section>`,
    onClose: () => stop?.(),
  });

  const form = sheet.el.querySelector('#cat-add');
  bindErrorClear(form);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const c = await addCategory(formValues(form).name);
      form.reset();
      toast(t('「{name}」を追加しました', { name: c.name }));
    } catch (err) {
      if (err instanceof ValidationError) showErrors(form, err.errors);
      else throw err;
    }
  });

  const listEl = sheet.el.querySelector('#cat-list');
  let cats = [];
  makeSortable(listEl, { onSort: (ids) => saveCategoryOrder(ids) });
  listEl.addEventListener('click', async (e) => {
    const ed = e.target.closest('[data-edit]');
    if (ed) openCategoryEdit(cats.find((c) => c.id === ed.dataset.edit));
  });
  stop = watch(listCategories, (list) => {
    cats = list;
    listEl.innerHTML = list
      .map(
        (c) => `<li data-id="${c.id}">
          ${dragHandle(esc(t(c.name)))}
          <button type="button" class="row-button grow" data-edit="${c.id}">
            ${categoryMark(c)}<span class="grow">${esc(t(c.name))}</span><span class="note">›</span></button>
        </li>`
      )
      .join('');
  });
}

/** カテゴリの名前・アイコン・色（直した時点で保存する） */
async function openCategoryEdit(cat) {
  if (!cat) return;
  const used = await countProductsInCategory(cat.id);
  const look = categoryLook(cat);
  let deleted = false;
  const sheet = openSheet({
    title: t(cat.name),
    body: `
      <form novalidate>
        <div class="field">
          <label for="f-cname">${t('カテゴリ名')}</label>
          <input id="f-cname" name="name" class="input" value="${esc(cat.name)}" autocomplete="off" enterkeyhint="done">
          <p class="field-error" data-error-for="name"></p>
        </div>
        <div class="field">
          <span class="label">${t('色')}</span>
          <input type="hidden" name="colorIndex" value="${look.colorIndex}">
          ${colorPickerHtml(look.colorIndex)}
        </div>
        <div class="field" data-icon-field style="${swatchVars(look.colorIndex)}">
          <span class="label">${t('アイコン')}</span>
          ${iconPickerHtml({
            name: 'icon',
            items: Object.entries(CATEGORY_ICONS).map(([id, x]) => ({ id, label: t(x.label), mark: `<span class="mark">${iconSvg(id)}</span>` })),
            selected: look.icon,
            label: t('アイコン'),
            compact: true,
          })}
        </div>
        <div class="form-actions">
          <button type="button" class="btn-danger-text" data-del>${t('このカテゴリを削除')}</button>
        </div>
      </form>`,
    onClose: () => auto.flush(),
  });
  const form = sheet.el.querySelector('form');
  bindErrorClear(form);
  bindIconPickers(form);
  bindColorPicker(form, (i) => {
    const { style } = form.querySelector('[data-icon-field]');
    style.setProperty('--swatch', swatchColor(i));
    style.setProperty('--on-swatch', swatchInk(i));
  });
  const auto = bindAutosave(
    form,
    async () => {
      if (deleted) return;
      const v = formValues(form);
      await updateCategory(cat.id, v);
      sheet.el.querySelector('.sheet-header h2').textContent = v.name.trim();
    },
    { onEnter: () => sheet.close() }
  );
  form.querySelector('[data-del]').addEventListener('click', async () => {
    if (used) {
      showErrors(form, { name: t('このカテゴリの商品が{n}件あるため削除できません', { n: used }) });
      return;
    }
    if (!window.confirm(t('「{name}」を削除しますか？', { name: t(cat.name) }))) return;
    try {
      await deleteCategory(cat.id);
      deleted = true;
      sheet.close();
      toast(t('削除しました'));
    } catch (err) {
      if (err instanceof ValidationError) showErrors(form, err.errors);
      else throw err;
    }
  });
}

function formatDateTime(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return t('不明');
  const p = (n) => String(n).padStart(2, '0');
  return `${dateLong(`${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`)} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
