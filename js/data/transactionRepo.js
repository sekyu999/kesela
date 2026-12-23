// 家計簿の記録（実際に発生した収入・支出）の読み書き
import { db } from './db.js';
import { newId, nowIso } from '../lib/util.js';
import { validateTransactionInput, monthRange } from '../domain/kakeibo.js';
import { fixedRowMonth } from '../domain/fixedCost.js';
import { ValidationError } from './productRepo.js';

/** その月の記録（日付の新しい順） */
export async function listByMonth(month) {
  const { from, to } = monthRange(month);
  const rows = await db.transactions.where('date').between(from, to, true, true).toArray();
  return rows.sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
}

/** メモの付いた記録（メモの候補を選ぶのに使う） */
export function listMemoRows() {
  return db.transactions.filter((r) => !!r.memo).toArray();
}

/** 予備費から出した記録（全期間。残りの計算に使う。件数は多くならない） */
export function listReserveRows() {
  return db.transactions.filter((r) => !!r.reserve).toArray();
}

/** 月の範囲の記録（年間グラフ用） */
export async function listBetween(fromMonth, toMonth) {
  const from = monthRange(fromMonth).from;
  const to = monthRange(toMonth).to;
  return db.transactions.where('date').between(from, to, true, true).toArray();
}

export function getTransaction(id) {
  return db.transactions.get(id);
}

/** 保存（id がなければ新規）。入力が不正なら ValidationError */
export async function saveTransaction(id, raw) {
  const r = validateTransactionInput(raw);
  if (!r.ok) throw new ValidationError(r.errors);
  const now = nowIso();
  const old = id ? await db.transactions.get(id) : null;
  const row = {
    id: id ?? newId(),
    ...r.value,
    // 固定費から作られた記録は、金額を直しても「固定」のまま
    source: old?.source === 'fixed' ? 'fixed' : r.value.source,
    fixedCostId: old?.fixedCostId ?? r.value.fixedCostId,
    createdAt: old?.createdAt ?? now,
    updatedAt: now,
  };
  await db.transactions.put(row);
  return row;
}

/** 記録を消す。固定費から入った記録なら、その月には入れ直さないよう固定費に印を付ける */
export async function deleteTransaction(id) {
  await db.transaction('rw', db.transactions, db.fixedCosts, async () => {
    const row = await db.transactions.get(id);
    await setSkipped(row, true);
    await db.transactions.delete(id);
  });
}

/** 消した記録を元に戻す（「元に戻す」用） */
export async function restoreTransaction(row) {
  await db.transaction('rw', db.transactions, db.fixedCosts, async () => {
    await setSkipped(row, false);
    await db.transactions.put(row);
  });
}

async function setSkipped(row, skipped) {
  const month = fixedRowMonth(row?.id);
  const fc = month && row.fixedCostId ? await db.fixedCosts.get(row.fixedCostId) : null;
  if (!fc) return;
  const others = (fc.skipMonths ?? []).filter((m) => m !== month);
  await db.fixedCosts.update(fc.id, { skipMonths: skipped ? [...others, month].sort() : others });
}
