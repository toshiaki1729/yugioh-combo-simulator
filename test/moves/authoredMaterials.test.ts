import { expect, it } from 'vitest';
import { applyNode } from '../../src/core';
import { listAttachedMaterials } from '../../src/moves/summonMaterials';
import { clause, definition, selectorChoice, withEffects } from './draftScene';
import { findCards, scene } from './scene';
import { play } from './routeChoices';

function procedure(method: 'link' | 'xyz', konamiId: number) {
  const choice = selectorChoice('selected', { side: 'actor', zones: ['monster'] });
  return definition([clause('summon', { kind: 'summon', method, selector: { side: 'actor', zones: ['extra'] },
    materials: { choiceKey: choice.key, to: method === 'xyz' ? 'material' : 'graveyard' } },
  { phase: 'procedure', choices: [choice] })], { konamiId, domain: 'procedure',
    timing: { opportunity: 'procedure', phases: ['main1'] } });
}

it('transfers inherited Xyz materials without counting them as selected materials', () => {
  const start = withEffects(scene(), procedure('xyz', 90103));
  const source = start.opening.hand[0].card.instanceId;
  const [lower, upper] = findCards(start, 90103, 'extra');
  const normal = play(start, { kind: 'procedure', procedure: 'normal' }, { source, slot: 0 });
  const xyz = { kind: 'procedure', procedure: 'xyz' } as const;
  const first = play(normal, xyz, { source: lower.instanceId, slot: 0, cards: { summon: source } });
  const second = play(first, xyz, { source: upper.instanceId, slot: 0, cards: { summon: lower.instanceId } });
  const node = second.nodes.at(-1)!.executable;
  const materials = second.state.cards.filter(card => card.location.zone === 'material');
  expect(materials.map(card => card.instanceId).sort()).toEqual([source, lower.instanceId].sort());
  for (const card of materials) expect(card.location).toMatchObject({ host: { instanceId: upper.instanceId } });
  expect(node.clauses[0].choices).toEqual([{ kind: 'cards', choiceKey: 'selected', cards: [lower.instanceId], fromDeck: [null] }]);
  const before = first.state;
  const passed = applyNode(before, second.nodes.at(-2)!.executable, second.catalog, 'replay');
  if (!passed.ok) throw Error(passed.diagnostic.code);
  expect(applyNode(passed.value, { ...node, versions: { ...node.versions, evaluator: '3' } }, second.catalog,
    'replay')).toMatchObject({ ok: false, diagnostic: { code: 'clause-quantity-invalid' } });
});

it('sends a field Pendulum material face-up to the Extra Deck for an authored Link procedure', () => {
  const start = withEffects(scene([90008, 90001, 90002, 90003, 90004]), procedure('link', 90101));
  const source = start.opening.hand[0].card.instanceId;
  const normal = play(start, { kind: 'procedure', procedure: 'normal' }, { source, slot: 0 });
  const done = play(normal, { kind: 'procedure', procedure: 'link' }, {
    source: findCards(start, 90101, 'extra')[1].instanceId, slot: 0, cards: { summon: source } });
  expect(done.state.cards.find(card => card.instanceId === source)?.location)
    .toEqual({ zone: 'extra', face: 'up', player: 'self' });
  expect(done.nodes.at(-1)!.executable.clauses[0].operations[0]).toMatchObject({
    kind: 'summon', materials: [{ card: { instanceId: source }, to: { zone: 'extra', face: 'up' } }] });
  const passed = applyNode(normal.state, done.nodes.at(-2)!.executable, done.catalog, 'replay');
  if (!passed.ok) throw Error(passed.diagnostic.code);
  const node = done.nodes.at(-1)!.executable;
  expect(applyNode(passed.value, { ...node, versions: { ...node.versions, evaluator: '3' } }, done.catalog,
    'replay')).toMatchObject({ ok: false, diagnostic: { code: 'clause-operation-invalid' } });
});

it('releases the attachments of a Pendulum Xyz material before an authored Link Summon', () => {
  const base = withEffects(scene(), procedure('xyz', 90103), procedure('link', 90101));
  const start = { ...base, catalog: { ...base.catalog, cards: base.catalog.cards.map(card =>
    card.konamiId === 90103 ? { ...card, attributes: { ...card.attributes, monsterTypes: ['xyz', 'pendulum'] } } : card) } };
  const attached = start.opening.hand[0].card.instanceId;
  const host = findCards(start, 90103, 'extra')[1].instanceId;
  const link = findCards(start, 90101, 'extra')[1].instanceId;
  const normal = play(start, { kind: 'procedure', procedure: 'normal' }, { source: attached, slot: 0 });
  const xyz = play(normal, { kind: 'procedure', procedure: 'xyz' }, { source: host, slot: 0, cards: { summon: attached } });
  expect(listAttachedMaterials(xyz.state, [host, attached])).toEqual([]);
  const done = play(xyz, { kind: 'procedure', procedure: 'link' }, { source: link, slot: 0, cards: { summon: host } });
  const node = done.nodes.at(-1)!.executable;
  const [clause] = node.clauses;
  expect(clause.choices).toEqual([{ kind: 'cards', choiceKey: 'selected', cards: [host], fromDeck: [null] }]);
  expect(clause.operations).toMatchObject([
    { kind: 'move', cause: 'rule', reason: 'send', card: { instanceId: attached, location: { host: { instanceId: host } } },
      to: { zone: 'graveyard', player: 'self' } },
    { kind: 'summon', card: { instanceId: link }, materials: [{ card: { instanceId: host }, to: { zone: 'extra', face: 'up' } }] },
  ]);
  expect(done.state.cards.find(card => card.instanceId === attached)?.location).toEqual({ zone: 'graveyard', player: 'self' });
  expect(done.state.cards.find(card => card.instanceId === host)?.location).toEqual({ zone: 'extra', face: 'up', player: 'self' });
  const pass = applyNode(xyz.state, done.nodes.at(-2)!.executable, done.catalog, 'replay');
  if (!pass.ok) throw Error(pass.diagnostic.code);
  expect(applyNode(pass.value, node, done.catalog, 'replay')).toMatchObject({ ok: true, value: done.state });
  expect(applyNode(pass.value, { ...node, versions: { ...node.versions, evaluator: '3' } }, done.catalog, 'replay').ok).toBe(false);
  const [cleanup, summon] = clause.operations;
  if (cleanup.kind !== 'move' || cleanup.card.location.zone !== 'material') throw Error('Missing cleanup');
  const wrongHost = { ...cleanup.card.location.host, instanceId: link };
  const unrelated = { ...cleanup, card: { ...cleanup.card, location: { ...cleanup.card.location, host: wrongHost } } };
  for (const operations of [[summon], [summon, cleanup], [unrelated, summon]]) {
    expect(applyNode(pass.value, { ...node, clauses: [{ ...clause, operations }] }, done.catalog, 'commit').ok).toBe(false);
  }
});
