import type { MoveDraft } from '../../src/moves';
import { select } from './draftScene';

export function manualSummonDraft(source: string, discard: string, tribute: string,
  destination: 'graveyard' | 'extra', slot = 'extraMonster/false/0'): MoveDraft {
  return { request: { kind: 'manualProcedure' }, answers: [
    select(source),
    select('move'), select('discard'), select('cost'), select(discard),
    select('move'), select('release'), select('cost'), select(tribute), select(destination),
    select('summon'), select('special'), select(source), select(),
    select(slot), select('attack'), select('finish'),
    { kind: 'notes', notes: { playerChoice: 'Discard and release', evidenceNote: 'Summon procedure' } },
  ] };
}
