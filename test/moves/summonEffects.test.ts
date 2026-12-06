import { expect, it } from 'vitest';
import type { EffectDefinition, Selector } from '../../src/core';
import { applyNode, getFieldEntryRequirements, readArchive, rejudgeBranch } from '../../src/core';
import { valueOf } from '../core/helpers/branchRoute';
import { fieldMonster, prepareCard } from '../rulesLedger/activationAuditScene';
import { commitMoveDraft, getRouteArchive, startMoveDraft, undoPlayerAction, type DraftQuestion } from '../../src/moves';
import { confirm, inspectAction } from './chainScene';
import { at, clause, definition, hand, reference, select, selectorChoice, withEffects } from './draftScene';
import { findCards, scene } from './scene';

const activation = { kind: 'activation' } as const;
const resolution = { kind: 'resolution' } as const;
const continuous = { phases: ['main1'], opportunity: 'continuous' } as const;

it('installs the recruit restriction before later operations and preserves unsupported field-entry pins', () => {
  const rule = { key: 'lock', starts: 'fieldEntry', sourceZones: ['monster'], duration: 'whileFaceUp',
    action: 'summon', methods: ['normal'], forbidden: hand } as const;
  const restrict = definition([clause('install', { kind: 'restrict', restriction: rule }, { phase: 'resolution' }),
    clause('install-normal', { kind: 'restrict', restriction: rule }, { phase: 'procedure' })],
    { effectKey: 'limit', konamiId: 90008, timing: continuous });
  const unsupported = definition([{ key: 'observe', phase: 'resolution', capability: 'unsupported',
    sourceText: 'test', fieldEntryZones: ['monster'], isMandatory: true, choices: [], evidenceId: 'evidence' }],
    { effectKey: 'observe-entry', konamiId: 90008, timing: continuous });
  const recruit = definition([clause('recruit', { kind: 'summon', method: 'special',
    selector: { side: 'actor', zones: ['deck'] } }, { phase: 'resolution' }),
    clause('another', { kind: 'summon', method: 'normal', selector: hand }, { phase: 'resolution', isMandatory: false })]);
  const route = withEffects(scene(), restrict, recruit, unsupported);
  const source = route.opening.hand[0].card.instanceId;
  const target = findCards(route, 90008, 'deck')[0].instanceId;
  const active = confirm(route, inspectAction(route, { ...activation, source }).draft);
  const run = (skip: boolean) => inspectAction(active, resolution, q => {
    if (q.kind === 'operand') return select(q.clauseKey === 'recruit' ? target : source);
    if (q.kind === 'face') return select('up');
    if (q.kind === 'position') return select('attack');
    if (q.kind === 'slot') return select(q.candidates[0].id);
    if (q.kind === 'clauseStatus' && skip && q.clauseKey === 'another') return select('skip');
  });
  const blocked = run(false);
  expect(blocked.read).toMatchObject({ kind: 'refusal', diagnostic: { code: 'restriction-violated', status: '条件を満たさない' } });
  expect(blocked.read.preview.operations.map(op => op.kind)).toEqual(['summon','applyRestriction']);
  expect(active.state.restrictions).toEqual([]);
  const done = confirm(active, run(true).draft);
  const node = done.nodes.at(-2)!.executable;
  const summoned = findCards(done, 90008, 'monster')[0];
  expect(node.clauses.map(c => c.clauseKey)).toEqual(['recruit','install','another']);
  expect(node.clauses[1]).toMatchObject({ effect: reference(restrict), operations: [{ kind: 'applyRestriction',
    restriction: { source: at(summoned), startsAt: node.id, definition: rule } }] });
  expect(node.fieldEntries?.map(row => [row.clauseKey, row.capability])).toEqual([
    ['install','restriction'], ['observe','unsupported']]);
  expect(done.nodes.at(-2)?.historical.judgment.finding.code).toBe('field-entry-unsupported');
  expect(getFieldEntryRequirements(done.catalog, summoned, done.state.cards, 'resolution')).toEqual([]);
  const later = startMoveDraft({ kind: 'procedure', procedure: 'normal' });
  expect(commitMoveDraft(done, { ...later, answers: [select(source), select('monster/self/1')] }))
    .toMatchObject({ kind: 'refusal', diagnostic: { code: 'restriction-violated' } });
});

it('applies the bare Normal Summon field-entry rule and leaves a face-down Set clear', () => {
  const lock = definition([clause('enter', { kind: 'restrict', restriction: {
    key: 'rule', starts: 'fieldEntry', duration: 'whileFaceUp', action: 'summon', forbidden: hand,
    affectedSide: 'other' } }, { phase: 'procedure' })], { timing: continuous });
  const start = withEffects(scene(), lock);
  const source = start.opening.hand[0].card.instanceId;
  for (const procedure of ['normal','monsterSet'] as const) {
    const done = confirm(start, inspectAction(start, { kind: 'procedure', procedure },
      q => select(q.kind === 'source' ? source : 'monster/self/1')).draft);
    expect(done.state.restrictions.map(r => r.player)).toEqual(procedure === 'normal' ? ['opponent'] : []);
    expect(done.nodes[0].historical.judgment.status).toBe(procedure === 'normal' ? '合法' : '自動判定未対応');
    expect(undoPlayerAction(done).state).toEqual(start.state);
  }
});

it.each(['extra','hand'] as const)('records only the selected %s restriction on a conditional field entry', blocked => {
  const keys = ['extra','hand'] as const;
  const effect = definition([clause('choose-ban', { kind: 'choose' }, { phase: 'procedure',
    choices: [{ kind: 'option', key: 'zone', optionKeys: keys, optionLabels: { extra: '甲', hand: '乙' } }] }),
    ...keys.map(key => clause(key, { kind: 'restrict', restriction: { key, starts: 'fieldEntry',
      duration: 'whileFaceUp', action: 'summon', forbidden: { side: 'actor', zones: [key] } } },
    { phase: 'procedure', requiresApplied: 'choose-ban', whenOption: { choiceKey: 'zone', optionKey: key } }))],
    { effectKey: 'on-entry', timing: continuous });
  const start = withEffects(scene(), effect);
  const draft = inspectAction(start, { kind: 'procedure', procedure: 'normal' }, q => {
    if (q.kind === 'source') return select(start.opening.hand[1].card.instanceId);
    if (q.kind === 'slot') return select('monster/self/1');
    if (q.kind === 'option') return select(blocked);
  });
  const done = confirm(start, draft.draft);
  expect(done.state.restrictions.map(row => row.definition.key)).toEqual([blocked]);
  expect(done.nodes[0].executable.fieldEntries?.map(row => row.clauseKey)).toEqual([blocked]);
});

it('binds two recruited copies to one field-entry clause with two occurrence-specific restrictions', () => {
  const effect = definition(['first','second'].map(key => clause(key, { kind: 'summon', method: 'special',
    selector: hand }, { phase: 'resolution' })), { konamiId: 90002 });
  const lock = definition([clause('enter', { kind: 'restrict', restriction: { key: 'lock', action: 'summon',
    starts: 'fieldEntry', duration: 'whileFaceUp', forbidden: { side: 'actor', zones: ['extra'] } } },
    { phase: 'resolution' })], { timing: continuous });
  const start = withEffects(scene(), effect, lock);
  const [first, second, source] = start.opening.hand.map(row => row.card.instanceId);
  const active = confirm(start, inspectAction(start, { ...activation, source }).draft);
  const choice = inspectAction(active, resolution, q => {
    if (q.kind === 'operand') return select(q.clauseKey === 'first' ? first : second);
    if (q.kind === 'slot') return select(q.candidates[0].id);
    if (q.kind === 'face') return select('up');
    if (q.kind === 'position') return select('attack');
  });
  const done = confirm(active, choice.draft);
  const node = done.nodes.at(-2)!.executable;
  expect(node.clauses.map(row => row.clauseKey)).toEqual(['first','second','enter']);
  expect(choice.read.preview.operations).toEqual(node.clauses.flatMap(row => row.operations));
  expect(done.state.restrictions.map(row => row.source.instanceId)).toEqual([first, second]);
  expect(node.fieldEntries?.map(row => row.source.occurrenceId)).toEqual(
    done.state.restrictions.map(row => 'occurrenceId' in row.source.location && row.source.location.occurrenceId));
});

it('retains the core phase refusal when a recruit has only a procedure-phase restriction clause', () => {
  const effect = definition([clause('recruit', { kind: 'summon', method: 'special', selector: hand },
    { phase: 'resolution' })], { konamiId: 90002 });
  const lock = definition([clause('procedure-only', { kind: 'restrict', restriction: { key: 'entry',
    starts: 'fieldEntry', action: 'summon', duration: 'whileFaceUp', forbidden: hand } },
    { phase: 'procedure' })], { timing: continuous });
  const start = withEffects(scene(), effect, lock);
  const [target,, source] = start.opening.hand.map(row => row.card.instanceId);
  const active = confirm(start, inspectAction(start, { ...activation, source }).draft);
  const attempt = inspectAction(active, resolution, q => {
    if (q.kind === 'operand') return select(target);
    if (q.kind === 'slot') return select('monster/self/1');
    if (q.kind === 'face') return select('up');
    if (q.kind === 'position') return select('attack');
  });
  expect(attempt.read).toMatchObject({ kind: 'refusal',
    diagnostic: { code: 'clause-phase-invalid', clauseKey: 'procedure-only' } });
  expect(active.state.window?.kind).toBe('link');
  expect(active.state.restrictions).toEqual([]);
});

it.each(['first-recipe','renamed-recipe'])('binds the selected auxiliary %s before the chosen Fusion copy', key => {
  const selectMaterial = selectorChoice('chosen-material', hand);
  const extra: Selector = { side: 'actor', zones: ['extra'] };
  const fusion = definition([clause('fuse', { kind: 'summon', method: 'fusion', selector: extra,
    materials: { choiceKey: selectMaterial.key, to: 'graveyard' } }, { phase: 'resolution', choices: [selectMaterial] })]);
  const payment = (name: string, amount: number): EffectDefinition => definition([
    clause('check-' + name, { kind: 'payLifePoints', amount }, { phase: 'resolution', choices: [
      { kind: 'option', key: 'mode', optionKeys: ['x','y'], optionLabels: { x: '甲', y: '乙' } }] })],
    { konamiId: 90103, domain: 'procedure', effectKey: name, printedLabel: null, timing: continuous });
  const checks = [payment('first-recipe',100),payment('renamed-recipe',200)];
  const route = withEffects(scene(), fusion, ...checks);
  const start = { ...route, catalog: { ...route.catalog, cards: route.catalog.cards.map(card =>
    card.konamiId === 90103 ? { ...card, attributes: { ...card.attributes, monsterTypes: ['fusion'] } } : card) } };
  const material = start.opening.hand[1].card.instanceId;
  const target = findCards(start,90103,'extra')[1];
  const active = confirm(start, inspectAction(start, { ...activation, source: start.opening.hand[0].card.instanceId }).draft);
  const choice = inspectAction(active, resolution, q => {
    if (q.kind === 'cards') return select(material);
    if (q.kind === 'operand') return select(target.instanceId);
    if (q.kind === 'auxiliaryEffect') {
      expect(q.candidates.map(c => c.description?.[0].quantity)).toEqual([100,200]);
      expect(q.candidates[1].options?.map(c => c.label)).toEqual(['甲','乙']);
      return select(q.candidates.find(c => c.effect?.effectKey === key)!.id);
    }
    if (q.kind === 'option') return select('y');
    if (q.kind === 'position') return select('attack');
    if (q.kind === 'slot') return select('monster/self/1');
  });
  const done = confirm(active, choice.draft);
  const node = done.nodes.at(-2)!.executable;
  const checked = checks.find(row => row.effectKey === key)!;
  expect(node.versions.definitions).toEqual([reference(fusion),reference(checked)]);
  expect(node.clauses).toMatchObject([{ effect: reference(checked), clauseKey: 'check-' + key,
    choices: [{ optionKey: 'y' }], operations: [{ kind: 'payLifePoints' }] },
    { clauseKey: 'fuse', operations: [{ kind: 'summon', card: at(target), materials: [{ card: { instanceId: material } }] }] }]);
  expect(done.state.players.self.lifePoints).toBe(key === 'first-recipe' ? 7900 : 7800);
});

it('reads the printed Level only for a permitted own face-down Fusion material', () => {
  const selector = { side: 'either', zones: ['monster'], attributes: { level: 4 } } as const;
  const materialChoice = selectorChoice('body', selector);
  const effect = definition([clause('summon', { kind: 'summon', method: 'fusion',
    selector: { side: 'actor', zones: ['extra'] },
    materials: { choiceKey: materialChoice.key, to: 'graveyard' } },
  { phase: 'resolution', choices: [materialChoice] })]);
  const base = withEffects(scene(), effect);
  const fusion = findCards(base, 90103, 'extra')[0];
  const catalog = { ...base.catalog, cards: base.catalog.cards.map(card =>
    card.konamiId === 90103 ? { ...card, attributes: { ...card.attributes,
      monsterTypes: ['fusion'] } } : card) };
  const [source, material] = base.opening.hand.map(row => row.card.instanceId);
  const own = { ...fieldMonster(0), face: 'down' } as const;
  const ready = prepareCard({ ...base, catalog }, material, own);
  const active = confirm(ready, inspectAction(ready, { ...activation, source }).draft);
  const choose = (session: typeof active) => inspectAction(session, resolution, question => {
    if (question.kind === 'cards') return select(material);
    if (question.kind === 'operand') return select(fusion.instanceId);
    if (question.kind === 'slot') return select('monster/self/1');
    if (question.kind === 'position') return select('attack');
  });
  const resolved = confirm(active, choose(active).draft);
  const [pass, node] = resolved.nodes.slice(active.nodes.length).map(row => row.executable);
  const beforeResolution = valueOf(applyNode(active.state, pass, catalog));
  expect(applyNode(beforeResolution, node, catalog)).toMatchObject({
    ok: true, judgment: { status: '合法' },
  });
  const opposing = prepareCard(active, material, { ...own, player: 'opponent', controller: 'opponent' });
  const state = valueOf(applyNode(opposing.state, pass, catalog));
  const before = structuredClone(state);
  expect(applyNode(state, node, catalog)).toMatchObject({ ok: false,
    status: '条件を満たさない', diagnostic: { code: 'selector-mismatch' } });
  expect(choose(opposing).read).toMatchObject({ kind: 'refusal',
    diagnostic: { code: 'selector-mismatch' } });
  expect(state).toEqual(before);
});

it('detaches the granting material from its own host and charges that occurrence', () => {
  const selector: Selector = { side: 'actor', zones: ['material'], relation: 'itsMaterial' };
  const effect = definition([clause('detach', { kind: 'detach', selector }, {
    choices: [selectorChoice('material', selector)] })], { domain: 'granted', usage: [
    { key: 'once', scope: 'occurrence', limit: 1, period: 'turn', reserveAt: 'activation', consumeOn: 'use' }] });
  const start = withEffects(scene(), effect);
  const material = start.opening.hand[1].card.instanceId;
  const target = findCards(start, 90103, 'extra')[1].instanceId;
  const normal = confirm(start, inspectAction(start, { kind: 'procedure', procedure: 'normal' },
    q => select(q.kind === 'source' ? material : 'monster/self/0')).draft);
  const overlaid = confirm(normal, inspectAction(normal, { kind: 'procedure', procedure: 'xyz' }, q => {
    const ids: Partial<Record<DraftQuestion['kind'], string>> = {
      source: target, materials: material, slot: 'monster/self/0', position: 'attack' };
    return select(ids[q.kind]!);
  }).draft);
  const attached = overlaid.state.cards.find(row => row.instanceId === material)!;
  if (attached.location.zone !== 'material') throw Error('Expected attachment');
  const host = attached.location.host;
  const active = confirm(overlaid, inspectAction(overlaid, { ...activation, source: target },
    q => q.kind === 'cards' ? select(material) : undefined).draft);
  const node = active.nodes.at(-1)!.executable;
  expect(node.lifecycle).toMatchObject({ link: { source: { instanceId: target }, grantSource: at(attached) } });
  expect(node.usageTransitions.map(row => row.subject)).toEqual(Array(2).fill({
    player: 'self', scope: 'occurrence', policyKey: 'once', occurrence: host }));
  expect(node.clauses[0].operations).toMatchObject([{ kind: 'detach', material, host, to: { zone: 'graveyard' } }]);
  const closed = confirm(active, startMoveDraft(resolution));
  expect(closed.state.chain).toBeNull();
  expect(closed.state.usages[0].consumed).toBe(1);
  const raw = valueOf(getRouteArchive(closed));
  const legacy = { kind: 'cards' as const, choiceKey: 'material', cards: [material] };
  const archive = valueOf(readArchive({ ...raw, nodes: raw.nodes.map(row => row.executable.id !== node.id ? row : {
    ...row, executable: { ...node, clauses: [{ ...node.clauses[0], choices: [legacy] }] } }) }));
  const changed = { ...effect, revision: '2', clauses: [{ ...effect.clauses[0],
    choices: [selectorChoice('material', { side: 'actor', zones: ['deck'] })] }] };
  // 旧定義がなくても、取り除いた素材と重ね先が操作に記録されている。
  const report = valueOf(rejudgeBranch(archive, archive.index.baseline, withEffects(start, changed).catalog));
  expect(report.blockedAt).toMatchObject({ code: 'selector-mismatch', nodeId: node.id });
  expect(report.changed.find(row => row.nodeId === node.id)?.current)
    .toMatchObject({ operationsApplied: false, judgment: { status: '条件を満たさない' } });
});
