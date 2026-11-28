import type { RouteArchive } from '../archive/archive';
import type { DeckVersion, Opening } from '../deck/deck';
import type { RecordPath } from '../decoding/decoder';
import { fail } from '../decoding/messages';
import type { ExecutableNode, HistoricalView } from '../history/history';
import type { Diagnostic } from '../judgment/judgment';
import type { Catalog } from './definitions';

/** 読み取り済みの記録を、呼び出し元が選んだカタログと照合する。 */
export function checkCatalogReferences(
  record: Catalog | RouteArchive | DeckVersion | Opening | ExecutableNode | HistoricalView,
  catalog: Catalog, path: RecordPath = [],
): Diagnostic[] {
  const known = new Set(catalog.cards.map(card => card.konamiId));
  const missing: Diagnostic[] = [];
  function check(id: number, position: RecordPath) {
    if (!known.has(id)) missing.push(fail('missing-catalog-card', position, String(id)).diagnostic);
  }
  // 入れ子の発動条件を含むカタログも、復号時と同じ深さまで照合できるようにする。
  const pending: { value: unknown; position: RecordPath }[] = [{ value: record, position: path }];
  while (pending.length) {
    const { value, position } = pending.pop()!;
    const field = position.at(-1);
    if (field === 'konamiId' && typeof value === 'number') {
      check(value, position);
    } else if (Array.isArray(value) && (field === 'konamiIds' || field === 'excludedKonamiIds')) {
      value.forEach((id, index) => check(id, [...position, index]));
    } else if (Array.isArray(value)) {
      for (let i = value.length - 1; i >= 0; i--) {
        pending.push({ value: value[i], position: [...position, i] });
      }
    } else if (typeof value === 'object' && value !== null) {
      if ('kind' in value && value.kind === 'playerDescribed' && 'effectKey' in value) continue;
      for (const [key, child] of Object.entries(value).reverse()) {
        pending.push({ value: child, position: [...position, key] });
      }
    }
  }
  return missing;
}
