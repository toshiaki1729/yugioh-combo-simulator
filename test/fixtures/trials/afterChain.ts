import { expect } from 'vitest';
import { decodeCatalog } from '../../../src/core';
import { createRouteBook, openBookBranch, type BookEditor } from '../../../src/moves';
import { valueOf } from '../../core/helpers/branchRoute';
import { inspectAction } from '../../moves/chainScene';
import { clause, definition, hand, select, withEffects } from '../../moves/draftScene';
import { instance } from '../../moves/routeChoices';
import { activateResponse, commitDraft, playBook } from '../../moves/windowForkScene';
import { academy, fineMelt, maecenas, medius } from '../routes/artmageScenario';
import { droll, findCard, nervedo, openTrial, ordinary, prohibiting, resolution, terminus, vidrium } from './trialBook';

const fromHand = { ...hand, relation: 'effectSource' } as const;
const placement = clause('activate', { kind: 'move', selector: fromHand,
  to: 'spellTrap', reason: 'place', cause: 'rule' });
const spell = { domain: 'spellTrap', requiresSourceCleanup: true } as const;

export function prepareSearch(control: typeof ordinary | typeof prohibiting, isProhibiting = control === prohibiting) {
  const { session, ref } = openTrial([terminus, academy, maecenas, fineMelt, control], []);
  const quickPlay = definition([placement], { ...spell, konamiId: control, effectKey: 'quick-play',
    timing: { opportunity: 'response', phases: ['main1'], ...(isProhibiting && { forbidsMonsterResponses: true }) } });
  const existing = session.catalog.cards.flatMap(card => card.effects);
  const synthetic = withEffects(session, ...existing, quickPlay);
  const catalog = valueOf(decodeCatalog(JSON.parse(JSON.stringify(synthetic.catalog))));
  const book = valueOf(createRouteBook(session.deck, session.opening, catalog));
  const start = valueOf(openBookBranch(book, ref.id, catalog, session.getCard));
  return playBook(start, { kind: 'activation', source: instance(session, terminus) },
    { effect: 'send-and-search', slot: 0 });
}

export function resolveSearch(active: BookEditor, added?: number) {
  const { session } = active;
  const action = inspectAction(session, resolution, question => {
    if (question.kind === 'clauseStatus' && question.clauseKey === 'search' && !added) return select('skip');
    if (question.kind === 'cards' || question.kind === 'searchName') {
      if (question.clauseKey === 'send') return { kind: 'name', konamiId: nervedo };
      return select(instance(session, added!));
    }
  });
  const closed = commitDraft(active, action.draft);
  expect(findCard(closed, terminus).location.zone).toBe('graveyard');
  expect(findCard(closed, nervedo).location.zone).toBe('graveyard');
  for (const cid of [medius, vidrium]) {
    expect(findCard(closed, cid).location.zone).toBe(added === cid ? 'hand' : 'deck');
  }
  return closed;
}

export function runPriorityControl(control: typeof ordinary | typeof prohibiting) {
  const search = resolveSearch(prepareSearch(control), medius);
  const first = playBook(search, { kind: 'activation', source: instance(search.session, control) },
    { effect: 'quick-play', slot: 0, timing: 'respond' });
  const ended = playBook(first, resolution);
  if (control === prohibiting) return { first, ended };
  const reply = activateResponse(ended, first.session.nodes.at(-1)!.executable.id, droll);
  return { first, ended, chained: playBook(reply, resolution) };
}
