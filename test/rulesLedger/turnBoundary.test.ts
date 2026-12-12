import { expect, it } from 'vitest';
import artmage from '../../data/catalog/artmage.json';
import { applyNode, decodeCatalog, decodeExecutableNode, getExpectedUsageTransitions,
  type ExecutableNode, type InstanceId, type RestrictionDefinition } from '../../src/core';
import type { RouteSession } from '../../src/moves';
import { entryMethods } from '../../src/ui/route/moveFormState';
import { valueOf } from '../core/helpers/branchRoute';
import { confirm, inspectAction } from '../moves/chainScene';
import { at, clause, definition, reference, select, withEffects } from '../moves/draftScene';
import { activationDraft, directActivation, directNode, expectDirectRefusal, expectDraftRefusal,
  fieldMonster, prepareCard, resolution } from './activationAuditScene';
import { replayAction, scene } from './basicAuditScene';

const battleTitle = '[B23] [B23.Direct] [B23.Replay] [B23.Cancel] [B25.Start] [B25.Before] '
  + '[B25.After] [B25.End] [B25.Permissions] refuses a printed Battle Phase trigger in Main Phase 1';

it(battleTitle, () => {
  const catalog = valueOf(decodeCatalog(artmage));
  const spell = catalog.cards.find(card => card.konamiId === 21469)!;
  const effect = spell.effects.find(effect => effect.effectKey === 'stop-attack')!;
  const initial = scene();
  const sourceId = initial.opening.hand[2].card.instanceId;
  const graveyard = prepareCard(initial, sourceId, { zone: 'graveyard', player: 'self' });
  const cards = graveyard.state.cards.map(
    card => card.instanceId === sourceId ? { ...card, identity: { kind: 'known' as const,
      konamiId: spell.konamiId } } : card);
  const source = at(cards.find(card => card.instanceId === sourceId)!);
  // 他の条件で拒否されてもフェイズの検証にならないため、誘発順を準備する。
  const ready = { ...graveyard, catalog, state: { ...graveyard.state, cards,
    window: { kind: 'afterProcedure', id: 'window:battle-audit' } as const,
    pendingTriggers: [{ source, effect: reference(effect) }],
  } };
  const cost: ExecutableNode['clauses'] = [{ clauseKey: 'banish', phase: 'activation',
    status: 'applied', choices: [], operations: [{ kind: 'move', reason: 'banish', cause: 'cost',
      card: source, to: { zone: 'banished', player: 'self', face: 'up' } }] }];
  const direct = directActivation(ready.state, sourceId, effect, 'self', cost);
  expectDirectRefusal(ready, { ...direct, phase: 'battle' }, 'history-phase-invalid');
  expect(decodeExecutableNode({ ...direct, lifecycle: { kind: 'attack' } }).ok).toBe(false);
  expectDirectRefusal(ready, { ...direct, usageTransitions: getExpectedUsageTransitions(ready.state,
    direct, reference(effect), effect.usage[0], true, source,
    direct.lifecycle.kind === 'activate' ? direct.lifecycle.link : undefined)! }, 'effect-timing-invalid');
  const draft = activationDraft(ready, sourceId, 'self', question => {
    if (question.kind === 'effect') {
      return select(question.candidates.find(candidate =>
        candidate.effect?.effectKey === effect.effectKey)!.id);
    }
    if (question.kind === 'face') return select('up');
  });
  expectDraftRefusal(ready, draft, 'effect-timing-invalid');
  expect(Object.values(entryMethods).flat()).toEqual([
    'normal', 'monsterSet', 'spellTrapSet', 'synchro', 'xyz', 'link',
  ]);
});

it('[B24] [B24.Defense] [B24.DamageKind] [B25] [B32.Battle] keeps a prepared battle protection dormant', () => {
  const initial = scene([90001, 90006, 90002, 90003, 90004]);
  const [target, source] = initial.opening.hand.map(row => row.card.instanceId);
  const catalog = valueOf(decodeCatalog(artmage));
  const printed = catalog.cards.find(card => card.konamiId === 21421)!;
  const protection = printed.effects.find(effect => effect.effectKey === 'battle-protection')!;
  const destroy = definition([clause('destroy', { kind: 'move', reason: 'destroy', cause: 'effect',
    to: 'graveyard', selector: { zones: ['monster'], side: 'other' } }, { phase: 'resolution' })],
  { konamiId: 90006 });
  let prepared = prepareCard(prepareCard(initial, target, fieldMonster(0, 'opponent')), source, fieldMonster(0));
  prepared = { ...prepared, state: { ...prepared.state, cards: prepared.state.cards.map(card =>
    card.instanceId === target ? { ...card, identity: { kind: 'known' as const, konamiId: printed.konamiId } }
      : card) }, catalog: { ...prepared.catalog, cards: [...prepared.catalog.cards, printed] } };
  const cases = [withEffects(prepared, destroy), withEffects(prepared, destroy, protection)].map(route => {
    const activated = confirm(route, activationDraft(route, source));
    const resolved = confirm(activated, inspectAction(activated, resolution, question =>
      question.kind === 'operand' ? select(target) : undefined).draft);
    expect(replayAction(route, resolved)).toEqual(resolved.state);
    expect(resolved.state.cards.find(card => card.instanceId === target)?.location)
      .toEqual({ zone: 'graveyard', player: 'opponent' });
    for (const player of ['self', 'opponent'] as const) {
      expect(resolved.state.players[player].lifePoints).toBe(route.state.players[player].lifePoints);
    }
    return resolved.nodes.map(node => node.historical.judgment);
  });
  expect(cases[1]).toEqual(cases[0]);
  expect(Object.values(entryMethods).flat()).toEqual([
    'normal', 'monsterSet', 'spellTrapSet', 'synchro', 'xyz', 'link',
  ]);
});

it('[B24.Protection] [C86.21421.battle-protection.r2] [C86.21422.prevent-battle-damage.r2] [C86.21421.battle-protection.r2.condition:1] [C86.21422.prevent-battle-damage.r2.condition:1] [V83.fieldEntry.judgeFieldEntries.object.1] [V83.applyOperations.applyOperations.wrapper.Sb2a451afbcd5eb2b] revives Graflare and Litera in Main Phase 1 without applying their battle effects', () => {
  const catalog = valueOf(decodeCatalog(artmage));
  const revive = definition([clause('revive', { kind: 'summon', method: 'special',
    selector: { side: 'actor', zones: ['graveyard'], attributes: { kinds: ['monster'] } } },
  { phase: 'resolution' })]);
  for (const cid of [21421, 21422]) {
    const printed = catalog.cards.find(card => card.konamiId === cid)!;
    const protection = printed.effects.find(effect => effect.printedLabel === '②')!;
    expect(protection.timing.phases).toEqual(['battle']);
    const initial = scene([90001, cid, 90002, 90003, 90004]);
    const [source, target] = initial.opening.hand.map(row => row.card.instanceId);
    const ready = prepareCard(prepareCard(initial, source, fieldMonster(0)), target,
      { zone: 'graveyard', player: 'self' });
    const prepared = { ...ready, catalog: { ...ready.catalog, cards: [...ready.catalog.cards, printed] } };
    const judgments = [withEffects(prepared, revive), withEffects(prepared, revive, protection)]
      .map(route => {
        const active = confirm(route, activationDraft(route, source));
        const resolved = confirm(active, inspectAction(active, resolution, question => {
          if (question.kind === 'operand') return select(target);
          if (question.kind === 'slot') return select(question.candidates[0].id);
          if (question.kind === 'position') return select('attack');
        }).draft);
        const direct = resolved.nodes.reduce((state, { executable }) => {
          const result = applyNode(state, executable, route.catalog, 'commit');
          if (executable.lifecycle.kind === 'resolve') expect(result.judgment?.status).toBe('合法');
          return valueOf(result);
        }, route.state);
        expect(direct).toEqual(resolved.state);
        expect(resolved.state.cards.find(card => card.instanceId === target)?.location)
          .toMatchObject({ zone: 'monster', player: 'self', face: 'up' });
        expect(resolved.nodes.at(-2)!.historical.judgment.status).toBe('合法');
        return resolved.nodes.map(node => node.historical.judgment);
      });
    expect(judgments[1]).toEqual(judgments[0]);
  }
});

it('[B26] [B26.HandLimit] [B26.Ouka] cannot enter an End Phase operation or activate its effect in Main Phase 1', () => {
  const effect = definition([], { timing: { opportunity: 'open', phases: ['end'] } });
  const route = withEffects(scene(), effect);
  const source = route.opening.hand[0].card.instanceId;
  const ready = prepareCard(route, source, fieldMonster(0));
  expectDraftRefusal(ready, activationDraft(ready, source), 'effect-timing-invalid');
  const node = directActivation(ready.state, source, effect);
  expectDirectRefusal(ready, node, 'effect-timing-invalid');
  expectDirectRefusal(ready, { ...node, phase: 'end' }, 'history-phase-invalid');
  expect(Object.values(entryMethods).flat()).toEqual([
    'normal', 'monsterSet', 'spellTrapSet', 'synchro', 'xyz', 'link',
  ]);
});

function activationLock(route: RouteSession, source: InstanceId) {
  const restriction: RestrictionDefinition = {
    key: 'lock', action: 'activate', starts: 'application', duration: 'endOfTurn',
    forbidden: { side: 'actor', zones: ['monster'], konamiIds: [90006] },
  };
  const apply = definition([clause('lock', { kind: 'restrict', restriction }, { phase: 'resolution' })]);
  const limited = definition([], { konamiId: 90006 });
  const catalogued = withEffects(route, apply, limited);
  const active = confirm(catalogued, activationDraft(catalogued, source));
  const closed = confirm(active, inspectAction(active, resolution).draft);
  return { catalogued, closed, limited };
}

it('[B26.Expiry] retains a turn-end restriction after its chain closes and refuses explicit early expiry', () => {
  const initial = scene([90001, 90006, 90002, 90003, 90004]);
  const [source, target] = initial.opening.hand.map(row => row.card.instanceId);
  const ready = prepareCard(prepareCard(initial, source, fieldMonster(0)), target, fieldMonster(1));
  const { catalogued, closed, limited } = activationLock(ready, source);
  const action = { kind: 'activation', source: target } as const;
  expect(replayAction(catalogued, closed)).toEqual(closed.state);
  expect(closed.state.restrictions).toHaveLength(1);
  const earlier = confirm(catalogued, inspectAction(catalogued, action).draft);
  expect(replayAction(catalogued, earlier)).toEqual(earlier.state);
  expectDraftRefusal(closed, activationDraft(closed, target), 'restriction-violated');
  const nodes = closed.nodes.map(node => node.executable);
  const close = nodes.at(-1)!;
  const beforeClose = nodes.slice(0, -1).reduce((state, node) =>
    valueOf(applyNode(state, node, closed.catalog)), catalogued.state);
  expectDirectRefusal({ ...closed, state: beforeClose }, { ...close, clauses: [{
    clauseKey: 'early-expiry', phase: 'chainClose', status: 'applied', choices: [],
    operations: [{ kind: 'expireRestriction', restrictionId: closed.state.restrictions[0].id }],
  }] }, 'restriction-record-invalid');
  const afterPass = valueOf(applyNode(closed.state, directNode(closed.state, {
    kind: 'pass', window: closed.state.window!,
  }, 'opponent', undefined, 'node:audit-expiry-pass'), closed.catalog));
  expectDirectRefusal({ ...closed, state: afterPass },
    directActivation(afterPass, target, limited), 'restriction-violated');
});
