// 毎日の食事にかかるお金。画面や DB には依存しない純粋な関数。
import { MEALS, dailyIntake, intakeUnit } from './consumption.js';
import { compareStores } from './pricing.js';
import { memberShare } from './groups.js';

/** 1か月を何日として計算するか */
export const DAYS_PER_MONTH = 30;

/**
 * 入力単位（g・個・パック…）1つあたりの値段を、記録された価格から求める。
 * 各店舗の最新価格のうち最安のものを使う（最安店で買った場合の目安）。
 * @param {object} p 商品
 * @param {Array} records その商品の価格記録
 * @returns {{ price:number, storeId:string, purchasedAt:string } | null}
 */
export function pricePerIntakeUnit(p, records) {
  if (!records?.length) return null;
  const unit = intakeUnit(p);
  const candidates = compareStores(records)
    .rows.map((r) => {
      // 内容量の単位で食べる量を入れている場合：その記録の内容量で割る（店舗ごとの容量の違いも反映）
      if (p.packageContentUnit && unit === p.packageContentUnit) {
        const content = r.record.packageContentUnit === p.packageContentUnit ? r.record.packageContent : p.packageContent;
        if (!content) return null;
        return { price: r.perItem / content, storeId: r.storeId, purchasedAt: r.record.purchasedAt };
      }
      // 内容量がない場合：1つあたりの値段そのまま
      return { price: r.perItem, storeId: r.storeId, purchasedAt: r.record.purchasedAt };
    })
    .filter(Boolean);
  if (!candidates.length) return null;
  return candidates.reduce((a, b) => (b.price < a.price ? b : a));
}

/**
 * グループの食費（朝・昼・晩ごと）。
 * グループは「どれかを食べる」物なので、メンバーの平均の値段で計算する。
 * 価格が登録されていない物・量を計算できない物は、平均の対象に入れない（0円として平均すると安く出てしまうため）
 * @param {object} group
 * @param {Array} products 全商品
 * @param {(p:object) => number|null} priceOf 入力単位1つあたりの値段（価格がなければ null）
 * @returns {Record<string, number|null>} 計算できる物が1つもない食事は null
 */
export function groupCost(group, products, priceOf) {
  const byId = new Map(products.map((p) => [p.id, p]));
  const members = group.members.filter((m) => byId.has(m.productId));
  return Object.fromEntries(
    MEALS.map((meal) => {
      if (!(Number(group.consumption?.[meal.key]) > 0)) return [meal.key, 0];
      const costs = [];
      for (const m of members) {
        const p = byId.get(m.productId);
        const price = priceOf(p);
        // そのメンバーだけを食べた時の量（均等割りの人数分を戻す）
        const share = memberShare({ ...group, members: [m] }, m, p, meal.key);
        if (price === null || share === null) continue;
        costs.push(price * share);
      }
      return [meal.key, costs.length ? costs.reduce((a, b) => a + b, 0) / costs.length : null];
    })
  );
}

/**
 * 毎日食べる物の食費（商品ごとの毎日の量 ＋ グループ）
 * @param {Array} products 商品。combineConsumption() の結果なら、自分の分（ownConsumption）だけを商品の食費に数える
 * @param {Map<string, Array>} recordsByProduct 商品ID → 価格記録
 * @param {Array} [groups] 食事グループ
 * @returns {{ perDay:number, perMonth:number, perMeal:Record<string,number>, noPrice:Array,
 *             priceOf:(p:object)=>number|null, groupMeals:Map<string, Record<string,number|null>> }}
 *   noPrice は食費に入っていない物（グループは、価格のある物が1つもない時だけ）
 */
export function dailyCost(products, recordsByProduct, groups = []) {
  const prices = new Map(products.map((p) => [p.id, pricePerIntakeUnit(p, recordsByProduct.get(p.id) ?? [])?.price ?? null]));
  const priceOf = (p) => prices.get(p.id) ?? null;
  const perMeal = Object.fromEntries(MEALS.map((m) => [m.key, 0]));
  const noPrice = new Map();

  for (const p of products) {
    const own = p.ownConsumption ?? p.consumption;
    if (!dailyIntake({ consumption: own })) continue;
    const price = priceOf(p);
    if (price === null) {
      noPrice.set(p.id, p);
      continue;
    }
    for (const m of MEALS) perMeal[m.key] += (Number(own[m.key]) || 0) * price;
  }

  const groupMeals = new Map();
  for (const g of groups) {
    const cost = groupCost(g, products, priceOf);
    groupMeals.set(g.id, cost);
    for (const m of MEALS) perMeal[m.key] += cost[m.key] ?? 0;
    if (MEALS.some((m) => cost[m.key] === null)) {
      const ids = new Set(g.members.map((m) => m.productId));
      for (const p of products) if (ids.has(p.id) && priceOf(p) === null) noPrice.set(p.id, p);
    }
  }

  const perDay = MEALS.reduce((s, m) => s + perMeal[m.key], 0);
  return { perDay, perMonth: perDay * DAYS_PER_MONTH, perMeal, noPrice: [...noPrice.values()], priceOf, groupMeals };
}
