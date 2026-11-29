import type { CardData } from '../carddb';
import { DEFAULT_COPY_LIMIT, type DeckVersion, type RulesContext } from '../core';

/** 登録画面と検証で共用する構築の制限。 */
export const deckLimits = {
  minimumMain: 40, maximumMain: 60, maximumExtraOrSide: 15, maximumSameName: DEFAULT_COPY_LIMIT,
} as const;

/** 版に記録する登録区分。 */
export type DeckSection = keyof DeckVersion['entries'];

/** 入れられる区分を、画面に並べる順に返す。 */
export function getAllowedSections(card: CardData, format: RulesContext['format']): DeckSection[] {
  const isExtraMonster = card.kinds[0] === 'monster' && card.monsterTypes?.some(
    type => ['fusion', 'synchro', 'xyz', 'link'].includes(type),
  );
  const section = isExtraMonster ? 'extra' : 'main';
  return format === 'OCG' ? [section, 'side'] : [section];
}
