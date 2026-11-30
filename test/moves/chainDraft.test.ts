import { expect, it } from 'vitest';
import { applyOperations, forkBranch, replayBranch } from '../../src/core';
import { answerMoveDraft, commitMoveDraft, getRouteArchive, recordLanding, startMoveDraft, undoPlayerAction }
  from '../../src/moves';
import { readSaved, valueOf } from '../core/helpers/branchRoute';
import { confirm, inspectAction, orderTriggers, requestOtherTriggers } from './chainScene';
import { clause, definition, select, withEffects } from './draftScene';
import { scene } from './scene';

const normal = { kind: 'procedure', procedure: 'normal' } as const;
const activate = { kind: 'activation' } as const;
const resolve = { kind: 'resolution' } as const;

it('marks a Battle Phase trigger and refuses to queue it during Main Phase 1', () => {
  const trigger = definition([], { timing: { phases: ['battle'], opportunity: 'trigger' } });
  const start = withEffects(scene(), trigger);
  const source = start.opening.hand[0].card.instanceId;
  const { read, draft } = inspectAction(start, normal, q => select(q.kind === 'source' ? source : 'monster/self/0'));
  if (read.kind !== 'complete') throw Error('Expected trigger review');
  const candidate = read.optionalQuestion!.candidates.find(row => row.card?.instanceId === source)!;
  const attempted = commitMoveDraft(start, answerMoveDraft(draft, select(candidate.id)));
  expect(candidate.diagnostic).toMatchObject({ code: 'trigger-phase-invalid' });
  expect(attempted).toMatchObject({ kind: 'refusal', diagnostic: candidate.diagnostic });
  expect(start.nodes).toEqual([]);
  expect(confirm(start, answerMoveDraft(draft, select())).state.pendingTriggers).toEqual([]);
});

it.each(['place','hand-effect','quick-play','set-trap'] as const)(
  'offers only valid window timings for the selected card activation (%s)', mode => {
    const trap = mode === 'set-trap';
    const cid = trap ? 90003 : 90002;
    const start = withEffects(scene(), definition(mode === 'hand-effect' ? [] : [
      clause('place-source', { kind: 'move', cause: 'rule', reason: 'place', to: 'spellTrap',
        selector: { side: 'actor', zones: [trap ? 'spellTrap' : 'hand'], relation: 'effectSource' } }),
    ], { domain: 'spellTrap', konamiId: cid, timing: { phases: ['main1'], opportunity: ['open','response'] } }));
    const base = { ...start, catalog: { ...start.catalog, cards: start.catalog.cards.map(card =>
      mode === 'quick-play' && card.konamiId === cid ? { ...card, isQuickPlaySpell: true } : card) } };
    const [monster,, spell, trapCard] = base.opening.hand.map(row => row.card.instanceId);
    const source = trap ? trapCard : spell;
    const field = confirm(base, inspectAction(base, trap ? { kind: 'procedure', procedure: 'spellTrapSet' }
      : normal, q => select(q.kind === 'source' ? (trap ? source : monster) : q.candidates[0].id)).draft);
    const attempt = inspectAction(field, { ...activate, source }, q => {
      if (q.kind === 'slot') return select(q.candidates[2].id);
      if (q.kind === 'windowTiming') return select('respond');
    });
    const result = commitMoveDraft(field, attempt.draft);
    const canChooseTiming = mode === 'hand-effect' || mode === 'quick-play';
    expect(attempt.questions.some(q => q.kind === 'windowTiming')).toBe(canChooseTiming);
    if (trap) {
      expect(result).toMatchObject({ kind: 'refusal', diagnostic: { code: 'set-turn-invalid' } });
    } else {
      if (result.kind !== 'complete') throw Error('Expected committed activation');
      const points = result.session.nodes.slice(field.nodes.length).map(row => row.executable.lifecycle);
      if (canChooseTiming) expect(points).toMatchObject([{ kind: 'activate', respondsTo: field.state.window }]);
      else {
        expect(points.map(row => row.kind)).toEqual(['pass','activate']);
        expect(points[1]).not.toHaveProperty('respondsTo');
        expect(result.session.state.cards.find(row => row.instanceId === spell)?.location)
          .toMatchObject({ zone: 'spellTrap', slot: 2, face: 'up' });
        expect(undoPlayerAction(result.session).state).toEqual(field.state);
      }
    }
  });

it.each([false, true])('orders two triggers, resolves newest first and forks every window (reverse=%s)', reverse => {
  const choose = clause('name', { kind: 'declareName' }, { phase: 'resolution',
    choices: [{ kind: 'declareName', key: 'name' }] });
  const trigger = definition([choose], { timing: { phases: ['main1'], opportunity: 'trigger' } });
  const base = withEffects(scene(), trigger);
  const start = { ...base, catalog: { ...base.catalog, evidence: [{ id: 'evidence',
    kind: 'application' as const, context: base.deck.context, derivedFrom: [], premises: [],
    sourceRevision: '1', url: 'urn:test:trigger', isUnconfirmed: true }] } };
  const [summoned, other] = start.opening.hand.map(row => row.card.instanceId);
  const order = reverse ? [other, summoned] : [summoned, other];
  const procedure = inspectAction(start, normal, q => select(q.kind === 'source' ? summoned : 'monster/self/0'));
  if (procedure.read.kind !== 'complete') throw Error('Expected trigger review');
  expect(procedure.read.optionalQuestion!.candidates.map(row => row.card?.instanceId))
    .toEqual([summoned, undefined]);
  const waiting = orderTriggers(start, requestOtherTriggers(start, procedure), ...order);
  expect(waiting.state.pendingTriggers.map(row => row.source.instanceId)).toEqual(order);
  expect(waiting.state.pendingTriggers.find(row => row.source.instanceId === summoned)?.source.location)
    .toMatchObject({ zone: 'monster', slot: 0 });
  expect(recordLanding(waiting)).toMatchObject({ ok: false, diagnostic: { code: 'trigger-pending' } });
  expect(waiting.nodes[0].executable.versions.definitions).toEqual([waiting.state.pendingTriggers[0].effect]);
  const first = confirm(waiting, startMoveDraft(activate));
  expect(first.nodes.at(-1)?.executable.lifecycle).toMatchObject({ respondsTo: waiting.state.window,
    link: { number: 1, source: { instanceId: order[0] } } });
  expect(undoPlayerAction(first).state).toEqual(waiting.state);
  expect(commitMoveDraft(first, startMoveDraft(resolve))).toMatchObject({ kind: 'refusal',
    diagnostic: { code: 'trigger-order-invalid' } });
  const second = confirm(first, startMoveDraft(activate));
  const [one, two] = second.state.chain!.links.map(row => row.link);
  expect(two).toMatchObject({ chainId: one.chainId, number: 2, actor: one.actor, source: { instanceId: order[1] } });
  expect(second.nodes.at(-1)!.executable.lifecycle).toMatchObject({ respondsTo: first.state.window });
  expect(undoPlayerAction(second).state).toEqual(first.state);
  const top = inspectAction(second, { ...resolve, linkId: two.id },
    q => q.kind === 'declareName' ? { kind: 'name', konamiId: 90003 } : undefined);
  const half = confirm(second, top.draft);
  expect(half.state.chain?.links.map(row => row.status)).toEqual(['pending', 'resolved']);
  expect(half.state.window).toBeNull();
  expect(undoPlayerAction(half).state).toEqual(second.state);
  expect(commitMoveDraft(half, startMoveDraft({ ...resolve, linkId: two.id }))).toMatchObject({
    kind: 'refusal', diagnostic: { code: 'draft-link-missing' } });
  const bottom = inspectAction(half, resolve,
    q => q.kind === 'declareName' ? { kind: 'name', konamiId: 90002 } : undefined);
  if (bottom.read.kind !== 'complete') throw Error('Expected chain close');
  expect(bottom.read.optionalQuestion!.candidates.map(row => row.id)).toEqual(['other-triggers']);
  const closed = orderTriggers(half, requestOtherTriggers(half, bottom), summoned);
  expect(closed.nodes.map(row => row.executable.lifecycle.kind)).toEqual([
    'procedure', 'activate', 'activate', 'pass', 'resolve', 'resolve', 'closeChain']);
  expect(closed.state.declarations.map(row => row.konamiId)).toEqual([90003, 90002]);
  expect(undoPlayerAction(closed).state).toEqual(half.state);
  expect(confirm(closed, startMoveDraft(activate)).nodes.at(-1)!.executable.lifecycle)
    .toMatchObject({ kind: 'activate', respondsTo: closed.state.window });
  const archive = valueOf(getRouteArchive(closed));
  const read = readSaved(archive);
  const baseline = archive.index.baseline;
  expect(valueOf(replayBranch(read, baseline, start.catalog)).state).toEqual(closed.state);
  for (const { executable: { id, lifecycle } } of closed.nodes) {
    if (!('opens' in lifecycle)) continue;
    const fork = valueOf(forkBranch(read, baseline, { id: 'branch:fork', revision: '1' },
      { kind: 'window', nodeId: id, windowId: lifecycle.opens.id }, start.catalog));
    expect(fork.state.window).toEqual(lifecycle.opens);
  }
});

it.each(['respond', 'pass'])('chooses %s at both non-link windows and undoes the whole action', timing => {
  const flexible = definition([], { timing: { phases: ['main1'], opportunity: ['response','open'] } });
  const start = withEffects(scene(), flexible);
  const source = start.opening.hand[0].card.instanceId;
  let route = confirm(start, inspectAction(start, normal, q =>
    select(q.kind === 'source' ? source : 'monster/self/0')).draft);
  for (const kind of ['afterProcedure','afterChain']) {
    expect(route.state.window?.kind).toBe(kind);
    const choice = inspectAction(route, { ...activate, source }, q =>
      q.kind === 'windowTiming' ? select(timing) : undefined);
    expect(choice.questions.map(q => q.kind)).toEqual(['effect','windowTiming']);
    const active = confirm(route, choice.draft);
    const points = active.nodes.slice(route.nodes.length).map(row => row.executable.lifecycle);
    if (timing === 'respond') expect(points).toMatchObject([{ kind: 'activate', respondsTo: route.state.window }]);
    else {
      expect(points.map(point => point.kind)).toEqual(['pass','activate']);
      expect(points[1]).not.toHaveProperty('respondsTo');
    }
    expect(undoPlayerAction(active).state).toEqual(route.state);
    route = confirm(active, startMoveDraft(resolve));
  }
});

it.each(['monster','fieldSpell'] as const)('checks the previous link against responseFieldSource=%s', zone => {
  const base = scene();
  const own = definition([]);
  const response = definition([], { konamiId: 90002, timing: { phases: ['main1'], opportunity: 'linkResponse',
    responseFieldSource: { zones: [zone], face: 'up' } } });
  const start = withEffects(base, own, response);
  const [source,, responder] = start.opening.hand.map(row => row.card.instanceId);
  const field = confirm(start, inspectAction(start, normal, q => select(q.kind === 'source' ? source : 'monster/self/0')).draft);
  const active = confirm(field, inspectAction(field, { ...activate, source }).draft);
  const draft = inspectAction(active, { ...activate, source: responder }).draft;
  const result = commitMoveDraft(active, draft);
  if (zone === 'fieldSpell') expect(result).toMatchObject({ kind: 'refusal', diagnostic: { code: 'response-source-invalid' } });
  else {
    expect(result.kind).toBe('complete');
    expect(confirm(active, draft).state.chain?.links[1]).toMatchObject({ respondsTo: active.state.window,
      link: { number: 2, source: { instanceId: responder, location: { zone: 'hand' } } } });
  }
});

it('cleans a shared source occurrence once and lists its trigger in the graveyard', () => {
  const first = definition([], { requiresSourceCleanup: true });
  const second = definition([], { effectKey: 'follow', timing: { phases: ['main1'], opportunity: 'linkResponse' },
    requiresSourceCleanup: true });
  const trigger = definition([], { effectKey: 'depart', timing: { phases: ['main1'], opportunity: 'trigger' } });
  const start = withEffects(scene(), first, second, trigger);
  const source = start.opening.hand[0].card.instanceId;
  const field = confirm(start, inspectAction(start, normal, q => select(q.kind === 'source' ? source : 'monster/self/0')).draft);
  const one = confirm(field, inspectAction(field, { ...activate, source }).draft);
  const two = confirm(one, inspectAction(one, { ...activate, source }, q =>
    select(q.candidates.find(row => row.effect?.effectKey === 'follow')!.id)).draft);
  const half = confirm(two, startMoveDraft(resolve));
  const closed = orderTriggers(half, inspectAction(half, resolve), source);
  expect(closed.nodes.at(-1)!.executable.clauses.flatMap(row => row.operations)).toMatchObject([
    { kind: 'move', card: { instanceId: source }, to: { zone: 'graveyard' } }]);
  expect(closed.state.pendingTriggers).toMatchObject([{ source: { instanceId: source, location: { zone: 'graveyard' } } }]);
  expect(undoPlayerAction(closed).state).toEqual(half.state);
});

it('labels the card activation among link candidates for a response', () => {
  const spell = definition([clause('place', { kind: 'move', selector: {
    side: 'actor', zones: ['hand'], relation: 'effectSource' }, reason: 'place', cause: 'rule', to: 'spellTrap' })],
    { konamiId: 90002, domain: 'spellTrap', printedLabel: null });
  const timing = { phases: ['main1'], opportunity: 'linkResponse' } as const;
  const base = withEffects(scene(), spell, definition([], { timing }), definition([
    clause('negate', { kind: 'negateEffect' }, { phase: 'resolution' })], { timing, effectKey: 'negate' }));
  const [first, second, source] = base.opening.hand.map(row => row.card.instanceId);
  const one = confirm(base, inspectAction(base, { ...activate, source }, q =>
    q.kind === 'slot' ? select(q.candidates[0].id) : undefined).draft);
  const two = confirm(one, inspectAction(one, { ...activate, source: first }).draft);
  const three = confirm(two, inspectAction(two, { ...activate, source: second },
    q => select(q.candidates.find(row => row.effect?.effectKey === 'negate')!.id)).draft);
  const draft = inspectAction(three, resolve, q => {
    if (q.kind !== 'link') return;
    expect(q.candidates).toMatchObject([{ number: 1, isCardActivation: true, label: '魔法を発動する' },
      { number: 2, isCardActivation: false }]);
    return select(q.candidates[0].id);
  });
  expect(draft.questions.some(q => q.kind === 'link')).toBe(true);
});

it('uses the responding actor for the pass, resolution and payment', () => {
  const base = scene();
  const [source, other] = base.opening.hand.map(row => row.card.instanceId);
  const own = definition([]);
  const response = definition([clause('pay', { kind: 'payLifePoints', amount: 250 }, { phase: 'resolution' })],
    { effectKey: 'answer', timing: { phases: ['main1'], opportunity: 'linkResponse' } });
  const location = { zone: 'hand', player: 'opponent' } as const;
  const board = { ...base.state, cards: base.state.cards.map(card => card.instanceId === other
    ? { ...card, owner: 'opponent' as const, location } : card) };
  const state = valueOf(applyOperations(board, [
    { kind: 'reveal', card: { instanceId: other, location }, toPlayer: 'opponent' },
  ], { nodeId: 'node:known-response', catalog: base.catalog }));
  const start = withEffects({ ...base, state }, own, response);
  const first = confirm(start, inspectAction(start, { ...activate, source }).draft);
  const second = confirm(first, inspectAction(first, { ...activate, actor: 'opponent', source: other },
    q => select(q.candidates.find(row => row.effect?.effectKey === 'answer')!.id)).draft);
  const half = confirm(second, inspectAction(second, resolve).draft);
  expect(half.nodes.slice(-2).map(row => [row.executable.lifecycle.kind, row.executable.actor])).toEqual([
    ['pass','opponent'],['resolve','opponent']]);
  expect(half.state.players.opponent.lifePoints).toBe(7750);
  expect(half.state.players.self.lifePoints).toBe(8000);
  const closed = confirm(half, startMoveDraft(resolve));
  expect(closed.nodes.at(-2)?.executable.actor).toBe('self');
});
