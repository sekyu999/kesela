// 店舗の読み書き
// カテゴリの並びは店舗ごとに持たず、メインのカテゴリの並びに合わせる（v1.22）。
// 以前の売り場順（storeShelfOrders）は読まないが、古いバックアップを扱えるようテーブルは残している
import { db } from './db.js';
import { newId, nowIso } from '../lib/util.js';
import { nameKey } from '../domain/product.js';
import { ValidationError } from './productRepo.js';
import { PALETTE_SIZE } from '../domain/kakeibo.js';

/** v1.21 までに自分で並べた順のまま。その後に足した店舗は後ろ */
export function listStores() {
  return db.stores
    .toArray()
    .then((l) =>
      l.sort(
        (a, b) =>
          (a.sortOrder ?? Infinity) - (b.sortOrder ?? Infinity) ||
          String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? ''))
      )
    );
}

export function getStore(id) {
  return db.stores.get(id);
}

function checkName(raw) {
  const name = String(raw ?? '').trim();
  if (!name) throw new ValidationError({ name: '店舗名を入力してください' });
  if (name.length > 30) throw new ValidationError({ name: '30文字以内にしてください' });
  return name;
}

async function assertUnique(name, exceptId) {
  const key = nameKey(name);
  const dup = await db.stores.filter((s) => s.id !== exceptId && nameKey(s.name) === key).first();
  if (dup) throw new ValidationError({ name: '同じ名前の店舗がすでにあります' });
}

export async function createStore(rawName) {
  const name = checkName(rawName);
  let store;
  await db.transaction('rw', db.stores, async () => {
    await assertUnique(name);
    // 登録順に色を割り当てる（あとから変えられる）
    const used = await db.stores.count();
    store = { id: newId(), name, colorIndex: used % PALETTE_SIZE, sortOrder: used + 1, createdAt: nowIso() };
    await db.stores.add(store);
  });
  return store;
}

/** お店の色を変える */
export async function setStoreColor(id, colorIndex) {
  await db.stores.update(id, { colorIndex: Number(colorIndex) || 0 });
}

export async function renameStore(id, rawName) {
  const name = checkName(rawName);
  await db.transaction('rw', db.stores, async () => {
    await assertUnique(name, id);
    await db.stores.update(id, { name });
  });
}

/** 店舗を削除する。売り場順とその店舗の価格記録も削除する */
export async function deleteStore(id) {
  await db.transaction('rw', db.stores, db.storeShelfOrders, db.priceRecords, db.meta, async () => {
    await db.storeShelfOrders.where('storeId').equals(id).delete();
    await db.priceRecords.where('storeId').equals(id).delete();
    await db.stores.delete(id);
    const sel = await db.meta.get('selectedStoreId');
    if (sel?.value === id) await db.meta.delete('selectedStoreId');
  });
}

export async function countPriceRecordsOfStore(id) {
  // 商品ごとに1件として数える（v1.10 までの履歴が残っていても重ねて数えない）
  const list = await db.priceRecords.where('storeId').equals(id).toArray();
  return new Set(list.map((r) => r.productId)).size;
}
