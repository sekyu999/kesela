// 色番号（colorIndex。css の --swatch-1 … の番号−1）から、CSS の色を作る

/** 色を選ぶ欄に並べる順番（似た色が隣になるように。番号は保存に使うので変えない） */
export const PALETTE_ORDER = [17, 3, 14, 8, 23, 1, 11, 12, 7, 19, 2, 13, 5, 21, 10, 18, 0, 9, 22, 15, 4, 20, 16, 6];

export const swatchColor = (colorIndex) => `var(--swatch-${(colorIndex ?? 0) + 1})`;

/** その色の上に置く文字の色（明るい色の上は濃い文字、ほかは白） */
export const swatchInk = (colorIndex) => `var(--on-swatch-${(colorIndex ?? 0) + 1}, #fff)`;

/** style 属性に入れる：--swatch（色）と --on-swatch（その上の文字の色） */
export const swatchVars = (colorIndex) => `--swatch: ${swatchColor(colorIndex)}; --on-swatch: ${swatchInk(colorIndex)}`;
