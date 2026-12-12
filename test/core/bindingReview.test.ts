import { expect, expectTypeOf, it } from 'vitest';
import {
  applyNode, applyOperations, decodeCatalog, forkBranch, replayBranch, type ClauseOutcome, type Judgment,
} from '../../src/core';
import { activation, chainId, clause, effect, pass, step } from './helpers/historyNodes';
import { checkSelector } from '../../src/core/judgment/checkSelector';
import { alternative, enterRoute, readSaved, saveNode, valueOf, writeArchive } from './helpers/branchRoute';
import { context, graveyard, monster, openBoard, summon } from './helpers/reducerBoards';
import { cost, data, payment, recruit, scene, selector } from './helpers/bindingScene';

it('retains missing procedure references beside a resolved continuous definition', () => {
  const { catalog, state, node } = scene([], { timing: { phases: ['main1'], opportunity: 'continuous' } });
  const missing = { ...effect, domain: 'procedure' as const, effectKey: 'missing' };
  const procedure = step(state, 'node:procedure', { kind: 'procedure', opens: { kind: 'afterProcedure', id: 'window:procedure' } },
    { clauses: [clause('legacy-payment', 'procedure', payment)] });
  for (const definitions of [[missing], [missing, effect]]) {
    const result = applyNode(state, { ...procedure, versions: { ...node.versions, definitions } }, catalog, 'replay');
    expect(result).toMatchObject({ ok: true, judgment: { status: '情報不足', finding: { code: 'definition-missing' } } });
  }
  expect(applyNode(state, { ...procedure, versions: { ...node.versions, definitions: [] } }, catalog))
    .not.toHaveProperty('judgment');
  expect(applyNode(state, procedure, catalog)).toMatchObject({ ok: false,
    diagnostic: { code: 'clause-unbound', clauseKey: 'legacy-payment' } });
});

it('rejects conflicting version pins even when the link revision exists', () => {
  const { catalog, state, node } = scene([]);
  const result = applyNode(state, { ...node, versions: { ...node.versions, definitions: [{ ...effect, revision: 'old' }] } }, catalog);
  expect(result).toMatchObject({ ok: false, diagnostic: { code: 'definition-pin-mismatch', path: ['versions', 'definitions', 0] } });
  expect(applyNode(state, { ...node, versions: { ...node.versions, definitions: [] } }, catalog).ok).toBe(true);
});

it('checks mandatory outcomes before an earlier unsupported operation', () => {
  const earlier = { ...cost, key: 'declare', action: { kind: 'declareName' } };
  const { catalog, state, node } = scene([earlier, cost]);
  const declare = clause('declare', 'activation', { kind: 'declareName', player: 'self', historyKey: 'names', konamiId: 90001 });
  const before = structuredClone(state);
  expect(applyNode(state, { ...node, clauses: [declare] }, catalog)).toMatchObject({
    ok: false, diagnostic: { code: 'clause-missing', clauseKey: 'pay' } });
  const wrong = clause('pay', 'activation', { ...payment, player: 'opponent' });
  expect(applyNode(state, { ...node, clauses: [declare, wrong] }, catalog)).toMatchObject({
    ok: false, diagnostic: { code: 'clause-operation-invalid', clauseKey: 'pay' } });
  expect(state).toEqual(before);
});

it('declines a procedure condition and requires a recorded trigger opportunity', () => {
  const { state, node, catalog } = scene([], { ...effect, domain: 'procedure', timing: { phases: ['main1'], opportunity: 'procedure' },
    evidenceIds: ['example'], conditions: [{ kind: 'unsupported', sourceText: 'test', evidenceId: 'example' }] });
  const procedure = step(state, 'node:procedure', { kind: 'procedure', opens: { kind: 'afterProcedure', id: 'window:procedure' } });
  const procedureNode = { ...procedure, versions: { ...node.versions, definitions: [{ ...effect, domain: 'procedure' as const }] } };
  expect(applyNode(state, procedureNode, catalog)).toMatchObject({ ok: true, judgment: { status: '自動判定未対応',
    evidenceIds: ['example'], finding: { code: 'procedure-not-evaluated' } } });
  const trigger = scene([], { timing: { phases: ['main1'], opportunity: 'trigger' } });
  expect(applyNode(state, node, trigger.catalog)).toMatchObject({ ok: false, diagnostic: { code: 'effect-timing-invalid' } });
  const event = { kind: 'procedure', opens: { kind: 'afterProcedure', id: 'window:summon' } } as const;
  const source = node.lifecycle.link.source;
  for (const triggerOrder of [[], [{ source, effect }]]) {
    const recorded = step(state, 'node:summon', { ...event, triggerOrder });
    const waiting = valueOf(applyNode(state, recorded, trigger.catalog));
    const result = applyNode(waiting, activation(waiting, 'trigger', source), trigger.catalog);
    expect(result).toMatchObject({ ok: true, judgment: { status: triggerOrder.length ? '合法' : '自動判定未対応' } });
  }
});

it('rejects absent, self and forward prerequisites at their catalog paths', () => {
  for (const prerequisite of ['typo', 'pay', 'later']) {
    const result = decodeCatalog(data([{ ...cost, requiresApplied: prerequisite }, { ...cost, key: 'later' }]));
    expect(result).toMatchObject({ ok: false, diagnostic: { code: 'clause-prerequisite-invalid', path: ['cards', 2, 'effects', 0, 'clauses', 0, 'requiresApplied'] } });
  }
});

it('requires a shared clause key and a single phase for simultaneous processing', () => {
  const first = { ...cost, simultaneousGroup: cost.key };
  const second = { ...first, key: 'second' };
  const valid = data([first, second]);
  expect(decodeCatalog(valid)).toStrictEqual({ ok: true, value: valid });
  for (const [clauses, index, code] of [
    [[{ ...first, simultaneousGroup: 'missing' }, { ...second, simultaneousGroup: 'missing' }],
      0, 'missing-entry'],
    [[first], 0, 'simultaneous-group-invalid'],
    [[cost, second, { ...second, key: 'third' }], 1, 'simultaneous-group-invalid'],
    [[first, { ...recruit, simultaneousGroup: first.key }], 1, 'simultaneous-group-invalid'],
  ] as const) {
    expect(decodeCatalog(data(clauses))).toMatchObject({ ok: false, diagnostic: {
      code, path: ['cards', 2, 'effects', 0, 'clauses', index, 'simultaneousGroup'],
    } });
  }
});

it('binds the payer to the actor unless the definition specifies the other side', () => {
  for (const payer of ['actor', 'other'] as const) {
    const action = payer === 'actor' ? cost.action : { ...cost.action, payer };
    const { state, node, catalog } = scene([{ ...cost, action }]);
    for (const player of ['self', 'opponent'] as const) {
      const paid = { ...node, clauses: [clause('pay', 'activation', { ...payment, player })] };
      expect(applyNode(state, paid, catalog).ok).toBe((player === 'self') === (payer === 'actor'));
    }
  }
});

it('binds the summon controller and disallows undeclared or reserved materials', () => {
  for (const destinationSide of ['actor', 'other'] as const) {
    const action = destinationSide === 'actor' ? recruit.action : { ...recruit.action, destinationSide };
    const { catalog, state, node } = scene([{ ...recruit, action }]);
    const pending = pass(valueOf(applyNode(state, node, catalog)));
    const material = pending.cards[2];
    const waiting = { ...pending, reserved: [material.instanceId] };
    const card = waiting.cards[1];
    const finish = step(waiting, 'node:resolve', { kind: 'resolve', chainId, linkId: node.lifecycle.link.id });
    for (const controller of ['self', 'opponent'] as const) {
      const to = { ...monster(card), controller, player: controller };
      const op = summon(card, to, 'special');
      const apply = (operation: typeof op) => applyNode(waiting, { ...finish, clauses: [clause('recruit', 'resolution', operation)] }, catalog);
      expect(apply(op).ok).toBe((controller === 'self') === (destinationSide === 'actor'));
      for (const entry of [material, waiting.cards[3]]) {
        const extra = { ...op, materials: [{ card: entry, to: graveyard }] };
        expect(apply(extra).ok).toBe(false);
        if (entry === material) expect(applyOperations(waiting, [extra], context)).toMatchObject({ ok: false,
          diagnostic: { code: 'reserved-summon-material', path: ['operations', 0, 'materials', 0, 'card'] } });
      }
    }
  }
});

it('binds declared material choices to the selected instances and their destination', () => {
  const materials = { choiceKey: 'materials', to: 'graveyard' };
  const choice = { key: 'materials', kind: 'cards', minimum: 1, maximum: 1, selector };
  const { catalog, state, node } = scene([{ ...recruit, choices: [choice], action: { ...recruit.action, materials } }]);
  const waiting = pass(valueOf(applyNode(state, node, catalog)));
  const card = waiting.cards[1], material = waiting.cards[2];
  const finish = step(waiting, 'node:resolve', { kind: 'resolve', chainId, linkId: node.lifecycle.link.id });
  const choices = [{ kind: 'cards' as const, choiceKey: choice.key, cards: [material.instanceId] }];
  for (const [entry, to, allowed] of [[material, graveyard, true], [waiting.cards[3], graveyard, false],
    [material, { zone: 'banished', player: 'self', face: 'up' }, false]] as const) {
    const op = summon(card, monster(card), 'special', [{ card: entry, to }]);
    const record = { ...finish, clauses: [{ ...clause('recruit', 'resolution', op), choices }] };
    expect(applyNode(waiting, record, catalog).ok).toBe(allowed);
    if (allowed) {
      const reserved = { ...waiting, reserved: [material.instanceId] };
      expect(applyNode(reserved, record, catalog)).toMatchObject({ ok: false,
        diagnostic: { code: 'reserved-summon-material', path: ['clauses', 0, 'operations', 0, 'materials', 0, 'card'] } });
    }
  }
});

it('rejects three selected cards when the allowed maximum is two', () => {
  const { state, node, catalog } = scene([{ ...cost, action: { kind: 'choose' }, choices: [
    { key: 'cards', kind: 'cards', minimum: 1, maximum: 2, selector }] }]);
  for (const count of [2, 3]) {
    const choices = [{ kind: 'cards' as const, choiceKey: 'cards', cards: state.cards.slice(0, count).map(card => card.instanceId) }];
    expect(applyNode(state, { ...node, clauses: [{ ...clause('pay', 'activation'), choices }] }, catalog).ok).toBe(count === 2);
  }
});

it('refuses a dependent resolution after the optional activation prerequisite was skipped', () => {
  const { state, node, catalog } = scene([{ ...cost, isMandatory: false }, { ...recruit, requiresApplied: cost.key }]);
  const skip: ClauseOutcome = { ...clause('pay', 'activation'), status: 'skipped', code: 'optional', reason: '任意の支払いを見送りました。' };
  const waiting = pass(valueOf(applyNode(state, { ...node, clauses: [skip] }, catalog)));
  const card = waiting.cards[1], op = summon(card, monster(card), 'special');
  const finish = step(waiting, 'node:resolve', { kind: 'resolve', chainId, linkId: node.lifecycle.link.id });
  expect(applyNode(waiting, { ...finish, clauses: [clause('recruit', 'resolution', op)] }, catalog)).toMatchObject({
    ok: false, diagnostic: { code: 'clause-outcome-invalid' } });
});

it('exposes typed replay judgments separately from archive diagnostics for both branch APIs', () => {
  const { entries, window, route } = enterRoute();
  const first = route.path[0], catalog = valueOf(decodeCatalog(data([cost])));
  const saved = readSaved(writeArchive(route.branch, { ...entries, nodes: [saveNode(first)] }));
  for (const result of [replayBranch(saved, route.branch, catalog),
    forkBranch(saved, route.branch, alternative, window, catalog)]) {
    if (result.ok || !('judgment' in result)) throw new Error('Expected a replay failure');
    expectTypeOf(result.judgment).toEqualTypeOf<Judgment>();
    expect(result.judgment.finding).toMatchObject({ code: 'clause-missing' });
  }
  const missing = replayBranch(saved, { ...route.branch, revision: 'absent' }, catalog);
  expect(missing.ok).toBe(false);
  expect(missing).not.toHaveProperty('judgment');
});

it('combines conjunctive selector facts within each candidate identity', () => {
  const state = openBoard();
  const [effectMonster, , pendulum] = state.cards;
  const card = { ...effectMonster, identity: { kind: 'unresolved' as const, candidates: [effectMonster.instanceId, pendulum.instanceId] } };
  const selected = { side: 'actor', zones: ['hand'], konamiIds: [90001], attributes: { monsterTypes: ['pendulum'] } } as const;
  expect(checkSelector(state, selected, card, context.catalog, 'self')).toMatchObject({ status: '条件を満たさない' });
  expect(checkSelector(state, { ...selected, konamiIds: [90002] }, card, context.catalog, 'self')).toMatchObject({ status: '情報不足' });
  expect(checkSelector(state, { ...selected, konamiIds: [90001, 90002], attributes: { kinds: ['monster'] } },
    card, context.catalog, 'self')).toBeUndefined();
});
