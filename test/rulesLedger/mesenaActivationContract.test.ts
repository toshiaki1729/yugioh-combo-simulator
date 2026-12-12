import { expect, it } from 'vitest';
import { applyNode, createRouteArchive, decodeCatalog, getArchivedLanding, readArchive,
  rejudgeBranch, replayBranch, type Branch, type Catalog, type ExecutableNode, type GameState,
  type HistoryNode, type InstanceId } from '../../src/core';
import { commitBareProcedure, commitMoveDraft, startRouteSession, type RouteSession } from '../../src/moves';
import data from '../../data/catalog/artmage.json';
import { saveNode, valueOf } from '../core/helpers/branchRoute';
import fixture from '../fixtures/routes/evaluatorSix/mesena.json';
import catalogs from '../fixtures/routes/evaluatorSix/catalogs.json';
import { at, reference, select } from '../moves/draftScene';
import { inspectAction } from '../moves/chainScene';
import { monster } from '../moves/scene';
import { activationDraft, directNode, fieldMonster, fieldSpellTrap, prepareCard } from './activationAuditScene';
import { scene } from './basicAuditScene';

const archive = valueOf(readArchive(fixture.archive));
const branch = valueOf(archive.branches[0]);
const opening = valueOf(archive.openings[0]);
const deck = valueOf(archive.decks[0]);
const records = archive.nodes.map(record => ({
  executable: valueOf(record.executable), historical: valueOf(record.historical),
}));
const pin = records.at(-1)!.executable;
const activation = pin.lifecycle;
if (activation.kind !== 'activate') throw new Error('Expected the archived activation');
const source = activation.link.source.instanceId;
const selection = pin.clauses.flatMap(clause => clause.choices).find(choice => choice.kind === 'targets');
if (selection?.kind !== 'targets') throw new Error('Expected the archived target');
const target = selection.cards[0];
const latest = valueOf(decodeCatalog(data));
const mesena = latest.cards.find(card => card.konamiId === 21486)!;
const current = mesena.effects.find(effect => effect.printedLabel === '②')!;
const frozen = valueOf(decodeCatalog(catalogs.targeted));
const catalog = { evidence: [...new Map([...frozen.evidence, ...latest.evidence]
  .map(evidence => [evidence.id, evidence])).values()],
cards: frozen.cards.map(card => latest.cards.find(row => row.konamiId === card.konamiId) ?? card) };

function readPrefix() {
  let before: GameState | undefined;
  const replay = valueOf(replayBranch(archive, branch, catalog, (node, state) => {
    if (node.id === pin.id) before = state;
  }));
  if (!before) throw new Error('Expected the saved board before the activation');
  return { before, replay };
}

function attemptActivation(board: GameState, catalog: Catalog, selected = target,
  costFace: 'up' | 'down' = 'up', prepared?: { route: RouteSession; source: InstanceId }) {
  if (activation.kind !== 'activate') throw new Error('Expected the archived activation');
  const sourceId = prepared?.source ?? source;
  const location = at(board.cards.find(card => card.instanceId === sourceId)!);
  const effect = reference(current);
  const record: ExecutableNode = { ...pin, parentId: board.history?.at(-1)?.nodeId ?? null,
    lifecycle: { ...activation, respondsTo: board.window ?? undefined,
      link: { ...activation.link, effect, source: location } },
    versions: { ...pin.versions, definitions: [effect] },
    clauses: pin.clauses.map(row => ({ ...row, choices: row.choices.map(choice =>
      choice.kind === 'targets' ? { ...choice, cards: [selected] } : choice),
      operations: row.operations.map(op => op.kind === 'move' && op.cause === 'cost'
        && !op.placementEffect && !op.replacedBy && op.to.zone === 'banished'
        ? { ...op, card: location, to: { ...op.to, face: costFace } } : op) })),
    usageTransitions: pin.usageTransitions.map(row => ({ ...row, effect })) };
  const route = prepared?.route ?? {
    ...valueOf(startRouteSession(deck, opening, catalog, () => undefined)),
    nodes: records.slice(0, -1), state: board,
  };
  const before = structuredClone(board);
  let asksFace = false;
  const draft = activationDraft(route, sourceId, 'self', question => {
    if (question.kind === 'windowTiming') return select('respond');
    if (question.kind === 'face') {
      asksFace = true;
      return select(costFace);
    }
    if (question.kind === 'targets') return select(selected);
    if (question.kind === 'effect') return select(question.candidates.find(row => row.effect?.printedLabel === '②')!.id);
  });
  const composed = commitMoveDraft(route, draft);
  const direct = applyNode(board, record, catalog);
  expect(board).toEqual(before);
  return { composed, direct, asksFace };
}

it('[P24.Mesena] [C84.Filter.ActivationApplicability] [C86.21486.return-and-destroy.r1] [C86.21486.return-and-destroy.r1.activation] [C86.21486.return-and-destroy.r1.clause:banish] refuses the frozen empty-field activation under evaluator 7 and detects removal of its requirement', () => {
  const { before, replay } = readPrefix();
  const diagnostic = { code: 'activation-applicability-unmet', reason: expect.stringContaining(mesena.name) };
  function assertEmptyFieldIsRejected(definitions: Catalog) {
    const result = attemptActivation(before, definitions);
    expect(result.direct).toMatchObject({ ok: false, status: '条件を満たさない', diagnostic,
      judgment: { scope: 'condition', evidenceIds: ['card-21486', 'supplement-21486',
        'p24-mesena-activation'] } });
    expect(result.composed).toMatchObject({ kind: 'refusal', diagnostic });
  }
  assertEmptyFieldIsRejected(catalog);
  const mutated = { ...catalog, cards: catalog.cards.map(card => card !== mesena ? card : {
    ...card, effects: card.effects.map(effect => effect !== current ? effect : {
      ...effect, activationContract: { ...effect.activationContract!, requirement: { kind: 'none' as const } },
    }),
  }) };
  const changedVerdict = attemptActivation(before, mutated);
  expect(changedVerdict.direct).toMatchObject({ ok: true, judgment: { status: '合法' } });
  expect(changedVerdict.composed).toMatchObject({ kind: 'complete' });
  expect(() => assertEmptyFieldIsRejected(mutated)).toThrow();
  const opponentCard = { instanceId: 'instance:opposing-card' as const, knownTo: ['opponent'] as const,
    owner: 'opponent' as const, identity: { kind: 'known' as const, konamiId: 13631 },
    location: fieldSpellTrap(0, 'down', 'opponent') };
  const occupied = { ...before, cards: [...before.cards, opponentCard] };
  const legal = attemptActivation(occupied, catalog);
  expect(legal.direct, JSON.stringify(legal.direct.judgment)).toMatchObject({ ok: true, judgment: { status: '合法' } });
  expect(legal.composed).toMatchObject({ kind: 'complete' });
  if (!legal.direct.ok || legal.composed.kind !== 'complete') throw new Error('Expected legal activation');
  for (const state of [legal.direct.value, legal.composed.session.state]) {
    expect(state.cards.find(card => card.instanceId === source)?.location.zone).toBe('banished');
  }
  expect(replay.judgments?.find(judgment => judgment.finding.nodeId === pin.id)).toMatchObject({
    status: '合法',
  });
  expect(replay.state).toEqual(fixture.branches[0].state);
});

it('[C86.21486.return-and-destroy.r1.activation] [P24.Mesena] [C84.Filter.ActivationApplicability] [C86.21486.return-and-destroy.r1] [C86.21486.return-and-destroy.r1.clause:banish] checks the opposing field with an Extra Deck target on both paths', () => {
  const summonedSkull = { konamiId: 4028, name: 'デーモンの召喚', aliases: [], revision: '1',
    attributes: { kinds: ['monster'] as const, monsterTypes: ['normal'], level: 6 },
    effects: [], evidenceIds: [] };
  const opposing = { instanceId: 'instance:opposing-card' as const, knownTo: ['opponent'] as const,
    owner: 'opponent' as const, identity: { kind: 'known' as const, konamiId: 4028 },
    location: fieldMonster(0, 'opponent') };
  for (const konamiId of [21443, 21421]) {
    const initial = scene([21486, 21421, 90001, 90002, 90003]);
    const [source, mainDeckMonster, normalSummon] = initial.state.cards;
    const extraDeckMonster = initial.state.cards.find(card => card.location.zone === 'extra')!;
    const target = konamiId === 21443 ? extraDeckMonster : mainDeckMonster;
    const definitions = { ...latest, cards: [...latest.cards, ...initial.catalog.cards, summonedSkull] };
    let prepared: RouteSession = { ...initial, catalog: definitions, state: { ...initial.state,
      cards: initial.state.cards.map(card => card === target
        ? { ...card, identity: { kind: 'known' as const, konamiId } } : card) } };
    prepared = prepareCard(prepared, source.instanceId, { zone: 'graveyard', player: 'self' });
    prepared = prepareCard(prepared, target.instanceId, fieldMonster(0));
    for (const hasOpponent of [false, true]) {
      const board = hasOpponent ? { ...prepared, state: { ...prepared.state,
        cards: [...prepared.state.cards, opposing] } } : prepared;
      const route = valueOf(commitBareProcedure(board, { kind: 'normal', card: normalSummon.instanceId,
        destination: monster(1), materials: [] }));
      expect(route.state.window).toMatchObject({ kind: 'afterProcedure' });
      const result = attemptActivation(route.state, definitions, target.instanceId, 'up',
        { route, source: source.instanceId });
      if (!hasOpponent) {
        const diagnostic = { code: 'activation-applicability-unmet' };
        expect(result.direct).toMatchObject({ ok: false, status: '条件を満たさない', diagnostic });
        expect(result.composed).toMatchObject({ kind: 'refusal', diagnostic });
        continue;
      }
      expect(result.direct).toMatchObject({ ok: true, judgment: { status: '合法' } });
      expect(result.composed).toMatchObject({ kind: 'complete' });
      if (!result.direct.ok || result.composed.kind !== 'complete') throw Error(JSON.stringify(result));
      expect(result.composed.session.nodes.at(-1)?.executable.lifecycle)
        .toMatchObject({ kind: 'activate', respondsTo: route.state.window });
      for (const state of [result.direct.value, result.composed.session.state]) {
        expect(state.cards.find(card => card.instanceId === source.instanceId)?.location)
          .toMatchObject({ zone: 'banished', face: 'up' });
        expect(state.chain?.links).toMatchObject([{ link: { number: 1, effect: reference(current) } }]);
        expect(state.history?.at(-1)?.usageTransitions.map(row => row.transition))
          .toEqual(['reserve', 'consume']);
      }
    }
  }
});

it('[C86.21486.return-and-destroy.r1.activation] [C86.21486.return-and-destroy.r1] activates the Graveyard Trap as chain link one in open play', () => {
  const { before } = readPrefix();
  const pass = directNode(before, { kind: 'pass', window: before.window! }, 'opponent',
    { ...pin.versions, definitions: [] }, 'node:pass-before-mesena');
  const ready = valueOf(applyNode(before, pass, catalog));
  const opposing = { instanceId: 'instance:opposing-card' as const, knownTo: ['opponent'] as const,
    owner: 'opponent' as const, identity: { kind: 'known' as const, konamiId: 13631 },
    location: fieldSpellTrap(0, 'down', 'opponent') };
  const result = attemptActivation({ ...ready, cards: [...ready.cards, opposing] }, catalog);
  const chain = { links: [{ link: { number: 1, effect: reference(current) } }] };
  expect(result.direct).toMatchObject({ ok: true, judgment: { status: '合法' },
    value: { chain } });
  expect(result.composed).toMatchObject({ kind: 'complete', session: { state: { chain } } });
});

it('records the Mesena ② cost face-up and refuses a face-down direct payment', () => {
  const { before } = readPrefix();
  const opposing = { instanceId: 'instance:opposing-card' as const, knownTo: ['opponent'] as const,
    owner: 'opponent' as const, identity: { kind: 'known' as const, konamiId: 13631 },
    location: fieldSpellTrap(0, 'down', 'opponent') };
  const outcome = attemptActivation({ ...before, cards: [...before.cards, opposing] },
    catalog, target, 'down');
  expect(outcome.direct).toMatchObject({ ok: false, diagnostic: { code: 'clause-operation-invalid' } });
  expect(outcome.asksFace).toBe(false);
  expect(outcome.composed).toMatchObject({ kind: 'complete' });
  if (outcome.composed.kind !== 'complete') throw Error('Expected the face-up cost to commit');
  expect(outcome.composed.session.state.cards.find(card => card.instanceId === source)?.location)
    .toMatchObject({ zone: 'banished', face: 'up' });
});

it.each([[21422, 'hand'], [21443, 'extra']] as const)(
  '[C86.21486.return-and-destroy.r1.clause:return-and-destroy] returns CID %s to %s and destroys in the same resolution',
  (cid, destination) => {
    const { before } = readPrefix();
    const opposing = { instanceId: 'instance:opposing-card' as const, knownTo: ['opponent'] as const,
      owner: 'opponent' as const, identity: { kind: 'known' as const, konamiId: 13631 },
      location: fieldSpellTrap(0, 'down', 'opponent') };
    const identity = { kind: 'known' as const, konamiId: cid };
    const board = { ...before, cards: [...before.cards.map(card => card.instanceId === target
      ? { ...card, identity } : card), opposing],
      identitySources: before.identitySources?.map(card => card.instanceId === target
        ? { ...card, identity } : card) };
    const activated = attemptActivation(board, catalog).composed;
    if (activated.kind !== 'complete') throw Error(JSON.stringify(activated));
    const route = activated.session;
    const { draft } = inspectAction(route, { kind: 'resolution' }, question => {
      if (question.kind === 'operand') return select(opposing.instanceId);
    });
    const resolved = commitMoveDraft(route, draft);
    if (resolved.kind !== 'complete') throw Error(JSON.stringify(resolved));
    const suffix = resolved.session.nodes.slice(route.nodes.length);
    const direct = suffix.reduce((state, row) =>
      valueOf(applyNode(state, row.executable, catalog)), route.state);
    const resolution = suffix.find(row => row.executable.lifecycle.kind === 'resolve')!;
    expect(resolution.executable.clauses.flatMap(row => row.operations)).toMatchObject([
      { kind: 'move', reason: 'return', card: { instanceId: target }, to: { zone: destination } },
      { kind: 'move', reason: 'destroy', card: { instanceId: opposing.instanceId },
        to: { zone: 'graveyard' } },
    ]);
    expect(direct).toEqual(resolved.session.state);
  },
);

it('rejudges the first changed Mesena node and its suffix while preserving the landing and a healthy sibling', () => {
  const { replay } = readPrefix();
  const healthy: Branch = { ...branch, id: 'branch:prefix', tip: pin.parentId! };
  const pass = directNode(replay.state, { kind: 'pass', window: replay.state.window! }, 'self',
    { ...pin.versions, definitions: [] }, 'node:after-mesena');
  const suffix = { ...branch, tip: pass.id };
  const saved: HistoryNode[] = [...records, saveNode(pass)];
  const archiveWithSibling = valueOf(readArchive(valueOf(createRouteArchive(suffix,
    { nodes: saved, decks: [deck], openings: [opening], evidence: catalog.evidence }, [healthy]))));
  const landing = getArchivedLanding(records.at(-1)!.historical, branch);
  const sameLanding = () => getArchivedLanding(valueOf(archiveWithSibling.nodes.find(row =>
    row.historical.ok && row.historical.value.nodeId === pin.id)!.historical), branch);
  expect(landing).toBeDefined();
  expect(sameLanding()).toEqual(landing);
  const report = valueOf(rejudgeBranch(archiveWithSibling, suffix, catalog));
  expect(report.changed[0]).toMatchObject({ nodeId: 'node:normal-litera',
    previous: { judgment: { finding: { code: 'field-entry-unsupported' } } },
    current: { judgment: { finding: { code: 'replayed-without-judgment' } } },
  });
  expect(report.changed[1]).toMatchObject({ nodeId: pin.id,
    previous: { judgment: { status: '合法' } },
    current: { judgment: { status: '条件を満たさない' } },
  });
  expect(report.blockedAt).toMatchObject({ nodeId: pin.id, code: 'activation-applicability-unmet' });
  expect(report.awaitingRecheck).toMatchObject([{ nodeId: pass.id, blockedBy: pin.id }]);
  expect(sameLanding()).toEqual(landing);
  expect(replayBranch(archiveWithSibling, healthy, catalog)).toMatchObject({ ok: true });
  expect(valueOf(rejudgeBranch(archiveWithSibling, healthy, catalog)).blockedAt).toBeUndefined();
});
