// 色番号と濃さから CSS の色を作る
/**
 * @param {number} colorIndex css の --swatch-1 … の番号−1
 * @param {number} [shade] 濃さ。0 は元の色、マイナスは白、プラスは黒を混ぜる割合（％）
 */
export function swatchColor(colorIndex, shade = 0) {
  const base = `var(--swatch-${(colorIndex ?? 0) + 1})`;
  return shade ? `color-mix(in srgb, ${base} ${100 - Math.abs(shade)}%, ${shade < 0 ? '#fff' : '#000'})` : base;
}
