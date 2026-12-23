// バックアップ JSON の形式・検証・移行。画面や DB には依存しない純粋な関数。
//
// 形式：
// {
//   "app": "kesela",            … 旧名 yuteli のバックアップも読める
//   "schemaVersion": 1,            … データ構造の版。構造を変えたら上げて MIGRATIONS に変換を書く
//   "exportedAt": "2026-10-30T…",
//   "data": { "categories": [...], "products": [...], … }
// }

import { splitCategories, mergeCategories, reorganizeCategories } from './categories.js';
import { PALETTE_SIZE } from './kakeibo.js';
import { tidyData } from './tidy.js';
import { newId } from '../lib/util.js';

export const APP_ID = 'kesela';
/** 以前のアプリ名（この名前のバックアップも読み込める） */
export const OLD_APP_IDS = ['yuteli'];
export const CURRENT_SCHEMA_VERSION = 13;

/**
 * 読み込み失敗の結果。error は日本語の文（テスト・ログ用）、
 * key と params は画面で今の言語にする用（t(key, params)）
 */
function fail(key, params) {
  const error = params ? key.replace(/\{(\w+)\}/g, (m, k) => (k in params ? String(params[k]) : m)) : key;
  return { ok: false, error, key, params };
}

const isStr = (v) => typeof v === 'string' && v.length > 0;
const isStrOrNull = (v) => v === null || v === undefined || typeof v === 'string';
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isCount = (v) => Number.isInteger(v) && v >= 0;
const isAmount = (v) => isNum(v) && v >= 0;
const isBoolOrNone = (v) => v === undefined || typeof v === 'boolean';
const isNumOrNone = (v) => v === undefined || isNum(v);
const isMonth = (v) => v === null || v === undefined || /^\d{4}-(0[1-9]|1[0-2])$/.test(v);
const isKind = (v) => v === 'expense' || v === 'income';

/** テーブルごとの必須項目チェック。問題があれば理由を返す */
const RULES = {
  categories: (r) =>
    !isStr(r.name)
      ? 'name'
      : !isNum(r.defaultOrder)
        ? 'defaultOrder'
        : !isStrOrNull(r.icon)
          ? 'icon'
          : !isNumOrNone(r.colorIndex)
            ? 'colorIndex'
            : null,
  products: (r) =>
    !isStr(r.name)
      ? 'name'
      : !isStrOrNull(r.categoryId)
        ? 'categoryId'
        : !isAmount(r.currentStock)
          ? 'currentStock'
          : !isCount(r.targetStock)
            ? 'targetStock'
            : !isBoolOrNone(r.trackStock)
              ? 'trackStock'
              : null,
  stores: (r) =>
    !isStr(r.name) ? 'name' : !isNumOrNone(r.colorIndex) ? 'colorIndex' : !isNumOrNone(r.sortOrder) ? 'sortOrder' : null,
  shoppingListItems: (r) =>
    !isStr(r.name) ? 'name' : !isNum(r.quantity) ? 'quantity' : !isStrOrNull(r.productId) ? 'productId' : null,
  foodGroups: (r) =>
    !isStr(r.name)
      ? 'name'
      : !Array.isArray(r.members) || r.members.some((m) => !m || !isStr(m.productId))
        ? 'members'
        : !r.consumption || typeof r.consumption !== 'object'
          ? 'consumption'
          : null,
  plans: (r) =>
    !isStr(r.title)
      ? 'title'
      : r.kind !== 'buy' && r.kind !== 'do'
        ? 'kind'
        : !isAmount(r.price)
          ? 'price'
          : !(r.month === null || r.month === undefined || /^\d{4}-\d{2}$/.test(r.month))
            ? 'month'
            : !isStrOrNull(r.url)
              ? 'url'
              : null,
  expenseGroups: (r) =>
    !isStr(r.name) ? 'name' : !isNumOrNone(r.colorIndex) ? 'colorIndex' : !isNum(r.sortOrder) ? 'sortOrder' : null,
  expenseCategories: (r) =>
    !isStr(r.name) ? 'name' : !isNum(r.defaultOrder) ? 'defaultOrder' : !isStrOrNull(r.groupId) ? 'groupId' : !isNumOrNone(r.colorIndex) ? 'colorIndex' : null,
  transactions: (r) =>
    !isKind(r.type)
      ? 'type'
      : !isAmount(r.amount)
        ? 'amount'
        : !/^\d{4}-\d{2}-\d{2}$/.test(String(r.date))
          ? 'date'
          : !isStrOrNull(r.categoryId)
            ? 'categoryId'
            : !isStrOrNull(r.fixedCostId)
              ? 'fixedCostId'
              : !isBoolOrNone(r.reserve)
                ? 'reserve'
                : null,
  fixedCosts: (r) =>
    !isStr(r.name)
      ? 'name'
      : !isKind(r.type)
        ? 'type'
        : !isAmount(r.amount)
          ? 'amount'
          : !isStrOrNull(r.categoryId)
            ? 'categoryId'
            : !isNumOrNone(r.colorIndex)
              ? 'colorIndex'
              : !isNumOrNone(r.everyMonths)
                ? 'everyMonths'
                : !isBoolOrNone(r.spread)
                  ? 'spread'
                  : !(r.skipMonths === undefined || (Array.isArray(r.skipMonths) && r.skipMonths.every(isStr)))
                    ? 'skipMonths'
                  : !(r.samples === undefined || (r.samples && typeof r.samples === 'object'))
                    ? 'samples'
                    : !isMonth(r.startMonth)
                      ? 'startMonth'
                      : !isMonth(r.endMonth)
                        ? 'endMonth'
                        : null,
  priceRecords: (r) =>
    !isStr(r.productId)
      ? 'productId'
      : !isStr(r.storeId)
        ? 'storeId'
        : !isNum(r.price)
          ? 'price'
          : !isStr(r.purchasedAt)
            ? 'purchasedAt'
            : null,
};

export const BACKUP_TABLES = Object.keys(RULES);

/**
 * 古い版のバックアップを今の版に変換する関数。
 * 例：版2で項目を追加したら  2: (b) => { …版1→版2の変換… ; return b; }
 */
const MIGRATIONS = {
  // 版1 → 版2：商品に毎日の量・栄養データなどを追加。設定（プロフィール）欄を追加
  2: (b) => {
    for (const p of b.data.products ?? []) {
      p.consumption ??= { breakfast: 0, lunch: 0, dinner: 0 };
      p.gramsPerUnit ??= null;
      p.nutrition ??= null;
      p.stockUpdatedOn ??= (b.exportedAt ?? '').slice(0, 10) || null;
    }
    b.settings ??= {};
    return b;
  },
  // 版2 → 版3：食事グループを追加。「・」区切りの初期カテゴリを分け、缶詰を追加
  3: (b) => {
    b.data.foodGroups ??= [];
    if (Array.isArray(b.data.categories) && Array.isArray(b.data.storeShelfOrders ?? [])) {
      const r = splitCategories({ categories: b.data.categories, storeShelfOrders: b.data.storeShelfOrders ?? [] }, newId);
      b.data.categories = r.categories;
      b.data.storeShelfOrders = r.storeShelfOrders;
    }
    return b;
  },
  // 版3 → 版4：家計を追加。分けたカテゴリをまとめ直す。商品に並び順を付ける
  4: (b) => {
    b.data.plans ??= [];
    const r = mergeCategories({
      categories: b.data.categories ?? [],
      storeShelfOrders: b.data.storeShelfOrders ?? [],
      products: b.data.products ?? [],
      shoppingListItems: b.data.shoppingListItems ?? [],
    });
    Object.assign(b.data, {
      categories: r.categories,
      storeShelfOrders: r.storeShelfOrders,
      shoppingListItems: r.shoppingListItems,
    });
    const sorted = [...r.products].sort((x, y) => String(x.name).localeCompare(String(y.name), 'ja'));
    b.data.products = sorted.map((p, i) => ({ ...p, sortOrder: p.sortOrder ?? i + 1 }));
    return b;
  },
  // 版5 → 版6：家計簿を追加。店舗に色、商品に「在庫を管理するか」を足す
  6: (b) => {
    for (const t of ['expenseCategories', 'transactions', 'fixedCosts']) b.data[t] ??= [];
    (b.data.stores ?? []).forEach((s2, i) => {
      s2.colorIndex ??= i % PALETTE_SIZE;
    });
    for (const p of b.data.products ?? []) p.trackStock ??= true;
    return b;
  },
  // 版7 → 版8：使っていない予算（budgets）をやめる
  8: (b) => {
    delete b.data.budgets;
    return b;
  },
  // 版8 → 版9：家計のカテゴリのグループを追加
  9: (b) => {
    b.data.expenseGroups ??= [];
    return b;
  },
  // 版9 → 版10：使わなくなった項目・お店ごとのカテゴリ順を取り除く（js/domain/tidy.js）
  10: (b) => {
    delete b.data.storeShelfOrders;
    b.data = tidyData(b.data);
    return b;
  },
  // 版10 → 版11：家計のグループの色をなくした（版13 で戻したので、今は整理だけ）
  11: (b) => {
    b.data = tidyData(b.data);
    return b;
  },
  // 版11 → 版12：家計のカテゴリが、また1つずつ色を持つ（版9 までの色があれば、それを使う）
  12: (b) => {
    b.data = tidyData(b.data);
    return b;
  },
  // 版12 → 版13：家計のグループも、また色を持つ（なければ並び順の色を入れる）
  13: (b) => {
    b.data = tidyData(b.data);
    return b;
  },
  // 版6 → 版7：固定費に色と12か月の金額、お店に並び順
  7: (b) => {
    (b.data.stores ?? []).forEach((x, i) => {
      x.sortOrder ??= i + 1;
    });
    (b.data.fixedCosts ?? []).forEach((x, i) => {
      x.colorIndex ??= i % PALETTE_SIZE;
      x.samples ??= {};
    });
    return b;
  },
  // 版4 → 版5：カテゴリを組み直す（v1.12）
  5: (b) => {
    if (!Array.isArray(b.data.categories) || !b.data.categories.length) return b;
    const r = reorganizeCategories(
      {
        categories: b.data.categories,
        storeShelfOrders: b.data.storeShelfOrders ?? [],
        products: b.data.products ?? [],
        shoppingListItems: b.data.shoppingListItems ?? [],
      },
      newId
    );
    Object.assign(b.data, r);
    return b;
  },
};

/** バックアップ用のオブジェクトを作る（settings：プロフィールなどの設定）。使わない項目は書き出さない */
export function buildBackup(data, exportedAt, settings = {}) {
  const out = { app: APP_ID, schemaVersion: CURRENT_SCHEMA_VERSION, exportedAt, settings, data: {} };
  const tidy = tidyData(data);
  for (const t of BACKUP_TABLES) out.data[t] = tidy[t] ?? [];
  return out;
}

/**
 * 読み込んだ文字列を検証し、今の版に変換する。
 * @param {string} text
 * @returns {{ ok: true, backup: object, counts: Record<string, number> } | { ok: false, error: string, key: string, params?: object }}
 */
export function parseBackup(text) {
  let obj;
  try {
    obj = JSON.parse(text);
  } catch {
    return fail('JSON として読み込めませんでした。ファイルが壊れているか、別のファイルです。');
  }
  if (!obj || typeof obj !== 'object' || (obj.app !== APP_ID && !OLD_APP_IDS.includes(obj.app))) {
    return fail('KESELA のバックアップファイルではありません。');
  }
  if (!Number.isInteger(obj.schemaVersion) || obj.schemaVersion < 1) {
    return fail('バックアップの版が読み取れません。');
  }
  if (obj.schemaVersion > CURRENT_SCHEMA_VERSION) {
    return fail('このバックアップは新しい版のアプリで作られています。アプリを最新にしてから読み込んでください。');
  }
  if (!obj.data || typeof obj.data !== 'object') {
    return fail('データ部分がありません。');
  }

  // 版を順に上げる
  let backup = structuredClone(obj);
  for (let v = backup.schemaVersion + 1; v <= CURRENT_SCHEMA_VERSION; v++) {
    backup = MIGRATIONS[v](backup);
    backup.schemaVersion = v;
  }

  const counts = {};
  for (const t of BACKUP_TABLES) {
    const rows = backup.data[t] ?? [];
    if (!Array.isArray(rows)) return fail('「{table}」の形式が正しくありません。', { table: t });
    const ids = new Set();
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (!r || typeof r !== 'object' || !isStr(r.id)) return fail('「{table}」の{n}件目に ID がありません。', { table: t, n: i + 1 });
      if (ids.has(r.id)) return fail('「{table}」に同じ ID が重複しています。', { table: t });
      ids.add(r.id);
      const bad = RULES[t](r);
      if (bad) return fail('「{table}」の{n}件目の「{field}」が正しくありません。', { table: t, n: i + 1, field: bad });
    }
    backup.data[t] = rows;
    counts[t] = rows.length;
  }
  if (counts.categories === 0) return fail('カテゴリが1件もありません。');
  if (backup.settings !== undefined && (typeof backup.settings !== 'object' || backup.settings === null)) {
    return fail('設定の形式が正しくありません。');
  }
  if (backup.settings?.note !== undefined && typeof backup.settings.note !== 'string') {
    return fail('設定の形式が正しくありません。');
  }
  backup.settings ??= {};

  return { ok: true, backup, counts };
}

/** バックアップのファイル名（kesela-backup-20261030-1953.json） */
export function backupFileName(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `kesela-backup-${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}.json`;
}
