import { expect } from 'vitest';
import type { InstanceId, RecordedChoice, RecordedOperation } from '../../src/core';
import { BASELINE_BRANCH_ID, commitBookAction, commitBookDraft, commitPlayerAction, createRouteBook, openBookBranch,
  type BookEditor, type MoveDraft, type RouteSession } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { activating, clause, deck, definition, question, select, selectorChoice, withEffects } from './draftScene';
import { db, scene } from './scene';

export const notes = { playerChoice: 'test', evidenceNote: 'test' };
export const hand = { zone: 'hand', player: 'self' } as const;
export const main = { zone: 'deck', player: 'self' } as const;
export const grave = { zone: 'graveyard', player: 'self' } as const;
export const pay = { kind: 'payLifePoints', player: 'self', amount: 100 } as const;
export const drawId = 'instance:hidden';
export type Operations = readonly Exclude<RecordedOperation, { kind: 'usage' }>[];

export function manual(session: RouteSession, operations: Operations): MoveDraft {
  return { request: { kind: 'manualProcedure', source: session.opening.hand[1].card.instanceId },
    answers: [{ kind: 'manual', status: 'applied', notes, operations }] };
}
export function complete(editor: BookEditor, draft: MoveDraft) {
  const result = commitBookDraft(editor, draft, db.search);
  if (result.kind !== 'complete') throw Error(JSON.stringify(result.kind === 'refusal' ? result.diagnostic : result.question));
  return result.editor;
}
export function fromSession(session: RouteSession) {
  return valueOf(openBookBranch(valueOf(createRouteBook(session.deck, session.opening, session.catalog)),
    BASELINE_BRANCH_ID, session.catalog, db.getCard));
}
export function draw(session: RouteSession, specified?: InstanceId): Operations[number] {
  return { kind: 'draw', player: 'self', results: [specified ? { kind: 'specified', instanceId: specified }
    : { kind: 'unknown', resultId: drawId, candidates: session.opening.remaining.main.map(card => card.instanceId) }] };
}
export const send = (instanceId: InstanceId): Operations[number] => ({ kind: 'move', cause: 'effect', reason: 'send',
  card: { instanceId, location: main }, to: grave });
export function commitManualChoice(editor: BookEditor, choice: RecordedChoice, operations: Operations) {
  return commitBookAction(editor, current => commitPlayerAction(current, [
    ({ state }) => ({ actor: 'opponent', lifecycle: { kind: 'pass', window: state.window! }, summary: 'pass', checked: 'pass' }),
    ({ id, nextId }) => ({ lifecycle: { kind: 'procedure', opens: { kind: 'afterProcedure', id: nextId('window') },
      description: { kind: 'playerDescribed', domain: 'procedure', source: {
        instanceId: current.opening.hand[0].card.instanceId, location: hand } } },
      processing: { mode: 'manual', committedAt: id, ...notes, evidenceIds: [], remainingUnknowns: [] },
      clauses: [{ clauseKey: 'manual', phase: 'procedure', status: 'applied',
        choices: [choice],
        operations }], summary: 'pick', checked: 'pick' }),
  ]));
}

export function makeLinkPinnedResolution(kind: 'cards' | 'targets', zone: 'deck' | 'hand', repeated = false, rest = [90006, 90008]) {
  const effect = (zones: ('deck' | 'hand')[], revision: string) => definition([
    clause('pick', { kind: 'choose' }, { phase: 'resolution', choices: [
      { ...selectorChoice('chosen', { ...deck, zones }), kind }] }),
  ], { revision });
  const session = withEffects(scene(undefined, rest), effect([zone], '1'));
  const [a, b] = session.opening.remaining.main.map(row => row.instanceId);
  const drawn = complete(fromSession(session), manual(session, [draw(session, b)]));
  const initial = activating(session);
  const active = complete(drawn, { ...initial, answers: [select(question(drawn.session, initial).candidates[0].id)] });
  const link = active.session.state.chain!.links[0].link;
  const selected = zone === 'deck' ? a : b;
  const chosen = { kind, choiceKey: 'chosen', cards: [selected] };
  const resolved = valueOf(commitBookAction(active, current => commitPlayerAction(current, [
    ({ state }) => ({ lifecycle: { kind: 'pass', window: state.window! }, summary: 'pass', checked: 'pass' }),
    () => ({ lifecycle: { kind: 'resolve', chainId: link.chainId, linkId: link.id }, summary: 'pick', checked: 'pick',
      definitions: repeated ? [link.effect] : [],
      clauses: [{ clauseKey: 'pick', phase: 'resolution', choices: [chosen], operations: [], status: 'applied' }] }),
    ({ nextId }) => ({ lifecycle: { kind: 'closeChain', chainId: link.chainId,
      opens: { kind: 'afterChain', id: nextId('window'), chainId: link.chainId } }, summary: 'close', checked: 'close' }),
  ])));
  const editor = complete(resolved, manual(resolved.session, [pay]));
  const record = resolved.session.nodes.at(-2)!;
  expect(record.executable.versions.definitions).toEqual(repeated ? [link.effect] : []);
  const catalogWith = (zones: ('deck' | 'hand')[]) => ({ ...session.catalog, cards: session.catalog.cards.map(card =>
    card.effects.length ? { ...card, previousEffects: card.effects, effects: [effect(zones, '2')] } : card) });
  const legacy = { ...editor.book, nodes: { ...editor.book.nodes, [record.executable.id]: { ...record, executable: {
    ...record.executable, clauses: [{ ...record.executable.clauses[0], choices: [chosen] }] } } } };
  return { session, a, editor, record, legacy, catalogWith };
}
