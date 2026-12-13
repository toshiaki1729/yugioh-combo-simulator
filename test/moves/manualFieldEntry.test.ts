import { expect, it } from 'vitest';
import { applyNode, type InstanceId } from '../../src/core';
import type { DraftRequest, RouteSession } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { respond } from '../core/helpers/handTrapScene';
import { beast, fineMelt, graflare, litera, medius } from '../fixtures/routes/artmageScenario';
import { describe, impermanence, openTrial, resolution } from '../fixtures/trials/trialBook';
import { expectDirectRefusal, expectDraftRefusal, fieldMonster, prepareCard } from '../rulesLedger/activationAuditScene';
import { replayAction } from '../rulesLedger/basicAuditScene';
import { confirm, inspectAction } from './chainScene';
import { select } from './draftScene';
import { instance } from './routeChoices';

function summonManually(summoned: number, shouldSend = false) {
  const initial = openTrial([fineMelt, graflare, beast, litera], [medius]);
  const protectedId = instance(initial.session, graflare);
  const session = prepareCard(initial.session, protectedId, fieldMonster(0));
  const active = describe({ ...initial, session }, { kind: 'manualActivation',
    source: instance(session, fineMelt), description: { domain: 'monster' } }, 'Special Summon').session;
  const selected = instance(session, summoned);
  const done = recordSummon(active, resolution, selected, shouldSend);
  return { session, selected, active, done, protectedId };
}

function recordSummon(active: RouteSession, request: DraftRequest, selected: InstanceId, shouldSend = false) {
  const before = structuredClone(active.state);
  const operations = shouldSend ? ['summon', 'move', 'finish'] : ['summon', 'finish'];
  const action = inspectAction(active, request, question => {
    if (question.kind === 'manualClause') return select(operations.shift()!);
    if (question.kind === 'moveReason') return select('send');
    if (question.kind === 'destination') return select('graveyard');
    if (question.kind === 'summonMethod') return select('special');
    if (question.kind === 'operand') return select(selected);
    if (question.kind === 'materials') return select();
    if (question.kind === 'slot') return select('monster/self/1');
    if (question.kind === 'face') return select('up');
    if (question.kind === 'position') return select('attack');
    if (question.kind === 'manualNotes') {
      return { kind: 'notes', notes: { playerChoice: 'Special Summon', evidenceNote: 'Manual' } };
    }
  });
  const done = confirm(active, action.draft);
  expect(active.state).toEqual(before);
  return done;
}

it('installs one restriction when a described activation places a card with two phase-specific clauses', () => {
  const { session } = openTrial([fineMelt, graflare, beast, litera], [medius]);
  const done = recordSummon(session, { kind: 'manualActivation', source: instance(session, graflare),
    description: { domain: 'monster' } }, instance(session, fineMelt));
  expect(done.state.restrictions).toHaveLength(1);
  expect(done.nodes.at(-1)!.executable.fieldEntries).toHaveLength(1);
  expect(replayAction(session, done, 'replay')).toEqual(done.state);
});

it.each([
  [fineMelt, 'target-protection', 'opponent'],
  [beast, 'limit-extra-summons', 'self'],
] as const)('applies the field-entry restriction of %i to a player-described Special Summon', (summoned, clauseKey, player) => {
  const { session, selected, active, done, protectedId } = summonManually(summoned);
  const [pass, resolved] = done.nodes.slice(active.nodes.length);
  expect(resolved.historical.labels).toContain('手動処理');
  expect(resolved.historical.judgment.status).toBe('自動判定未対応');
  expect(resolved.executable).toMatchObject({ processing: { mode: 'manual' }, lifecycle: { kind: 'resolve' },
    clauses: [{ operations: [{ kind: 'summon', method: 'special', card: { instanceId: selected } }] }],
    fieldEntries: [{ source: { instanceId: selected }, clauseKey, capability: 'restriction' }] });
  for (const intent of ['commit', 'replay'] as const) {
    expect(replayAction(session, done, intent)).toEqual(done.state);
  }
  expect(done.state.restrictions).toMatchObject([{ player, startsAt: resolved.executable.id,
    source: { instanceId: selected, location: { zone: 'monster', slot: 1, face: 'up' } },
    definition: { starts: 'fieldEntry', duration: 'whileFaceUp' } }]);

  const passed = valueOf(applyNode(active.state, pass.executable, active.catalog, 'commit'));
  const { lifecycle } = resolved.executable;
  if (lifecycle.kind !== 'resolve') throw Error('Expected a resolution');
  // 確定前は解決ノードに手動の印がなくても、発動したリンクから判別できる。
  const raw = { ...resolved.executable, lifecycle: { ...lifecycle, description: undefined },
    fieldEntries: undefined, fieldEntryDefinitions: undefined, fieldEntryOccurrences: undefined };
  expect(valueOf(applyNode(passed, raw, active.catalog, 'commit')).restrictions)
    .toEqual(done.state.restrictions);
  const restriction = { ...done.state.restrictions[0], player: player === 'self' ? 'opponent' : 'self' } as const;
  const [clause] = resolved.executable.clauses;
  const operations = [...clause.operations, { kind: 'applyRestriction', restriction }] as const;
  expectDraftRefusal(active, { request: resolution,
    answers: [{ kind: 'manual', status: 'applied', operations }] }, 'draft-answer-invalid');
  expectDirectRefusal({ ...active, state: passed },
    { ...resolved.executable, clauses: [{ ...clause, operations }] }, 'description-restriction');

  const effect = done.catalog.cards.find(card => card.konamiId === impermanence)!.effects[0];
  const target = done.state.cards.find(card => card.instanceId === protectedId)!;
  const snapshot = structuredClone(done.state);
  const reply = respond(done.state, effect, done.catalog, target);
  if (summoned === fineMelt) {
    expect(reply).toMatchObject({ ok: false, diagnostic: { code: 'restriction-violated' } });
  } else expect(reply).toMatchObject({ ok: true, judgment: { status: '合法' } });
  expect(done.state).toEqual(snapshot);
});

it('ends target protection when Fine Melt leaves in the same player-described resolution', () => {
  const { session, selected, done, protectedId } = summonManually(fineMelt, true);
  const resolved = done.nodes.at(-2)!.executable;
  expect(resolved.fieldEntries).toMatchObject([{ source: { instanceId: selected },
    clauseKey: 'target-protection', capability: 'restriction' }]);
  expect(resolved.clauses[0].operations.map(operation => operation.kind)).toEqual(['summon', 'move']);
  expect(done.state.cards.find(card => card.instanceId === selected)?.location.zone).toBe('graveyard');
  expect(replayAction(session, done, 'commit')).toEqual(done.state);
  expect(replayAction(session, done, 'replay')).toEqual(done.state);
  const effect = done.catalog.cards.find(card => card.konamiId === impermanence)!.effects[0];
  const target = done.state.cards.find(card => card.instanceId === protectedId)!;
  expect(respond(done.state, effect, done.catalog, target)).toMatchObject({
    ok: true, judgment: { status: '合法' },
  });
});
