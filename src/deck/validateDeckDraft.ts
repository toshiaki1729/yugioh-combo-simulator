import type { createCardDb } from '../carddb';
import { findRuleNameGroup, getCopyLimit, type RulesContext } from '../core';
import type { DeckDraft } from './deckDraft';
import { deckMessages } from './deckMessages';
import { deckLimits, getAllowedSections, getDeckRulesContext, type DeckSection } from './deckRules';
import { isValidCount } from './deckTotals';

const messages = deckMessages.problems;

/** createCardDb の getCard をそのまま渡せる。 */
export type CardLookup = ReturnType<typeof createCardDb>['getCard'];

/** 区分全体の問題は区分だけ、行の問題は CID または枠の位置も返す。 */
export interface DeckProblem {
  code: keyof typeof messages;
  reason: string;
  section: DeckSection;
  konamiId?: number;
  slotIndex?: number;
}

function countForLimits(
  copies: number, label: string, location: Pick<DeckProblem, 'section' | 'konamiId' | 'slotIndex'>,
  problems: DeckProblem[],
): number {
  if (isValidCount(copies)) return copies;
  const code = 'invalid-count';
  problems.push({ ...location, code, reason: messages[code](label) });
  // 正の端数を訂正して行を残す場合、少なくとも 1 枚は上限に数える。
  return Number.isFinite(copies) && copies > 0 && !Number.isInteger(copies) ? 1 : 0;
}

function checkNamedEntries(draft: DeckDraft, getCard: CardLookup, problems: DeckProblem[],
  context: RulesContext) {
  const groups = new Map<string, { copies: number; section: DeckSection; konamiId: number }>();
  const totals = { main: 0, extra: 0, side: 0 };
  for (const section of ['main', 'extra', 'side'] as const) {
    const seen = new Set<number>();
    for (const { konamiId, copies } of draft.entries[section]) {
      const card = getCard(konamiId);
      const name = card?.name ?? deckMessages.cardById(konamiId);
      const location = { section, konamiId };
      if (seen.has(konamiId)) {
        const code = 'duplicate-entry';
        problems.push({ ...location, code, reason: messages[code](name, section) });
      }
      seen.add(konamiId);
      const count = countForLimits(copies, name, location, problems);
      totals[section] += count;
      if (!card) {
        const code = 'unknown-card';
        problems.push({ ...location, code, reason: messages[code](konamiId) });
        continue;
      }
      // サイドの形式違反は区分全体に一度だけ表示する。
      if (section !== 'side' && !getAllowedSections(card, draft.format).includes(section)) {
        const isUnknown = card.kinds[0] === 'monster' && !card.monsterTypes;
        const code = isUnknown ? 'unknown-monster-type' : 'wrong-section';
        problems.push({ ...location, code, reason: messages[code](name, section) });
      }
      if (count > 0) {
        const ruleName = findRuleNameGroup(context, konamiId)?.name ?? name;
        const group = groups.get(ruleName) ?? { ...location, copies: 0 };
        group.copies += count;
        groups.set(ruleName, group);
      }
    }
  }
  for (const [name, { copies, section, konamiId }] of groups) {
    const maximum = getCopyLimit(context, konamiId);
    if (copies > maximum) {
      const code = 'same-name-limit';
      problems.push({ section, konamiId, code, reason: messages[code](name, copies, maximum) });
    }
  }
  return totals;
}

function checkSizes(
  draft: DeckDraft, totals: Record<DeckSection, number>, problems: DeckProblem[],
) {
  const size = draft.registration === 'partial' ? draft.partialMainSize : totals.main;
  const isInRange = size >= deckLimits.minimumMain && size <= deckLimits.maximumMain;
  if (!Number.isSafeInteger(size) || !isInRange) {
    const code = draft.registration === 'partial' ? 'partial-main-size' : 'full-main-size';
    problems.push({ section: 'main', code, reason: messages[code](size) });
  }
  if (draft.registration === 'partial' && totals.main > size) {
    const code = 'registered-over-size';
    problems.push({ section: 'main', code, reason: messages[code](totals.main, size) });
  }
  for (const section of ['extra', 'side'] as const) {
    if (totals[section] > deckLimits.maximumExtraOrSide) {
      const code = 'section-size-limit';
      problems.push({ section, code, reason: messages[code](section, totals[section]) });
    }
  }
  if (draft.format === 'MD' && draft.entries.side.length > 0) {
    const code = 'md-side-deck';
    problems.push({ section: 'side', code, reason: messages[code]() });
  }
}

/** 登録途中の入力も受け取り、訂正が必要な箇所をまとめて返す。 */
export function validateDeckDraft(draft: DeckDraft, getCard: CardLookup,
  context = getDeckRulesContext(draft.format)): DeckProblem[] {
  const problems: DeckProblem[] = [];
  const totals = checkNamedEntries(draft, getCard, problems, context);
  for (const [slotIndex, slot] of draft.kindSlots.entries()) {
    const location = { section: 'main', slotIndex } as const;
    const label = deckMessages.slot(slotIndex);
    totals.main += countForLimits(slot.copies, label, location, problems);
    if (draft.registration === 'full') {
      const code = 'slot-in-full-deck';
      problems.push({ ...location, code, reason: messages[code](label) });
    }
  }
  checkSizes(draft, totals, problems);
  return problems;
}
