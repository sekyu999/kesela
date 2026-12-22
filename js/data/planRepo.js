// 家計（買いたい物・やりたい事）の読み書き
import { db } from './db.js';
import { newId, nowIso } from '../lib/util.js';
import { validatePlanInput, byPlanOrder, placePlan } from '../domain/plans.js';
import { ValidationError } from './productRepo.js';

export function listPlans() {
  return db.plans.toArray();
}

export function getPlan(id) {
  return db.plans.get(id);
}

/** 保存（id がなければ新規）。入力が不正なら ValidationError */
export async function savePlan(id, raw) {
  const r = validatePlanInput(raw);
  if (!r.ok) throw new ValidationError(r.errors);
  const t = nowIso();
  return db.transaction('rw', db.plans, async () => {
    const all = await db.plans.toArray();
    const old = all.find((p) => p.id === id) ?? null;
    // 今の見た目の順を番号にしてから保存する（金額を直しただけで並びが変わらないように）
    const siblings = all.filter((p) => (p.month ?? null) === r.value.month).sort(byPlanOrder);
    await writeOrder(siblings.map((p) => p.id));
    const pos = siblings.findIndex((p) => p.id === id);
    const plan = {
      id: id ?? newId(),
      ...r.value,
      sortOrder: (pos >= 0 ? pos : siblings.length) + 1, // 新しい予定・別の月に移した予定は、その月の最後
      createdAt: old?.createdAt ?? t,
      updatedAt: t,
    };
    await db.plans.put(plan);
    return plan;
  });
}

/** 並び順の番号を振り直す（変わった物だけ書く） */
async function writeOrder(ids) {
  for (let i = 0; i < ids.length; i++) await db.plans.update(ids[i], { sortOrder: i + 1 });
}

export async function setPlanDone(id, done) {
  await db.plans.update(id, { done: !!done, updatedAt: nowIso() });
}

/**
 * ドラッグで動かした時：月と、月の中の並びを変える。month は YYYY-MM、未定は null
 * @param {{beforeId?:string|null, afterId?:string|null}} at 置いた場所のすぐ下・すぐ上の予定
 */
export async function movePlan(id, month, at) {
  await db.transaction('rw', db.plans, async () => {
    const ids = placePlan(await db.plans.toArray(), id, month, at);
    await db.plans.update(id, { month: month || null, updatedAt: nowIso() });
    await writeOrder(ids);
  });
}

/** 消した予定を元に戻す（済みにして消した直後の「元に戻す」用） */
export async function restorePlan(plan) {
  await db.plans.put(plan);
}

export async function deletePlan(id) {
  await db.plans.delete(id);
}
