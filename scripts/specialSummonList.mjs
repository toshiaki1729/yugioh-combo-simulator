import { rename, writeFile } from 'node:fs/promises';

const source = 'https://www.db.yugioh-card.com/yugiohdb/card_search.action?ope=1&request_locale=ja&other=16&rp=100';
const requestTimeoutMs = 30_000;
/** 取得と変換で同じスナップショットを参照する。 */
export const specialSummonPath = 'data-src/official-special-summon.json';

const messages = {
  'list-http-error': '特殊召喚モンスターの一覧を取得できませんでした。',
  'list-range-missing': '特殊召喚モンスターの検索結果から表示範囲を読み取れません。',
  'list-range-mismatch': '特殊召喚モンスターの検索結果の総件数または表示範囲が一致しません。',
  'list-card-count': '特殊召喚モンスターの検索結果で表示件数、CID の件数、「／特殊召喚」の件数が一致しません。',
  'list-invalid-cid': '特殊召喚モンスターの検索結果に無効な CID があります。',
  'list-duplicate-cid': '特殊召喚モンスターの検索結果で CID が重複しています。',
  'list-invalid-file': '特殊召喚モンスターの一覧の取得元、確認日時、ページ数、総件数または CID が正しくありません。',
};

function failure(code, detail) {
  return { ok: false, code, reason: messages[code] + ' ' + detail };
}

// ページの範囲・件数・分類表示の照合は ../Card MCP Server/fetch-special-summon.mjs に従う。
function readPage(html, url, previousTotal, cids) {
  const range = html.match(/検索結果\s*([\d,]+)件中\s*([\d,]+)～([\d,]+)件を表示/);
  if (!range) return failure('list-range-missing', url);
  const [total, start, end] = range.slice(1).map(value => Number(value.replaceAll(',', '')));
  if ((previousTotal !== undefined && total !== previousTotal)
    || start !== cids.size + 1 || end < start || end > total) {
    return failure('list-range-mismatch', url);
  }
  const links = /class="link_value"\s+value="[^"]*?card_search\.action\?ope=2(?:&amp;|&)cid=(\d+)/g;
  const ids = [...html.matchAll(links)].map(match => Number(match[1]));
  const labels = html.match(/／特殊召喚(?=／|<)/g) ?? [];
  if (ids.length !== end - start + 1 || labels.length !== ids.length) {
    return failure('list-card-count', url);
  }
  for (const cid of ids) {
    if (!Number.isSafeInteger(cid) || cid <= 0) return failure('list-invalid-cid', url);
    if (cids.has(cid)) return failure('list-duplicate-cid', url);
    cids.add(cid);
  }
  return { ok: true, total };
}

/** 全ページを照合してから保存済みの一覧を置き換える。 */
export async function fetchSpecialSummonList(target, fetchPage = fetch) {
  const cids = new Set();
  let total;
  let pages = 0;
  do {
    pages++;
    const url = source + '&page=' + pages;
    const response = await fetchPage(url, { signal: AbortSignal.timeout(requestTimeoutMs) });
    if (!response.ok) return failure('list-http-error', `HTTP ${response.status} ${url}`);
    const result = readPage(await response.text(), url, total, cids);
    if (!result.ok) return result;
    total = result.total;
  } while (cids.size < total);
  if (cids.size !== total) return failure('list-card-count', source);
  const list = { source, checkedAt: new Date().toISOString(), pages, total,
    cids: [...cids].sort((left, right) => left - right) };
  const temporary = target + '.tmp';
  await writeFile(temporary, JSON.stringify(list, null, 2) + '\n');
  await rename(temporary, target);
  return { ok: true, total, pages };
}

/** 保存された一覧を検査し、変換に必要な項目を渡す。 */
export function decodeSpecialSummonList(value) {
  if (value?.source !== source || typeof value.checkedAt !== 'string'
    || !Number.isFinite(Date.parse(value.checkedAt)) || !Number.isSafeInteger(value.pages)
    || value.pages < 1 || !Array.isArray(value.cids) || value.total !== value.cids.length
    || value.pages > value.total || !value.cids.every((cid, index, cids) =>
      Number.isSafeInteger(cid) && cid > 0 && (index === 0 || cid > cids[index - 1]))) {
    return failure('list-invalid-file', specialSummonPath);
  }
  return { ok: true, value: { checkedAt: value.checkedAt, cids: value.cids } };
}
