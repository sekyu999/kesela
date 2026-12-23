// データの整理：今のアプリで使っていない項目・行を取り除き、足りない項目を埋める。純粋な関数。
// バックアップの版10への変換、書き出し、端末のデータの整理（js/data/tidyRepo.js）の3か所で同じものを使う。
// 何度通しても結果は同じ。知らない項目（同期用の部品が付ける物など）は触らない
import { categoryLook } from './categoryLook.js';
import { fillCategoryColors } from './kakeibo.js';
import { byPlanOrder } from './plans.js';

/** 使わなくなった項目（テーブル → 項目名） */
const DROP = {
  // 数える単位（v1.22 で廃止）、在庫の自動減少（v1.2 で廃止）、購入済み抑制（v1.10 で廃止）
  products: ['inventoryUnit', 'stockUpdatedOn', 'autoAddSuppressed'],
  // 単位、常に同じ値の状態、productId の有無で分かる種類
  shoppingListItems: ['unit', 'status', 'type'],
  // 使っていないレシート名、常に1の数量（1でない古い記録は、先に1つあたりの金額に直す）
  priceRecords: ['rawName', 'quantity'],
  // 済みにした予定は消すので、印は要らない（v1.4.2）
  plans: ['done'],
  // 収入のカテゴリをなくしたので種類は要らない
  expenseCategories: ['type'],
  // 色は並び順から決める（v1.25）
  expenseGroups: ['colorIndex'],
  // 記録に店舗を付ける機能は作っていない
  transactions: ['storeId'],
  // 固定費はカテゴリを持たない（v1.15）
  fixedCosts: ['categoryId'],
};

/** テーブルごとの、足りない項目を埋める処理（渡された行はコピーなので書き換えてよい） */
const FILL = {
  categories: (r) => Object.assign(r, categoryLook(r)),
  products: (r) => {
    r.trackStock ??= true;
  },
  priceRecords: (r) => {
    if (r.quantity > 1) r.price = Math.round(r.price / r.quantity);
    r.memo ??= null;
  },
  plans: (r) => {
    r.memo ??= '';
    r.url ??= '';
  },
  expenseCategories: (r) => {
    r.groupId ??= null;
  },
  transactions: (r) => {
    r.reserve ??= false;
  },
  fixedCosts: (r) => {
    r.colorIndex ??= 0;
    r.samples ??= {};
    r.everyMonths ??= 1;
    r.spread ??= true;
  },
};

/**
 * @param {Record<string, Array>} data テーブル名 → 行の配列
 * @returns {Record<string, Array>} 整理した新しいデータ（元のデータは変えない）
 */
export function tidyData(data) {
  const out = {};
  for (const [table, rows] of Object.entries(data)) {
    if (!Array.isArray(rows)) {
      out[table] = rows; // 形がおかしい物は、あとの検証で止める
      continue;
    }
    out[table] = rows
      // 収入のカテゴリは使っていない（収入は固定収入だけ）
      .filter((r) => !(table === 'expenseCategories' && r?.type === 'income'))
      .map((r) => {
        if (!r || typeof r !== 'object') return r;
        const next = { ...r };
        FILL[table]?.(next);
        for (const key of DROP[table] ?? []) delete next[key];
        return next;
      });
  }
  if (Array.isArray(out.plans)) fillPlanOrder(out.plans);
  if (Array.isArray(out.expenseCategories)) {
    const rows = (list) => (Array.isArray(list) ? list.filter((r) => r && typeof r === 'object') : []);
    fillCategoryColors(rows(out.expenseCategories), rows(out.expenseGroups));
  }
  return out;
}

/** 並び順のない予定がある月は、今の見た目の順に番号を振る */
function fillPlanOrder(plans) {
  const months = new Map();
  for (const p of plans) {
    if (!p) continue;
    const key = p.month ?? '';
    if (!months.has(key)) months.set(key, []);
    months.get(key).push(p);
  }
  for (const list of months.values()) {
    if (list.every((p) => p.sortOrder != null)) continue;
    list.sort(byPlanOrder).forEach((p, i) => (p.sortOrder = i + 1));
  }
}
