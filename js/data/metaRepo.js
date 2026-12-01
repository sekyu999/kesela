// アプリの設定値など（キーと値の組）の読み書き
import { db } from './db.js';

export async function getMeta(key, fallback = null) {
  const row = await db.meta.get(key);
  return row ? row.value : fallback;
}

export async function setMeta(key, value) {
  await db.meta.put({ key, value });
}

/** よく使うキー */
export const META = {
  selectedStoreId: 'selectedStoreId', // 買い物リストで選んでいる店舗
  lastBackupAt: 'lastBackupAt', // 最後にバックアップを保存した日時
  profile: 'profile', // 栄養の目標に使う { sex, age, activity, menstruation }
  note: 'note', // 目標メモ { text, updatedAt }
  savingsGoal: 'savingsGoal', // 家計簿：今月ためたい額（円）
  reserve: 'reserve', // 家計簿：予備費の設定 { months, amount, startMonth }
  reserveUses: 'reserveUses', // 家計簿：月ごとに予備費から回した額 { 'YYYY-MM': 円 }
  fixedGeneratedMonth: 'fixedGeneratedMonth', // 家計簿：固定費を記録に起こした最後の月（YYYY-MM）
};
