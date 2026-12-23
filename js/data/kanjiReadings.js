// 漢字の読み（data/kanji.json）。メモの候補を読みで探すために、最初に使う時だけ読み込む
import { parseReadings } from '../domain/memoPredict.js';

let cache = null;

/** @returns {Promise<Map<string, string[]>>} 読み込めない時は空（文字そのものでは探せる） */
export function loadReadings() {
  cache ??= fetch(new URL('../../data/kanji.json', import.meta.url))
    .then((res) => {
      if (!res.ok) throw new Error(`kanji.json: ${res.status}`);
      return res.json();
    })
    .then((json) => parseReadings(json.readings))
    .catch((e) => {
      console.error(e);
      cache = null; // 次に開いた時にやり直す
      return new Map();
    });
  return cache;
}
