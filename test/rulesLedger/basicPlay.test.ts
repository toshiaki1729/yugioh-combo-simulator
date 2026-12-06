import { expect, it } from 'vitest';
import { applyNode, createFieldOccurrenceId, CURRENT_EVALUATOR_VERSION,
  type ClauseOutcome, type NodeId } from '../../src/core';
import { commitBareProcedure, commitMoveDraft, recordLanding,
  type RouteSession } from '../../src/moves';
import { entryMethods } from '../../src/ui/route/moveFormState';
import { catalog as fixtureCatalog, valueOf } from '../core/helpers/branchRoute';
import { clause, step } from '../core/helpers/historyNodes';
import { graveyard, summon } from '../core/helpers/reducerBoards';
import { confirm, inspectAction } from '../moves/chainScene';
import { activating, clause as effectClause, definition, select,
  withEffects } from '../moves/draftScene';
import { findCards, monster, spellTrap } from '../moves/scene';
import { prepareFieldFromRemainingMonsters, replayAction, scene } from './basicAuditScene';

function procedure(route: RouteSession, id: NodeId, ...operations: ClauseOutcome['operations']) {
  return { ...step(route.state, id, { kind: 'procedure',
    opens: { kind: 'afterProcedure', id: `window:${id}` } },
  { clauses: [clause('procedure', 'procedure', ...operations)] }),
  versions: { rules: '1', evaluator: CURRENT_EVALUATOR_VERSION, definitions: [] } };
}

it('[B07] [B07.SetPosition] consumes one shared Normal Summon or Set and places a Set in face-down Defense Position', () => {
  for (const kind of ['normal', 'monsterSet'] as const) {
    const route = scene();
    const [first, second] = route.state.cards;
    const answer = { kind, card: first.instanceId, destination: monster(4), materials: [] };
    const after = valueOf(commitBareProcedure(route, answer));
    expect(after.state.players.self.normalSummonsRemaining).toBe(0);
    const position = kind === 'normal' ? { face: 'up', position: 'attack' }
      : { face: 'down', position: 'defense' };
    expect(after.state.cards[0].location).toMatchObject({ ...monster(4), ...position });
    expect(valueOf(applyNode(route.state, after.nodes[0].executable, route.catalog))).toEqual(after.state);

    const secondKind = kind === 'normal' ? 'monsterSet' : 'normal';
    const firstState = structuredClone(after.state);
    expect(commitBareProcedure(after, { ...answer, kind: secondKind, card: second.instanceId,
      destination: monster(3) })).toMatchObject({ ok: false, diagnostic: { code: 'normal-summon-exhausted' } });
    const pass = step(after.state, 'node:pass', { kind: 'pass', window: after.state.window! }, { actor: 'opponent' });
    const ready = { ...after, state: valueOf(applyNode(after.state, pass, route.catalog)) };
    const to = { ...monster(3), controller: 'self', face: 'up', position: 'attack',
      occurrenceId: createFieldOccurrenceId('node:second', 0, second.instanceId) } as const;
    const before = structuredClone(ready.state);
    expect(applyNode(ready.state, procedure(ready, 'node:second', summon(second, to, 'normal')),
      route.catalog)).toMatchObject({ ok: false, diagnostic: { code: 'normal-summon-exhausted' } });
    expect(ready.state).toEqual(before);
    expect(after.state).toEqual(firstState);
  }
});

it('[B07.TributeCounts] [B05.ReleaseSet] releases one face-down monster for an ordinary Level 5 Summon', () => {
  const route = scene([90006, 90001, 90002, 90003, 90004], [90001]);
  const [card] = route.state.cards;
  const material = findCards(route, 90001, 'deck')[0];
  const prepared = { ...route, state: { ...route.state,
    cards: route.state.cards.map(row => row !== material ? row : { ...row, knownTo: ['self'] as const,
      location: { ...monster(0), controller: 'self' as const, face: 'down' as const,
        position: 'defense' as const, occurrenceId: 'occurrence:prior-set' as const } }) } };
  const answer = { kind: 'normal' as const, card: card.instanceId, materials: [material.instanceId],
    destination: monster(0) };
  expect(commitBareProcedure(prepared, { ...answer, materials: [] })).toMatchObject({ ok: false,
    diagnostic: { code: 'tribute-count' } });
  const after = valueOf(commitBareProcedure(prepared, answer));
  expect(after.state.cards.find(row => row.instanceId === material.instanceId)?.location).toEqual(graveyard);
  expect(valueOf(applyNode(prepared.state, after.nodes[0].executable, route.catalog))).toEqual(after.state);
});

it('[B07.TributeCounts] checks Levels 4 through 8 for Normal Summon and monster Set', () => {
  const route = scene([90006, 90001, 90002, 90003, 90004], [90001, 90001]);
  const [source] = route.state.cards;
  const materialIds = route.opening.remaining.main.map(card => card.instanceId);
  const ready = prepareFieldFromRemainingMonsters(route);
  for (const [level, count] of [[4, 0], [5, 1], [6, 1], [7, 2], [8, 2]]) {
    const board: RouteSession = { ...ready, getCard: cid => {
      const card = ready.getCard(cid);
      return card?.konamiId === 90006 ? { ...card, level } : card;
    }, catalog: { ...ready.catalog, cards: ready.catalog.cards.map(card => card.konamiId === 90006
      ? { ...card, attributes: { ...card.attributes, level } } : card) } };
    for (const kind of ['normal', 'monsterSet'] as const) {
      const answer = { kind, card: source.instanceId, destination: monster(2),
        materials: materialIds.slice(0, count) };
      const before = structuredClone(board.state);
      const incorrect = materialIds.slice(0, count === 0 ? 1 : count - 1);
      expect(commitBareProcedure(board, { ...answer, materials: incorrect })).toMatchObject({
        ok: false, diagnostic: { code: 'tribute-count' } });
      expect(board.state).toEqual(before);
      const after = valueOf(commitBareProcedure(board, answer));
      expect(after.state.cards.filter(card => card.location.zone === 'graveyard')).toHaveLength(count);
      expect(valueOf(applyNode(board.state, after.nodes.at(-1)!.executable, board.catalog))).toEqual(after.state);
    }
  }
});

it('[B03] applies an explicit Set-turn permission and enforces the ordinary rule without it', () => {
  const trap = definition([effectClause('place-source', { kind: 'move', cause: 'rule',
    reason: 'place', to: 'spellTrap', selector: { side: 'actor', zones: ['spellTrap'],
      face: 'down', relation: 'effectSource' } })], { konamiId: 90003, domain: 'spellTrap',
    timing: { opportunity: 'open', phases: ['main1'] } });
  const route = scene();
  const [source] = findCards(route, 90003, 'hand');
  const placed = valueOf(commitBareProcedure(route, { kind: 'spellTrapSet', card: source.instanceId,
    destination: spellTrap(0) }));
  const denied = withEffects(placed, trap);
  const permitted = withEffects(placed, { ...trap, canActivateOnSetTurn: true });
  const request = { kind: 'activation', source: source.instanceId } as const;
  const action = inspectAction(permitted, request);
  expect(commitMoveDraft(denied, action.draft)).toMatchObject({ kind: 'refusal',
    diagnostic: { code: 'set-turn-invalid' } });
  const activated = confirm(permitted, action.draft);
  expect(activated.state.cards.find(card => card.instanceId === source.instanceId)?.location)
    .toMatchObject({ face: 'up' });
  const [pass, activation] = activated.nodes.slice(placed.nodes.length);
  const state = valueOf(applyNode(placed.state, pass.executable, route.catalog));
  const before = structuredClone(state);
  expect(applyNode(state, activation.executable, denied.catalog)).toMatchObject({ ok: false,
    diagnostic: { code: 'set-turn-invalid' } });
  expect(state).toEqual(before);
  expect(valueOf(applyNode(state, activation.executable, permitted.catalog))).toEqual(activated.state);
});

it('[B06.EffectDraw] [B02.EmptyDeck] [B03.HistoricalRevision] resolves and replays a pinned Main Phase draw', () => {
  const draw = definition([effectClause('draw', { kind: 'draw', count: 1 },
    { phase: 'resolution', evidenceId: 'example' })]);
  const start = withEffects(scene(undefined, [90001]), draw);
  const route = { ...start, catalog: { ...start.catalog, evidence: [...start.catalog.evidence, ...fixtureCatalog.evidence] } };
  const active = confirm(route, inspectAction(route, activating(route).request).draft);
  const resolved = confirm(active, inspectAction(active, { kind: 'resolution' }, question => {
    if (question.kind === 'drawMode') return select('specified');
    if (question.kind === 'drawCard') return select(route.opening.remaining.main[0].instanceId);
  }).draft);
  expect(resolved.state.cards.filter(card => card.location.zone === 'hand')).toHaveLength(6);
  valueOf(recordLanding(resolved));
  expect(resolved.state).toMatchObject({ turn: 1, turnPlayer: 'self', phase: 'main1',
    players: { self: { remainingDeckCount: 0, lifePoints: 8000 } } });
  expect(replayAction(active, resolved)).toEqual(resolved.state);
  const { instanceId } = resolved.state.cards[0];
  const continued = valueOf(commitBareProcedure(resolved, { kind: 'normal', card: instanceId,
    materials: [], destination: monster(0) }));
  expect(continued.state.cards[0].location).toMatchObject(monster(0));
  expect(replayAction(resolved, continued)).toEqual(continued.state);
  const revised = definition([effectClause('draw', { kind: 'draw', count: 2 },
    { phase: 'resolution', evidenceId: 'example' })], { revision: '2' });
  const updated = { ...route.catalog, cards: route.catalog.cards.map(card => card.konamiId === draw.konamiId
    ? { ...card, effects: [revised], previousEffects: [draw] } : card) };
  for (const [catalog, canReplay] of [[updated, true], [withEffects(route, revised).catalog, false]] as const) {
    let state = route.state;
    const outcomes = resolved.nodes.map(({ executable }) => {
      const result = applyNode(state, executable, catalog, 'replay');
      if (result.ok) state = result.value;
      return result;
    });
    if (canReplay) {
      expect(outcomes.every(result => result.ok)).toBe(true);
      expect(state).toEqual(resolved.state);
    } else {
      expect(outcomes[0]).toMatchObject({ ok: true, judgment: { status: '情報不足',
        finding: { code: 'definition-missing' } } });
    }
  }
});

it('[B06.Battle] refuses a Battle Phase-only effect from Main Phase 1 in the composer and core', () => {
  const effect = definition([], { timing: { opportunity: 'open', phases: ['battle'] } });
  const route = withEffects(scene(), effect);
  const main = withEffects(route, { ...effect, timing: { ...effect.timing, phases: ['main1'] } });
  const request = { kind: 'activation', source: route.state.cards[0].instanceId } as const;
  const allowed = confirm(main, inspectAction(main, request).draft);
  expect(allowed.state.chain?.links).toHaveLength(1);
  expect(replayAction(main, allowed)).toEqual(allowed.state);
  const before = structuredClone(route.state);
  const action = inspectAction(route, request);
  expect(commitMoveDraft(route, action.draft)).toMatchObject({ kind: 'refusal',
    diagnostic: { code: 'effect-timing-invalid' } });
  expect(applyNode(route.state, allowed.nodes[0].executable, route.catalog)).toMatchObject({ ok: false,
    diagnostic: { code: 'effect-timing-invalid' } });
  expect(route.state).toEqual(before);
});

it('[B06.EndTurn] replays an evaluator-6 endTurn, where the first-turn editor has no phase procedure', () => {
  const route = scene();
  const node = step(route.state, 'node:end', { kind: 'endTurn' });
  const legacy = { ...node, versions: { ...node.versions, evaluator: '6', definitions: [] } };
  expect(valueOf(applyNode(route.state, legacy, route.catalog, 'replay'))).toMatchObject({
    turn: 2, phase: 'draw', turnPlayer: 'opponent' });
  expect(Object.values(entryMethods).flat()).toEqual([
    'normal', 'monsterSet', 'spellTrapSet', 'synchro', 'xyz', 'link',
  ]);
});
