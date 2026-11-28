import { expect, it } from 'vitest';
import { applyNode } from '../../src/core';
import { backMoveDraft, commitMoveDraft, readMoveDraft, startRouteSession } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { catalog as artmage } from '../core/helpers/artmageScene';
import { beast, diactorus, medius } from '../fixtures/routes/artmageScenario';
import { buildMediusBaselineRoute } from '../fixtures/routes/mediusBaseline';
import { catalog as zoodiac, effects, wildbow } from '../fixtures/routes/zoodiacScenario';
import { buildZoodiacSuenRoute } from '../fixtures/routes/zoodiacSuen';
import { confirm, inspectAction, orderTriggers } from './chainScene';
import { select } from './draftScene';
import { findCards } from './scene';

const explanation = { kind: 'notes', notes: { playerChoice: '確認しました。', evidenceNote: '本文を確認しました。' } } as const;

it('records the single Zoodiac Normal Summon trigger and activates it directly from the ordered window', () => {
  const archive = buildZoodiacSuenRoute();
  const start = valueOf(startRouteSession(archive.decks[0], archive.openings[0], zoodiac, () => undefined));
  const source = start.opening.hand[0].card.instanceId;
  const draft = inspectAction(start, { kind: 'procedure', procedure: 'normal' }, q =>
    select(q.kind === 'source' ? source : 'monster/self/0'));
  const field = orderTriggers(start, draft, source);
  const active = confirm(field, { request: { kind: 'activation' }, answers: [] });
  expect(field.state.pendingTriggers).toMatchObject([{ source: { instanceId: source, location: { slot: 0 } },
    effect: effects.send }]);
  expect(active.nodes.map(row => row.executable.lifecycle.kind)).toEqual(['procedure','activate']);
  expect(active.state.chain?.links[0]).toMatchObject({ respondsTo: field.state.window,
    link: { source: field.state.pendingTriggers[0].source, effect: effects.send } });
});

it('recruits the Artmage beast and offers the summoned Fusion monster’s material check before placement', () => {
  const archive = buildMediusBaselineRoute();
  const start = valueOf(startRouteSession(archive.decks[0], archive.openings[0], artmage, () => undefined));
  const source = start.opening.hand[0].card.instanceId;
  const field = confirm(start, inspectAction(start, { kind: 'procedure', procedure: 'normal' },
    q => select(q.kind === 'source' ? source : 'monster/self/0')).draft);
  const active = confirm(field, inspectAction(field, { kind: 'activation', source }).draft);
  const target = findCards(active, beast, 'deck')[0];
  const recruit = inspectAction(active, { kind: 'resolution' }, q => {
    if (q.kind === 'cards') return select(target.instanceId);
    if (q.kind === 'option') return select('summon');
    if (q.kind === 'slot') return select('monster/self/1');
    if (q.kind === 'face') return select('up');
    if (q.kind === 'position') return select('attack');
  });
  const closed = confirm(active, recruit.draft);
  const node = closed.nodes.at(-2)!.executable;
  const expected = archive.nodes.find(row => row.executable.clauses.some(c => c.clauseKey === 'limit-extra-summons'))!;
  expect(node.clauses.map(c => c.clauseKey)).toEqual(expected.executable.clauses.map(c => c.clauseKey));
  expect(node.clauses[4]).toMatchObject({ effect: expected.executable.clauses[4].effect, operations: [{
    kind: 'applyRestriction', restriction: { startsAt: node.id, source: {
      instanceId: target.instanceId, location: findCards(closed, beast, 'monster')[0].location } } }] });
  const next = inspectAction(closed, { kind: 'activation', source: target.instanceId }, q => {
    if (q.kind === 'effect') return select(q.candidates.find(row => row.effect?.effectKey === 'fusion-summon')!.id);
    if (q.kind === 'windowTiming') return select('pass');
  });
  const fusion = confirm(closed, next.draft);
  const targetCopy = findCards(fusion,diactorus,'extra')[0].instanceId;
  const attempt = inspectAction(fusion, { kind: 'resolution' }, q => {
    if (q.kind === 'manualNotes') return explanation;
    if (q.kind === 'option') return select('artmage-pair');
    if (q.kind === 'manualClause') {
      expect(q.code).toBe('manual-required');
      return { kind: 'manual', operations: [], status: 'applied' };
    }
    if (q.kind === 'cards') return select(target.instanceId, findCards(fusion,medius,'monster')[0].instanceId);
    if (q.kind === 'operand') return select(targetCopy);
    if (q.kind === 'auxiliaryEffect') {
      expect(q.candidates).toMatchObject([{ effect: { konamiId: diactorus, effectKey: 'fusion-materials' },
        description: [{ action: 'manual', sourceText: '「無垢なる者 メディウス」＋「アルトメギア」モンスター' }] }]);
      return select(q.candidates[0].id);
    }
    if (q.kind === 'slot') return select('monster/self/0');
    if (q.kind === 'position') return select('attack');
  });
  const manual = attempt.questions.filter(q => q.kind === 'manualClause');
  expect(manual.map(q => [q.effect?.konamiId,q.clauseKey])).toEqual([
    [beast,'verify-materials'],[diactorus,'verify-fusion-materials']]);
  expect(attempt.questions.filter(q => q.kind === 'manualNotes')).toHaveLength(1);
  expect(attempt.read.kind).toBe('complete');
  expect(confirm(fusion, attempt.draft).state.chain).toBeNull();
  expect(attempt.read.preview.operations).toMatchObject([{ kind: 'summon', method: 'fusion', card: { instanceId: targetCopy } }]);
  expect(fusion.state.window?.kind).toBe('link');
});

it('requires notes before completing the granted activation and commits the previewed cost', () => {
  const archive = buildZoodiacSuenRoute();
  let route = valueOf(startRouteSession(archive.decks[0], archive.openings[0], zoodiac, () => undefined));
  for (const { executable } of archive.nodes) {
    if (executable.lifecycle.kind === 'activate' && executable.lifecycle.link.effect.effectKey === effects.grant.effectKey) break;
    route = { ...route, state: valueOf(applyNode(route.state, executable, zoodiac, 'replay')) };
  }
  const host = findCards(route, wildbow, 'monster')[0];
  const material = route.opening.hand[0].card.instanceId;
  const attempt = inspectAction(route, { kind: 'activation', source: host.instanceId }, q => {
    if (q.kind === 'manualNotes') return explanation;
    if (q.kind === 'manualClause') {
      expect(q).toMatchObject({ code: 'manual-required', clauseKey: 'verify-material-grant', effect: effects.grant });
      return { kind: 'manual', operations: [], status: 'applied' };
    }
    if (q.kind === 'cards') return select(material);
  });
  expect(attempt.read).toMatchObject({ kind: 'complete', result: { link: {
    source: { instanceId: host.instanceId }, grantSource: { instanceId: material } } } });
  const incomplete = backMoveDraft(attempt.draft);
  for (const check of [readMoveDraft, commitMoveDraft]) {
    expect(check(route, incomplete)).toMatchObject({ kind: 'question', question: { kind: 'manualNotes' } });
  }
  const active = confirm(route, attempt.draft);
  expect(active.state.cards.find(row => row.instanceId === material)?.location.zone).toBe('graveyard');
  expect(route.state.chain).toBeNull();
  expect(route.state.cards.find(row => row.instanceId === material)?.location.zone).toBe('material');
});
