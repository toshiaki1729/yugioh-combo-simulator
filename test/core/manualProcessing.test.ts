import { describe, expect, it } from 'vitest';
import {
  applyNode, decodeCatalog, forkBranch, getProcessingLabels, projectLanding, recheckManualCommitment, recheckManualNode, replayBranch,
  startOpening, type CardOutcome, type ExecutableNode, type ReplayedBranch,
} from '../../src/core';
import { deck, readSaved, saveNode, valueOf, writeArchive } from './helpers/branchRoute';
import { activation, clause, effect, pass, step } from './helpers/historyNodes';
import { base, payment, scene } from './helpers/bindingScene';
import { grant, grantCatalog, playGrantTip, prepareGrant, ruleStep } from './helpers/manualGrant';
import { apply, graveyard, monster, specify, summon } from './helpers/reducerBoards';
import { zoodiacArchive } from '../fixtures/routes/zoodiac';

it('requires manual processing for an unsupported clause and validates the commitment and its evidence', () => {
  const { node, board, catalog } = prepareGrant();
  expect(applyNode(board, { ...node, processing: { mode: 'automatic' } }, catalog, 'commit')).toMatchObject({
    ok: false, status: '自動判定未対応', diagnostic: { code: 'manual-required', clauseKey: 'detach' } });
  for (const [field, value] of Object.entries({ committedAt: 'node:other', playerChoice: ' ', evidenceNote: '',
    evidenceIds: ['missing'] })) {
    const record = { ...node, processing: { ...node.processing, [field]: value } };
    expect(applyNode(board, record, catalog)).toMatchObject({ ok: false,
      diagnostic: { code: 'manual-record-invalid', path: expect.arrayContaining([field]) } });
  }
  const result = applyNode(board, node, catalog, 'commit');
  expect(result).toMatchObject({ ok: true, executable: { processing: { ...node.processing,
    manualClauses: [{ effect: grant, clauseKey: 'detach', phase: 'activation' }] } },
    judgment: { finding: { code: 'binding-unsupported' } } });
  for (const processing of [node.processing, { mode: 'automatic' as const }]) {
    const unpinned = { ...node, processing };
    expect(applyNode(board, unpinned, grantCatalog('missing'), 'commit')).toMatchObject({
      ok: false, diagnostic: { code: 'definition-missing' } });
    expect(applyNode(board, unpinned, grantCatalog('missing'), 'replay')).toMatchObject({
      ok: true, judgment: { finding: { code: 'definition-missing' } } });
  }
  const updated = grantCatalog('supported');
  const supported = { ...updated, cards: updated.cards.map(card => ({
    ...card, effects: card.effects.map(effect => ({ ...effect, revision: grant.revision })),
  })) };
  expect(applyNode(board, node, supported, 'commit')).toMatchObject({ ok: false,
    diagnostic: { code: 'manual-clause-mismatch' } });
  expect(applyNode(board, { ...node, processing: { mode: 'automatic' } }, supported).ok).toBe(true);
  const forged = { ...node, processing: { ...node.processing, manualClauses: [
    { effect: grant, clauseKey: 'name', phase: 'activation' as const }] } };
  expect(applyNode(board, forged, catalog, 'commit')).toMatchObject({ ok: false,
    diagnostic: { code: 'manual-clause-mismatch', path: ['processing', 'manualClauses'] } });
  expect(decodeCatalog({ ...catalog, cards: catalog.cards.map(card => ({ ...card, effects: card.effects.map(def =>
    ({ ...def, domain: 'monster' })) })) })).toMatchObject({ ok: false, diagnostic: { code: 'unexpected-field' } });
});

it('keeps one historical commitment across the T01 granted activation and resolution with missing definitions', () => {
  const archived = readSaved(zoodiacArchive);
  const catalog = grantCatalog('missing');
  const replayed = valueOf(replayBranch(archived, archived.index.baseline, catalog));
  const landing = projectLanding(replayed, archived.index.baseline, catalog);
  const saved = archived.nodes.find(node => node.historical.ok && node.historical.value.nodeId === replayed.branch.tip)!;
  expect(valueOf(saved.historical).landing?.manualNodeIds).toEqual(['node:granted']);
  expect(landing.manualNodeIds).toEqual(['node:granted']);
  expect(recheckManualCommitment(replayed.path, landing.manualNodeIds[0], catalog)).toMatchObject({
    status: 'not-verifiable', nodes: [
      { nodeId: 'node:granted', clauses: [{ clauseKey: 'detach-cost', phase: 'activation', capability: 'missing' }] },
      { nodeId: 'node:granted-resolve', clauses: [{ clauseKey: 'summon-copy', phase: 'resolution', capability: 'missing' }] },
    ] });
  expect(replayed.judgments?.find(judgment => judgment.finding.nodeId === 'node:wildbow')?.finding.code)
    .toBe('definition-missing');
});

it('pins implicit resolution clauses separately from same-key auxiliary clauses and ignores a skipped clause', () => {
  const { node: template } = prepareGrant();
  const entry = { key: 'payment', phase: 'resolution', isMandatory: true, evidenceId: 'example',
    choices: [], capability: 'unsupported', sourceText: 'test' };
  const optional = { ...entry, key: 'optional', isMandatory: false };
  const { node, state, catalog: original } = scene([entry, optional]);
  const auxiliary = { ...effect, effectKey: 'auxiliary' };
  const separate = { ...base, ...auxiliary, clauses: [entry], timing: { ...base.timing, opportunity: 'continuous' } };
  const catalog = valueOf(decodeCatalog({ ...original, evidence: grantCatalog().evidence, cards: original.cards.map(card =>
    card.konamiId === effect.konamiId ? { ...card, effects: [...card.effects, separate] } : card) }));
  const waiting = pass(valueOf(applyNode(state, node, catalog)));
  const pay = clause('payment', 'resolution', payment);
  const skipped = { ...clause('optional', 'resolution'), status: 'skipped' as const, code: 'declined', reason: '選択しませんでした。' };
  const resolve = step(waiting, 'node:manual-resolution', { kind: 'resolve', chainId: node.lifecycle.link.chainId,
    linkId: node.lifecycle.link.id }, { clauses: [pay, skipped, { ...pay, effect: auxiliary }] });
  const record = { ...resolve, versions: { ...resolve.versions, definitions: [] },
    processing: { ...template.processing, committedAt: resolve.id } };
  const result = applyNode(waiting, record, catalog, 'commit');
  if (!result.ok) throw new Error(result.diagnostic.reason);
  expect(result.value.players.self.lifePoints).toBe(7800);
  const { sourceText, ...common } = entry;
  const supported = { ...common, capability: 'supported', action: { kind: 'payLifePoints', amount: payment.amount } };
  const newer = valueOf(decodeCatalog({ ...catalog, cards: catalog.cards.map(card => ({
    ...card, effects: card.effects.map(def => ({ ...def, revision: 'second',
      clauses: def.effectKey === auxiliary.effectKey ? def.clauses : [supported, optional] })),
  })) }));
  const checked = recheckManualNode(result.executable, newer);
  expect(checked).toMatchObject({ status: 'not-verifiable', clauses: [
    { clauseKey: 'payment', effect, capability: 'supported' }, { clauseKey: 'payment', effect: auxiliary, capability: 'unsupported' },
  ] });
  expect(recheckManualNode(record, catalog).status).toBe('unrecorded');
  const legacy = { ...record, clauses: [{ ...pay, effect }] };
  expect(recheckManualNode(legacy, catalog)).toMatchObject({ status: 'not-verifiable', clauses: [{ effect }] });
  const declined = scene([{ ...optional, phase: 'activation' }]);
  expect(applyNode(declined.state, { ...declined.node, clauses: [{ ...skipped, phase: 'activation' }] },
    declined.catalog, 'commit')).toMatchObject({ ok: true, value: { manualNodeIds: [] } });
});

it('rejects a wrong-host manual detach atomically and preserves usage, declaration, restriction and phase rules', () => {
  const { board: setup, node, catalog, detach } = prepareGrant();
  const other = setup.cards.find(card => card.location.zone === 'extra')!;
  const field = monster(other, 1);
  const board = apply(setup, summon(other, field, 'special'));
  const [cost, name, restriction] = node.clauses;
  const wrong = { ...detach, host: { instanceId: other.instanceId, occurrenceId: field.occurrenceId } };
  const badCost = { ...cost, operations: [wrong] };
  const before = structuredClone(board);
  for (const processing of [node.processing, { mode: 'automatic' as const }]) {
    expect(applyNode(board, { ...node, processing, clauses: [badCost, name, restriction] }, catalog)).toMatchObject({
      ok: false, status: 'ルール上不可能', diagnostic: { code: 'material-not-attached',
        clauseKey: 'detach', path: ['clauses', 0, 'operations', 0, 'host'] } });
  }
  expect(applyNode(board, { ...node, usageTransitions: [] }, catalog)).toMatchObject({
    ok: false, diagnostic: { code: 'usage-transition-invalid' } });
  expect(applyNode(board, { ...node, clauses: [{ ...cost, phase: 'resolution' }, name, restriction] }, catalog))
    .toMatchObject({ ok: false, diagnostic: { code: 'clause-phase-invalid' } });
  expect(applyNode(board, { ...node, clauses: [cost, name] }, catalog))
    .toMatchObject({ ok: false, diagnostic: { code: 'clause-missing', clauseKey: 'restrict' } });
  expect(applyNode(board, { ...node, clauses: [cost, { ...name, choices: [
    { kind: 'declareName', choiceKey: 'name', konamiId: 90002 }] }, restriction] }, catalog))
    .toMatchObject({ ok: false, diagnostic: { code: 'clause-choice-invalid' } });
  expect(applyNode(board, { ...node, clauses: [cost, name, { ...restriction, operations: [
    { kind: 'payLifePoints', amount: 1, player: 'self' }] }] }, catalog))
    .toMatchObject({ ok: false, diagnostic: { code: 'clause-operation-invalid' } });
  expect(board).toStrictEqual(before);
  const redirected = { ...node.lifecycle.link, source: { instanceId: other.instanceId, location: field } };
  expect(applyNode(board, { ...node, lifecycle: { ...node.lifecycle, link: redirected } }, catalog))
    .toMatchObject({ ok: false, diagnostic: { code: 'selector-mismatch', path: ['lifecycle', 'link', 'grantSource', 'effectSource'] } });
});

it('binds a manual detach to the selected copy among two materials on the same host', () => {
  const { board, node, catalog, detach, host } = prepareGrant();
  const copy = board.cards.find(card => card.location.zone === 'hand' && card.identity.kind === 'known'
    && card.identity.konamiId === grant.konamiId)!;
  const both = apply(board, { kind: 'attach', host, card: { instanceId: copy.instanceId, location: copy.location } });
  const before = structuredClone(both);
  const [choice, ...remaining] = node.clauses;
  const wrong = { ...choice, operations: [{ ...detach, material: copy.instanceId }] };
  expect(applyNode(both, { ...node, clauses: [wrong, ...remaining] }, catalog, 'commit')).toMatchObject({
    ok: false, diagnostic: { code: 'clause-choice-invalid', clauseKey: 'detach' } });
  expect(both).toStrictEqual(before);
  const applied = valueOf(applyNode(both, node, catalog, 'commit'));
  expect(applied.cards.find(card => card.instanceId === copy.instanceId)?.location).toEqual({ zone: 'material', host });
  expect(applied.cards.find(card => card.instanceId === detach.material)?.location).toEqual(graveyard);
});

describe.each(['draw', 'banishTop'] as const)('%s', kind => {
  it.each(['manual', 'automatic'] as const)('binds every deck result to the subject choice in %s mode', mode => {
    const choices = [{ kind: 'cards', key: 'selected', minimum: 2, maximum: 2, selector: { side: 'actor', zones: ['deck'] } }];
    const capability = mode === 'manual' ? { capability: 'unsupported', sourceText: 'test' }
      : { capability: 'supported', action: { kind, count: 2 } };
    const { catalog } = scene([{ key: 'take', phase: 'resolution', isMandatory: true, evidenceId: 'example',
      subjectChoice: 'selected', choices, ...capability }]);
    const hand = [90001, 90001, 90002, 90002, 90003].map(konamiId => ({ kind: 'card' as const, konamiId }));
    const { state } = valueOf(startOpening(deck, specify(hand)));
    const begin = activation(state, 'take', state.cards[0]);
    const ready = pass(valueOf(applyNode(state, begin, catalog, 'commit')));
    const remainingCard = (konamiId: number) => ready.cards.find(card =>
      card.location.zone === 'deck' && card.identity.kind === 'known' && card.identity.konamiId === konamiId)!;
    const other = remainingCard(90001), selected = remainingCard(90002), second = remainingCard(90003);
    const finish = step(ready, 'node:take-results', { kind: 'resolve', chainId: begin.lifecycle.link.chainId, linkId: begin.lifecycle.link.id });
    const processing = mode === 'manual' ? { mode, committedAt: finish.id, playerChoice: '選んだカードを処理します。',
      evidenceNote: '選択した個体を記録しました。', evidenceIds: [], remainingUnknowns: [] } : { mode };
    const take = (...results: CardOutcome[]) => {
      const operation = kind === 'draw' ? { kind, player: 'self', results } as const
        : { kind, player: 'self', results, face: 'down' } as const;
      const outcome = { ...clause('take', 'resolution', operation), choices: [
        { kind: 'cards' as const, choiceKey: 'selected', cards: [selected.instanceId, second.instanceId] }] };
      return applyNode(ready, { ...finish, processing, clauses: [outcome] }, catalog, 'commit');
    };
    const specified = { kind: 'specified', instanceId: selected.instanceId } as const;
    const sampled = { kind: 'sampled', instanceId: second.instanceId } as const;
    const unknown = { kind: 'unknown', resultId: 'instance:unknown', candidates: [second.instanceId] } as const;
    const before = structuredClone(ready);
    for (const result of [take({ ...specified, instanceId: other.instanceId }, sampled),
      take(specified, { ...sampled, instanceId: other.instanceId }),
      take(specified, { ...unknown, candidates: [second.instanceId, other.instanceId] })]) {
      expect(result).toMatchObject({ ok: false, diagnostic: { code: 'clause-choice-invalid', clauseKey: 'take' } });
    }
    expect(ready).toStrictEqual(before);
    const after = valueOf(take(specified, sampled));
    const destination = kind === 'draw' ? 'hand' : 'banished';
    for (const { instanceId } of [selected, second]) {
      expect(after.cards.find(card => card.instanceId === instanceId)?.location.zone).toBe(destination);
    }
    expect(after.cards.find(card => card.instanceId === other.instanceId)?.location.zone).toBe('deck');
    const unidentified = valueOf(take(specified, unknown));
    expect(unidentified.cards.find(card => card.instanceId === unknown.resultId)?.location.zone).toBe(destination);
  });
});

it('resolves a material-granted link after detaching its grantor and rejects a second activation from that grant', () => {
  const { board, node, catalog, material, grantor } = prepareGrant();
  const pending = valueOf(applyNode(board, node, catalog, 'commit'));
  expect(pending.cards.find(card => card.instanceId === grantor.instanceId)?.location).toEqual(graveyard);
  expect(pending.chain?.links[0].link.grantSource).toEqual(material);
  expect(pending.declarations).toEqual([{ player: 'self', historyKey: 'names', konamiId: grant.konamiId, turn: 1 }]);
  expect(pending.usages[0]).toMatchObject({ consumed: 1, reservations: [] });
  expect(pending.restrictions[0].startsAt).toBe(node.id);
  const retry = activation(pending, 'second', node.lifecycle.link.source);
  for (const grantSource of [undefined, material, { instanceId: grantor.instanceId, location: graveyard }]) {
    const recorded = { ...node, id: retry.id, parentId: node.id,
      processing: { ...node.processing, committedAt: retry.id },
      lifecycle: { ...retry.lifecycle, link: { ...retry.lifecycle.link, effect: grant, grantSource } } };
    const rejected = applyNode(pending, recorded, catalog);
    expect(rejected).toMatchObject({ ok: false, diagnostic: { path: ['lifecycle', 'link', 'grantSource',
      ...(grantSource?.location.zone === 'graveyard' ? ['zone'] : [])] } });
  }
  const next = playGrantTip(pending, node, catalog, 'deck');
  expect(next.state.cards.find(card => card.instanceId === next.copy.instanceId)?.location.zone).toBe('monster');
  expect(next.copy.instanceId).not.toBe(grantor.instanceId);
  expect(next.state.chain).toBeNull();
  const ready = valueOf(applyNode(next.state, ruleStep(next.state, 'node:pass', { kind: 'pass', window: next.state.window! },
    { actor: 'opponent' }), catalog));
  const revive = ruleStep(ready, 'node:revive', { kind: 'procedure', opens: { kind: 'afterProcedure', id: 'window:revive' } },
    { clauses: [clause('revive', 'procedure', summon({ ...grantor, location: graveyard }, monster(grantor, 2, 1), 'special'))] });
  const revived = valueOf(applyNode(ready, revive, catalog));
  expect(revived.cards.find(card => card.instanceId === grantor.instanceId)?.location.zone).toBe('monster');
  const extra = ready.cards.find(card => card.location.zone === 'extra')!;
  const blocked = { ...revive,
    clauses: [clause('summon', 'procedure', summon(extra, monster(extra, 2), 'special'))] };
  expect(applyNode(ready, blocked, catalog)).toMatchObject({ ok: false, diagnostic: { code: 'restriction-violated' } });
});

it('archives two dependent tips and an earlier sibling, then rechecks only the committed manual clauses', () => {
  const { board, setup, branch, catalog, node, entries } = prepareGrant();
  const root = readSaved(writeArchive(branch, entries));
  const early = valueOf(forkBranch(root, branch, { id: 'branch:early', revision: '1' },
    { kind: 'window', nodeId: setup.id, windowId: 'window:setup' }, catalog));
  const pass = ruleStep(early.state, 'node:early-pass', { kind: 'pass', window: early.state.window! }, { actor: 'opponent' });
  const sibling: ReplayedBranch = { state: valueOf(applyNode(early.state, pass, catalog)), path: [...early.path, pass],
    branch: { ...early.branch, tip: pass.id } };
  const committed = applyNode(board, node, catalog, 'commit');
  if (!committed.ok) throw new Error(committed.diagnostic.reason);
  const manual = committed.executable;
  const first = playGrantTip(committed.value, node, catalog, 'deck');
  const baseline = { ...branch, tip: first.tip };
  const shared = [...entries.nodes, saveNode(manual)];
  const intermediate = readSaved(writeArchive(baseline, { ...entries, nodes: [...shared, ...first.nodes] }));
  const fork = valueOf(forkBranch(intermediate, baseline, { id: 'branch:later', revision: '1' },
    { kind: 'window', nodeId: manual.id, windowId: node.lifecycle.opens.id }, catalog));
  const second = playGrantTip(fork.state, node, catalog, 'hand');
  const later = { ...fork.branch, tip: second.tip };
  const nodes = [...shared, ...first.nodes, ...second.nodes, saveNode(pass)];
  const routes = [sibling, { branch: baseline, state: first.state, path: [...shared, ...first.nodes].map(n => n.executable) },
    { branch: later, state: second.state, path: [...fork.path, ...second.nodes.map(n => n.executable)] }];
  for (const route of routes) {
    const landing = projectLanding(route, baseline, catalog);
    nodes.find(n => n.executable.id === route.branch.tip)!.historical.landing = { ...landing, manualNodeIds: [] };
  }
  const opened = readSaved(writeArchive(baseline, { ...entries, nodes }, [sibling.branch, later]));
  for (const route of routes) {
    const ids = route === sibling ? [] : [manual.id];
    const replayed = valueOf(replayBranch(opened, route.branch, catalog));
    expect(replayed.judgments?.some(judgment => judgment.finding.code === 'definition-missing')).toBe(false);
    const landing = projectLanding(replayed, baseline, catalog);
    const tip = opened.nodes.find(n => n.historical.ok && n.historical.value.nodeId === route.branch.tip)!;
    expect(landing.manualNodeIds).toEqual(ids);
    expect(landing.unresolved).toEqual(route === sibling ? [] : node.processing.remainingUnknowns);
    expect(valueOf(tip.historical)).toMatchObject({ labels: ids.length ? ['手動処理を含む'] : [], landing });
    expect(replayed.state.manualNodeIds).toEqual(ids);
    expect(replayed.state.declarations).toHaveLength(ids.length);
    expect(replayed.state.restrictions).toHaveLength(ids.length);
  }
  const record = opened.nodes.find(n => n.historical.ok && n.historical.value.nodeId === manual.id)!;
  const recorded: ExecutableNode = valueOf(record.executable);
  const snapshot = structuredClone(opened);
  expect(recorded.processing).toMatchObject(node.processing);
  expect(valueOf(record.historical).labels).toEqual(['手動処理']);
  expect(getProcessingLabels(recorded.processing, [manual.id])).toEqual(['手動処理', '手動処理を含む']);
  for (const [version, capability] of [['original', 'unsupported'], ['supported', 'supported'],
    ['ambiguous', 'ambiguous'], ['missing', 'missing']] as const) {
    const checked = recheckManualNode(recorded, grantCatalog(version));
    expect(checked).toMatchObject({ nodeId: manual.id, status: version === 'supported' ? 'now-verifiable' : 'not-verifiable',
      clauses: [{ effect: grant, clauseKey: 'detach', phase: 'activation', capability }] });
  }
  expect(recheckManualNode(pass, catalog).status).toBe('automatic');
  expect(opened).toStrictEqual(snapshot);
});
