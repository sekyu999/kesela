// 固定費の読み書きと、毎月の自動計上
import { db } from './db.js';
import { newId, nowIso } from '../lib/util.js';
import { validateFixedCostInput, rowsToCreate, monthsToGenerate, futureMonths, fixedRowId, monthlyAmount } from '../domain/fixedCost.js';
import { monthRange } from '../domain/kakeibo.js';
import { thisMonth } from '../domain/plans.js';
import { getMeta, setMeta, META } from './metaRepo.js';
import { ValidationError } from './productRepo.js';

export async function listFixedCosts() {
  const all = await db.fixedCosts.toArray();
  return all.sort((a, b) => (b.amount || 0) - (a.amount || 0) || a.name.localeCompare(b.name, 'ja'));
}

export function getFixedCost(id) {
  return db.fixedCosts.get(id);
}

/** 保存（id がなければ新規）。入力が不正なら ValidationError */
export async function saveFixedCost(id, raw) {
  const r = validateFixedCostInput(raw, thisMonth());
  if (!r.ok) throw new ValidationError(r.errors);
  const now = nowIso();
  const old = id ? await db.fixedCosts.get(id) : null;
  const row = { id: id ?? newId(), ...r.value, skipMonths: old?.skipMonths ?? [], createdAt: old?.createdAt ?? now, updatedAt: now };
  await db.fixedCosts.put(row);
  // 先の月の分は作り直す（過ぎた月と今月は事実として残す）
  await clearFutureRows(row.id);
  // 足した・直したらその場で今月と先の月の記録に入れる（月初を待たずに「使っていいお金」に反映される）
  await generateFixedRows();
  return row;
}

/** その固定費から作った、来月より先の記録を消す（金額や間隔を直した時に作り直すため） */
async function clearFutureRows(fixedCostId, month = thisMonth()) {
  const after = monthRange(month).to;
  await db.transactions
    .where('fixedCostId')
    .equals(fixedCostId)
    .filter((r) => String(r.date ?? '') > after)
    .delete();
}

/**
 * その固定費から作られた、直近 months か月の金額（新しい順）。年平均を出すのに使う
 * @returns {Promise<Array<{month:string, amount:number}>>}
 */
export async function pastAmounts(fixedCostId, months = 12) {
  const rows = await db.transactions.where('fixedCostId').equals(fixedCostId).toArray();
  return rows
    .map((r) => ({ month: String(r.date).slice(0, 7), amount: Number(r.amount) || 0 }))
    .sort((a, b) => b.month.localeCompare(a.month))
    .slice(0, months);
}

/** その固定費から作られた記録の件数 */
export async function countGeneratedRows(fixedCostId) {
  return db.transactions.where('fixedCostId').equals(fixedCostId).count();
}

/**
 * 固定費を削除する。
 * @param {boolean} alsoRows すでに記録された分も消すか（残す＝実際に払った事実として残る）
 */
export async function deleteFixedCost(id, alsoRows) {
  const after = monthRange(thisMonth()).to;
  await db.transaction('rw', db.fixedCosts, db.transactions, async () => {
    const name = (await db.fixedCosts.get(id))?.name ?? '';
    if (alsoRows) await db.transactions.where('fixedCostId').equals(id).delete();
    else {
      // 先の月の分はまだ起きていないので消す。過ぎた月と今月は事実として残す
      await db.transactions
        .where('fixedCostId')
        .equals(id)
        .filter((r) => String(r.date ?? '') > after)
        .delete();
      await db.transactions.where('fixedCostId').equals(id).modify((r) => {
          // 固定費が消えると何の支払いか分からなくなるので、名前をメモに残す
          r.memo = [name, r.memo].filter(Boolean).join(' ').slice(0, 200);
          r.fixedCostId = null;
          r.source = 'manual';
        });
    }
    await db.fixedCosts.delete(id);
  });
}

/** 今月分の記録を、今の固定費の金額に合わせ直す（「今月分にも反映する」ボタン） */
export async function applyToMonth(fixedCostId, month) {
  await db.transaction('rw', db.fixedCosts, db.transactions, async () => {
    const fc = await db.fixedCosts.get(fixedCostId);
    if (!fc) return;
    const id = fixedRowId(fixedCostId, month);
    if (await db.transactions.get(id)) {
      await db.transactions.update(id, { amount: monthlyAmount(fc), updatedAt: nowIso() });
      return;
    }
    // その月の記録を消していた時は、入れ直す
    if (!fc.skipMonths?.includes(month)) return;
    const skipMonths = fc.skipMonths.filter((m) => m !== month);
    await db.fixedCosts.update(fixedCostId, { skipMonths });
    await db.transactions.bulkPut(rowsToCreate([{ ...fc, skipMonths }], [], month, nowIso()));
  });
}

/**
 * 固定費を記録に起こす（過ぎた月の作り残し・今月・少し先の月）。
 * 同じ固定費・同じ月の ID は必ず同じなので、何度呼んでも、別の端末と同時に動いても増えない。
 * 読み書きはまとめて1回ずつにしてある（毎回アプリを開くたびに走るため）。
 * @param {string|null} untilMonth この月まで作る（先の月を開いた時に渡す）
 * @returns {Promise<number>} 作った件数
 */
export async function generateFixedRows(untilMonth = null) {
  const now = thisMonth();
  const fixedCosts = await db.fixedCosts.toArray();
  if (!fixedCosts.length) {
    await setMeta(META.fixedGeneratedMonth, now);
    return 0;
  }
  const last = await getMeta(META.fixedGeneratedMonth);
  // 今月と先の月は毎回見る（固定費を足した直後にも入るように）。過ぎた月は前に作った月の次から
  const months = [...new Set([...monthsToGenerate(last, now), now, ...futureMonths(now, untilMonth)])].sort();
  const createdAt = nowIso();

  const made = await db.transaction('rw', db.fixedCosts, db.transactions, async () => {
    const latest = await db.fixedCosts.toArray(); // 待っている間に消した月を、作り直さないように読み直す
    // 全部の月をまとめて1回だけ読む
    const existing = await db.transactions
      .where('date')
      .between(monthRange(months[0]).from, monthRange(months[months.length - 1]).to, true, true)
      .toArray();
    const byMonth = new Map(months.map((m) => [m, []]));
    for (const r of existing) byMonth.get(String(r.date).slice(0, 7))?.push(r);

    const rows = months.flatMap((m) => rowsToCreate(latest, byMonth.get(m) ?? [], m, createdAt));
    if (!rows.length) return 0;
    // 同じ ID がすでにあれば作らない（別の端末が先に作っていた場合）
    const found = await db.transactions.bulkGet(rows.map((r) => r.id));
    const fresh = rows.filter((_, i) => !found[i]);
    if (fresh.length) await db.transactions.bulkAdd(fresh);
    return fresh.length;
  });

  await setMeta(META.fixedGeneratedMonth, now);
  return made;
}
