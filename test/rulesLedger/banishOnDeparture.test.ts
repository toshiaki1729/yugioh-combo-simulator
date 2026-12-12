import { expect, it } from 'vitest';
import { applyNode, type CardDefinition, type GameState } from '../../src/core';
import { commitBareProcedure, commitPlayerAction, type RouteSession } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { faceUpExtra, graveyard } from '../core/helpers/reducerBoards';
import { beast, maecenas, medius } from '../fixtures/routes/artmageScenario';
import { catalog, ram } from '../fixtures/routes/zoodiacScenario';
import { maiden, nervedo, openTrial, vidrium } from '../fixtures/trials/trialBook';
import { confirm, inspectAction } from '../moves/chainScene';
import { clause, definition, select, withEffects } from '../moves/draftScene';
import { instance, play } from '../moves/routeChoices';
import { expectDirectRefusal, expectDraftRefusal, fieldMonster, fieldSpellTrap, prepareCard,
  resolution, spellTrapActivation } from './activationAuditScene';
import { replayAction, scene } from './basicAuditScene';

const book = 5432;
const torrent = 5114;
const ordinary = 90001;
const banished = { zone: 'banished', player: 'self', face: 'up' } as const;

function reviveMedius(nextMonster = ordinary) {
  const opening = scene([medius, ram, nextMonster, book, torrent], [90001]);
  const activation = spellTrapActivation(book, 'hand', 'open');
  const flip = clause('flip', { kind: 'move', reason: 'place', cause: 'effect', to: 'monster',
    destinationFace: 'down', selector: { side: 'actor', zones: ['monster'], face: 'up' } },
  { phase: 'resolution' });
  const cards: CardDefinition[] = [
    ...catalog.cards, ...opening.catalog.cards,
    { konamiId: book, name: '月の書', aliases: [], revision: '1', evidenceIds: [],
      attributes: { kinds: ['spell'] }, effects: [{ ...activation, clauses: [...activation.clauses, flip] }] },
    { konamiId: torrent, name: '激流葬', aliases: [], revision: '1', evidenceIds: [],
      attributes: { kinds: ['trap'] }, effects: [] },
  ];
  const route: RouteSession = { ...opening, state: { ...opening.state, turn: 3 },
    catalog: { ...catalog, cards }, getCard: id => {
      if (id === book) return { konamiId: book, name: '月の書', kinds: ['spell'], property: 'quickPlay' };
      if (id === torrent) return { konamiId: torrent, name: '激流葬', kinds: ['trap'], property: 'normal' };
      return opening.getCard(id);
    } };
  const source = instance(route, medius);
  const returned = instance(route, ram);
  const set = prepareCard(route, instance(route, torrent), fieldSpellTrap(1, 'down'), 1);
  const ready = prepareCard(set, source, graveyard);
  const active = play(ready, { kind: 'activation', source }, { effect: 'return-and-revive' });
  const revived = play(active, resolution, { slot: 0, cards: { 'return-monster': returned } });
  expect(revived.nodes.at(-2)!.executable.processing.mode).toBe('automatic');
  expect(revived.state.cards.find(row => row.instanceId === returned)?.location.zone).toBe('deck');
  const placement = revived.state.cards.find(row => row.instanceId === source)!.location;
  if (placement.zone !== 'monster') throw Error('Expected revived monster');
  expect(revived.state.banishOnDeparture).toEqual([{ instanceId: source, occurrenceId: placement.occurrenceId }]);
  expect(replayAction(ready, revived)).toEqual(revived.state);
  return revived;
}

it('[C86.21419.return-and-revive.r1] [C86.21419.return-and-revive.r1.clause:banish-on-departure] T1-S46 banishes the revived monster on destruction unless Book of Moon reset it', () => {
  const revived = reviveMedius();
  const source = instance(revived, medius);
  const summoned = instance(revived, ordinary);
  const active = play(revived, { kind: 'activation', source: instance(revived, book) },
    { effect: 'ability', slot: 0 });
  const flipped = confirm(active, inspectAction(active, resolution, question => {
    if (question.kind === 'operand') return select(source);
    if (question.kind === 'slot') return select('monster/self/0');
    if (question.kind === 'position') return select('down');
  }).draft);
  expect(flipped.state.banishOnDeparture).toEqual([]);
  expect(flipped.state.cards.find(card => card.instanceId === source)?.location)
    .toMatchObject({ zone: 'monster', face: 'down', position: 'defense' });
  expect(replayAction(revived, flipped)).toEqual(flipped.state);
  for (const line of [revived, flipped]) {
    const normal = play(line, { kind: 'procedure', procedure: 'normal' }, { source: summoned, slot: 1 });
    const response = play(normal, { kind: 'manualActivation', source: instance(line, torrent),
      description: { domain: 'spellTrap', activation: 'sendToGraveyard' } }, { timing: 'respond' });
    const targets = [source, summoned];
    const action = inspectAction(response, resolution, question => {
      if (question.kind === 'manualClause') return select(targets.length ? 'move' : 'finish');
      if (question.kind === 'moveReason') return select('destroy');
      if (question.kind === 'operand') return select(targets.shift()!);
      if (question.kind === 'destination') return select('graveyard');
      if (question.kind === 'manualNotes') return { kind: 'notes', notes: {
        playerChoice: '激流葬', evidenceNote: '5114' } };
    });
    const resolved = confirm(response, action.draft);
    const expected = line === revived ? banished : graveyard;
    expect(resolved.state.cards.find(card => card.instanceId === source)?.location).toEqual(expected);
    expect(resolved.state.cards.find(card => card.instanceId === summoned)?.location).toEqual(graveyard);
    expect(resolved.state.banishOnDeparture).toEqual([]);
    expect(replayAction(line, resolved)).toEqual(resolved.state);
    expect(replayAction(line, resolved, 'replay')).toEqual(resolved.state);
    const [pass, resolutionNode] = resolved.nodes.slice(response.nodes.length).map(row => row.executable);
    const checked = resolved.nodes.at(-2)!.historical.judgment.checkedStates ?? [];
    expect(checked.filter(row => row.kind === 'banishOnDeparture')).toEqual(line === revived
      ? [{ kind: 'banishOnDeparture', occurrenceId: revived.state.banishOnDeparture![0].occurrenceId }]
      : []);
    const passed: GameState = valueOf(applyNode(response.state, pass, line.catalog));
    const before = structuredClone(passed);
    const wrong = structuredClone(resolutionNode);
    const destruction = wrong.clauses[0].operations[0];
    if (destruction.kind !== 'move' || destruction.reason !== 'destroy') throw Error('Expected destruction');
    destruction.to = line === revived ? graveyard : banished;
    expect(applyNode(passed, wrong, line.catalog)).toMatchObject({
      ok: false, diagnostic: { code: 'move-action-invalid' },
    });
    expect(passed).toEqual(before);
    const snapshot = structuredClone(response.state);
    const passPoint = pass.lifecycle;
    const resolvePoint = wrong.lifecycle;
    if (passPoint.kind !== 'pass' || resolvePoint.kind !== 'resolve') throw Error('Expected response');
    expect(commitPlayerAction(response, [
      () => ({ lifecycle: passPoint, actor: pass.actor, summary: 'pass', checked: 'pass' }),
      () => ({ lifecycle: resolvePoint, processing: wrong.processing, clauses: wrong.clauses,
        summary: 'destroy', checked: 'destroy' }),
    ])).toMatchObject({ ok: false, diagnostic: { code: 'move-action-invalid' } });
    expect(response.state).toEqual(snapshot);
  }
});

it('banishes a tribute but clears the replacement without banishing an attached Xyz material', () => {
  const tributeMonster = 90006;
  const revived = reviveMedius(tributeMonster);
  const source = instance(revived, medius);
  const destination = { zone: 'monster', player: 'self', slot: 0 } as const;
  const tribute = valueOf(commitBareProcedure(revived, { kind: 'normal', destination,
    card: instance(revived, tributeMonster), materials: [source] }));
  const xyz = valueOf(commitBareProcedure(revived, { kind: 'xyz', destination, position: 'attack',
    card: instance(revived, 90103), materials: [source] }));
  expect(tribute.state.cards.find(card => card.instanceId === source)?.location).toEqual(banished);
  expect(xyz.state.cards.find(card => card.instanceId === source)?.location.zone).toBe('material');
  for (const line of [tribute, xyz]) {
    expect(line.state.banishOnDeparture).toEqual([]);
    expect(replayAction(revived, line)).toEqual(line.state);
  }
});

it('redirects Maiden’s released Fusion material only for the marked field occurrence', () => {
  const { session } = openTrial([vidrium, maecenas, nervedo], [medius, beast]);
  const tribute = instance(session, nervedo);
  const location = fieldMonster(0);
  const field = prepareCard(session, tribute, location);
  const occurrence = { instanceId: tribute, occurrenceId: location.occurrenceId };
  for (const hasReplacement of [false, true]) {
    const route = { ...field, state: { ...field.state,
      banishOnDeparture: hasReplacement ? [occurrence] : [] } };
    const next = play(route, { kind: 'specialProcedure' }, { source: instance(route, maiden), slot: 0,
      cards: { discard: instance(route, maecenas), 'special-summon': tribute } });
    const expected = hasReplacement ? banished : faceUpExtra;
    const { executable, historical } = next.nodes.at(-1)!;
    expect(historical.judgment.status).toBe('合法');
    expect(next.state.cards.find(card => card.instanceId === tribute)?.location).toEqual(expected);
    expect(next.state.windowEvents).toContainEqual(expect.objectContaining({
      method: 'release', instanceId: tribute, from: location, to: expected,
    }));
    expect(next.state.banishOnDeparture).toEqual([]);
    expect(replayAction(route, next)).toEqual(next.state);
    expect(replayAction(route, next, 'replay')).toEqual(next.state);
    if (hasReplacement) {
      const stale = { ...occurrence, occurrenceId: 'occurrence:prior' } as const;
      expectDirectRefusal({ ...route, state: { ...route.state, banishOnDeparture: [stale] } },
        executable, 'summon-material-invalid');
    }
    const wrong = structuredClone(executable);
    const summon = wrong.clauses[1].operations[0];
    if (summon.kind !== 'summon') throw Error('Expected procedure summon');
    for (const to of [graveyard, hasReplacement ? faceUpExtra : banished]) {
      summon.materials[0].to = to;
      expectDirectRefusal(route, wrong, 'summon-material-invalid');
    }
  }
});

it('accepts a release cost with the replacement but refuses an exact graveyard payment', () => {
  const revived = reviveMedius();
  const source = instance(revived, ordinary);
  const target = instance(revived, medius);
  const request = { kind: 'activation', source } as const;
  for (const reason of ['release', 'send'] as const) {
    const payment = clause('payment', { kind: 'move', reason, cause: 'cost', to: 'graveyard',
      selector: { side: 'actor', zones: ['monster'] } });
    const route = withEffects(revived, definition([payment]));
    const clean = { ...route, state: { ...route.state, banishOnDeparture: [] } };
    const without = play(clean, request, { effect: 'ability', cards: { payment: target } });
    expect(without.state.cards.find(card => card.instanceId === target)?.location).toEqual(graveyard);
    const attempted = inspectAction(route, request, question => {
      if (question.kind === 'operand') return select(target);
    });
    if (reason === 'release') {
      const paid = confirm(route, attempted.draft);
      expect(paid.state.cards.find(card => card.instanceId === target)?.location).toEqual(banished);
      expect(replayAction(route, paid)).toEqual(paid.state);
      continue;
    }
    const [pass, activation] = without.nodes.slice(route.nodes.length).map(row => row.executable);
    const passed = valueOf(applyNode(route.state, pass, route.catalog));
    expectDraftRefusal(route, attempted.draft, 'restriction-violated');
    expectDirectRefusal({ ...route, state: passed }, activation, 'restriction-violated');
  }
});
