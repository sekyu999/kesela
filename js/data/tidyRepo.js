// 端末のデータの整理（使わなくなった項目を消す）と、家計のカテゴリが空の時の初期設定
import { db, DATA_TABLES, SCHEMA_VERSION, addDefaultExpenseCategories } from './db.js';
import { META } from './metaRepo.js';
import { tidyData } from '../domain/tidy.js';

/**
 * アプリを開いた時に呼ぶ。データの版が上がった時に1回だけ整理する。
 * 版の移行（db.version().upgrade）ではなく普通の書き込みで行うのは、同期中の端末でもクラウドに伝わるようにするため
 * @returns {Promise<number>} 直した・消した行の数
 */
export async function tidyDatabase() {
  let count = 0;
  const tables = DATA_TABLES.map((name) => db.table(name));
  await db.transaction('rw', [...tables, db.storeShelfOrders, db.meta], async () => {
    const version = (await db.meta.get('schemaVersion'))?.value ?? 0;
    if (version < SCHEMA_VERSION) {
      const before = {};
      for (const name of DATA_TABLES) before[name] = await db.table(name).toArray();
      const after = tidyData(before);
      for (const name of DATA_TABLES) {
        const old = new Map(before[name].map((r) => [r.id, JSON.stringify(r)]));
        const changed = after[name].filter((r) => JSON.stringify(r) !== old.get(r.id));
        const kept = new Set(after[name].map((r) => r.id));
        const gone = [...old.keys()].filter((id) => !kept.has(id));
        if (changed.length) await db.table(name).bulkPut(changed);
        if (gone.length) await db.table(name).bulkDelete(gone);
        count += changed.length + gone.length;
      }
      // お店ごとのカテゴリ順（v1.22 で廃止）と、リストで選んでいたお店（v1.23 で廃止）
      await db.storeShelfOrders.clear();
      await db.meta.delete(META.selectedStoreId);
      await db.meta.put({ key: 'schemaVersion', value: SCHEMA_VERSION });
    }
    await addDefaultExpenseCategories();
  });
  return count;
}
