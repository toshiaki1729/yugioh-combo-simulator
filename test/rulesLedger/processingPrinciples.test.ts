import { expect, it } from 'vitest';
import { applyNode, type ClauseOutcome, type ExecutableNode, type Selector, type UsagePolicy } from '../../src/core';
import { commitMoveDraft, type DraftQuestion, type RouteSession } from '../../src/moves';
import type { CardData } from '../../src/carddb';
import { valueOf } from '../core/helpers/branchRoute';
import { confirm, inspectAction } from '../moves/chainScene';
import { clause, definition, select, selectorChoice, withEffects } from '../moves/draftScene';
import { activation, activationDraft, directActivation, expectDirectRefusal, fieldMonster,
  fieldSpellTrap, prepareCard, resolution, spellTrapActivation } from './activationAuditScene';
import { replayAction, scene } from './basicAuditScene';
import { extraDown, field, grave, hand, id, locate, main, prepare, runDefinedSummon, summon }
  from './summonAuditScene';

function checkResolution(route: RouteSession, answer?: (question: DraftQuestion) =>
  ReturnType<typeof select> | undefined) {
  const settled = confirm(route, inspectAction(route, resolution, answer).draft);
  expect(replayAction(route, settled)).toEqual(settled.state);
  return settled;
}

function getResolution(route: RouteSession, settled: RouteSession) {
  return settled.nodes.slice(route.nodes.length).find(({ executable }) =>
    executable.lifecycle.kind === 'resolve')!.executable;
}

function getBeforeNode(route: RouteSession, settled: RouteSession, node: ExecutableNode) {
  return settled.nodes.slice(route.nodes.length, settled.nodes.findIndex(
    row => row.executable.id === node.id)).reduce((board, { executable }) =>
    valueOf(applyNode(board, executable, route.catalog)), route.state);
}

it('[P06.BanishedCardSingle] returns a face-down banished card to its owner’s public graveyard', () => {
  const selector: Selector = { side: 'either', zones: ['banished'] };
  const recover = definition([
    clause('pick', { kind: 'choose' }, { choices: [{ ...selectorChoice('chosen', selector), kind: 'targets' }] }),
    clause('return', { kind: 'move', selector, to: 'graveyard', reason: 'return', cause: 'effect' },
      { phase: 'resolution', subjectChoice: 'chosen' }),
  ], { konamiId: 91001 });
  const ready = withEffects(prepare(
    { name: 'caster', types: ['effect'], location: field('caster', main(0)) },
    { name: 'other', types: ['normal'], owner: 'opponent', location: { zone: 'banished', face: 'down', player: 'opponent' } },
    { name: 'wrong-zone', types: ['normal'], owner: 'opponent', location: { zone: 'graveyard', player: 'opponent' } },
  ), recover);
  const announced = confirm(ready, activationDraft(ready, id('caster'), 'self', question =>
    question.kind === 'targets' ? select(id('other')) : undefined));
  expect(replayAction(ready, announced)).toEqual(announced.state);
  const wrong = activationDraft(ready, id('caster'), 'self', question =>
    question.kind === 'targets' ? select(id('wrong-zone')) : undefined);
  expect(commitMoveDraft(ready, wrong)).toMatchObject({ kind: 'refusal',
    diagnostic: { code: 'selector-mismatch' } });
  const badActivation = directActivation(ready.state, id('caster'), recover, 'self', [{
    clauseKey: 'pick', phase: 'activation', status: 'applied', operations: [],
    choices: [{ kind: 'targets', choiceKey: 'chosen', cards: [id('wrong-zone')] }],
  }]);
  expectDirectRefusal(ready, badActivation, 'selector-mismatch');
  const settled = checkResolution(announced);
  expect(locate(settled, 'other').location).toEqual({ zone: 'graveyard', player: 'opponent' });
  expect(settled.state.cards.find(card => card.instanceId === id('other'))?.knownTo).toEqual(['self', 'opponent']);
});

it('[P07] negates a field effect after its self-release cost and permits a new graveyard effect', () => {
  const sourceOnField = { zones: ['monster'], side: 'actor', relation: 'effectSource' } as const;
  const fieldEffect = definition([
    clause('release', { kind: 'move', selector: sourceOnField, to: 'graveyard',
      reason: 'release', cause: 'cost' }),
    clause('draw-field', { kind: 'draw', count: 1 }, { phase: 'resolution' }),
  ]);
  const graveEffect = definition([
    clause('draw-grave', { kind: 'draw', count: 1 }, { phase: 'resolution' }),
  ], { effectKey: 'grave' });
  const start = withEffects(scene(undefined, [90008, 90006]), fieldEffect, graveEffect);
  const source = start.opening.hand[0].card.instanceId;
  const placement = fieldMonster(0);
  const ready = prepareCard(start, source, placement);
  const negated = { ...ready, state: { ...ready.state, negatedEffects: [{
    occurrence: { instanceId: source, occurrenceId: placement.occurrenceId }, duration: 'endOfTurn',
    resetsWhenFaceDown: true,
  }] } } satisfies RouteSession;
  let appliedDraw: ClauseOutcome | undefined;
  for (const [route, isNegated] of [[ready, false], [negated, true]] as const) {
    const announced = confirm(route, activationDraft(route, source, 'self', question => {
      if (question.kind === 'effect') return select(question.candidates.find(row =>
        row.effect?.effectKey === fieldEffect.effectKey)!.id);
      if (question.kind === 'operand') return select(source);
    }));
    expect(replayAction(route, announced)).toEqual(announced.state);
    expect(announced.state.cards.find(row => row.instanceId === source)?.location).toEqual(grave);
    const settled = checkResolution(announced, question =>
      question.kind === 'drawMode' ? select('unknown') : undefined);
    expect(settled.state.players.self.remainingDeckCount).toBe(isNegated ? 2 : 1);
    const node = getResolution(announced, settled);
    expect(node.clauses[0].status).toBe(isNegated ? 'skipped' : 'applied');

    if (!isNegated) {
      appliedDraw = node.clauses[0];
      continue;
    }
    if (!appliedDraw) throw Error('Expected the unnegated draw');
    expectDirectRefusal({ ...announced, state: getBeforeNode(announced, settled, node) },
      { ...node, clauses: [appliedDraw] }, 'clause-outcome-invalid');
    const fromGrave = confirm(settled, activationDraft(settled, source, 'self', question =>
      question.kind === 'effect' ? select(question.candidates.find(row =>
        row.effect?.effectKey === graveEffect.effectKey)!.id) : undefined));
    expect(replayAction(settled, fromGrave)).toEqual(fromGrave.state);
    const finished = checkResolution(fromGrave, question =>
      question.kind === 'drawMode' ? select('unknown') : undefined);
    expect(finished.state.players.self.remainingDeckCount).toBe(1);
    expect(getResolution(fromGrave, finished).clauses[0].status).toBe('applied');
  }
});

it('[P07.FaceDownReset] clears lingering negation only on the change to face-down defense', () => {
  const target: Selector = { side: 'actor', zones: ['monster'], konamiIds: [91002] };
  const source = id('subject');
  const from = field('subject', main(1));
  for (const face of ['up', 'down'] as const) {
    const change = definition([clause('position', { kind: 'move', selector: target, cause: 'effect',
      reason: 'place', to: 'monster', destinationFace: face }, { phase: 'resolution' })], { konamiId: 91001 });
    const prepared = withEffects(prepare(
      { name: 'caster', types: ['effect'], location: field('caster', main(0)) },
      { name: 'subject', types: ['effect'], location: from },
    ), change);
    const entry = { occurrence: { instanceId: source, occurrenceId: from.occurrenceId },
      duration: 'endOfTurn', resetsWhenFaceDown: true } as const;
    const ready = { ...prepared, state: { ...prepared.state, negatedEffects: [entry] } };
    const active = confirm(ready, activationDraft(ready, id('caster')));
    expect(replayAction(ready, active)).toEqual(active.state);
    expect(active.state.negatedEffects).toEqual([entry]);
    const settled = checkResolution(active, question => {
      if (question.kind === 'operand') return select(source);
      if (question.kind === 'slot') return select('monster/self/1');
      if (question.kind === 'position') return select(face === 'up' ? 'defense' : 'down');
    });
    expect(locate(settled, 'subject').location).toMatchObject({ ...from, face, position: 'defense' });
    expect(settled.state.negatedEffects).toEqual(face === 'up' ? [entry] : []);
  }
});

it.each(['spell', 'trap'] as const)(
  '[P08] a removed Continuous %s resolves without its presence-dependent operation', kind => {
    const cid = kind === 'spell' ? 90002 : 90003;
    const opponentField: Selector = { side: 'other', zones: ['monster'] };
    const backrow: Selector = { side: 'other', zones: ['spellTrap'], face: 'up' };
    const placement = spellTrapActivation(cid, kind === 'spell' ? 'hand' : 'spellTrap', 'open');
    const continuous = { ...placement, canActivateOnSetTurn: kind === 'trap', clauses: [...placement.clauses,
      clause('present', { kind: 'checkPresence', subject: 'faceUpSourceInZone' }, { phase: 'resolution' }),
      clause('turn-down', { kind: 'move', selector: opponentField, to: 'monster',
        destinationSide: 'other', destinationFace: 'down', cause: 'effect', reason: 'place' },
      { phase: 'resolution', requiresApplied: 'present' }),
    ] };
    const destroy = definition([clause('destroy', { kind: 'move', to: 'graveyard',
      cause: 'effect', reason: 'destroy', selector: backrow }, { phase: 'resolution' })],
    { konamiId: 90006, timing: { opportunity: 'linkResponse', phases: ['main1'] } });
    const base = withEffects(scene([90001, 90006, 90002, 90003, 90004]), continuous, destroy);
    const getCard = (konamiId: number): CardData | undefined => {
      const card = base.getCard(konamiId);
      return card && konamiId === cid ? { ...card, property: 'continuous' } : card;
    };
    const [, opponent, spell, trap] = base.opening.hand.map(row => row.card.instanceId);
    const source = kind === 'spell' ? spell : trap;
    const prepared = prepareCard({ ...base, getCard }, opponent, fieldMonster(0, 'opponent'));
    const ready = kind === 'spell' ? prepared : prepareCard(prepared, trap, fieldSpellTrap(0, 'down'), 1);
    const announced = confirm(ready, activationDraft(ready, source));
    expect(replayAction(ready, announced)).toEqual(announced.state);
    const counter = confirm(announced, activationDraft(announced, opponent, 'opponent'));
    const removed = checkResolution(counter, question => question.kind === 'operand' ? select(source) : undefined);
    expect(removed.state.chain?.links[0].status).toBe('pending');
    expect(removed.state.cards.find(row => row.instanceId === source)?.location).toEqual(grave);
    const failed = checkResolution(removed);
    expect(getResolution(removed, failed).clauses).toMatchObject([
      { clauseKey: 'present', status: 'failed' }, { clauseKey: 'turn-down', status: 'skipped' },
    ]);
    expect(failed.state.cards.find(row => row.instanceId === opponent)?.location).toMatchObject({ face: 'up' });
    const resolved = getResolution(removed, failed);
    const state = getBeforeNode(removed, failed, resolved);
    const beforeCleanup = valueOf(applyNode(state, resolved, removed.catalog));
    expect(beforeCleanup.chain?.links[0]).toMatchObject({ status: 'resolved', resolution: 'normal' });
    const control = checkResolution(announced, question => {
      if (question.kind === 'operand') return select(opponent);
      if (question.kind === 'slot') return select('monster/opponent/0');
    });
    expect(control.state.cards.find(row => row.instanceId === opponent)?.location).toMatchObject({ face: 'down' });
    const illegal = { ...resolved, clauses: getResolution(announced, control).clauses };
    expectDirectRefusal({ ...removed, state }, illegal, 'clause-outcome-invalid');
  });

it('[P15.Atomic] refuses a new activation between resolution operations', () => {
  const first = definition([clause('first-draw', { kind: 'draw', count: 1 }, { phase: 'resolution' }),
    clause('later-draw', { kind: 'draw', count: 1 }, { phase: 'resolution', requiresApplied: 'first-draw' })]);
  const reply = definition([], { konamiId: 90006,
    timing: { phases: ['main1'], opportunity: 'linkResponse' } });
  const base = withEffects(scene([90001, 90006, 90002, 90003, 90004], [90008, 90007]), first, reply);
  const [source, responder] = base.opening.hand.map(card => card.card.instanceId);
  const ready = prepareCard(prepareCard(base, source, fieldMonster(0)), responder, fieldMonster(0, 'opponent'));
  const active = confirm(ready, activationDraft(ready, source));
  const counter = confirm(active, activationDraft(active, responder, 'opponent'));
  expect(replayAction(active, counter)).toEqual(counter.state);
  const settled = checkResolution(active, question => question.kind === 'drawMode' ? select('unknown') : undefined);
  const node = getResolution(active, settled);
  expect(node.clauses.map(row => row.clauseKey)).toEqual(['first-draw', 'later-draw']);
  const state = getBeforeNode(active, settled, node);
  const resolving = { ...active, state, counter: settled.counter,
    nodes: settled.nodes.slice(0, settled.nodes.findIndex(row => row.executable.id === node.id)) };
  const incomplete = { ...node, clauses: [node.clauses[0]] };
  expectDirectRefusal(resolving, incomplete, 'clause-missing');
  const check = inspectAction(resolving, { ...activation, source: responder, actor: 'opponent' });
  expect(commitMoveDraft(resolving, check.draft)).toMatchObject({ kind: 'refusal',
    diagnostic: { code: 'window-mismatch' } });
  expectDirectRefusal(resolving, directActivation(state, responder, reply, 'opponent'), 'window-mismatch');
});

it.each(['use', 'successfulActivation'] as const)(
  '[P09] counts %s after activation negation and after effect negation', consumeOn => {
    const policy: UsagePolicy = { key: 'once', scope: 'cardName', period: 'turn', limit: 1,
      reserveAt: 'activation', consumeOn };
    const spell = { ...spellTrapActivation(90002, 'hand', 'open'), usage: [policy],
      requiresSourceCleanup: true };
    for (const kind of ['negateActivation', 'negateEffect'] as const) {
      const response = definition([clause('counter', { kind, link: 'respondedLink' }, { phase: 'resolution' })],
        { konamiId: 90006, timing: { opportunity: 'linkResponse', phases: ['main1'] } });
      const base = withEffects(scene([90002, 90002, 90006, 90003, 90004]), spell, response);
      const [first, copy, responder] = base.opening.hand.map(card => card.card.instanceId);
      const ready = prepareCard(base, responder, fieldMonster(0, 'opponent'));
      const active = confirm(ready, activationDraft(ready, first));
      expect(replayAction(ready, active)).toEqual(active.state);
      const second = confirm(active, activationDraft(active, responder, 'opponent'));
      expect(replayAction(active, second)).toEqual(second.state);
      const closed = checkResolution(checkResolution(second));
      const isSpent = consumeOn === 'use' || kind === 'negateEffect';
      expect(closed.state.usages.map(row => [row.consumed, row.reservations.length])).toEqual([[Number(isSpent), 0]]);
      const draft = activationDraft(closed, copy);
      if (isSpent) {
        expect(commitMoveDraft(closed, draft)).toMatchObject({ kind: 'refusal',
          diagnostic: { code: 'usage-limit-reached' } });
        const allowed = checkResolution(active);
        const withoutUsage = { ...allowed, state: { ...allowed.state, usages: [] } };
        const successful = confirm(withoutUsage, activationDraft(withoutUsage, copy));
        const node = successful.nodes.at(-1)!.executable;
        const open = getBeforeNode(withoutUsage, successful, node);
        expectDirectRefusal({ ...allowed, state: { ...open, usages: closed.state.usages } },
          node, 'usage-limit-reached');
      } else {
        const accepted = confirm(closed, draft);
        expect(replayAction(closed, accepted)).toEqual(accepted.state);
      }
    }
  });

it('[P15.OptionalTail] keeps an earlier successful operation when a dependent optional operation is declined', () => {
  const target: Selector = { side: 'actor', zones: ['graveyard'], konamiIds: [90007] };
  const effect = definition([
    clause('first', { kind: 'summon', selector: target, method: 'special' }, { phase: 'resolution' }),
    clause('later', { kind: 'draw', count: 1 }, { phase: 'resolution', requiresApplied: 'first', isMandatory: false }),
  ]);
  const banish = definition([clause('banish', { kind: 'move', selector: { ...target, side: 'other' },
    to: 'banished', reason: 'banish', destinationFace: 'up', cause: 'effect' }, { phase: 'resolution' })],
  { konamiId: 90006, timing: { phases: ['main1'], opportunity: 'linkResponse' } });
  const base = withEffects(scene([90001, 90006, 90007, 90002, 90003], [90008]), effect, banish);
  const [source, responder, targetId] = base.opening.hand.map(row => row.card.instanceId);
  const withSource = prepareCard(base, source, fieldMonster(0));
  const withResponder = prepareCard(withSource, responder, fieldMonster(0, 'opponent'));
  const ready = prepareCard(withResponder, targetId, grave);
  const active = confirm(ready, activationDraft(ready, source));
  expect(replayAction(ready, active)).toEqual(active.state);
  let appliedTail: ClauseOutcome | undefined;
  for (const [answer, expected] of [['skip', 1], ['apply', 0]] as const) {
    const settled = checkResolution(active, question => {
      if (question.kind === 'operand') return select(targetId);
      if (question.kind === 'slot') return select('monster/self/1');
      if (question.kind === 'face') return select('up');
      if (question.kind === 'position') return select('attack');
      if (question.kind === 'drawMode') return select('unknown');
      if (question.kind === 'clauseStatus' && question.clauseKey === 'later') return select(answer);
    });
    const node = getResolution(active, settled);
    expect(node.clauses.map(row => row.status)).toEqual(['applied', answer === 'skip' ? 'skipped' : 'applied']);
    expect(settled.state.players.self.remainingDeckCount).toBe(expected);
    expect(settled.state.cards.find(row => row.instanceId === targetId)?.location)
      .toMatchObject({ zone: 'monster', slot: 1 });
    if (answer === 'apply') appliedTail = node.clauses[1];
  }
  const countered = confirm(active, activationDraft(active, responder, 'opponent'));
  const missing = checkResolution(countered, question => question.kind === 'operand' ? select(targetId) : undefined);
  expect(missing.state.cards.find(row => row.instanceId === targetId)?.location).toMatchObject({ zone: 'banished' });
  const unavailable = inspectAction(missing, resolution, question => {
    if (question.kind === 'clauseStatus') return select(question.clauseKey === 'first' ? 'fail' : 'skip');
  });
  expect(unavailable.questions.some(question => question.clauseKey === 'later')).toBe(false);
  const settled = confirm(missing, unavailable.draft);
  expect(replayAction(missing, settled)).toEqual(settled.state);
  const node = getResolution(missing, settled);
  expect(node.clauses).toMatchObject([
    { clauseKey: 'first', status: 'failed', operations: [] },
    { clauseKey: 'later', status: 'skipped', operations: [] },
  ]);
  expect(settled.state.players.self.remainingDeckCount).toBe(1);
  if (!appliedTail) throw Error('Expected the applied optional draw');
  expectDirectRefusal({ ...missing, state: getBeforeNode(missing, settled, node) },
    { ...node, clauses: [node.clauses[0], appliedTail] }, 'clause-outcome-invalid');
});

it('[P19.Owner] returns a controlled monster to its owner’s hand', () => {
  const selector: Selector = { side: 'actor', zones: ['monster'] };
  const bounce = definition([clause('return', { kind: 'move', cause: 'effect', reason: 'return',
    selector, to: 'hand' }, { phase: 'resolution' })], { konamiId: 91001 });
  const route = withEffects(prepare(
    { name: 'caster', types: ['effect'], location: field('caster', main(0)) },
    { name: 'guest', types: ['normal'], owner: 'opponent', location: field('guest', main(1)) },
  ), bounce);
  const active = confirm(route, activationDraft(route, id('caster')));
  expect(replayAction(route, active)).toEqual(active.state);
  const settled = checkResolution(active, question => question.kind === 'operand' ? select(id('guest')) : undefined);
  expect(locate(settled, 'guest').location).toEqual({ zone: 'hand', player: 'opponent' });
  const node = getResolution(active, settled);
  const op = node.clauses[0].operations[0];
  if (op.kind !== 'move' || op.reason !== 'return') throw Error('Expected return operation');
  const wrong: ExecutableNode = { ...node, clauses: [{ ...node.clauses[0], operations: [
    { kind: 'move', reason: op.reason, cause: op.cause, card: op.card, to: { zone: 'hand', player: 'self' } },
  ] }] };
  expectDirectRefusal({ ...active, state: getBeforeNode(active, settled, node) }, wrong,
    'destination-owner-mismatch');
});

it('[P12.InsideFusion] distinguishes an activation response from a summon within the resolving effect', () => {
  const base = prepare(
    { name: 'spell', types: ['effect'], location: hand },
    { name: 'target', types: ['fusion'], level: 8, location: extraDown },
    { name: 'first', types: ['normal'], location: hand },
    { name: 'second', types: ['normal'], location: hand },
    { name: 'responder', types: ['effect'], owner: 'opponent', location: fieldMonster(0, 'opponent') },
  );
  const place = spellTrapActivation(91001, 'hand', 'open');
  const fusion = { ...place, requiresSourceCleanup: true, clauses: [...place.clauses,
    clause('fuse', { kind: 'summon', method: 'fusion', selector: { side: 'actor', zones: ['extra'] },
      materials: { choiceKey: 'materials', to: 'graveyard' } }, { phase: 'resolution', choices: [{
      kind: 'cards', key: 'materials', selector: { side: 'actor', zones: ['hand'] }, minimum: 2, maximum: 2,
    }] }),
  ] };
  const reply = definition([clause('counter', { kind: 'negateActivation', link: 'respondedLink' },
    { phase: 'resolution' })], { konamiId: 91005, timing: { opportunity: 'linkResponse', phases: ['main1'] } });
  const ready = withEffects({ ...base, catalog: { ...base.catalog, cards: base.catalog.cards.map(card =>
    card.konamiId === 91001 ? { ...card, attributes: { kinds: ['spell'] } } : card) } }, fusion, reply);
  const active = confirm(ready, activationDraft(ready, id('spell')));
  const countered = confirm(active, activationDraft(active, id('responder'), 'opponent'));
  expect(replayAction(active, countered)).toEqual(countered.state);
  const canceled = checkResolution(checkResolution(countered));
  expect(locate(canceled, 'target').location).toEqual(extraDown);

  const move = summon(active, 'fusion', main(0), ['first', 'second']);
  const settled = confirm(active, runDefinedSummon(active, move).draft);
  expect(replayAction(active, settled)).toEqual(settled.state);
  expect(locate(settled, 'target').location).toMatchObject({ zone: 'monster', slot: 0 });
  expect(settled.state.window?.kind).toBe('afterChain');
  const node = getResolution(active, settled);
  const waiting = getBeforeNode(active, settled, node);
  const inResolution = { ...active, state: waiting, counter: settled.counter,
    nodes: settled.nodes.slice(0, settled.nodes.findIndex(row => row.executable.id === node.id)) };
  const draft = activationDraft(inResolution, id('responder'), 'opponent');
  expect(commitMoveDraft(inResolution, draft)).toMatchObject({ kind: 'refusal',
    diagnostic: { code: 'window-mismatch' } });
  expectDirectRefusal(inResolution, directActivation(waiting, id('responder'), reply, 'opponent'),
    'window-mismatch');
});
