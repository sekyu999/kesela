// 商品カテゴリの見た目（アイコンと色）。画面や DB には依存しない純粋な関数。
// 自分で選んでいないカテゴリは、名前から決める（v1.22 までのカテゴリにも、そのままアイコンと色が付く）

/** 名前に含まれる言葉 → アイコンと色（colorIndex は css の --swatch-1 … の番号−1）。上から順に見る */
const LOOKS = [
  ['野菜', 'carrot', 2],
  ['きのこ', 'mushroom', 8],
  ['キノコ', 'mushroom', 8], // i18n-ignore
  ['果物', 'apple', 3],
  ['フルーツ', 'apple', 3], // i18n-ignore
  ['豆', 'bean', 7],
  ['乳製品', 'milk', 0],
  ['肉', 'beef', 6],
  ['魚', 'fish', 5],
  ['調味料', 'salt', 8],
  ['麺', 'noodles', 1],
  ['缶', 'can', 9],
  ['酒', 'beer', 1], // i18n-ignore
  ['飲料', 'soda', 4],
  ['飲み物', 'soda', 4], // i18n-ignore
  ['日用品', 'spray', 5],
  ['パン', 'bread', 8],
  ['米', 'wheat', 7],
  ['卵', 'egg', 1],
  ['菓子', 'cookie', 6], // i18n-ignore
  ['アイス', 'icecream', 4],
  ['冷凍', 'snowflake', 0],
  ['薬', 'pill', 3],
  ['ペット', 'paw', 8],
  ['その他', 'package', 9],
];

/**
 * @param {{name?:string, icon?:string|null, colorIndex?:number|null}|null} category
 * @returns {{ icon:string, colorIndex:number }}
 */
export function categoryLook(category) {
  const name = String(category?.name ?? '');
  const [, icon, colorIndex] = LOOKS.find(([word]) => name.includes(word)) ?? ['', 'tag', 9];
  return { icon: category?.icon ?? icon, colorIndex: category?.colorIndex ?? colorIndex };
}
