import { expect, it } from 'vitest';
import { commitBareProcedure, type RouteSession } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { respond } from '../core/helpers/handTrapScene';
import { beast, fineMelt, graflare, litera, medius } from '../fixtures/routes/artmageScenario';
import { impermanence, openTrial } from '../fixtures/trials/trialBook';
import { fieldMonster, normal, prepareCard } from '../rulesLedger/activationAuditScene';
import { replayAction } from '../rulesLedger/basicAuditScene';
import { confirm, inspectAction } from './chainScene';
import { select } from './draftScene';
import { instance } from './routeChoices';
import { monster } from './scene';

it('keeps the named core refusal when the bare procedure has no Normal Summon left', () => {
  const { session } = openTrial([medius, beast, graflare, litera], [fineMelt]);
  const first = valueOf(commitBareProcedure(session, { kind: 'normal', card: instance(session, medius),
    materials: [], destination: monster(0) }));
  const before = structuredClone(first.state);
  const result = commitBareProcedure(first, { kind: 'normal', card: instance(first, beast),
    materials: [], destination: monster(1) });
  const name = first.catalog.cards.find(card => card.konamiId === beast)!.name;
  expect(result).toMatchObject({ ok: false, diagnostic: {
    code: 'normal-summon-exhausted', reason: expect.stringContaining(name),
    path: ['clauses', 0, 'operations', 0], nodeId: expect.any(String), clauseKey: 'normal-summon',
  }, judgment: { finding: { code: 'normal-summon-exhausted' } } });
  expect(first.state).toEqual(before);
});

it.each([
  { name: 'Fine Melt', cid: fineMelt, tributes: [graflare, litera], clause: 'protect-target-on-procedure' },
  { name: 'Beast', cid: beast, tributes: [], clause: 'limit-extra-on-procedure' },
])('installs the restriction of $name on both bare and interactive Normal Summons', ({ cid, tributes, clause }) => {
  const { session } = openTrial([fineMelt, graflare, beast, litera], [medius]);
  const first = prepareCard(session, instance(session, graflare), fieldMonster(0));
  const ready = prepareCard(first, instance(session, litera), fieldMonster(1));
  const card = instance(ready, cid);
  const materials = tributes.map(id => instance(ready, id));
  const before = structuredClone(ready.state);
  function checkSummon(route: RouteSession) {
    expect(ready.state).toEqual(before);
    expect(replayAction(ready, route, 'commit')).toEqual(route.state);
    expect(replayAction(ready, route, 'replay')).toEqual(route.state);
    const node = route.nodes.at(-1)!.executable;
    expect(node.fieldEntries).toMatchObject([{ clauseKey: clause, capability: 'restriction' }]);
    expect(route.state.restrictions).toMatchObject([{
      source: { instanceId: card, location: { ...monster(2), face: 'up' } }, startsAt: node.id,
      definition: { starts: 'fieldEntry', duration: 'whileFaceUp' },
    }]);
    for (const tribute of materials) {
      expect(route.state.cards.find(row => row.instanceId === tribute)?.location.zone).toBe('graveyard');
    }
    if (cid === beast) {
      expect(route.state.restrictions[0]).toMatchObject({ player: 'self', definition: { action: 'summon' } });
      return;
    }
    // リリースしたグラフレアを再び表側で置き、登場後の対象保護を検証する。
    const { state, catalog } = prepareCard(route, materials[0], fieldMonster(3));
    const trap = catalog.cards.find(row => row.konamiId === impermanence)!.effects[0];
    const target = state.cards.find(row => row.instanceId === materials[0])!;
    const snapshot = structuredClone(state);
    expect(respond(state, trap, catalog, target)).toMatchObject({
      ok: false, diagnostic: { code: 'restriction-violated' },
    });
    expect(state).toEqual(snapshot);
  }
  const { draft } = inspectAction(ready, normal, question => {
    if (question.kind === 'source') return select(card);
    if (question.kind === 'materials') return select(...materials);
    if (question.kind === 'slot') return select('monster/self/2');
    if (question.kind === 'position') return select('attack');
  });
  checkSummon(confirm(ready, draft));
  const answer = { kind: 'normal', card, materials, destination: monster(2) } as const;
  const set = valueOf(commitBareProcedure(ready, { ...answer, kind: 'monsterSet' }));
  expect(set.state.restrictions).toEqual([]);
  expect(replayAction(ready, set, 'replay')).toEqual(set.state);
  checkSummon(valueOf(commitBareProcedure(ready, answer)));
});
