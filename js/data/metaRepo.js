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
  selectedStoreId: 'selectedStoreId', // v1.22 まで：買い物リストで選んでいた店舗（今は使わない。復元・削除の時に消す）
  lastBackupAt: 'lastBackupAt', // 最後にバックアップを保存した日時
  profile: 'profile', // 栄養の目標に使う { sex, age, activity, menstruation }
  note: 'note', // 目標メモ { text, updatedAt }
  savingsGoal: 'savingsGoal', // 家計簿：今月ためたい額（円）
  reserve: 'reserve', // 家計簿：予備費の設定 { months, amount, startMonth }
  fixedGeneratedMonth: 'fixedGeneratedMonth', // 家計簿：固定費を記録に起こした最後の月（YYYY-MM）
};
