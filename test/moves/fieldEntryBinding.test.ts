import { expect, it } from 'vitest';
import { applyNode, decodeCatalog, type EffectClause, type EffectDefinition,
  type RestrictionDefinition } from '../../src/core';
import { commitBareProcedure, commitMoveDraft, type RouteSession } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { graveyard, monster, move, summon } from '../core/helpers/reducerBoards';
import { expectDraftRefusal } from '../rulesLedger/activationAuditScene';
import { confirm, inspectAction } from './chainScene';
import { at, clause, definition, hand, reference, select, selectorChoice, withEffects } from './draftScene';
import { findCards, scene } from './scene';

const timing = { phases: ['main1'], opportunity: 'continuous' } as const;
const usage = [{ key: 'once', scope: 'cardName', limit: 1, period: 'turn',
  reserveAt: 'procedure', consumeOn: 'use' }] as const;
const lock = { key: 'lock', starts: 'fieldEntry', duration: 'whileFaceUp', action: 'summon',
  affectedSide: 'other', forbidden: { side: 'actor', zones: ['extra'] } } as const;

function conditionalEntry(phase: EffectClause['phase'], restriction: RestrictionDefinition = lock) {
  const keys = ['first-lock', 'second-lock'] as const;
  return definition([
    clause('prerequisite', { kind: 'choose' }, { phase }),
    clause('choice', { kind: 'choose' }, { phase, requiresApplied: 'prerequisite', choices: [
      { kind: 'option', key: 'lock-choice', optionKeys: keys, optionLabels: {
        'first-lock': '甲', 'second-lock': '乙' } }] }),
    ...keys.map(key => clause(key, { kind: 'restrict', restriction: { ...restriction, key } },
      { phase, requiresApplied: 'choice', whenOption: { choiceKey: 'lock-choice', optionKey: key } })),
  ], { timing, effectKey: 'conditional' });
}

function normal(route: RouteSession, index: number, slot: number) {
  return inspectAction(route, { kind: 'procedure', procedure: 'normal' }, q => {
    if (q.kind === 'source') return select(route.opening.hand[index].card.instanceId);
    if (q.kind === 'slot') return select('monster/self/' + slot);
    if (q.kind === 'option') return select('second-lock');
  });
}

function simpleEntry(extra: Partial<EffectDefinition> = {}) {
  return definition([clause('enter', { kind: 'restrict', restriction: lock }, { phase: 'procedure' })],
    { timing, effectKey: 'simple', ...extra });
}

const handLock = { ...lock, affectedSide: 'actor', forbidden: hand } as const;
it.each([
  { binding: 'choice', effect: conditionalEntry('resolution', handLock) },
  { binding: 'usage', effect: simpleEntry({ usage, clauses: [
    clause('enter', { kind: 'restrict', restriction: handLock }, { phase: 'resolution' }),
  ] }) },
])('refuses a missing $binding at entry even if the source leaves in the same manual resolution', ({ effect }) => {
  const route = scene([90001, 90006, 90007, 90003, 90004]);
  const [issuer, next, source] = route.state.cards;
  const notes = { playerChoice: 'Summon', evidenceNote: 'Manual' };
  const active = confirm(route, { request: { kind: 'manualActivation', source: source.instanceId,
    description: { domain: 'monster' } }, answers: [{ kind: 'manual', status: 'applied', operations: [], notes }] });
  const location = monster(issuer);
  const operations = [summon(issuer, location, 'special'), summon(next, monster(next, 1, 1), 'special'),
    move({ instanceId: issuer.instanceId, location }, graveyard, 'send', 'effect')];
  const draft = { request: { kind: 'resolution' },
    answers: [{ kind: 'manual', status: 'applied', operations, notes }] } as const;
  const control = confirm(active, draft);
  const [pass, resolved] = control.nodes.slice(active.nodes.length);
  const catalog = valueOf(decodeCatalog(JSON.parse(JSON.stringify(withEffects(active, effect).catalog))));
  expectDraftRefusal({ ...active, catalog }, draft, 'field-entry-missing');
  const state = valueOf(applyNode(active.state, pass.executable, catalog, 'commit'));
  const before = structuredClone(state);
  const pin = reference(effect);
  const fieldEntries = effect.clauses.flatMap(entry => entry.capability === 'supported'
    && entry.action.kind === 'restrict' ? [{ clauseKey: entry.key, capability: 'restriction' as const,
      source: { instanceId: issuer.instanceId, occurrenceId: location.occurrenceId }, effect: pin }] : []);
  const recorded = { ...resolved.executable, fieldEntries, fieldEntryDefinitions: [pin],
    fieldEntryOccurrences: resolved.executable.fieldEntryOccurrences!.map(row =>
      row.occurrenceId === location.occurrenceId ? { ...row, definitionIndexes: [0] } : row) };
  for (const intent of ['commit', 'replay'] as const) {
    const result = applyNode(state, recorded, catalog, intent);
    expect(result, intent).toMatchObject({ ok: false, diagnostic: {
      code: 'field-entry-missing', path: ['clauses', 0, 'operations', 0],
    } });
    expect(state).toEqual(before);
  }
});

it('charges the bound field-entry policy on a bare summon and refuses its second use', () => {
  const effect = simpleEntry({ usage });
  const route = withEffects(scene(), effect);
  const start = { ...route, state: { ...route.state, players: { ...route.state.players,
    self: { ...route.state.players.self, normalSummonsRemaining: 2 } } } };
  const first = confirm(start, normal(start, 0, 0).draft);
  const node = first.nodes[0].executable;
  expect(node.versions.definitions).toEqual([reference(effect)]);
  expect(node.usageTransitions).toMatchObject([{ effect: reference(effect), transition: 'consume',
    commitment: { procedureNodeId: node.id }, subject: { scope: 'cardName', konamiId: effect.konamiId } }]);
  const second = commitMoveDraft(first, normal(first, 1, 1).draft);
  expect(second).toMatchObject({ kind: 'refusal', diagnostic: { code: 'usage-limit-reached' } });
  expect(first.state.players.self.normalSummonsRemaining).toBe(1);
  expect(first.state.usages.map(row => row.consumed)).toEqual([1]);
  expect(first.nodes).toHaveLength(1);
});

it('refuses an unbound Link Summon when its field-entry definition must be bound', () => {
  const start = withEffects(scene(), simpleEntry({ konamiId: 90101, usage }));
  const field = confirm(start, normal(start, 0, 0).draft);
  const target = findCards(field, 90101, 'extra')[0].instanceId;
  const attempt = inspectAction(field, { kind: 'procedure', procedure: 'link' }, q => {
    if (q.kind === 'source') return select(target);
    if (q.kind === 'materials') return select(start.opening.hand[0].card.instanceId);
    if (q.kind === 'slot') return select('monster/self/0');
  });
  expect(commitMoveDraft(field, attempt.draft)).toMatchObject({ kind: 'refusal',
    diagnostic: { code: 'clause-unbound' } });
  expect(findCards(field, 90101, 'extra')).toHaveLength(2);
  expect(field.nodes).toHaveLength(1);
});

it('refuses a second authored Link Summon on the field-entry limit alone', () => {
  const entry = simpleEntry({ konamiId: 90101, usage });
  const material = selectorChoice('material', { side: 'actor', zones: ['monster'] });
  const procedure = definition([clause('summon-link', { kind: 'summon', method: 'link',
    selector: { side: 'actor', zones: ['extra'] }, materials: { choiceKey: material.key, to: 'graveyard' } },
    { phase: 'procedure', choices: [material] })], { konamiId: 90101, domain: 'procedure',
    timing: { phases: ['main1'], opportunity: 'procedure' } });
  const start = withEffects(scene(), procedure, entry);
  const field = confirm(start, normal(start, 0, 0).draft);
  const [first, second] = findCards(field, 90101, 'extra').map(row => row.instanceId);
  const summon = (route: RouteSession, target: string, material: string) => inspectAction(route,
    { kind: 'procedure', procedure: 'link' }, q => {
      if (q.kind === 'source') return select(target);
      if (q.kind === 'cards') return select(material);
      if (q.kind === 'slot') return select('monster/self/0');
      if (q.kind === 'position') return select('attack');
    }).draft;
  const linked = confirm(field, summon(field, first, start.opening.hand[0].card.instanceId));
  expect(linked.nodes.at(-1)!.executable.versions.definitions).toEqual([reference(procedure), reference(entry)]);
  expect(linked.state.usages.map(row => row.consumed)).toEqual([1]);
  expect(commitMoveDraft(linked, summon(linked, second, first))).toMatchObject({
    kind: 'refusal', diagnostic: { code: 'usage-limit-reached' } });
  expect(findCards(linked, 90101, 'monster').map(row => row.instanceId)).toEqual([first]);
});

it('pins both simple and option-bearing field-entry definitions on the same Normal Summon', () => {
  const simple = simpleEntry({ usage });
  const conditional = conditionalEntry('procedure');
  const start = withEffects(scene(), simple, conditional);
  const before = structuredClone(start.state);
  expect(commitBareProcedure(start, { kind: 'normal', card: start.opening.hand[1].card.instanceId,
    materials: [], destination: { zone: 'monster', player: 'self', slot: 1 } }))
    .toMatchObject({ ok: false, diagnostic: { code: 'draft-answer-invalid' } });
  expect(start.state).toEqual(before);
  const done = confirm(start, normal(start, 1, 1).draft);
  const node = done.nodes[0].executable;
  expect(node.versions.definitions).toEqual([reference(simple), reference(conditional)]);
  expect(node.clauses.map(row => row.effect)).toEqual([undefined, reference(simple),
    ...conditional.clauses.map(() => reference(conditional))]);
  expect(node.usageTransitions.map(row => row.effect)).toEqual([reference(simple)]);
  expect(done.state.restrictions.map(row => row.definition.key)).toEqual(['lock', 'second-lock']);
});

it.each([false, true])('keeps both field occurrences and only shares identical choices (different=%s)', different => {
  const recruit = definition(['one','two'].map(key => clause(key, { kind: 'summon', method: 'special',
    selector: hand }, { phase: 'resolution' })), { konamiId: 90002 });
  const effect = conditionalEntry('resolution');
  const start = withEffects(scene(), recruit, effect);
  const [one, two, source] = start.opening.hand.map(row => row.card.instanceId);
  const active = confirm(start, inspectAction(start, { kind: 'activation', source }).draft);
  let choices = 0;
  const attempt = inspectAction(active, { kind: 'resolution' }, q => {
    if (q.kind === 'operand') return select(q.clauseKey === 'one' ? one : two);
    if (q.kind === 'slot') return select(q.candidates[0].id);
    if (q.kind === 'face') return select('up');
    if (q.kind === 'position') return select('attack');
    if (q.kind === 'option') return select(different && ++choices === 2 ? 'first-lock' : 'second-lock');
  });
  const committed = commitMoveDraft(active, attempt.draft);
  if (different) {
    expect(committed).toMatchObject({ kind: 'refusal', diagnostic: { code: 'clause-repeated' } });
    expect(active.state.restrictions).toEqual([]);
    return;
  }
  if (committed.kind !== 'complete') throw Error(JSON.stringify(committed.diagnostic));
  const { session } = committed;
  const node = session.nodes.at(-2)!.executable;
  const rows = node.clauses.filter(row => row.effect);
  expect(rows.map(row => [row.clauseKey, row.status])).toEqual([['prerequisite','applied'],
    ['choice','applied'],['first-lock','skipped'],['second-lock','applied']]);
  expect(rows[1].choices).toEqual([{ kind: 'option', choiceKey: 'lock-choice', optionKey: 'second-lock' }]);
  const sources = [one, two].map(id => at(session.state.cards.find(row => row.instanceId === id)!));
  expect(rows[3].operations).toMatchObject(sources.map(source => ({
    kind: 'applyRestriction', restriction: { source, startsAt: node.id } })));
  expect(attempt.read.preview.operations).toEqual(node.clauses.flatMap(row => row.operations));
});

it.each(['first-lock', 'second-lock'])('commits only the chosen field-entry restriction %s after a manual summon', key => {
  const manual: EffectClause = { key: 'call', phase: 'resolution', isMandatory: true, choices: [],
    capability: 'unsupported', sourceText: '特殊召喚します。', evidenceId: 'test' };
  const route = withEffects(scene(), definition([manual]), conditionalEntry('resolution'));
  const [source, target] = route.state.cards;
  const active = confirm(route, inspectAction(route, { kind: 'activation', source: source.instanceId }).draft);
  const draft = inspectAction(active, { kind: 'resolution' }, q => {
    if (q.kind === 'option') return select(key);
    if (q.kind === 'manualClause') return { kind: 'manual', status: 'applied',
      notes: { playerChoice: '特殊召喚します。', evidenceNote: '確認しました。' },
      operations: [{ kind: 'summon', method: 'special', card: at(target), materials: [],
        to: { zone: 'monster', player: 'self', slot: 2, face: 'up', controller: 'self',
          position: 'attack', occurrenceId: 'occurrence:entry' } }] };
  }).draft;
  const result = confirm(active, draft);
  const clauses = result.nodes.at(-2)!.executable.clauses;
  expect(clauses.filter(row => row.clauseKey.endsWith('-lock')).map(row => row.status))
    .toEqual(key === 'first-lock' ? ['applied', 'skipped'] : ['skipped', 'applied']);
  expect(result.state.restrictions.map(row => row.definition.key)).toEqual([key]);
});
