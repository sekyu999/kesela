// オフラインでも開けるように Service Worker が最初に保存するファイルの一覧
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');

/** 公開するファイルが入っているフォルダと、その中で対象にする拡張子 */
const DIRS = [
  ['css', /\.css$/],
  ['data', /\.json$/],
  ['icons', /\.(png|svg)$/],
  ['js', /\.js$/],
  ['vendor', /\.m?js$/],
];

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

/** @returns {string[]} './' と index.html などに続けて、フォルダ内のファイルを名前順で */
export function appFiles() {
  const files = DIRS.flatMap(([dir, re]) =>
    walk(join(ROOT, dir))
      .map((p) => relative(ROOT, p).split('\\').join('/'))
      .filter((p) => re.test(p))
  ).sort();
  return ['./', 'index.html', 'manifest.webmanifest', ...files];
}

/** 全ファイルの中身から作る印。1文字でも変わると変わるので、版の上げ忘れでも新しいファイルが届く */
export function appHash() {
  const h = createHash('sha256');
  for (const f of appFiles().filter((x) => x !== './')) h.update(f).update(readFileSync(join(ROOT, f)));
  return h.digest('hex').slice(0, 8);
}
