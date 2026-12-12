import { expect } from 'vitest';
import { decodeCatalog } from '../../../src/core';
import { createRouteBook, openBookBranch, type BookEditor } from '../../../src/moves';
import { valueOf } from '../../core/helpers/branchRoute';
import { inspectAction } from '../../moves/chainScene';
import { clause, deck, definition, hand, select, selectorChoice, withEffects } from '../../moves/draftScene';
import { instance } from '../../moves/routeChoices';
import { commitDraft, playBook } from '../../moves/windowForkScene';
import { academy, fineMelt, maecenas, medius } from '../routes/artmageScenario';
import { droll, findCard, nervedo, openTrial, ordinary, prohibiting, resolution, terminus, vidrium } from './trialBook';

const fromHand = { ...hand, relation: 'effectSource' } as const;
const placement = clause('activate', { kind: 'move', selector: fromHand,
  to: 'spellTrap', reason: 'place', cause: 'rule' });
const spell = { domain: 'spellTrap', requiresSourceCleanup: true } as const;
const fromDeck = { ...deck, konamiIds: [nervedo] };
const target = { ...deck, konamiIds: [medius, vidrium] };

// T128・T133 の実カード定義が入るまで、実際に解決した操作と誘発の時点だけを再現する。
export const search = definition([
  placement,
  clause('send', { kind: 'move', selector: fromDeck, to: 'graveyard', reason: 'send', cause: 'effect' },
    { phase: 'resolution', choices: [selectorChoice('sent', fromDeck)] }),
  clause('search', { kind: 'move', selector: target, to: 'hand', reason: 'addToHand', cause: 'effect' },
    { phase: 'resolution', requiresApplied: 'send', isMandatory: false,
      choices: [selectorChoice('added', target)] }),
  clause('show', { kind: 'reveal', selector: hand, recipient: 'other' },
    { phase: 'resolution', requiresApplied: 'search', subjectChoice: 'added' }),
  clause('shuffle', { kind: 'shuffle', ruleDeck: 'actor' },
    { phase: 'resolution', requiresApplied: 'send' }),
], { ...spell, konamiId: terminus, effectKey: 'send-and-search' });

export const responder = definition([
  clause('send-self', { kind: 'move', selector: fromHand, to: 'graveyard', reason: 'send', cause: 'cost' }),
], { konamiId: droll, effectKey: 'after-add', timing: { opportunity: 'response', phases: ['main1'] },
  conditions: [{ kind: 'addedFromDeckToHand', side: 'other' }] });

export function prepareSearch(control: typeof ordinary | typeof prohibiting, isProhibiting = control === prohibiting) {
  const { session, ref } = openTrial([terminus, academy, maecenas, fineMelt, control], []);
  const quickPlay = definition([placement], { ...spell, konamiId: control, effectKey: 'quick-play',
    timing: { opportunity: 'response', phases: ['main1'], ...(isProhibiting && { forbidsMonsterResponses: true }) } });
  const existing = session.catalog.cards.flatMap(card => card.effects);
  const synthetic = withEffects(session, ...existing, search, responder, quickPlay);
  const catalog = valueOf(decodeCatalog(JSON.parse(JSON.stringify(synthetic.catalog))));
  const book = valueOf(createRouteBook(session.deck, session.opening, catalog));
  const start = valueOf(openBookBranch(book, ref.id, catalog, session.getCard));
  return playBook(start, { kind: 'activation', source: instance(session, terminus) },
    { effect: search.effectKey, slot: 0 });
}

export function resolveSearch(active: BookEditor, added?: number) {
  const { session } = active;
  const action = inspectAction(session, resolution, question => {
    if (question.kind === 'clauseStatus' && question.clauseKey === 'search' && !added) return select('skip');
    if (question.kind === 'cards') {
      return select(instance(session, question.clauseKey === 'send' ? nervedo : added!));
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
