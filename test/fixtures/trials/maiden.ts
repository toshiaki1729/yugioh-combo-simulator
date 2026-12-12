import { expect } from 'vitest';
import { commitBookAction, type BookEditor } from '../../../src/moves';
import { valueOf } from '../../core/helpers/branchRoute';
import { inspectAction, orderTriggers } from '../../moves/chainScene';
import { select } from '../../moves/draftScene';
import { instance } from '../../moves/routeChoices';
import { playBook } from '../../moves/windowForkScene';
import { burnish, graflare } from '../routes/artmageScenario';
import { activate, findCard, maiden, nervedo, resolution } from './trialBook';

export function summonMaiden(editor: BookEditor, order: number[]) {
  const { session } = editor;
  const source = instance(session, maiden);
  const tribute = instance(session, nervedo);
  const destination = findCard(editor, nervedo).location.zone === 'hand' ? 'graveyard' : 'extra';
  const cost = session.opening.hand[1].card.instanceId;
  const action = inspectAction(session, { kind: 'specialProcedure' }, question => {
    switch (question.kind) {
      case 'source': return select(source);
      case 'manualClause': return select('finish');
      case 'manualNotes': return { kind: 'notes', notes: {
        playerChoice: '22138 / 22520', evidenceNote: '24243' } };
      case 'cards': case 'operand': return select(question.clauseKey === 'discard' ? cost : tribute);
      case 'option': return select(destination);
      case 'slot': return select(question.candidates.find(candidate => candidate.slot?.zone === 'monster')!.id);
      case 'position': return select('attack');
    }
  });
  if (action.read.kind !== 'complete') throw Error('Missing trigger preview');
  const offered = action.read.optionalQuestion!.candidates.flatMap(row => row.effect?.konamiId ?? []);
  expect(offered).toContain(maiden);
  expect(offered.includes(nervedo)).toBe(destination === 'extra');
  const ordered = orderTriggers(session, action, ...order.map(cid => instance(session, cid)));
  const next = valueOf(commitBookAction(editor, () => ({ ok: true, value: ordered })));
  expect(findCard(next, maiden).location.zone).toBe('monster');
  expect(findCard(next, nervedo).location).toMatchObject(destination === 'extra'
    ? { zone: 'extra', face: 'up' } : { zone: 'graveyard' });
  expect(next.session.state.cards.find(card => card.instanceId === cost)?.location.zone).toBe('graveyard');
  expect(next.session.state.pendingTriggers).toHaveLength(order.length);
  return order.reduce((current, cid) => activate(current, cid,
    cid === maiden ? 'set-spell-trap' : 'recruit-from-deck-or-extra', 'respond'), next);
}

export function resolveTriggers(editor: BookEditor, order: number[], negated?: number) {
  for (const cid of [...order].reverse()) {
    if (cid === negated) editor = playBook(editor, resolution);
    else if (cid === maiden) {
      editor = playBook(editor, resolution, { slot: 0, options: { 'set-zone': 'spell-trap' },
        cards: { 'set-spell-trap': instance(editor.session, burnish) } });
    } else {
      editor = playBook(editor, resolution, { slot: 1, options: { origin: 'deck' },
        cards: { 'verify-recruit': instance(editor.session, graflare) } });
    }
  }
  expect(findCard(editor, burnish).location).toMatchObject(negated === maiden
    ? { zone: 'deck' } : { zone: 'spellTrap', face: 'down' });
  expect(findCard(editor, graflare).location.zone).toBe(order.includes(nervedo) && negated !== nervedo
    ? 'monster' : 'deck');
  return editor;
}
