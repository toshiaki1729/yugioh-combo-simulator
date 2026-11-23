import { decodeCatalog, type Catalog, type DecodeResult, type Diagnostic } from '../core';

const files = import.meta.glob<unknown>('/data/catalog/*.json', { eager: true, import: 'default' });

const messages = {
  'invalid-authored-catalog': (file: string, card: string, reason: string) =>
    `「${file}」の定義${card}を読み取れません。${reason}`,
  'duplicate-authored-id': (record: string, first: string, second: string) =>
    `${record}が「${first}」と「${second}」に重複して登録されています。`,
};

// 復号に失敗したレコードでも、読み取れる名前や CID は修正箇所の特定に使う。
function describeInvalidCard(input: unknown, [group, index]: Diagnostic['path']): string {
  if (group !== 'cards' || typeof index !== 'number' || !input || typeof input !== 'object'
    || !('cards' in input) || !Array.isArray(input.cards)) return '';
  const card: unknown = input.cards[index];
  if (!card || typeof card !== 'object') return '';
  const name = 'name' in card && typeof card.name === 'string' ? card.name : '';
  const cid = 'konamiId' in card && typeof card.konamiId === 'number' ? `CID ${card.konamiId}` : '';
  const label = [name, cid].filter(Boolean).join(' / ');
  return label ? `（${label}）` : '';
}

function findDuplicate(catalog: Catalog, file: string, origins: Map<number | string, string>):
  Diagnostic | undefined {
  for (const group of ['cards', 'evidence'] as const) {
    for (const [index, entry] of catalog[group].entries()) {
      const isCard = 'konamiId' in entry;
      const key = isCard ? entry.konamiId : entry.id;
      const field = isCard ? 'konamiId' : 'id';
      const location = `${file} / ${group}[${index}].${field}`;
      const first = origins.get(key);
      if (first !== undefined) {
        const record = isCard ? `「${entry.name}」（CID ${key}）` : `「${key}」`;
        const code = 'duplicate-authored-id';
        const reason = messages[code](record, first, location);
        return { code, path: [file, group, index, field], reason };
      }
      origins.set(key, location);
    }
  }
}

/** ファイルごとに定義を検査し、カードと出典の識別子が全体で一意ならまとめて返す。 */
export function loadAuthoredCatalog(inputs: Readonly<Record<string, unknown>> = files):
  DecodeResult<Catalog> {
  const cards: Catalog['cards'][number][] = [];
  const evidence: Catalog['evidence'][number][] = [];
  const origins = new Map<number | string, string>();

  for (const [file, input] of Object.entries(inputs)) {
    const decoded = decodeCatalog(input);
    if (!decoded.ok) {
      const { path, reason } = decoded.diagnostic;
      const code = 'invalid-authored-catalog';
      const card = describeInvalidCard(input, path);
      return { ok: false, diagnostic: { code, path: [file, ...path],
        reason: messages[code](file, card, reason) } };
    }
    const duplicate = findDuplicate(decoded.value, file, origins);
    if (duplicate) return { ok: false, diagnostic: duplicate };
    cards.push(...decoded.value.cards);
    evidence.push(...decoded.value.evidence);
  }
  return { ok: true, value: { cards, evidence } };
}
