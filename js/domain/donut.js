// 円グラフ（二重の輪）の形と、文字が入るかどうかの計算。純粋な関数。
// 内側の輪＝グループ（固定費も1つのグループとして扱う）、外側の輪＝その中の項目。
// グループに入っていないカテゴリは、両方の輪にまたがる1切れにする
import { donutSlices } from './kakeibo.js';

export const DONUT = { size: 260, hole: 34, split: 76, outer: 129 };
/** 固定費をまとめた1切れの key */
export const FIXED_KEY = 'fixed';

/** 固定費をまとめた行（なければ null）。形は byCategory の行と同じ */
export function fixedGroup(rows, name) {
  const children = rows.filter((r) => r.fixedCostId);
  if (!children.length) return null;
  const sum = (key) => children.reduce((n, r) => n + r[key], 0);
  return { key: FIXED_KEY, name, amount: sum('amount'), ratio: sum('ratio'), children };
}

/**
 * 区切りの一覧。固定費以外 → 固定費の順に、上から時計回り
 * @param {Array} rows byCategory の結果
 * @param {object|null} fixed fixedGroup の結果
 * @returns {Array<object>} 行に { r0, r1（内側・外側の半径）, a0, a1（角度。真上が0、ラジアン） } を足したもの
 */
export function donutSegments(rows, fixed) {
  const top = donutSlices([...rows.filter((r) => !r.fixedCostId), ...(fixed ? [fixed] : [])], Math.PI * 2);
  const { hole, split, outer } = DONUT;
  const out = [];
  for (const s of top) {
    const grouped = s.children.length > 0;
    out.push({ ...s, isGroup: grouped, r0: hole, r1: grouped ? split : outer, a0: s.offset, a1: s.offset + s.length });
    if (!grouped) continue;
    for (const c of donutSlices(s.children, Math.PI * 2)) {
      out.push({ ...c, isGroup: false, r0: split, r1: outer, a0: s.offset + c.offset, a1: s.offset + c.offset + c.length });
    }
  }
  return out;
}

const point = (r, a) => [r * Math.sin(a), -r * Math.cos(a)];
const n2 = (v) => Math.round(v * 100) / 100;

/** 区切りの形（SVG の path。中心が原点） */
export function segmentPath({ r0, r1, a0, a1 }) {
  // ちょうど一周の円弧は描けないので、ごくわずかに手前で止める
  const end = Math.min(a1, a0 + Math.PI * 2 - 0.0001);
  const large = end - a0 > Math.PI ? 1 : 0;
  const p = (r, a) => point(r, a).map(n2).join(' ');
  return `M${p(r1, a0)}A${r1} ${r1} 0 ${large} 1 ${p(r1, end)}L${p(r0, end)}A${r0} ${r0} 0 ${large} 0 ${p(r0, a0)}Z`;
}

/** 文字の幅の見積もり（全角は1文字分、半角は 0.62 文字分） */
export function textWidth(text, size) {
  let w = 0;
  for (const ch of String(text)) w += /[\u0020-\u007e\uff61-\uff9f]/.test(ch) ? 0.62 : 1;
  return w * size;
}

/** 中心 (cx, cy)・幅 w・高さ h の四角が、余白 pad を残して区切りの中に収まるか */
function boxFits(seg, cx, cy, w, h, pad) {
  const full = seg.a1 - seg.a0 >= Math.PI * 2 - 0.001;
  const STEPS = 6;
  for (let i = 0; i <= STEPS; i++) {
    for (let j = 0; j <= STEPS; j++) {
      const x = cx + w * (i / STEPS - 0.5);
      const y = cy + h * (j / STEPS - 0.5);
      const r = Math.hypot(x, y);
      if (r < seg.r0 + pad || r > seg.r1 - pad) return false;
      if (full) continue;
      const span = seg.a1 - seg.a0;
      const a = (((Math.atan2(x, -y) - seg.a0) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
      // 左右の境目までの距離で見る（角度のままだと、外側ほど余白が広くなる）
      if (a > span) return false;
      if (a < Math.PI / 2 && r * Math.sin(a) < pad) return false;
      if (span - a < Math.PI / 2 && r * Math.sin(span - a) < pad) return false;
    }
  }
  return true;
}

/** 名前を2行に折る（4文字以上で、空白か真ん中で分ける）。折れなければ null */
function foldName(name) {
  const text = String(name);
  const space = text.indexOf(' ', 1);
  if (space > 0) return [text.slice(0, space), text.slice(space + 1)];
  const chars = [...text];
  if (chars.length < 4 || /^[\u0020-\u007e]+$/.test(text)) return null; // 英単語の途中では折らない
  const at = Math.ceil(chars.length / 2);
  return [chars.slice(0, at).join(''), chars.slice(at).join('')];
}

/**
 * 区切りの中に出す文字。名前と割合 → 名前だけ の順に試し、どれも入らなければ null（無理に出さない）。
 * 置き場所は真ん中から始めて、少しずつずらして探す
 * @returns {{x:number, y:number, size:number, lines:string[]}|null}
 */
export function segmentLabel(seg) {
  const pct = `${Math.round(seg.ratio * 100)}%`;
  const fold = foldName(seg.name);
  const tries = [[seg.name, pct], ...(fold ? [[...fold, pct]] : []), [seg.name], ...(fold ? [fold] : [])];
  for (const lines of tries) {
    for (const size of [12, 11, 10]) {
      const w = Math.max(...lines.map((s) => textWidth(s, size)));
      const h = lines.length * size * 1.2;
      for (const along of [0.5, 0.42, 0.58, 0.34, 0.66]) {
        for (const at of [0.5, 0.58, 0.42, 0.66]) {
          const [x, y] = point(seg.r0 + (seg.r1 - seg.r0) * at, seg.a0 + (seg.a1 - seg.a0) * along);
          if (boxFits(seg, x, y, w, h, 2)) return { x: n2(x), y: n2(y), size, lines };
        }
      }
    }
  }
  return null;
}
