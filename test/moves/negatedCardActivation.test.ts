import { expect, it } from 'vitest';
import { applyNode, applyOperations, checkActivationConditions, checkSelector, decodeGameState, recheckManualNode,
  rejudgeBranch, replayBranch, type EffectClause, type RecordedOperation, type Selector } from '../../src/core';
import { answerMoveDraft, getRouteArchive, startMoveDraft, type DraftAnswer, type RouteSession } from '../../src/moves';
import { readSaved, valueOf } from '../core/helpers/branchRoute';
import { confirm, inspectAction } from './chainScene';
import { at, clause, definition, select, withEffects } from './draftScene';
import { instance, play } from './routeChoices';
import { scene } from './scene';
import type { CardData } from '../../src/carddb';

const resolve = { kind: 'resolution' } as const;
const graveyard = { zone: 'graveyard', player: 'self' } as const;
const notes: DraftAnswer = { kind: 'notes', notes: { playerChoice: '記録します。', evidenceNote: '本文を確認しました。' } };
const response = { opportunity: 'linkResponse', phases: ['main1'] } as const;
const field: Selector = { side: 'either', zones: ['spellTrap'] };
const trigger: Selector = { ...field, relation: 'triggerSource' };

function negate(kind: 'negateActivation' | 'negateEffect' = 'negateActivation', ...extra: EffectClause[]) {
  return definition([clause('negate', { kind, link: 'respondedLink' }, { phase: 'resolution' }), ...extra],
    { effectKey: 'counter', timing: response });
}

function placeCard(konamiId: number, ...extra: EffectClause[]) {
  const place = clause('place', { kind: 'move', reason: 'place', cause: 'rule', to: 'spellTrap',
    selector: { zones: ['hand', 'spellTrap'], side: 'actor', relation: 'effectSource' } });
  return definition([place, ...extra], { konamiId, domain: 'spellTrap', effectKey: 'activate-card',
    canActivateOnSetTurn: true, timing: { phases: ['main1'], opportunity: ['open', 'linkResponse'] } });
}

function card(route: RouteSession, cid: number) {
  return route.state.cards.find(row => row.instanceId === instance(route, cid))!;
}

function withProperty(route: RouteSession, cid: number, property: CardData['property']) {
  return { ...route, getCard: (id: number) => id === cid ? { ...route.getCard(id)!, property } : route.getCard(id) };
}

function activate(route: RouteSession, cid: number, effect: string, slot = 0) {
  return play(route, { kind: 'activation', source: instance(route, cid) }, { effect, slot });
}

function closeOperations(route: RouteSession) {
  const close = route.nodes.at(-1)!.executable;
  expect(close.lifecycle.kind).toBe('closeChain');
  return close.clauses.flatMap(row => row.operations);
}

function send(route: RouteSession, cid: number) {
  return { kind: 'move', card: at(card(route, cid)), reason: 'send', cause: 'rule', to: graveyard };
}

it('excludes link 2 from field destruction at link 3 and from the graveyard through link 1', () => {
  const sweep = clause('sweep', { kind: 'move', cause: 'effect', reason: 'destroy', to: 'graveyard', selector: field },
    { phase: 'resolution', choices: [{ kind: 'cards', key: 'field-cards', selector: field, minimum: 1, maximum: 5 }] });
  const route = withEffects(withProperty(scene(), 90003, 'continuous'), definition([], { effectKey: 'first' }),
    placeCard(90003), negate('negateActivation', sweep));
  const other = instance(route, 90002), trap = instance(route, 90003);
  const setOther = play(route, { kind: 'procedure', procedure: 'spellTrapSet' }, { source: other, slot: 0 });
  const setTrap = play(setOther, { kind: 'procedure', procedure: 'spellTrapSet' }, { source: trap, slot: 1 });
  const first = activate(setTrap, 90001, 'first');
  const second = activate(first, 90003, 'activate-card', 1);
  expect(card(second, 90003).location).toEqual({ ...card(setTrap, 90003).location, face: 'up' });
  const third = activate(second, 90001, 'counter');
  const afterSweep = play(third, resolve, { cards: { sweep: other } });
  const sweepRecord = afterSweep.nodes.at(-1)!.executable;
  const beforeSweep = valueOf(applyNode(third.state, afterSweep.nodes.at(-2)!.executable, route.catalog));
  const wrong = sweepRecord.clauses.map(row => row.clauseKey !== 'sweep' ? row : { ...row,
    choices: [{ choiceKey: 'field-cards', kind: 'cards' as const, cards: [other, trap] }],
    operations: [...row.operations, { kind: 'move' as const, cause: 'effect' as const, reason: 'destroy' as const,
      card: at(card(second, 90003)), to: graveyard }] });
  expect(applyNode(beforeSweep, { ...sweepRecord, clauses: wrong }, route.catalog))
    .toMatchObject({ ok: false, diagnostic: { code: 'selector-mismatch' } });
  expect(card(afterSweep, 90002).location).toEqual(graveyard);
  const beforeFirst = play(afterSweep, resolve);
  expect(beforeFirst.state.chain!.links.map(row => row.resolution ?? row.status))
    .toEqual(['pending', 'activationNegated', 'normal']);
  const roundTrip = valueOf(decodeGameState(JSON.parse(JSON.stringify(beforeFirst.state))));
  expect(roundTrip).toEqual(beforeFirst.state);
  const pending = card(beforeFirst, 90003);
  expect(pending.location).toEqual(card(second, 90003).location);
  const emptyField = definition([], { conditions: [{ kind: 'controlsNoCards' }] });
  expect(checkActivationConditions(roundTrip, route.catalog, emptyField, 'self',
    at(card(beforeFirst, 90001)), null).kind).toBe('satisfied');
  for (const selector of [field, { side: 'either', zones: ['graveyard'] } as const]) {
    expect(checkSelector(roundTrip, selector, pending, route.catalog)).toMatchObject({ ok: false });
  }
  expect(applyOperations(roundTrip, [{ kind: 'move', card: at(pending), to: graveyard,
    cause: 'effect', reason: 'destroy' }], { catalog: route.catalog, nodeId: 'node:lower' }))
    .toMatchObject({ ok: false, diagnostic: { code: 'negated-card-disposal' } });
  const closed = play(beforeFirst, resolve);
  expect(closeOperations(closed)).toEqual([send(second, 90003)]);
  expect(card(closed, 90003).location).toEqual(graveyard);
});

it('skips a lower link’s dependent payment when another node negated the responded activation', () => {
  const check = definition([
    clause('present', { kind: 'checkPresence', subject: 'triggerSource' }, { phase: 'resolution' }),
    clause('pay', { kind: 'payLifePoints', amount: 500 }, { phase: 'resolution', requiresApplied: 'present' }),
  ], { effectKey: 'check', timing: response });
  const counter = definition([clause('negate', { kind: 'negateActivation' }, { phase: 'resolution' })],
    { effectKey: 'counter', timing: response });
  const route = withEffects(withProperty(scene(), 90002, 'continuous'), placeCard(90002), check, counter);
  const first = activate(route, 90002, 'activate-card');
  const second = activate(first, 90001, 'check');
  const ordinary = play(second, resolve);
  expect(ordinary.state.players.self.lifePoints).toBe(7500);
  const third = activate(second, 90001, 'counter');
  const resolution = inspectAction(third, resolve, question => {
    if (question.kind === 'link') return select(first.state.chain!.links[0].link.id);
  });
  const negated = confirm(third, resolution.draft);
  const checked = play(negated, resolve);
  expect(checked.nodes.at(-1)!.executable.clauses.map(row => [row.clauseKey, row.status]))
    .toEqual([['present', 'failed'], ['pay', 'skipped']]);
  expect(checked.state.players.self.lifePoints).toBe(8000);
  const forged = { ...checked.nodes.at(-1)!.executable, clauses: ordinary.nodes.at(-1)!.executable.clauses };
  expect(applyNode(negated.state, forged, route.catalog)).toMatchObject({
    ok: false, diagnostic: { code: 'clause-outcome-invalid' } });
});

it.each(['whileOnField', 'whileFaceUp'] as const)(
  'allows the lower link to discard after negation of a Trap with an activation-started %s restriction', duration => {
    const hand: Selector = { side: 'actor', zones: ['hand'] };
    const discard = definition([clause('discard', { kind: 'move', cause: 'effect', reason: 'discard',
      to: 'graveyard', selector: hand }, { phase: 'resolution',
      choices: [{ kind: 'cards', key: 'discard', selector: hand, minimum: 1, maximum: 1 }] })],
    { effectKey: 'discarder' });
    const restrict = clause('restrict', { kind: 'restrict', restriction: { key: 'no-hand-move',
      starts: 'activation', duration, action: 'move', forbidden: hand } });
    const route = withEffects(withProperty(scene(), 90003, 'continuous'), discard, placeCard(90003, restrict), negate());
    const set = play(route, { kind: 'procedure', procedure: 'spellTrapSet' }, { source: instance(route, 90003), slot: 0 });
    const first = activate(set, 90001, 'discarder');
    const second = activate(first, 90003, 'activate-card');
    const move = { kind: 'move', cause: 'effect', reason: 'discard', card: at(card(second, 90004)), to: graveyard } as const;
    expect(applyOperations(second.state, [move], { catalog: route.catalog, actor: 'self', nodeId: 'node:discard' }))
      .toMatchObject({ ok: false, diagnostic: { code: 'restriction-violated' } });
    const third = activate(second, 90001, 'counter');
    const beforeFirst = play(play(third, resolve), resolve);
    expect(card(beforeFirst, 90003).location).toEqual(card(second, 90003).location);
    const closed = play(beforeFirst, resolve, { cards: { discard: instance(route, 90004) } });
    expect(closed.nodes.at(-2)!.executable.clauses[0].operations).toEqual([move]);
    expect(card(closed, 90004).location).toEqual(graveyard);
    expect(closeOperations(closed)).toEqual([send(second, 90003)]);
  });

it.each(['destroy', 'banish', 'place'] as const)('honors the negator’s explicit %s on the activated occurrence', reason => {
  const destination = { destroy: 'graveyard', banish: 'banished', place: 'spellTrap' } as const;
  const dispose = clause('dispose', { kind: 'move', cause: 'effect', reason, to: destination[reason],
    destinationFace: reason === 'place' ? 'down' : undefined, selector: trigger }, { phase: 'resolution' });
  const route = withEffects(withProperty(scene(), 90002, 'continuous'), placeCard(90002), negate('negateActivation', dispose));
  const active = activate(route, 90002, 'activate-card');
  const answered = activate(active, 90001, 'counter');
  const disposed = play(answered, resolve, { slot: 0, cards: { dispose: instance(route, 90002) } });
  const expected = reason === 'place' ? { ...card(active, 90002).location, face: 'down' }
    : reason === 'banish' ? { zone: 'banished', player: 'self', face: 'up' } : graveyard;
  const moves = disposed.nodes.at(-1)!.executable.clauses.flatMap(row => row.operations).filter(op => op.kind === 'move');
  expect(moves).toEqual([{ kind: 'move', cause: 'effect', reason, to: expected, card: at(card(active, 90002)) }]);
  const closed = play(disposed, resolve);
  expect(closeOperations(closed)).toEqual([]);
  expect(card(closed, 90002).location).toEqual(expected);
  if (reason === 'destroy') {
    const returned = { ...card(active, 90002).location, occurrenceId: 'occurrence:returned' } as const;
    const state = valueOf(applyOperations(disposed.state, [{ kind: 'move', cause: 'effect', reason: 'place',
      card: at(card(disposed, 90002)), to: returned }], { catalog: route.catalog, nodeId: 'node:return' }));
    const later = play({ ...disposed, state }, resolve);
    expect(closeOperations(later)).toEqual([]);
    expect(card(later, 90002).location).toEqual(returned);
  }
});

it.each(['stayOnField', 'sendToGraveyard', 'effect', 'negateEffect'] as const)(
  'keeps the described %s premise and its manual judgment', mode => {
    const route = withEffects(scene(), negate(mode === 'negateEffect' ? mode : 'negateActivation'));
    const source = instance(route, 90002);
    const placed = play(route, { kind: 'manualActivation', source, description: { domain: 'spellTrap',
      activation: mode === 'sendToGraveyard' ? mode : 'stayOnField' } }, { slot: 0 });
    const active = mode === 'effect' ? play(play(placed, resolve), { kind: 'manualActivation', source,
      description: { domain: 'spellTrap', activation: 'effect' } }) : placed;
    const closed = play(play(activate(active, 90001, 'counter'), resolve), resolve);
    const isSent = mode === 'stayOnField' || mode === 'sendToGraveyard';
    expect(closeOperations(closed)).toEqual(isSent ? [send(active, 90002)] : []);
    expect(card(closed, 90002).location).toEqual(isSent ? graveyard : card(active, 90002).location);
    for (const row of [active.nodes.at(-1)!, closed.nodes.at(-2)!]) {
      expect(row.historical.judgment.status).toBe('自動判定未対応');
      expect(recheckManualNode(row.executable, route.catalog).status).toBe('not-verifiable');
    }
  });

it('sends a negated Pendulum activation to the graveyard and a destroyed established scale to the face-up Extra Deck', () => {
  const route = withEffects(scene([90008, 90001, 90002, 90003, 90004]), negate());
  const request = startMoveDraft({ kind: 'manualActivation', source: instance(route, 90008),
    description: { domain: 'spellTrap', activation: 'stayOnField' } });
  const active = confirm(route, [select('spellTrap/self/0'), select('pendulum'), select('finish'), notes]
    .reduce(answerMoveDraft, request));
  const answered = play(activate(active, 90001, 'counter'), resolve);
  const closed = play(answered, resolve);
  expect(closeOperations(closed)).toEqual([send(active, 90008)]);
  const source = card(active, 90008);
  const reset = { kind: 'move', reason: 'place', cause: 'effect', card: at(source),
    to: { ...source.location, face: 'down', position: 'spellTrap' } } as RecordedOperation;
  const context = { catalog: route.catalog, nodeId: answered.nodes.at(-1)!.executable.id };
  expect(applyOperations(answered.state, [reset], context)).toMatchObject({ ok: false,
    diagnostic: { code: 'negated-card-disposal' } });
  const destroy = { kind: 'move', reason: 'destroy', cause: 'effect', card: at(source), to: graveyard } as const;
  expect(valueOf(applyOperations(answered.state, [destroy], context)).cards[0].location).toEqual(graveyard);
  const established = play(active, resolve);
  expect(applyOperations(established.state, [destroy], context)).toMatchObject({ ok: false,
    diagnostic: { code: 'pendulum-must-enter-extra' } });
  const extra = { zone: 'extra', player: 'self', face: 'up' } as const;
  expect(valueOf(applyOperations(established.state, [{ ...destroy, to: extra }], context)).cards[0].location).toEqual(extra);
});

it('replays a staying Normal Spell under evaluator 5 and identifies its missing send only in current rejudgment', () => {
  const base = scene();
  const start = withEffects({ ...base, catalog: { ...base.catalog, evidence: [{ id: 'evidence', kind: 'application',
    context: base.deck.context, derivedFrom: [], isUnconfirmed: true, premises: [], sourceRevision: '1', url: 'urn:test:negation' }] } },
    placeCard(90002), negate());
  const active = activate(start, 90002, 'activate-card');
  const closed = play(play(activate(active, 90001, 'counter'), resolve), resolve);
  expect(closeOperations(closed)).toEqual([send(active, 90002)]);
  const saved = valueOf(getRouteArchive(closed));
  const legacy = { ...saved, nodes: saved.nodes.map(({ executable, historical }) => {
    const versions = { ...executable.versions, evaluator: '5' };
    const isClose = executable.lifecycle.kind === 'closeChain';
    return { executable: { ...executable, versions, clauses: isClose ? [] : executable.clauses },
      historical: { ...historical, versions, summary: isClose ? 'チェーンの処理が終わりました。' : historical.summary } };
  }) };
  const archive = readSaved(legacy);
  const before = structuredClone(archive);
  const replay = valueOf(replayBranch(archive, archive.index.baseline, start.catalog));
  expect(replay.state.cards.find(row => row.instanceId === instance(start, 90002))?.location).toEqual(card(active, 90002).location);
  const review = valueOf(rejudgeBranch(archive, archive.index.baseline, start.catalog));
  expect(review.blockedAt).toMatchObject({ nodeId: closed.nodes.at(-1)!.executable.id, code: 'chain-cleanup-missing' });
  expect(review.changed.map(row => row.nodeId)).toEqual([closed.nodes.at(-1)!.executable.id]);
  expect(archive).toEqual(before);
});

it('distinguishes a negated Equip with a live target from a successful activation whose target disappeared', () => {
  const monsters: Selector = { zones: ['monster'], side: 'either' };
  const equip = placeCard(90002, clause('target', { kind: 'choose' }, {
    choices: [{ kind: 'targets', key: 'target-monster', minimum: 1, maximum: 1, selector: monsters }] }),
    clause('unequipped', { kind: 'move', cause: 'rule', reason: 'send', to: 'graveyard',
      selector: { ...field, relation: 'effectSource' } }, { phase: 'resolution', isMandatory: false }));
  const remove = definition([clause('destroy-target', { kind: 'move', cause: 'effect', reason: 'destroy',
    to: 'graveyard', selector: monsters }, { phase: 'resolution' })], { effectKey: 'remove-target', timing: response });
  const route = withEffects(withProperty(scene(), 90002, 'equip'), equip, negate(), remove);
  const monster = instance(route, 90001);
  const summoned = play(route, { kind: 'procedure', procedure: 'normal' }, { source: monster, slot: 0 });
  const draft = inspectAction(summoned, { kind: 'activation', source: instance(route, 90002) }, q => {
    if (q.kind === 'targets') return select(monster);
    if (q.kind === 'slot') return select('spellTrap/self/0');
  });
  const active = confirm(summoned, draft.draft);
  const negated = play(activate(active, 90001, 'counter'), resolve);
  const closed = play(negated, resolve);
  expect(card(closed, 90001).location.zone).toBe('monster');
  expect(closeOperations(closed)).toEqual([send(active, 90002)]);
  const gone = play(activate(active, 90001, 'remove-target'), resolve, { cards: { 'destroy-target': monster } });
  expect(card(gone, 90001).location).toEqual(graveyard);
  const success = play(gone, resolve);
  expect(success.nodes.at(-2)!.executable.clauses.flatMap(row => row.operations)).toEqual([send(active, 90002)]);
  expect(card(success, 90002).location).toEqual(graveyard);
  expect(closeOperations(success)).toEqual([]);
  const applied = applyNode(gone.state, success.nodes.at(-2)!.executable, route.catalog);
  expect(applied).toMatchObject({ ok: true, resolution: 'normal' });
});

it('records an unsupported re-Set in the negator’s manual clause', () => {
  const manual: EffectClause = { key: 'disposition', capability: 'unsupported', sourceText: 'セットします。',
    phase: 'resolution', isMandatory: true, evidenceId: 'evidence', choices: [] };
  const route = withEffects(scene(), placeCard(90003), negate('negateActivation', manual));
  const source = instance(route, 90003);
  const set = play(route, { kind: 'procedure', procedure: 'spellTrapSet' }, { source, slot: 3 });
  const active = activate(set, 90003, 'activate-card', 3);
  const answered = activate(active, 90001, 'counter');
  const choices = ['move', 'place', source, 'finish'];
  const resolution = inspectAction(answered, resolve, q => {
    if (['manualClause', 'moveReason', 'operand'].includes(q.kind)) return select(choices.shift()!);
    if (q.kind === 'manualNotes') return notes;
  });
  const reset = confirm(answered, resolution.draft);
  const record = reset.nodes.at(-1)!;
  expect(record.executable.processing.mode).toBe('manual');
  expect(record.historical.judgment.status).toBe('自動判定未対応');
  expect(record.executable.clauses.flatMap(row => row.operations)).toEqual([
    { kind: 'negateActivation', linkId: active.state.chain!.links[0].link.id },
    { kind: 'move', cause: 'effect', reason: 'place', card: at(card(active, 90003)), to: card(set, 90003).location }]);
  const closed = play(reset, resolve);
  expect(closeOperations(closed)).toEqual([]);
  expect(card(closed, 90003).location).toEqual(card(set, 90003).location);
});

it('keeps an already face-up Continuous Trap when its effect activation is negated', () => {
  const effect = definition([], { konamiId: 90003, domain: 'spellTrap', effectKey: 'face-up-effect' });
  const route = withEffects(withProperty(scene(), 90003, 'continuous'), placeCard(90003), effect, negate());
  const set = play(route, { kind: 'procedure', procedure: 'spellTrapSet' }, { source: instance(route, 90003), slot: 2 });
  const placed = play(activate(set, 90003, 'activate-card', 2), resolve);
  const active = activate(placed, 90003, 'face-up-effect');
  const closed = play(play(activate(active, 90001, 'counter'), resolve), resolve);
  expect(closeOperations(closed)).toEqual([]);
  expect(card(closed, 90003).location).toEqual(card(placed, 90003).location);
});

it('does not apply the source’s own leave-field text to a negated card activation', () => {
  const leave = definition([clause('banish', { kind: 'move', cause: 'effect', reason: 'banish', to: 'banished',
    selector: { side: 'actor', zones: ['graveyard'], relation: 'effectSource' } }, { phase: 'resolution' })],
    { konamiId: 90003, domain: 'spellTrap', effectKey: 'after-leaving', timing: { opportunity: 'trigger', phases: ['main1'] },
      conditions: [{ kind: 'unsupported', evidenceId: 'evidence', sourceText: '表側のこのカードがフィールドから離れた場合' }] });
  const route = withEffects(withProperty(scene(), 90003, 'continuous'), placeCard(90003), leave, negate());
  const source = instance(route, 90003);
  const set = play(route, { kind: 'procedure', procedure: 'spellTrapSet' }, { source, slot: 0 });
  const active = activate(set, 90003, 'activate-card');
  const negated = play(activate(active, 90001, 'counter'), resolve);
  const closed = play(negated, resolve);
  expect(closeOperations(closed)).toEqual([send(active, 90003)]);
  expect(closed.state.pendingTriggers).toEqual([]);
  expect(card(closed, 90003).location).toEqual(graveyard);
});
