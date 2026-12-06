import { expect, it } from 'vitest';
import type { InstanceId } from '../../src/core';
import { applyNode, applyOperations, introduceHandCard, replayBranch } from '../../src/core';
import { readSaved, valueOf } from '../core/helpers/branchRoute';
import { answerMoveDraft, backMoveDraft, commitMoveDraft, isCardActivationLink, readMoveDraft,
  BASELINE_BRANCH_ID, compareBookBranch, createRouteBook, getRouteArchive, openBookBranch, recordLanding, saveRouteGoals, startMoveDraft,
  undoPlayerAction, type RouteSession } from '../../src/moves';
import { moveMessages } from '../../src/moves/moveMessages';
import { catalog } from '../core/helpers/artmageScene';
import { academy, burnish, medius } from '../fixtures/routes/artmageScenario';
import { clause, definition, question, select, withEffects } from './draftScene';
import { instance, play } from './routeChoices';
import { scene } from './scene';
import { confirm } from './chainScene';
import { activateResponse, checkLanding, playBook } from './windowForkScene';

const academyFaceUp = { code: 'card-activation-face-up', status: 'ルール上不可能',
  reason: '「神芸学都アルトメギア」はすでに場に表側表示で存在するため、発動できません。' };

// 学都 2 枚・バーニッシュ・メディウスと、名前だけのカード 1 枚の初手。カタログはアルトメギアの定義。
function artmageRoute() {
  return { ...scene([academy, academy, burnish, medius, 90001], [academy, 90001]), catalog };
}

function chooseEffect(route: RouteSession, source: InstanceId, effectKey: string) {
  const draft = startMoveDraft({ kind: 'activation', source });
  const candidate = question(route, draft).candidates
    .find(row => row.effect?.effectKey === effectKey)!;
  return { candidate, draft: answerMoveDraft(draft, select(candidate.id)) };
}

function activateAcademy(route: RouteSession, source: InstanceId) {
  const active = play(route, { kind: 'activation', source }, { effect: 'activate-field-spell',
    cards: { 'check-face-up-activation': source } });
  return { active, ready: play(active, { kind: 'resolution' }) };
}

it('applies Academy’s single placement in the preview and keeps its recorded source choice', () => {
  const start = artmageRoute();
  const source = instance(start, academy);
  const { draft } = chooseEffect(start, source, 'activate-field-spell');
  const read = readMoveDraft(start, draft);
  expect(read).toMatchObject({ kind: 'complete', preview: {
    automaticPlacement: moveMessages.automaticPlacement('神芸学都アルトメギア', 'フィールドゾーン'),
    operations: [{ kind: 'move', card: { instanceId: source }, to: { zone: 'fieldSpell', face: 'up' } }]
  } });
  expect(commitMoveDraft(start, draft)).toMatchObject({ kind: 'complete', result: { clauses: [
    { clauseKey: 'activate-card' }, { choices: [{ kind: 'cards', cards: [source] }] }
  ] } });
  const burnishDraft = chooseEffect(start, instance(start, burnish), 'place-or-search').draft;
  expect(question(start, burnishDraft)).toMatchObject({ kind: 'slot',
    legendText: moveMessages.placementQuestion('アルトメギア・バーニッシュ－改変－') });
});

it('refuses the card activation of Academy face-up in the Field Zone before any question', () => {
  const start = artmageRoute();
  const source = instance(start, academy);
  const { active, ready } = activateAcademy(start, source);
  expect(isCardActivationLink(active, active.state.chain!.links[0].link)).toBe(true);
  expect(ready.state.cards.find(card => card.instanceId === source)?.location)
    .toMatchObject({ zone: 'fieldSpell', face: 'up' });
  const before = structuredClone(ready.state);
  const nodes = [...ready.nodes];
  const { candidate, draft } = chooseEffect(ready, source, 'activate-field-spell');
  expect(candidate).toMatchObject({ isCardActivation: true, diagnostic: academyFaceUp });
  for (const read of [readMoveDraft, commitMoveDraft]) {
    expect(read(ready, draft)).toMatchObject({ kind: 'refusal', diagnostic: academyFaceUp, draft });
  }
  expect(ready.state).toEqual(before);
  expect(ready.nodes).toEqual(nodes);
  // 戻ると、同じ効果の問いに戻る。②の効果はこのカードの所在で発動できる。
  const effects = question(ready, backMoveDraft(draft));
  expect(effects.kind).toBe('effect');
  expect(effects.candidates.find(row => row.effect?.effectKey === 'declare-and-search')?.diagnostic)
    .toBeUndefined();
});

function academyCounterRoute() {
  const base = artmageRoute();
  const negation = definition([clause('negate', { kind: 'negateActivation', link: 'respondedLink' },
    { phase: 'resolution', evidenceId: catalog.evidence[0].id })],
    { timing: { opportunity: 'linkResponse', phases: ['main1'] },
      activationContract: { obligation: 'optional', requirement: { kind: 'none' },
        evidenceIds: [catalog.evidence[0].id] } });
  return { ...base, catalog: { ...catalog, cards: [...catalog.cards,
    { ...scene().catalog.cards.find(card => card.konamiId === 90001)!, effects: [negation] }] } };
}

it('replaces a face-up Academy with the second copy from hand', () => {
  const start = academyCounterRoute();
  const { ready } = activateAcademy(start, instance(start, academy, 1));
  const other = instance(ready, academy, 2);
  const { candidate, draft } = chooseEffect(ready, other, 'activate-field-spell');
  expect(candidate.isCardActivation).toBe(true);
  expect(candidate.diagnostic).toBeUndefined();
  const read = readMoveDraft(ready, draft);
  expect(read).toMatchObject({ kind: 'complete', preview: { operations: [
    { kind: 'move', cause: 'rule', reason: 'send', card: { instanceId: instance(ready, academy, 1) },
      to: { zone: 'graveyard', player: 'self' } },
    { kind: 'move', cause: 'rule', reason: 'place', card: { instanceId: other },
      to: { zone: 'fieldSpell', player: 'self', face: 'up' } },
  ] } });
  const active = confirm(ready, draft);
  const replaced = active.nodes.at(-1)!;
  expect(replaced.historical.summary).toBe('フィールドゾーンの神芸学都アルトメギアをルールで墓地へ送りました。神芸学都アルトメギアを発動しました。');
  expect(replaced.executable.clauses[0].operations).toEqual(read.preview.operations);
  const before = valueOf(applyNode(ready.state, active.nodes.at(-2)!.executable, catalog, 'replay'));
  const snapshot = structuredClone(before);
  const node = replaced.executable;
  const [send, place] = node.clauses[0].operations;
  if (place.kind !== 'move' || place.cause !== 'rule' || place.reason !== 'place'
    || place.to.zone !== 'fieldSpell' || send.kind !== 'move'
    || send.card.location.zone !== 'fieldSpell') throw Error('Expected replacement');
  const conflicting = { ...place, to: { ...place.to, occurrenceId: send.card.location.occurrenceId } };
  for (const operations of [[place], [send, conflicting], [place, send]]) {
    const clauses = [{ ...node.clauses[0], operations }, ...node.clauses.slice(1)];
    expect(applyNode(before, { ...node, clauses }, catalog, 'commit').ok).toBe(false);
    expect(before).toEqual(snapshot);
  }
  expect(applyNode(before, { ...node, versions: { ...node.versions, evaluator: '5' } }, catalog,
    'replay').ok).toBe(false);
  const response = play(active, { kind: 'activation', source: instance(active, 90001) },
    { effect: 'ability' });
  const negated = play(response, { kind: 'resolution' });
  expect(negated.state.chain!.links[0].status).toBe('activationNegated');
  const resolved = play(negated, { kind: 'resolution' });
  expect(resolved.state.cards.find(card => card.instanceId === other)?.location)
    .toEqual({ zone: 'graveyard', player: 'self' });
  expect(resolved.state.cards.find(card => card.instanceId === instance(ready, academy, 1))?.location)
    .toEqual({ zone: 'graveyard', player: 'self' });
  const close = resolved.nodes.at(-1)!;
  const placed = negated.state.cards.find(card => card.instanceId === other)!;
  expect(placed.location).toEqual(place.to);
  const cleanup = { kind: 'move', cause: 'rule', reason: 'send',
    card: { instanceId: other, location: placed.location }, to: { zone: 'graveyard', player: 'self' } } as const;
  expect(close.executable.clauses.flatMap(row => row.operations)).toEqual([cleanup]);
  expect(close.historical.summary).toBe('チェーンの処理が終わりました。発動が無効になった神芸学都アルトメギアをルールで墓地へ送りました。');
  const beforeClose = valueOf(applyNode(negated.state, resolved.nodes.at(-2)!.executable, start.catalog));
  const original = structuredClone(beforeClose);
  for (const [operations, code] of [
    [[], 'chain-cleanup-missing'], [[cleanup, cleanup], 'chain-cleanup-unbound'],
    [[{ ...cleanup, card: { instanceId: other, location: send.card.location } }], 'chain-cleanup-unbound'],
    [[{ ...cleanup, reason: 'destroy' }], 'chain-cleanup-unbound'],
    [[{ ...cleanup, reason: 'banish', to: { zone: 'banished', player: 'self', face: 'up' } }], 'chain-cleanup-unbound'],
    [[{ ...cleanup, to: { zone: 'graveyard', player: 'opponent' } }], 'destination-owner-mismatch'],
  ] as const) {
    const clauses = [{ ...close.executable.clauses[0], operations }];
    expect(applyNode(beforeClose, { ...close.executable, clauses }, start.catalog))
      .toMatchObject({ ok: false, diagnostic: { code } });
    expect(beforeClose).toEqual(original);
  }
  for (const owner of ['opponent', null] as const) {
    const state = { ...beforeClose, cards: beforeClose.cards.map(row =>
      row.instanceId === other ? { ...row, owner } : row) };
    const operations = [{ ...cleanup, to: { zone: 'graveyard' as const, player: 'opponent' as const } }];
    const result = applyNode(state, { ...close.executable, clauses: [{ ...close.executable.clauses[0], operations }] }, start.catalog);
    if (owner) expect(valueOf(result).cards.find(row => row.instanceId === other)?.location).toEqual(operations[0].to);
    else expect(result).toMatchObject({ ok: false, status: '情報不足', diagnostic: { code: 'card-owner-unknown' } });
  }
  expect(undoPlayerAction(resolved).state).toEqual(negated.state);
  const archive = readSaved(valueOf(getRouteArchive(valueOf(recordLanding(resolved)))));
  expect(valueOf(replayBranch(archive, archive.index.baseline, start.catalog)).state).toEqual(resolved.state);
  expect(valueOf(archive.nodes.at(-1)!.historical).summary).toBe(close.historical.summary);
});

it('reopens the S23 baseline and its opponent-negated sibling with separate landings', () => {
  const start = academyCounterRoute();
  const first = instance(start, academy), second = instance(start, academy, 2);
  const book = valueOf(createRouteBook(start.deck, start.opening, start.catalog));
  let editor = valueOf(openBookBranch(book, BASELINE_BRANCH_ID, start.catalog, start.getCard));
  let opener;
  for (const source of [first, second]) {
    editor = playBook(editor, { kind: 'activation', source }, { effect: 'activate-field-spell',
      cards: { 'check-face-up-activation': source } });
    opener = editor.session.nodes.at(-1)!.executable.id;
    editor = playBook(editor, { kind: 'resolution' });
  }
  const baseline = checkLanding(editor);
  const forked = activateResponse(baseline, opener!, 90001);
  expect(forked.session.state.chain!.links.at(-1)!.link.actor).toBe('opponent');
  const after = playBook(playBook(forked, { kind: 'resolution' }), { kind: 'resolution' });
  const sibling = checkLanding(after);
  const withGoal = valueOf(saveRouteGoals(sibling.book, [{ name: '理想', conditions: [{ alternatives: [
    { konamiId: academy, cardName: '神芸学都アルトメギア', zone: 'fieldSpell', count: 1 }] }] }]));
  const saved = structuredClone(withGoal);
  const comparison = valueOf(compareBookBranch(withGoal, sibling.ref));
  expect(comparison.goals.before?.highest?.name).toBe('理想');
  expect(comparison.goals.after?.tiers[0].status).toBe('unreached');
  expect(comparison.differences?.zones).toEqual(expect.arrayContaining([
    expect.objectContaining({ zone: 'fieldSpell', removed: [expect.objectContaining({ instanceId: second })] }),
    expect.objectContaining({ zone: 'graveyard', added: expect.arrayContaining([expect.objectContaining({ instanceId: second })]) }),
  ]));
  expect(comparison.baseline).toEqual({ ...baseline.ref, tip: baseline.session.nodes.at(-1)!.executable.id });
  expect(withGoal).toEqual(saved);
  const read = readSaved(valueOf(getRouteArchive(sibling.session)));
  const original = valueOf(replayBranch(read, baseline.ref, start.catalog));
  expect(original.state).toEqual(baseline.session.state);
  for (const [state, expected] of [[original.state, ['graveyard', 'fieldSpell']],
    [sibling.session.state, ['graveyard', 'graveyard']]] as const) {
    expect([first, second].map(id => state.cards.find(row => row.instanceId === id)?.location.zone)).toEqual(expected);
  }
});

it.each(['up', 'down'] as const)('replaces a %s Academy in a player-described activation and preserves the opposing Field Zone', face => {
  const base = scene([academy, 90004, burnish, medius, 90001]);
  const start = { ...base, catalog: { ...catalog, cards: [...catalog.cards,
    base.catalog.cards.find(row => row.konamiId === 90004)!] },
    getCard: (cid: number) => cid === academy ? { ...base.getCard(90004)!, konamiId: cid,
      name: '神芸学都アルトメギア' } : base.getCard(cid) };
  const opponent = { instanceId: 'instance:opposing-field', owner: 'opponent',
    identity: { kind: 'known', konamiId: academy }, location: { zone: 'hand', player: 'opponent' } } as const;
  introduceHandCard(start.state, opponent);
  const oppositeZone = { zone: 'fieldSpell', player: 'opponent', controller: 'opponent',
    occurrenceId: 'occurrence:opposing-field', position: 'spellTrap', face: 'up' } as const;
  const state = valueOf(applyOperations(start.state, [{ kind: 'move', reason: 'place', cause: 'rule',
    card: opponent, to: oppositeZone }], { catalog, nodeId: 'node:setup' }));
  const source = instance(start, academy);
  const ready = face === 'up' ? activateAcademy({ ...start, state }, source).ready
    : play({ ...start, state }, { kind: 'procedure', procedure: 'spellTrapSet' }, { source });
  const next = play(ready, { kind: 'manualActivation', source: instance(start, 90004),
    description: { domain: 'spellTrap', activation: 'stayOnField' } });
  const record = next.nodes.at(-1)!;
  expect(record.executable.clauses[0].operations).toMatchObject([
    { cause: 'rule', reason: 'send', card: { instanceId: source, location: { face } }, to: { zone: 'graveyard' } },
    { cause: 'rule', reason: 'place', to: { zone: 'fieldSpell', player: 'self', face: 'up' } },
  ]);
  expect(record.historical.summary).toBe('フィールドゾーンの神芸学都アルトメギアをルールで墓地へ送りました。フィールド魔法を発動しました。');
  expect(next.state.cards.find(card => card.instanceId === opponent.instanceId)?.location).toEqual(oppositeZone);
});

it('activates a Set Burnish from the Set and refuses it once it is face-up', () => {
  const start = artmageRoute();
  const source = instance(start, burnish);
  const set = play(start, { kind: 'procedure', procedure: 'spellTrapSet' }, { source, slot: 0 });
  expect(set.state.cards.find(card => card.instanceId === source)?.location)
    .toMatchObject({ zone: 'spellTrap', face: 'down' });
  expect(chooseEffect(set, source, 'place-or-search').candidate.diagnostic).toBeUndefined();
  const active = play(set, { kind: 'activation', source }, { effect: 'place-or-search',
    options: { origin: 'set' }, cards: { 'check-face-up-activation': source } });
  expect(active.nodes.at(-1)!.historical.summary)
    .toBe('アルトメギア・バーニッシュ－改変－を発動しました（①の効果）。');
  expect(isCardActivationLink(active, active.state.chain!.links[0].link)).toBe(true);
  expect(chooseEffect(active, source, 'place-or-search').candidate.diagnostic).toMatchObject({
    code: 'card-activation-face-up',
    reason: '「アルトメギア・バーニッシュ－改変－」はすでに場に表側表示で存在するため、発動できません。' });
});

it('does not flag an effect of a face-up card that is not its card activation', () => {
  const start = artmageRoute();
  const { ready } = activateAcademy(start, instance(start, academy));
  const academySource = instance(ready, academy);
  const declare = chooseEffect(ready, academySource, 'declare-and-search');
  expect(declare.candidate).toMatchObject({ isCardActivation: false });
  expect(declare.candidate.diagnostic?.code).not.toBe('card-activation-face-up');
});

// 定義の形だけで決まる。CID とキーを変えても同じ。永続魔法を表側で置く発動を例にする。
it.each([[90002, 'first'], [90003, 'second']] as const)(
  'refuses a face-up card activation by its definition only (%s/%s)', (konamiId, effectKey) => {
    const place = clause('place', { kind: 'move', reason: 'place', cause: 'rule', to: 'spellTrap',
      selector: { side: 'actor', zones: ['hand', 'spellTrap'], relation: 'effectSource' } });
    const effect = definition([place], { konamiId, effectKey, domain: 'spellTrap',
      printedLabel: null });
    const ability = definition([], { effectKey: 'other' });
    const start = withEffects(scene([90001, 90002, 90003, 90004, 90001]), effect, ability);
    const source = instance(start, konamiId);
    const active = play(start, { kind: 'activation', source }, { effect: effectKey, slot: 0 });
    expect(isCardActivationLink(active, active.state.chain!.links[0].link)).toBe(true);
    const ready = play(active, { kind: 'resolution' });
    const { candidate, draft } = chooseEffect(ready, source, effectKey);
    expect(candidate.diagnostic).toMatchObject({ code: 'card-activation-face-up' });
    expect(readMoveDraft(ready, draft)).toMatchObject({ kind: 'refusal',
      diagnostic: { code: 'card-activation-face-up' } });
    const monster = play(ready, { kind: 'activation', source: instance(ready, 90001) },
      { effect: 'other' });
    expect(isCardActivationLink(monster, monster.state.chain!.links[0].link)).toBe(false);
  });
