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
      case 'cards': case 'operand': return select(question.clauseKey === 'discard' ? cost : tribute);
      case 'slot': return select(question.candidates.find(candidate => candidate.slot?.zone === 'monster')!.id);
      case 'position': return select('attack');
    }
  });
  if (action.read.kind !== 'complete') throw Error(JSON.stringify(action.read));
  const candidates = action.read.optionalQuestion!.candidates;
  const offered = candidates.flatMap(row => row.effect?.konamiId ?? []);
  expect(offered).toContain(maiden);
  expect(offered.includes(nervedo)).toBe(destination === 'extra');
  for (const row of candidates.filter(row => row.effect)) {
    expect(row.triggerClass).toBe('turnOptional');
    expect(row.finding).toBeUndefined();
  }
  const ordered = orderTriggers(session, action, ...order.map(cid => instance(session, cid)));
  const next = valueOf(commitBookAction(editor, () => ({ ok: true, value: ordered })));
  expect(next.session.state.chain).toBeNull();
  expect(next.session.nodes.at(-1)).toMatchObject({
    executable: { lifecycle: { kind: 'procedure' }, processing: { mode: 'automatic' },
      clauses: [
        { clauseKey: 'discard', operations: [{ kind: 'move', card: { instanceId: cost }, reason: 'discard' }] },
        { clauseKey: 'special-summon', operations: [{ kind: 'summon', method: 'special',
          card: { instanceId: source }, materials: [{ card: { instanceId: tribute }, to: { zone: destination } }] }] },
      ] },
    historical: { judgment: { status: '合法' } },
  });
  expect(findCard(next, maiden).location).toMatchObject({ zone: 'monster', slot: 0, face: 'up', position: 'attack' });
  expect(findCard(next, nervedo).location).toMatchObject(destination === 'extra'
    ? { zone: 'extra', face: 'up' } : { zone: 'graveyard' });
  expect(next.session.state.cards.find(card => card.instanceId === cost)?.location.zone).toBe('graveyard');
  return activateMaidenTriggers(next, order);
}

export function activateMaidenTriggers(next: BookEditor, order: number[]) {
  expect(next.session.state.pendingTriggers.map(row => row.effect.konamiId)).toEqual(order);
  return order.reduce((current, cid, index) => {
    const activated = activate(current, cid,
      cid === maiden ? 'set-spell-trap' : 'recruit-from-deck-or-extra', 'respond');
    const { state, nodes } = activated.session;
    expect(state.pendingTriggers.map(row => row.effect.konamiId)).toEqual(order.slice(index + 1));
    expect(state.chain?.links.at(-1)).toMatchObject({ respondsTo: current.session.state.window,
      link: { number: index + 1, effect: { konamiId: cid } } });
    expect(nodes.at(-1)?.historical.judgment.status).toBe('合法');
    return activated;
  }, next);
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
    ? { zone: 'deck' } : { zone: 'spellTrap', face: 'down', slot: 0 });
  expect(findCard(editor, graflare).location).toMatchObject(order.includes(nervedo) && negated !== nervedo
    ? { zone: 'monster', slot: 1, face: 'up', position: 'attack' } : { zone: 'deck' });
  return editor;
}
