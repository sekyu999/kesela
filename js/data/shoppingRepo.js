// 買い物リストの読み書き
import { db } from './db.js';
import { newId, nowIso } from '../lib/util.js';
import { planRefresh } from '../domain/shoppingList.js';
import { nameKey } from '../domain/product.js';

/**
 * @typedef {Object} ShoppingListItem
 * @property {string} id
 * @property {string|null} productId   商品マスタにない物は null
 * @property {string} name
 * @property {number} quantity
 * @property {string|null} categoryId
 * @property {'auto'|'manual'|'health'} source  どこから追加されたか
 * @property {string} createdAt
 * @property {string} updatedAt
 */

export function listItems() {
  return db.shoppingListItems.toArray();
}

/**
 * 「リストを更新」。在庫を見て不足品を追加する。
 * @returns {Promise<{added:number, updated:number}>}
 */
export async function refreshFromStock() {
  return db.transaction('rw', db.products, db.shoppingListItems, async () => {
    const [products, items] = await Promise.all([db.products.toArray(), db.shoppingListItems.toArray()]);
    const { toAdd, toUpdate } = planRefresh(products, items);
    const t = nowIso();
    await db.shoppingListItems.bulkAdd(
      toAdd.map((a) => ({
        id: newId(),
        ...a,
        source: 'auto',
        createdAt: t,
        updatedAt: t,
      }))
    );
    for (const u of toUpdate) await db.shoppingListItems.update(u.id, { ...u.changes, updatedAt: t });
    return { added: toAdd.length, updated: toUpdate.filter((u) => 'quantity' in u.changes).length };
  });
}

/**
 * 手動で追加する（健康提案からの追加もこれを使う）。
 * 商品マスタに同じ名前の商品があれば、その商品として追加する（価格を記録できるように）。
 * 商品マスタには登録しない。
 * @param {{name:string, quantity?:number, categoryId?:string|null, source?:'manual'|'health'}} input
 * @returns {Promise<{status:'added'|'exists', item:ShoppingListItem}>}
 */
export async function addManualItem(input) {
  const name = String(input.name ?? '').trim();
  if (!name) throw new Error('商品名を入力してください');
  const quantity = Math.min(999, Math.max(1, Math.floor(Number(input.quantity) || 1)));

  return db.transaction('rw', db.products, db.shoppingListItems, async () => {
    const key = nameKey(name);
    const items = await db.shoppingListItems.toArray();
    const dup = items.find((i) => nameKey(i.name) === key);
    if (dup) return { status: 'exists', item: dup };

    const product = await db.products.filter((p) => nameKey(p.name) === key).first();
    const t = nowIso();
    /** @type {ShoppingListItem} */
    const item = product
      ? {
          id: newId(),
          productId: product.id,
          name: product.name,
          quantity,
          categoryId: product.categoryId,
          source: input.source ?? 'manual',
          createdAt: t,
          updatedAt: t,
        }
      : {
          id: newId(),
          productId: null,
          name,
          quantity,
          categoryId: input.categoryId || null,
          source: input.source ?? 'manual',
          createdAt: t,
          updatedAt: t,
        };
    await db.shoppingListItems.add(item);
    return { status: 'added', item };
  });
}

/** 数量・カテゴリ・結びつける商品を変更する */
export async function updateItem(id, changes) {
  const next = { updatedAt: nowIso() };
  if ('quantity' in changes) next.quantity = Math.min(999, Math.max(1, Math.floor(Number(changes.quantity) || 1)));
  if ('categoryId' in changes) next.categoryId = changes.categoryId || null;
  // 手動で足した項目から価格を記録した時に、その商品と結びつける
  if ('productId' in changes && changes.productId) {
    next.productId = changes.productId;
  }
  await db.shoppingListItems.update(id, next);
}

/**
 * 購入済みにする（リストから消す）。在庫数は変えない。不足があれば次の更新でまた入る
 * @returns {Promise<ShoppingListItem|null>} 消した項目（取り消しは undoPurchased に渡す）
 */
export async function markPurchased(id) {
  return db.transaction('rw', db.shoppingListItems, async () => {
    const item = await db.shoppingListItems.get(id);
    if (!item) return null;
    await db.shoppingListItems.delete(id);
    return item;
  });
}

/** 購入済みの取り消し（markPurchased の戻り値を渡す） */
export async function undoPurchased(item) {
  if (item) await db.shoppingListItems.put(item);
}
