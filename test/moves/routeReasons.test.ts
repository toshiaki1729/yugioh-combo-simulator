import { expect, it } from 'vitest';
import { applyNode, applyOperations, getKnownCardName, queryDeckPresence, readArchive, rejudgeBranch, type CardIdentity } from '../../src/core';
import { commitBareProcedure, commitPlayerAction, readMoveDraft, recordLanding, startMoveDraft } from '../../src/moves';
import { reproduceZoodiac } from './reproduceZoodiac';
import { buildZoodiacSuenRoute } from '../fixtures/routes/zoodiacSuen';
import { catalog as zoodiac } from '../fixtures/routes/zoodiacScenario';
import frozen from '../core/helpers/evaluatorThreeZoodiac.json';
import { valueOf } from '../core/helpers/branchRoute';
import { monster, scene } from './scene';
import { activation, effect } from '../core/helpers/historyNodes';
import { activating, definition, pending, question, withEffects } from './draftScene';

const internalId = /(?:node|instance|link|window|chain|occurrence|restriction|branch|result|evidence):|\bCID\b|\b(?:90001|12749)\b/u;

it('keeps numeric card names and uses card data for a catalog name equal to its own CID', () => {
  const { catalog } = scene();
  const card = catalog.cards[0];
  const named = (name: string) => ({ ...catalog, cards: [{ ...card, name }] });
  expect(getKnownCardName(named('7'), card.konamiId, '下級')).toBe('7');
  expect(getKnownCardName(named(String(card.konamiId)), card.konamiId, '下級')).toBe('下級');
  expect(getKnownCardName(named(String(card.konamiId)), card.konamiId)).toBeUndefined();
});

it('uses the route card name for condition refusals at selection and commit', () => {
  const route = withEffects(scene(), definition([], { ...effect, conditions: [{ kind: 'present',
    selector: { side: 'actor', zones: ['graveyard'], relation: 'effectSource' }, minimum: 1 }] }));
  const session = { ...route, catalog: { ...route.catalog, cards: route.catalog.cards.map(card =>
    ({ ...card, name: String(card.konamiId) })) } };
  const expected = { code: 'activation-condition-unmet',
    reason: '「下級」が墓地に存在しないため、この効果は発動できません。' };
  expect(question(session, activating(session)).candidates[0])
    .toMatchObject({ label: '下級', diagnostic: expected });
  const node = activation(session.state, 'condition', session.state.cards[0]);
  const result = commitPlayerAction(session, [({ id }) => ({ lifecycle: { ...node.lifecycle,
    link: { ...node.lifecycle.link, committedAt: id } }, definitions: [effect], summary: '', checked: '' })]);
  expect(result).toMatchObject({ ok: false, diagnostic: expected });
});

it('keeps identifiers in the detail and path for an unchanged location or unsupported premise', () => {
  const session = scene();
  const [card] = session.state.cards;
  const move = applyOperations(session.state, [{ kind: 'move', card, cause: 'effect',
    reason: 'return', to: card.location }], { nodeId: 'node:move-12749', catalog: session.catalog });
  expect(move).toMatchObject({ ok: false, diagnostic: { code: 'location-unchanged',
    detail: card.instanceId, reason: expect.stringContaining('下級') } });
  const premise = commitPlayerAction(session, [({ nextId }) => ({
    lifecycle: { kind: 'procedure', opens: { kind: 'afterProcedure', id: nextId('window') } },
    premises: [{ kind: 'introduce', cards: [{ ...card, instanceId: 'instance:12749', owner: 'opponent',
      location: { zone: 'deck', player: 'opponent' } }], evidenceIds: [], assumptions: [] }],
    summary: '', checked: '',
  })]);
  expect(premise).toMatchObject({ ok: false, diagnostic: { code: 'premise-unsupported',
    path: ['premises', 0, 'cards', 0], reason: expect.stringContaining('この手順') } });
  if (!move.ok) expect(move.diagnostic.reason).not.toMatch(internalId);
  if (!premise.ok) expect(premise.diagnostic.reason).not.toMatch(internalId);
});

it('explains missing procedure sources and names an invalid material', () => {
  const session = scene();
  const [material] = session.state.cards;
  const extra = session.opening.remaining.extra[0];
  const normal = commitBareProcedure(session, { kind: 'normal', card: 'instance:12749',
    materials: [], destination: monster(0) });
  expect(normal).toMatchObject({ ok: false, diagnostic: { code: 'procedure-source',
    reason: 'このカードの種類または所在が、この手順に合いません。' } });
  const summon = commitBareProcedure(session, { kind: 'link', card: extra.instanceId,
    materials: [material.instanceId], destination: monster(0), position: 'attack' });
  expect(summon).toMatchObject({ ok: false, diagnostic: { code: 'material-source',
    reason: expect.stringContaining('下級') } });
  if (!normal.ok) expect(normal.diagnostic.reason).not.toMatch(internalId);
  if (!summon.ok) expect(summon.diagnostic.reason).not.toMatch(internalId);
});

it.each<[CardIdentity, string]>([
  [{ kind: 'unresolved', candidates: [] }, 'このカード'],
  [{ kind: 'known', konamiId: 99999 }, 'このカード'],
  [{ kind: 'known', konamiId: 90001 }, '下級'],
  [{ kind: 'anonymous', attributes: {} }, 'その他'],
])('uses the available name in a procedure-source refusal (%j)', (identity, subject) => {
  const session = scene();
  const [first, ...rest] = session.state.cards;
  const state = { ...session.state, cards: [{ ...first, identity }, ...rest] };
  const result = commitBareProcedure({ ...session, state }, { kind: 'link', card: first.instanceId,
    materials: [], position: 'attack', destination: monster(0) });
  expect(result).toMatchObject({ ok: false, diagnostic: { code: 'procedure-source', path: ['card'],
    reason: subject + 'の種類または所在が、この手順に合いません。' } });
});

it('refuses an unknown Set kind and a resolution whose pinned definition is unavailable', () => {
  const session = scene();
  const [first, ...rest] = session.state.cards;
  const anonymous = { ...first, identity: { kind: 'anonymous', attributes: {} } as const };
  const set = commitBareProcedure({ ...session, state: { ...session.state, cards: [anonymous, ...rest] } },
    { kind: 'spellTrapSet', card: first.instanceId, destination: { zone: 'spellTrap', player: 'self', slot: 0 } });
  expect(set).toMatchObject({ ok: false, diagnostic: { code: 'set-kind-unknown', reason: expect.stringContaining('その他') } });
  const resolving = readMoveDraft(withEffects(pending([])), startMoveDraft({ kind: 'resolution' }));
  expect(resolving).toMatchObject({ kind: 'refusal', diagnostic: { code: 'draft-definition-missing' } });
  if (!set.ok) expect(set.diagnostic.reason).not.toMatch(internalId);
  if (resolving.kind === 'refusal') expect(resolving.diagnostic.reason).not.toMatch(internalId);
});

it('stores readable judgments through activation, resolution, and manual processing', () => {
  const session = reproduceZoodiac(buildZoodiacSuenRoute());
  const findings = session.nodes.map(row => row.historical.judgment.finding);
  expect(findings.some(row => row.code === 'activation-not-evaluated')).toBe(false);
  for (const finding of findings) expect(finding.reason, finding.code).not.toMatch(internalId);
});

it('supplies an ID-free reason when an applied clause omitted its text', () => {
  const session = scene();
  const made = valueOf(commitBareProcedure(session, { kind: 'normal',
    card: session.state.cards[0].instanceId, materials: [], destination: monster(0) }));
  const { executable } = made.nodes[0];
  const [clause] = executable.clauses;
  if (clause.status !== 'applied') throw new Error('Expected an applied summon');
  const input = { ...executable, clauses: [{ ...clause, clauseKey: 'internal-clause-probe',
    reason: undefined }] };
  const replay = applyNode(session.state, input, session.catalog, 'replay');
  expect(replay.ok).toBe(true);
  if (replay.ok) {
    expect(replay.clauses[0].clauseKey).toBe('internal-clause-probe');
    expect(replay.clauses[0].reason).toBe('効果の該当する部分を適用しました。');
  }
});

it.each<[CardIdentity, string]>([
  [{ kind: 'known', konamiId: 90001 }, '下級'],
  [{ kind: 'anonymous', attributes: { kinds: ['spell', 'trap'] } }, '魔法・罠（名前なし）'],
  [{ kind: 'anonymous', attributes: {} }, 'その他'],
  [{ kind: 'unresolved', candidates: [] }, '不明なカード'],
])('uses the board label in a reserved card refusal (%j)', (identity, expected) => {
  const route = scene(undefined, undefined, [0]);
  const [first, ...rest] = route.state.cards;
  const source = first.instanceId;
  const session = { ...route, catalog: { ...route.catalog, cards: [] },
    state: { ...route.state, cards: [{ ...first, identity }, ...rest] } };
  const result = readMoveDraft(session, startMoveDraft({ kind: 'activation', source }));
  expect(result).toMatchObject({ kind: 'refusal', diagnostic: {
    code: 'reserved-hand-choice', detail: source, reason: expect.stringContaining(expected) } });
});

it('names the occupying card and keeps the refusal atomic', () => {
  const base = scene([90008, 90001, 90002, 90003, 90004]);
  const [entering, occupant] = base.state.cards;
  const field = { ...monster(1), controller: 'self', face: 'up', position: 'attack',
    occurrenceId: 'occurrence:move-12749' } as const;
  const session = valueOf(commitBareProcedure(base, { kind: 'normal', card: occupant.instanceId,
    materials: [], destination: monster(1) }));
  const result = applyOperations(session.state, [{ kind: 'summon', card: entering,
    method: 'special', to: field, materials: [] }], { catalog: session.catalog, nodeId: 'node:move-12749' });
  expect(result).toMatchObject({ ok: false, diagnostic: { code: 'field-slot-occupied',
    detail: occupant.instanceId, reason: expect.stringContaining('下級') } });
  expect(session.state.cards[0].location.zone).toBe('hand');
});

it('keeps an unlisted CID and a missing archive parent in detail only', () => {
  const session = scene();
  const unknown = queryDeckPresence(session.state, 12749, session.catalog, 'opponent',
    'opponent', undefined, [], '6');
  expect(unknown.presence).toBe('undetermined');
  if (unknown.presence === 'undetermined') {
    expect(unknown.diagnostic.detail).toBe('12749');
    expect(unknown.diagnostic.reason).not.toMatch(internalId);
  }
  const made = valueOf(commitBareProcedure(session, { kind: 'normal',
    card: session.state.cards[0].instanceId, materials: [], destination: monster(0) }));
  const [record] = made.nodes;
  const broken = recordLanding({ ...made, nodes: [{ ...record, executable: {
    ...record.executable, parentId: 'node:missing-12749' } }] });
  expect(broken).toMatchObject({ ok: false, diagnostic: { code: 'missing-entry', detail: 'node:missing-12749' } });
  if (!broken.ok) expect(broken.diagnostic.reason).not.toMatch(internalId);
});

it('rejudges old evaluator-3 wording on both branches without rewriting the archive', () => {
  const before = JSON.stringify(frozen);
  const archive = valueOf(readArchive(JSON.parse(before)));
  for (const entry of archive.branches) {
    const report = valueOf(rejudgeBranch(archive, valueOf(entry), zoodiac));
    expect(report.blockedAt).toBeUndefined();
    const changes = report.changed.map(row => [row.nodeId, row.previous.judgment.finding.code,
      row.current.judgment.finding.code]);
    expect(changes[0]).toEqual(['node:send', 'activation-not-evaluated', 'binding-complete']);
    expect(changes.slice(1)).toEqual(valueOf(entry).id === 'branch:suen'
      ? [['node:grant', 'activation-not-evaluated', 'binding-unsupported'],
        ['node:search', 'activation-not-evaluated', 'binding-complete']]
      : [['node:ogre', 'activation-not-evaluated', 'binding-complete']]);
    const updated = report.changed.find(row => row.nodeId === 'node:send');
    expect(updated?.previous.judgment.finding.reason).toContain('node:');
    expect(updated?.current.judgment.finding.reason).not.toMatch(internalId);
    const original = archive.nodes.map(row => valueOf(row.historical)).find(row => row.nodeId === updated?.nodeId)!;
    expect(original.judgment.finding.reason).toBe(updated!.previous.judgment.finding.reason);
  }
  expect(JSON.stringify(frozen)).toBe(before);
});

it('names a reserved activation source without changing its diagnostic detail', () => {
  const session = scene(undefined, undefined, [0]);
  const source = session.opening.hand[0].card.instanceId;
  const result = readMoveDraft(session, startMoveDraft({ kind: 'activation', source }));
  expect(result.kind).toBe('refusal');
  if (result.kind !== 'refusal') throw new Error('Expected a refusal');
  expect(result.diagnostic).toMatchObject({ code: 'reserved-hand-choice', detail: source });
  expect(result.diagnostic.reason).not.toMatch(internalId);
  expect(result.diagnostic.reason).toContain('下級');
});
