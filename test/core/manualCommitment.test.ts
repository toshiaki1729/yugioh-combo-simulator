import { expect, it } from 'vitest';
import {
  applyNode, decodeCatalog, forkBranch, projectLanding, recheckManualCommitment, recheckManualNode, rejudgeBranch, replayBranch,
  type ExecutableNode, type ManualClause, type NodeId,
} from '../../src/core';
import { readSaved, saveNode, valueOf, writeArchive } from './helpers/branchRoute';
import { clause } from './helpers/historyNodes';
import { grant, grantCatalog, prepareGrant, ruleStep } from './helpers/manualGrant';
import { monster, summon } from './helpers/reducerBoards';

it.each([false, true])('forks the optional clause at its choice when the original manual mode is %s', firstManual => {
  const { board, branch, entries, node } = prepareGrant();
  const reference = { ...grant, effectKey: 'optional', domain: 'procedure' as const };
  const choose = { ...reference, timing: { phases: ['main1'], opportunity: 'procedure' }, conditions: [], usage: [],
    evidenceIds: ['example'], clauses: [
      { key: 'choice', choices: [{ kind: 'option', key: 'mode', optionKeys: ['apply', 'skip'] }],
        evidenceId: 'example', phase: 'procedure', isMandatory: true, capability: 'supported', action: { kind: 'choose' } },
      { key: 'pay', choices: [], evidenceId: 'example', phase: 'procedure', isMandatory: false,
        capability: 'unsupported', sourceText: 'test', whenOption: { choiceKey: 'mode', optionKey: 'apply' } },
    ] };
  const initial = grantCatalog();
  const catalog = valueOf(decodeCatalog({ ...initial, cards: initial.cards.map(card =>
    card.konamiId === grant.konamiId ? { ...card, effects: [...card.effects, choose] } : card) }));
  const pass = ruleStep(board, 'node:pass-setup', { kind: 'pass', window: board.window! }, { actor: 'opponent' });
  const ready = valueOf(applyNode(board, pass, catalog));
  function select(manual: boolean, id: NodeId): ExecutableNode {
    const record = ruleStep(ready, id, { kind: 'procedure', opens: { kind: 'afterProcedure', id: `window:${id}` } });
    return { ...record, versions: { ...record.versions, definitions: [reference] },
      processing: manual ? { ...node.processing, committedAt: id } : { mode: 'automatic' },
      clauses: [{ ...clause('choice', 'procedure'), choices: [{ kind: 'option', choiceKey: 'mode', optionKey: manual ? 'apply' : 'skip' }] },
        manual ? clause('pay', 'procedure', { kind: 'payLifePoints', player: 'self', amount: 100 })
          : { ...clause('pay', 'procedure'), status: 'skipped', code: 'declined', reason: '選択しませんでした。' }] };
  }
  const first = select(firstManual, 'node:first-choice');
  const original = applyNode(ready, first, catalog, 'commit');
  if (!original.ok) throw new Error(original.diagnostic.reason);
  const baseline = { ...branch, tip: first.id };
  const nodes = [...entries.nodes, saveNode(pass), saveNode(original.executable)];
  const archived = readSaved(writeArchive(baseline, { ...entries, nodes }));
  const other = select(!firstManual, 'node:other-choice');
  const fork = valueOf(forkBranch(archived, baseline, { id: 'branch:other', revision: '1' },
    { kind: 'choice', nodeId: first.id, choiceKey: 'mode', alternative: other }, catalog));
  const reopened = readSaved(writeArchive(baseline, { ...entries, nodes: [...nodes, saveNode(fork.path.at(-1)!)] }, [fork.branch]));
  for (const [tip, manual] of [[baseline, firstManual], [fork.branch, !firstManual]] as const) {
    const result = valueOf(replayBranch(reopened, tip, catalog));
    expect(result.state.players.self.lifePoints).toBe(manual ? 7900 : 8000);
    expect(projectLanding(result, baseline, catalog).manualNodeIds).toEqual(manual ? [tip.tip] : []);
  }
});

it('validates each manual claim when only an auxiliary revision is missing', () => {
  const { board, node, catalog, branch, entries } = prepareGrant();
  const absent = { ...grant, domain: 'monster' as const, effectKey: 'auxiliary' };
  const known: ManualClause = { effect: grant, phase: 'activation', clauseKey: 'detach' };
  const missing: ManualClause = { effect: absent, phase: 'activation', clauseKey: 'other' };
  const record = { ...node, versions: { ...node.versions, definitions: [grant, absent] },
    clauses: [...node.clauses, { ...clause('other', 'activation'), effect: absent }] };
  function replay(manualClauses: ManualClause[]) {
    return applyNode(board, { ...record, processing: { ...node.processing, manualClauses } }, catalog, 'replay');
  }
  const accepted = replay([known, missing]);
  expect(accepted).toMatchObject({ ok: true, executable: { processing: { manualClauses: [known, missing] } },
    judgment: { finding: { code: 'definition-missing' } } });
  for (const claims of [[{ ...known, clauseKey: 'name' }], [missing], [known, { ...missing, clauseKey: 'absent' }],
    [known, known], [known, { ...missing, effect: { ...absent, revision: 'invented' } }]]) {
    expect(replay(claims)).toMatchObject({ ok: false, diagnostic: { code: 'manual-clause-mismatch' } });
  }
  const onlyPin = { ...record, clauses: node.clauses, processing: { ...node.processing, manualClauses: [] } };
  expect(applyNode(board, onlyPin, catalog)).toMatchObject({ ok: false, diagnostic: { code: 'manual-clause-mismatch' } });
  const forged = { ...onlyPin, processing: { ...node.processing, manualClauses: [{ ...known, clauseKey: 'name' }] } };
  const baseline = { ...branch, tip: forged.id };
  const reopened = readSaved(writeArchive(baseline, { ...entries, nodes: [...entries.nodes, saveNode(forged)] }));
  expect(replayBranch(reopened, baseline, catalog)).toMatchObject({ ok: false,
    diagnostic: { code: 'manual-clause-mismatch', nodeId: forged.id } });
});

it('replays a hand grant with its revision missing and still checks the recorded location', () => {
  const { board, node, catalog } = prepareGrant();
  const hand = board.cards.find(card => card.location.zone === 'hand' && card.identity.kind === 'known'
    && card.identity.konamiId === grant.konamiId)!;
  const grantSource = { instanceId: hand.instanceId, location: hand.location };
  const link = { ...node.lifecycle.link, grantSource };
  const fromHand = { ...node, lifecycle: { ...node.lifecycle, link } };
  const handCatalog = valueOf(decodeCatalog({ ...catalog, cards: catalog.cards.map(card => ({
    ...card, effects: card.effects.map(def => ({ ...def, grantSource: { zones: ['hand'], side: 'actor' } })),
  })) }));
  const committed = applyNode(board, fromHand, handCatalog, 'commit');
  if (!committed.ok) throw new Error(committed.diagnostic.reason);
  const missing = grantCatalog('missing');
  const replay = applyNode(board, committed.executable, missing, 'replay');
  expect(replay).toMatchObject({ ok: true, judgment: { finding: { code: 'definition-missing' } } });
  expect(valueOf(replay)).toEqual(committed.value);
  const moved = { ...link, grantSource: { ...grantSource, location: { zone: 'graveyard', player: 'self' } as const } };
  expect(applyNode(board, { ...fromHand, lifecycle: { ...fromHand.lifecycle, link: moved } }, missing, 'replay').ok).toBe(false);
});

it('rechecks the activation and resolution contributing to one landing commitment on its path', () => {
  const { board, node, catalog: original, entries, branch } = prepareGrant();
  const catalog = valueOf(decodeCatalog({ ...original, cards: original.cards.map(card => ({
    ...card, effects: card.effects.map(def => ({ ...def, clauses: def.clauses.map(entry => entry.key === 'recruit'
      ? { key: entry.key, phase: entry.phase, choices: entry.choices, isMandatory: true,
        evidenceId: entry.evidenceId, capability: 'unsupported', sourceText: 'test' } : entry) })),
  })) }));
  const activation = applyNode(board, node, catalog, 'commit');
  if (!activation.ok) throw new Error(activation.diagnostic.reason);
  const pass = ruleStep(activation.value, 'node:pass-manual', { kind: 'pass', window: node.lifecycle.opens });
  const waiting = valueOf(applyNode(activation.value, pass, catalog));
  const copy = board.cards.find(card => card.location.zone === 'hand' && card.identity.kind === 'known'
    && card.identity.konamiId === grant.konamiId)!;
  const { link } = node.lifecycle;
  const settle = ruleStep(waiting, 'node:resolution', { kind: 'resolve', chainId: link.chainId, linkId: link.id },
    { clauses: [clause('recruit', 'resolution', summon(copy, monster(copy, 1), 'special'))] });
  const resolution = applyNode(waiting, { ...settle, processing: node.processing }, catalog, 'commit');
  if (!resolution.ok) throw new Error(resolution.diagnostic.reason);
  const baseline = { ...branch, tip: settle.id };
  const nodes = [...entries.nodes, ...[activation.executable, pass, resolution.executable].map(saveNode)];
  const reopened = readSaved(writeArchive(baseline, { ...entries, nodes }));
  const route = valueOf(replayBranch(reopened, baseline, catalog));
  const [commitment] = projectLanding(route, baseline, catalog).manualNodeIds;
  expect(route.state.manualNodeIds).toEqual([node.id]);
  const newer = grantCatalog('supported');
  const recruit = catalog.cards.find(card => card.konamiId === grant.konamiId)!.effects[0].clauses.find(entry => entry.key === 'recruit')!;
  const partial = { ...newer, cards: newer.cards.map(card => ({ ...card,
    effects: card.effects.map(def => ({ ...def, clauses: def.clauses.map(entry => entry.key === 'recruit' ? recruit : entry) })) })) };
  expect(recheckManualNode(activation.executable, partial).status).toBe('now-verifiable');
  const rejudged = valueOf(rejudgeBranch(reopened, baseline, partial));
  expect(rejudged.blockedAt).toBeUndefined();
  expect(rejudged.manual).toMatchObject([{ nodeId: node.id, status: 'now-verifiable' },
    { nodeId: settle.id, status: 'not-verifiable' }]);
  expect(recheckManualCommitment(route.path, commitment, partial)).toMatchObject({
    committedAt: node.id, status: 'not-verifiable', nodes: [
      { nodeId: node.id, clauses: [{ clauseKey: 'detach', phase: 'activation', capability: 'supported' }] },
      { nodeId: settle.id, clauses: [{ clauseKey: 'recruit', phase: 'resolution', capability: 'unsupported' }] },
    ] });
  expect(recheckManualCommitment(route.path, commitment, newer).status).toBe('now-verifiable');
  const prefix = route.path.slice(0, -1);
  expect(recheckManualCommitment(prefix, commitment, partial).status).toBe('now-verifiable');
  expect(recheckManualCommitment(prefix, 'node:other', newer).status).toBe('unrecorded');
});
