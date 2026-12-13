import type { DeckVersion } from '../core';
import type { DeckDraft, NamedEntry } from './deckDraft';
import { getDeckTotals } from './deckTotals';
import { getDeckRulesContext } from './deckRules';
import { validateDeckDraft, type CardLookup, type DeckProblem } from './validateDeckDraft';

/** 問題を直してからでなければ、初手に使う版は得られない。 */
export type DeckConversion =
  | { ok: true; value: DeckVersion }
  | { ok: false; problems: DeckProblem[] };

function exactEntries(entries: readonly NamedEntry[]) {
  return entries.map(({ konamiId, copies }) => ({ konamiId, copies, certainty: 'exact' as const }));
}

/** 部分登録のメインは記名行、種類だけの枠の順。この順序が初手指定の entryIndex になる。 */
export function convertDeckDraft(draft: DeckDraft, getCard: CardLookup,
  context = getDeckRulesContext(draft.format)): DeckConversion {
  const problems = validateDeckDraft(draft, getCard, context);
  if (problems.length > 0) return { ok: false, problems };
  const reference = {
    deckId: draft.deckId, revision: String(draft.revision), context,
  };
  if (draft.registration === 'full') {
    const copyEntry = ({ konamiId, copies }: NamedEntry) => ({ konamiId, copies });
    const { main, extra, side } = draft.entries;
    const entries = {
      main: main.map(copyEntry), extra: extra.map(copyEntry), side: side.map(copyEntry),
    };
    return { ok: true, value: { ...reference, registration: 'full',
      mainTotal: getDeckTotals(draft).main, entries } };
  }
  const slots = draft.kindSlots.map(({ kind, copies }) => ({
    attributes: { kinds: kind === 'spellTrap' ? ['spell', 'trap'] as const : [kind] },
    copies, certainty: 'exact' as const,
  }));
  const entries = {
    main: [...exactEntries(draft.entries.main), ...slots],
    extra: exactEntries(draft.entries.extra), side: exactEntries(draft.entries.side),
  };
  return { ok: true, value: { ...reference, registration: 'partial',
    mainTotal: draft.partialMainSize, entries } };
}
