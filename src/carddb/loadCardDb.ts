import { decodeCardDb } from './decode';
import type { CardDbFile } from './types';

/** 画面が読み込むカードデータの場所。`base: './'` でサブディレクトリにも置けるよう相対にする。 */
export const CARD_DB_PATH = './data/cards.ja.json';

const messages = {
  'card-db-network-error':
    'cards.ja.json を読み込めませんでした。通信の状態を確かめて、ページを開き直してください。',
  'card-db-http-error': (status: number) =>
    `cards.ja.json を読み込めませんでした（HTTP ${status}）。`,
  'card-db-invalid-json': 'cards.ja.json の内容を JSON として読み取れません。',
};

/** 読み込みの結果。失敗したときは、利用者に見せる日本語の理由を持つ。 */
export type CardDbLoadResult =
  | { ok: true; value: CardDbFile }
  | { ok: false; code: string; reason: string };

/** ファイルを取得する関数。テストでは差し替える。 */
export type FetchFile = (url: string) => Promise<Response>;

const fetchWithBrowser: FetchFile = url => fetch(url);

/** カードデータを取得して検査し、型の付いたデータか読み込めない理由を返す。 */
export async function loadCardDb(fetchFile: FetchFile = fetchWithBrowser):
  Promise<CardDbLoadResult> {
  let response: Response;
  try {
    response = await fetchFile(CARD_DB_PATH);
  } catch {
    const code = 'card-db-network-error';
    return { ok: false, code, reason: messages[code] };
  }
  if (!response.ok) {
    const code = 'card-db-http-error';
    return { ok: false, code, reason: messages[code](response.status) };
  }
  let content: unknown;
  try {
    content = await response.json();
  } catch {
    const code = 'card-db-invalid-json';
    return { ok: false, code, reason: messages[code] };
  }
  const decoded = decodeCardDb(content);
  return decoded.ok ? decoded : { ok: false, code: decoded.code, reason: decoded.reason };
}
