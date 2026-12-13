import { expect, it } from 'vitest';
import { applyNode, startOpening, type Selector } from '../../src/core';
import { answerMoveDraft, commitBareProcedure, commitMoveDraft, projectBoard, startMoveDraft,
  startRouteSession, type DraftAnswer } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { faceUpExtra, graveyard, move } from '../core/helpers/reducerBoards';
import { mainCards } from '../deck/fixtures';
import { confirm, inspectAction } from '../moves/chainScene';
import { at, clause, definition, select, withEffects } from '../moves/draftScene';
import { monster } from '../moves/scene';
import { prepareFieldFromRemainingMonsters, replayAction, scene } from './basicAuditScene';

const monsterZone = { side: 'actor', zones: ['monster'] } as const;

it('[B01.ExtraGrowth] [B05.PublicZones] permits a sixteenth Extra Deck card after Pendulum destruction', () => {
  const hand = [90008, 90001, 90002, 90003, 90004];
  const base = scene(hand);
  const extra = Array.from({ length: 5 }, (_, index) => ({ konamiId: 99001 + index, copies: 3 }));
  const deck = { ...base.deck, registration: 'full' as const, mainTotal: 40, entries: {
    main: [...hand.map(konamiId => ({ konamiId, copies: 1 })), ...mainCards.slice(0, 12)
      .map(({ konamiId }, index) => ({ konamiId, copies: index === 11 ? 2 : 3 }))], extra, side: [],
  } };
  const catalog = { ...base.catalog, cards: [...base.catalog.cards, ...extra.map(({ konamiId }, index) => ({
    ...base.catalog.cards.find(card => card.konamiId === 90101)!, konamiId, name: `試験リンク ${index + 1}`,
  }))] };
  const { opening } = valueOf(startOpening(deck, { method: 'specified', id: 'extra-growth',
    hand: hand.map(konamiId => ({ card: { kind: 'card', konamiId }, use: 'available' })) }));
  const route = valueOf(startRouteSession(deck, opening, catalog, base.getCard));
  expect(projectBoard(route).zones.extra).toHaveLength(15);
  expect(projectBoard(route).zones.extra.every(card => !card.isPublic)).toBe(true);

  const [pendulum, source] = route.state.cards;
  const set = valueOf(commitBareProcedure(route, { kind: 'monsterSet', card: pendulum.instanceId,
    destination: monster(0), materials: [] }));
  expect(set.state.cards[0].knownTo).toEqual(['self']);
  const notes: DraftAnswer = { kind: 'notes', notes: { playerChoice: 'Ｐモンスターを破壊します。',
    evidenceNote: 'フィールドから表側でＥＸデッキに加えます。' } };
  const activate = { kind: 'manualActivation', source: source.instanceId,
    description: { domain: 'monster' } } as const;
  const finish = select('finish');
  const active = confirm(set, [select('pass'), finish, notes]
    .reduce(answerMoveDraft, startMoveDraft(activate)));
  function resolve(destination: 'extra' | 'graveyard') {
    return inspectAction(active, { kind: 'resolution' }, question => {
      if (question.kind === 'manualClause') {
        return question.candidates.some(candidate => candidate.id === 'remove') ? finish : select('move');
      }
      if (question.kind === 'moveReason') return select('destroy');
      if (question.kind === 'operand') return select(question.candidates.find(candidate =>
        candidate.card?.instanceId === pendulum.instanceId)!.id);
      if (question.kind === 'destination') return select(destination);
      if (question.kind === 'face') return select('up');
      if (question.kind === 'manualNotes') return notes;
    }).draft;
  }
  const before = structuredClone(active.state);
  expect(commitMoveDraft(active, resolve('graveyard'))).toMatchObject({ kind: 'refusal',
    diagnostic: { code: 'pendulum-must-enter-extra' } });
  const done = confirm(active, resolve('extra'));
  expect(replayAction(active, done)).toEqual(done.state);
  const rows = projectBoard(done).zones.extra;
  expect(rows).toHaveLength(16);
  expect(rows.filter(card => card.isPublic)).toMatchObject([{ instanceId: pendulum.instanceId,
    location: faceUpExtra }]);

  const [pass, record] = done.nodes.slice(active.nodes.length);
  const state = valueOf(applyNode(active.state, pass.executable, active.catalog));
  const snapshot = structuredClone(state);
  const wrongDestination = { ...record.executable, clauses: record.executable.clauses.map(clause => ({
    ...clause, operations: clause.operations.map(op => op.kind === 'move'
      ? move(op.card, graveyard, 'destroy', 'effect') : op),
  })) };
  expect(applyNode(state, wrongDestination, active.catalog)).toMatchObject({ ok: false,
    diagnostic: { code: 'pendulum-must-enter-extra' } });
  expect(state).toEqual(snapshot);
  expect(active.state).toEqual(before);
});

it('[B05.MonsterCount] counts a face-down monster toward a two-monster activation threshold', () => {
  const base = scene(undefined, [90001]);
  const [target, source] = base.state.cards;
  const faceUp = prepareFieldFromRemainingMonsters(base);
  const set = valueOf(commitBareProcedure(faceUp, { kind: 'monsterSet', card: target.instanceId,
    materials: [], destination: monster(1) }));
  const condition = definition([], { conditions: [{ kind: 'present', selector: monsterZone, minimum: 2 }] });
  const full = withEffects(set, condition);
  const request = { kind: 'activation', source: source.instanceId } as const;
  const active = confirm(full, inspectAction(full, request).draft);
  expect(replayAction(full, active)).toEqual(active.state);

  const short = withEffects(set, { ...condition, conditions: [{ kind: 'present',
    selector: monsterZone, minimum: 3 }] });
  const before = structuredClone(short.state);
  const attempt = inspectAction(short, request);
  expect(commitMoveDraft(short, attempt.draft)).toMatchObject({ kind: 'refusal',
    diagnostic: { code: 'activation-condition-unmet' } });
  const [pass, { executable: node }] = active.nodes.slice(set.nodes.length);
  const state = valueOf(applyNode(short.state, pass.executable, short.catalog));
  const snapshot = structuredClone(state);
  expect(applyNode(state, node, short.catalog)).toMatchObject({ ok: false,
    diagnostic: { code: 'activation-condition-unmet' } });
  expect(state).toEqual(snapshot);
  expect(short.state).toEqual(before);
});

it('[B05] [B05.DestroySet] [B05.PublicZones] distinguishes ordinary destruction from a face-up-only effect', () => {
  const route = scene(undefined, [90001]);
  const [target, source] = route.state.cards;
  const faceUpId = route.opening.remaining.main[0].instanceId;
  expect(projectBoard(route).zones.hand.every(card => !card.isPublic)).toBe(true);
  expect(route.state.players.self.deckKnowledgeByViewer.opponent.knownTop).toEqual([]);
  expect(route.state.players.self.deckKnowledgeByViewer.opponent.knownBottom).toEqual([]);
  const two = prepareFieldFromRemainingMonsters(route);
  const set = valueOf(commitBareProcedure(two, { kind: 'monsterSet', card: target.instanceId,
    materials: [], destination: monster(1) }));
  const faceDown = set.state.cards.find(card => card.instanceId === target.instanceId)!;
  expect(faceDown.knownTo).toEqual(['self']);
  const destroy = (selector: Selector) => definition([clause('destroy', { kind: 'move', selector,
    to: 'graveyard', reason: 'destroy', cause: 'effect' }, { phase: 'resolution' })]);
  const activate = (selector: Selector) => {
    const ready = withEffects(set, destroy(selector));
    return confirm(ready, inspectAction(ready, { kind: 'activation', source: source.instanceId }).draft);
  };
  const ordinary = activate(monsterZone);
  const resolve = (active: typeof ordinary, instanceId: string) => inspectAction(active,
    { kind: 'resolution' }, question => question.kind === 'operand' ? select(instanceId) : undefined).draft;
  const defeated = confirm(ordinary, resolve(ordinary, target.instanceId));
  expect(replayAction(ordinary, defeated)).toEqual(defeated.state);
  expect(projectBoard(defeated).zones.graveyard).toMatchObject([{ instanceId: target.instanceId,
    location: graveyard, knownTo: ['self', 'opponent'], isPublic: true }]);

  const limited = activate({ ...monsterZone, face: 'up' });
  const before = structuredClone(limited.state);
  expect(commitMoveDraft(limited, resolve(limited, target.instanceId)).kind).toBe('refusal');
  const valid = confirm(limited, resolve(limited, faceUpId));
  expect(replayAction(limited, valid)).toEqual(valid.state);
  const [pass, record] = valid.nodes.slice(limited.nodes.length);
  const state = valueOf(applyNode(limited.state, pass.executable, limited.catalog));
  const snapshot = structuredClone(state);
  const node = { ...record.executable, clauses: record.executable.clauses.map(clause => ({ ...clause,
    operations: clause.operations.map(op => op.kind === 'move' ? { ...op, card: at(faceDown) } : op) })) };
  expect(applyNode(state, node, limited.catalog)).toMatchObject({ ok: false,
    diagnostic: { code: 'selector-mismatch' } });
  expect(limited.state).toEqual(before);
  expect(state).toEqual(snapshot);
});
