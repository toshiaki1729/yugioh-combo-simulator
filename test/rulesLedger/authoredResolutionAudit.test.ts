import { expect, it } from 'vitest';
import { applyNode, decodeCatalog, type ChainLink, type ClauseOutcome, type InstanceId } from '../../src/core';
import { commitMoveDraft, undoPlayerAction, type RouteSession } from '../../src/moves';
import constellar from '../../data/catalog/constellar.json';
import { catalog } from '../core/helpers/artmageScene';
import { valueOf } from '../core/helpers/branchRoute';
import { buildMediusBaselineRoute } from '../fixtures/routes/mediusBaseline';
import { buildZoodiacSuenRoute } from '../fixtures/routes/zoodiacSuen';
import { catalog as zoodiacCatalog } from '../fixtures/routes/zoodiacScenario';
import { reproduceMedius } from '../moves/reproduceMedius';
import { reproduceZoodiac } from '../moves/reproduceZoodiac';
import { instance, openFixture, play } from '../moves/routeChoices';
import { inspectAction } from '../moves/chainScene';
import { reference, select } from '../moves/draftScene';
import { fieldMonster, prepareCard } from './activationAuditScene';
import { replayAction, scene } from './basicAuditScene';

type ClauseEvidence = {
  key: string;
  operations: readonly unknown[];
  choices?: unknown[];
};

function verifyMandatoryOperations(start: RouteSession, result: RouteSession,
  findNode: (node: RouteSession['nodes'][number]['executable']) => boolean,
  evidence: readonly ClauseEvidence[]) {
  let state = start.state;
  const tail = result.nodes.slice(start.nodes.length);
  for (const { executable } of tail) {
    const direct = applyNode(state, executable, result.catalog, 'commit');
    if (findNode(executable)) {
      expect(direct.ok).toBe(true);
      if (!direct.ok) throw Error(direct.diagnostic.code);
      for (const { key, operations, choices } of evidence) {
        const expected = { clauseKey: key, status: 'applied', operations,
          ...(choices && { choices }) };
        expect(executable.clauses.find(clause => clause.clauseKey === key)).toMatchObject(expected);
        expect(direct.executable.clauses.find(clause => clause.clauseKey === key))
          .toMatchObject(expected);
        const before = structuredClone(state);
        const missing = { ...executable, clauses: executable.clauses.map(clause =>
          clause.clauseKey === key ? { ...clause, status: 'skipped' as const, operations: [],
            code: 'condition-skipped', reason: '適用しません。' } : clause) };
        expect(applyNode(state, missing, result.catalog, 'commit')).toMatchObject({
          ok: false, diagnostic: { code: 'clause-outcome-invalid', clauseKey: key },
        });
        expect(state).toEqual(before);
      }
      return executable.clauses;
    }
    state = valueOf(direct);
  }
  throw Error('Expected composed move');
}

const shuffle = (key: string): ClauseEvidence => ({ key, operations: [{ kind: 'shuffle', player: 'self' }] });
const reveal = (key: string, id: InstanceId): ClauseEvidence => ({
  key, operations: [{ kind: 'reveal', card: { instanceId: id }, toPlayer: 'opponent' }],
});
const cid = { medius: 21419, beast: 21423, academy: 21465, graflare: 21421, litera: 21422,
  fineMelt: 21420, burnish: 21469, maecenas: 21486, ratpier: 12749, ram: 12753, suen: 21780 };

function checkSkip(clauses: readonly ClauseOutcome[], keys: readonly string[]) {
  for (const key of keys) expect(clauses.find(clause => clause.clauseKey === key))
    .toMatchObject({ status: 'skipped', operations: [] });
}

it('[C86.21419.on-summon.r3.clause:select] [C86.21419.on-summon.r3.clause:add] [C86.21419.on-summon.r3.clause:reveal-added-monster] [C86.21419.on-summon.r3.clause:shuffle-after-add] adds and reveals the chosen Medius search card before shuffling', () => {
  const start = openFixture(buildMediusBaselineRoute(), catalog);
  const source = instance(start, cid.medius);
  const beast = instance(start, cid.beast);
  const summoned = play(start, { kind: 'procedure', procedure: 'normal' }, { source, slot: 0 });
  const active = play(summoned, { kind: 'activation', source }, { effect: 'on-summon', timing: 'respond' });
  for (const state of [active.state, replayAction(summoned, active)]) {
    expect(state.chain?.links.at(-1)?.activationChoices ?? []).toEqual([]);
  }
  const end = play(active, { kind: 'resolution' }, { options: { destination: 'hand' }, cards: { select: beast } });
  const clauses = verifyMandatoryOperations(active, end, node => node.lifecycle.kind === 'resolve', [
    { key: 'select', operations: [], choices: [
      expect.objectContaining({ kind: 'cards', choiceKey: 'monster', cards: [beast] }),
      { kind: 'option', choiceKey: 'destination', optionKey: 'hand' },
    ] },
    // 移動の直後には手札の同じ個体を相手に確認させる。
    { key: 'add', operations: [{ kind: 'move', reason: 'addToHand', card: { instanceId: beast },
      to: { zone: 'hand', player: 'self' } }] },
    reveal('reveal-added-monster', beast),
    shuffle('shuffle-after-add'),
  ]);
  checkSkip(clauses, ['summon', 'shuffle-after-summon']);
  expect(end.state.cards.find(card => card.instanceId === beast))
    .toMatchObject({ location: { zone: 'hand', player: 'self' }, knownTo: expect.arrayContaining(['opponent']) });
});

it('[C86.21419.on-summon.r3.clause:summon] [C86.21419.on-summon.r3.clause:shuffle-after-summon] [C86.21423.fusion-only-from-extra.r2.clause:limit-extra-summons] summons the selected Beast, installs its restriction and only shuffles the summon branch', () => {
  const fixture = buildMediusBaselineRoute();
  const start = openFixture(fixture, catalog);
  const beast = instance(start, cid.beast);
  const route = reproduceMedius(fixture);
  const clauses = verifyMandatoryOperations(start, route,
    node => node.lifecycle.kind === 'resolve', [
      { key: 'summon', operations: [{ kind: 'summon', card: { instanceId: beast },
        method: 'special', to: { zone: 'monster', player: 'self' } }] },
      { key: 'limit-extra-summons', operations: [{ kind: 'applyRestriction', restriction: {
        player: 'self', source: { instanceId: beast }, definition: {
          action: 'summon', duration: 'whileFaceUp', starts: 'fieldEntry',
          forbidden: { side: 'actor', zones: ['extra'] },
          exceptAny: [{ side: 'actor', zones: ['extra'], attributes: { monsterTypes: ['fusion'] } }],
        },
      } }] },
      shuffle('shuffle-after-summon'),
    ]);
  checkSkip(clauses, ['add', 'reveal-added-monster', 'shuffle-after-add']);
});

it('[C86.21423.fusion-only-from-extra.r2] [C86.21423.fusion-only-from-extra.r2.condition:1] [C86.21423.fusion-only-from-extra.r2.clause:limit-extra-on-procedure] installs the Beast restriction on Normal Summon but leaves a Normal Set without it', () => {
  const base = { ...scene([cid.beast, cid.medius, cid.academy, cid.ratpier, cid.ram]), catalog };
  const source = instance(base, cid.beast);
  for (const procedure of ['normal', 'monsterSet'] as const) {
    const result = play(base, { kind: 'procedure', procedure }, { source, slot: 0 });
    const node = result.nodes.find(row => row.executable.lifecycle.kind === 'procedure')!.executable;
    const applied = applyNode(base.state, node, catalog);
    if (procedure === 'normal') {
      const restriction = { player: 'self', source: { instanceId: source }, definition: {
        action: 'summon', duration: 'whileFaceUp', forbidden: { side: 'actor', zones: ['extra'] },
        exceptAny: [{ side: 'actor', zones: ['extra'], attributes: { monsterTypes: ['fusion'] } }],
      } };
      expect(result.state.restrictions).toMatchObject([restriction]);
      expect(applied).toMatchObject({ ok: true, value: { restrictions: [restriction] } });
      const omitted = { ...node,
        clauses: node.clauses.filter(clause => clause.clauseKey !== 'limit-extra-on-procedure') };
      expect(applyNode(base.state, omitted, catalog)).toMatchObject({ ok: false,
        diagnostic: { code: 'clause-missing', clauseKey: 'limit-extra-on-procedure' } });
    } else {
      expect(result.state.restrictions).toEqual([]);
      expect(applied).toMatchObject({ ok: true, value: { restrictions: [] } });
    }
  }
});

it('[C86.21423.fusion-only-from-extra.r2] [C86.21423.fusion-only-from-extra.r2.condition:1] blocks a legal Link Summon while the Beast is face-up and permits it after the Beast leaves or turns face-down', () => {
  const dragon = 4007;
  const spider = 13034;
  const base = scene([cid.beast, dragon, cid.medius, cid.litera, cid.fineMelt]);
  const [source, material] = base.state.cards;
  const extra = base.state.cards.find(row => row.location.zone === 'extra')!;
  const open = { ...base, catalog: { ...catalog, cards: [...catalog.cards, {
    konamiId: dragon, name: '青眼の白龍', revision: '1', aliases: [], evidenceIds: [], effects: [],
    attributes: { kinds: ['monster' as const], monsterTypes: ['normal' as const] },
  }, {
    konamiId: spider, name: 'リンク・スパイダー', revision: '1', aliases: [], evidenceIds: [], effects: [],
    attributes: { kinds: ['monster' as const], monsterTypes: ['link' as const, 'effect' as const] },
  }] }, state: { ...base.state, cards: base.state.cards.map(row => row === extra ?
    { ...row, identity: { kind: 'known' as const, konamiId: spider } } : row) } };
  const prepared = prepareCard(open, material.instanceId, fieldMonster(1));
  const locked = play(prepared, { kind: 'procedure', procedure: 'normal' }, { source: source.instanceId, slot: 0 });
  const field = locked.state.cards.find(card => card.instanceId === source.instanceId)!.location;
  if (field.zone !== 'monster') throw Error('Expected a Monster Zone');
  const down = prepareCard(locked, source.instanceId, { ...field, face: 'down', position: 'defense' });
  const gone = prepareCard(locked, source.instanceId, { zone: 'graveyard', player: 'self' });
  const linkDraft = (route: RouteSession) => inspectAction(route, { kind: 'procedure', procedure: 'link' },
    question => {
      if (question.kind === 'source') return select(extra.instanceId);
      if (question.kind === 'materials' || question.kind === 'cards') return select(material.instanceId);
      if (question.kind === 'slot') return select(question.candidates.find(c => c.slot?.zone === 'extraMonster')!.id);
    }).draft;
  const nodeTail = commitMoveDraft(down, linkDraft(down));
  if (nodeTail.kind !== 'complete') throw Error(nodeTail.kind === 'refusal'
    ? nodeTail.diagnostic.code : nodeTail.question.kind);
  for (const route of [down, gone]) {
    const result = commitMoveDraft(route, linkDraft(route));
    if (result.kind !== 'complete') throw Error('Expected an available Link Summon');
    for (const state of [result.session.state, replayAction(route, result.session)]) {
      expect(state.cards.find(row => row.instanceId === extra.instanceId))
        .toMatchObject({ location: { zone: 'extraMonster' } });
    }
  }
  const diagnostic = { code: 'restriction-violated' };
  const [pass, link] = nodeTail.session.nodes.slice(locked.nodes.length).map(row => row.executable);
  const passed = valueOf(applyNode(locked.state, pass, locked.catalog));
  expect(commitMoveDraft(locked, linkDraft(locked))).toMatchObject({ kind: 'refusal', diagnostic });
  expect(applyNode(passed, link, locked.catalog)).toMatchObject({ ok: false, diagnostic });
});

it('[C86.21423.search-spell-trap.r2.clause:reveal-added-card] [C86.21423.search-spell-trap.r2.clause:shuffle-after-search] reveals Academy and shuffles after the Beast search', () => {
  const fixture = buildMediusBaselineRoute();
  const start = openFixture(fixture, catalog);
  verifyMandatoryOperations(start, reproduceMedius(fixture), node =>
    node.lifecycle.kind === 'resolve' && node.clauses.some(clause => clause.clauseKey === 'check-graveyard-names'),
  [reveal('reveal-added-card', instance(start, cid.academy)), shuffle('shuffle-after-search')]);
});

it('[C86.21465.declare-and-search.r3.clause:check-academy-source] [C86.21465.declare-and-search.r3.clause:search] [C86.21465.declare-and-search.r3.clause:reveal-added-card] [C86.21465.declare-and-search.r3.clause:summon-limit] [C86.21465.declare-and-search.r3.clause:shuffle-after-search] checks the face-up Academy, reveals the search and installs the restriction', () => {
  const fixture = buildMediusBaselineRoute();
  const start = openFixture(fixture, catalog);
  const route = reproduceMedius(fixture);
  const successful = verifyMandatoryOperations(start, route, node =>
    node.lifecycle.kind === 'resolve' && node.clauses.some(clause => clause.clauseKey === 'check-academy-source'), [
    { key: 'check-academy-source', operations: [], choices: [
      { kind: 'cards', choiceKey: 'check-academy-source-card', cards: [instance(start, cid.academy)] },
    ] },
    { key: 'search', operations: [{ kind: 'move', reason: 'addToHand',
      card: { instanceId: instance(start, cid.graflare), location: { zone: 'deck' } },
      to: { zone: 'hand', player: 'self' } }] },
    reveal('reveal-added-card', instance(start, cid.graflare)),
    { key: 'summon-limit', operations: [expect.objectContaining({ kind: 'applyRestriction',
      restriction: expect.objectContaining({ player: 'self', definition: expect.objectContaining({
        action: 'summon', starts: 'application', duration: 'endOfTurn',
        exceptAny: expect.arrayContaining([
          expect.objectContaining({ zones: ['extra'] }),
          expect.objectContaining({ attributes: { archetypes: ['アルトメギア'], kinds: ['monster'] } }),
          expect.objectContaining({ konamiIds: [cid.medius] }),
        ]),
      }) }),
    })] },
    shuffle('shuffle-after-search'),
  ]);
  let active = route;
  const activationIndex = active.nodes.findIndex(({ executable: { lifecycle } }) =>
    lifecycle.kind === 'activate' && lifecycle.link.effect.effectKey === 'declare-and-search');
  expect(activationIndex).toBeGreaterThanOrEqual(0);
  while (active.nodes.length > activationIndex + 1) active = undoPlayerAction(active);
  const academy = instance(start, cid.academy);
  const declared = instance(start, cid.graflare);
  const graveyard = { zone: 'graveyard', player: 'self' } as const;
  for (const removed of [academy, declared]) {
    const ready = prepareCard(active, removed, graveyard);
    const { draft } = inspectAction(ready, { kind: 'resolution' }, question => {
      if (removed === academy && question.clauseKey === 'search') {
        throw Error('Search was offered with Academy off the field');
      }
      if (question.kind === 'clauseStatus') return select('fail');
      if (question.clauseKey === 'check-academy-source') return select(academy);
    });
    const result = commitMoveDraft(ready, draft);
    if (result.kind !== 'complete') throw Error(result.kind === 'refusal' ? result.diagnostic.code : result.question.kind);
    const resolved = result.session.nodes.slice(active.nodes.length)
      .find(({ executable }) => executable.lifecycle.kind === 'resolve')!.executable;
    checkSkip(resolved.clauses, ['reveal-added-card', 'shuffle-after-search']);
    if (removed === academy) {
      checkSkip(resolved.clauses, ['search', 'summon-limit']);
      const alternative = { ...resolved, clauses: resolved.clauses.map(clause =>
        clause.clauseKey === 'search' ? successful.find(item => item.clauseKey === 'search')! : clause) };
      const pass = result.session.nodes[active.nodes.length].executable;
      const passed = valueOf(applyNode(ready.state, pass, catalog));
      expect(applyNode(passed, alternative, catalog)).toMatchObject({ ok: false,
        diagnostic: { code: 'clause-outcome-invalid', clauseKey: 'search' } });
    }
    for (const state of [result.session.state, replayAction(ready, result.session)]) {
      expect(state.cards.find(card => card.instanceId === declared)?.location.zone)
        .toBe(removed === declared ? 'graveyard' : 'deck');
      const restriction = state.restrictions.find(row => row.definition.key === 'academy-summon-limit');
      if (removed === academy) expect(restriction).toBeUndefined();
      else expect(restriction).toMatchObject({ player: 'self', definition: { duration: 'endOfTurn' } });
    }
  }
});

it('[C86.21469.place-or-search.r3.clause:reveal-added-card] [C86.21469.place-or-search.r3.clause:shuffle-after-search] reveals the Varnish search with Academy present and omits the placement shuffle', () => {
  const fixture = buildMediusBaselineRoute();
  const start = openFixture(fixture, catalog);
  const clauses = verifyMandatoryOperations(start, reproduceMedius(fixture), node =>
    node.lifecycle.kind === 'resolve' && node.clauses.some(clause => clause.clauseKey === 'check-academy'),
  [reveal('reveal-added-card', instance(start, cid.maecenas)), shuffle('shuffle-after-search')]);
  checkSkip(clauses, ['place-from-deck', 'place-from-graveyard', 'shuffle-after-place-from-deck']);
});

it('[C86.21469.place-or-search.r3.clause:shuffle-after-place-from-deck] shuffles after Varnish places Academy from the Deck and skips the shuffle after placement from the graveyard', () => {
  for (const origin of ['deck', 'graveyard'] as const) {
    const fromDeck = origin === 'deck';
    const hand = [cid.burnish, cid.graflare, cid.litera, cid.beast,
      fromDeck ? cid.maecenas : cid.academy];
    const base = { ...scene(hand, [fromDeck ? cid.academy : cid.maecenas]), catalog };
    const academy = instance(base, cid.academy);
    const source = instance(base, cid.burnish);
    const ready = fromDeck ? base : prepareCard(base, academy, { zone: 'graveyard', player: 'self' });
    const active = play(ready, { kind: 'activation', source },
      { effect: 'place-or-search', slot: 0, cards: { 'check-face-up-activation': source } });
    const { draft } = inspectAction(active, { kind: 'resolution' }, question => {
      if (question.kind === 'option') return select('place-from-' + origin);
      if (question.kind === 'operand') return select(academy);
      if (question.kind === 'slot') return select(question.candidates[0].id);
      if (question.kind === 'face') return select('up');
      if (question.kind === 'manualClause') return select('finish');
      if (question.kind === 'manualNotes') return { kind: 'notes', notes: {
        playerChoice: '学都をフィールドゾーンに置きます。', evidenceNote: 'カードの本文を確認しました。',
      } };
    });
    const result = commitMoveDraft(active, draft);
    if (result.kind !== 'complete') throw Error(result.kind === 'refusal' ? result.diagnostic.code : result.question.kind);
    const key = 'shuffle-after-place-from-deck';
    if (fromDeck) verifyMandatoryOperations(active, result.session, node => node.lifecycle.kind === 'resolve',
      [shuffle(key)]);
    else {
      const node = result.session.nodes.slice(active.nodes.length)
        .find(row => row.executable.lifecycle.kind === 'resolve')!.executable;
      checkSkip(node.clauses, [key]);
    }
    for (const state of [result.session.state, replayAction(active, result.session)]) {
      expect(state.cards.find(row => row.instanceId === academy)?.location.zone).toBe('fieldSpell');
    }
  }
});

it('[C86.21421.summon-and-set.r4.clause:shuffle-after-set-field] [C86.22138.set-spell-trap.r3.clause:shuffle-after-set-field] [C86.22138.set-spell-trap.r3.clause:shuffle-after-set-spell-trap] shuffles only the Deck branch that actually Set the selected Graflare or Maiden card', () => {
  const cases = [
    [cid.graflare, 'summon-and-set', cid.academy, 'field'],
    [22138, 'set-spell-trap', cid.academy, 'field'],
    [22138, 'set-spell-trap', cid.maecenas, 'spell-trap'],
  ] as const;
  for (const [caster, key, candidate, option] of cases) {
    const isGraflare = caster === cid.graflare;
    const base = { ...scene([isGraflare ? caster : cid.medius, cid.litera,
      cid.beast, cid.burnish, cid.fineMelt], [candidate]), catalog };
    const old = base.state.cards.find(card => card.location.zone === 'extra')!;
    const source = isGraflare ? instance(base, caster) : old.instanceId;
    const start = isGraflare ? base : { ...base, state: { ...base.state, cards:
      base.state.cards.map(row => row === old
        ? { ...row, identity: { kind: 'known' as const, konamiId: caster } } : row) } };
    const ready = isGraflare ? prepareCard(start, instance(start, cid.litera), fieldMonster(0))
      : prepareCard(start, source, fieldMonster(0));
    const effect = catalog.cards.find(row => row.konamiId === caster)!.effects
      .find(row => row.effectKey === key)!;
    const link: ChainLink = { id: 'link:authored-set', chainId: 'chain:authored-set', number: 1,
      actor: 'self', committedAt: 'node:authored-set', effect: reference(effect),
      source: { instanceId: source, location: ready.state.cards.find(row => row.instanceId === source)!.location },
    };
    const pending: RouteSession = { ...ready, state: { ...ready.state,
      window: { kind: 'link', id: 'window:authored-set', chainId: link.chainId, linkId: link.id },
      chain: { id: link.chainId, links: [{ link, status: 'pending' }] },
    } };
    const selected = instance(start, candidate);
    const { draft } = inspectAction(pending, { kind: 'resolution' }, question => {
      if (question.kind === 'cards') return { kind: 'name', konamiId: candidate };
      if (question.kind === 'option') return select(option);
      if (question.kind === 'slot') return select(question.candidates[0].id);
      if (question.kind === 'position') return select('attack');
      if (question.kind === 'face') return select('down');
      if (question.kind === 'manualClause') return select('finish');
      if (question.kind === 'manualNotes') return { kind: 'notes', notes: {
        playerChoice: 'デッキから選んだカードをセットします。', evidenceNote: 'カードの本文を確認しました。',
      } };
    });
    const result = commitMoveDraft(pending, draft);
    if (result.kind !== 'complete') throw Error(result.kind === 'refusal' ? result.diagnostic.code : result.question.kind);
    const targetZone = option === 'field' ? 'fieldSpell' : 'spellTrap';
    const clauses = verifyMandatoryOperations(pending, result.session, node => node.lifecycle.kind === 'resolve',
      [shuffle('shuffle-after-set-' + option)]);
    checkSkip(clauses, ['shuffle-after-set-' + (option === 'field' ? 'spell-trap' : 'field')]);
    for (const state of [result.session.state, replayAction(pending, result.session)]) {
      expect(state.cards.find(row => row.instanceId === selected))
        .toMatchObject({ location: { zone: targetZone, face: 'down' } });
    }
  }
});

it('[C86.21421.summon-and-set.r4.clause:summon] [C86.21421.summon-and-set.r4.clause:reveal-before-set] [C86.21421.summon-and-set.r4.clause:shuffle-after-set-spell-trap] summons Graflare and confirms the deck card before setting and shuffling', () => {
  const fixture = buildMediusBaselineRoute();
  const start = openFixture(fixture, catalog);
  const clauses = verifyMandatoryOperations(start, reproduceMedius(fixture), node =>
    node.lifecycle.kind === 'resolve' && node.clauses.some(clause => clause.clauseKey === 'reveal-before-set'), [
    { key: 'summon', operations: [{ kind: 'summon', method: 'special',
      card: { instanceId: instance(start, cid.graflare), location: { zone: 'hand' } },
      to: { zone: 'monster', player: 'self' } }] },
    reveal('reveal-before-set', instance(start, cid.burnish)),
    shuffle('shuffle-after-set-spell-trap'),
  ]);
  checkSkip(clauses, ['set-field', 'shuffle-after-set-field']);
  expect(clauses.findIndex(clause => clause.clauseKey === 'reveal-before-set'))
    .toBeLessThan(clauses.findIndex(clause => clause.clauseKey === 'set-spell-trap'));
});

it('[C86.12749.on-normal-summon.r1.clause:send] [C86.12749.on-normal-summon.r1.clause:shuffle] [C86.12749.granted-summon.r2.clause:select-origin] [C86.12749.granted-summon.r2.clause:summon-from-deck] [C86.12749.granted-summon.r2.clause:shuffle] [C86.12786.search-beast-warrior.r1.clause:add] [C86.12786.search-beast-warrior.r1.clause:reveal] [C86.12786.search-beast-warrior.r1.clause:shuffle] applies Ratpier and Broadbull follow-ups by operation', () => {
  const fixture = buildZoodiacSuenRoute();
  const route = reproduceZoodiac(fixture);
  const start = openFixture(fixture, route.catalog);
  verifyMandatoryOperations(start, route, node =>
    node.lifecycle.kind === 'resolve' && node.clauses.some(clause => clause.clauseKey === 'send'),
    [{ key: 'send', operations: [{ kind: 'move', reason: 'send',
      card: { instanceId: instance(start, cid.ram), location: { zone: 'deck' } },
      to: { zone: 'graveyard', player: 'self' } }] }, shuffle('shuffle')]);
  const clauses = verifyMandatoryOperations(start, route, node =>
    node.lifecycle.kind === 'resolve' && node.clauses.some(clause => clause.clauseKey === 'summon-from-deck'), [
    { key: 'select-origin', operations: [], choices: [{ kind: 'option', choiceKey: 'origin', optionKey: 'deck' }] },
    { key: 'summon-from-deck', operations: [{ kind: 'summon', method: 'special',
      card: { instanceId: instance(start, cid.ratpier, 2), location: { zone: 'deck' } } }] },
    shuffle('shuffle'),
  ]);
  checkSkip(clauses, ['summon-from-hand']);
  verifyMandatoryOperations(start, route, node =>
    node.lifecycle.kind === 'resolve' && node.clauses.some(clause => clause.clauseKey === 'add'), [
    { key: 'add', operations: [{ kind: 'move', reason: 'addToHand',
      card: { instanceId: instance(start, cid.suen), location: { zone: 'deck' } },
      to: { zone: 'hand', player: 'self' } }] },
    reveal('reveal', instance(start, cid.suen)), shuffle('shuffle'),
  ]);
});

it('[C86.9807.search-on-normal-summon.r1.clause:search] [C86.9807.search-on-normal-summon.r1.clause:reveal] [C86.9807.search-on-normal-summon.r1.clause:shuffle] adds and reveals one Constellar monster and then shuffles', () => {
  const sheratan = 9807;
  const added = valueOf(decodeCatalog(constellar));
  const route = { ...scene([sheratan, cid.medius, cid.academy, cid.ram, cid.ratpier], [sheratan, cid.ram]),
    catalog: { cards: [...catalog.cards, ...added.cards], evidence: [...catalog.evidence, ...added.evidence] } };
  const source = instance(route, sheratan);
  const chosen = instance(route, sheratan, 2);
  const key = 'search-on-normal-summon';
  const summoned = play(route, { kind: 'procedure', procedure: 'normal' },
    { source, slot: 0, trigger: { source, effect: key } });
  const active = play(summoned, { kind: 'activation', source }, { effect: key, timing: 'respond' });
  const result = play(active, { kind: 'resolution' }, { cards: { search: chosen } });
  verifyMandatoryOperations(active, result, node => node.lifecycle.kind === 'resolve', [
    { key: 'search', operations: [{ kind: 'move', reason: 'addToHand',
      card: { instanceId: chosen, location: { zone: 'deck' } },
      to: { zone: 'hand', player: 'self' } }] },
    reveal('reveal', chosen), shuffle('shuffle'),
  ]);
});

it('[C86.12786.search-beast-warrior.r1.clause:detach-cost] detaches one Broadbull material when announcing the search', () => {
  const fixture = buildZoodiacSuenRoute();
  const start = openFixture(fixture, zoodiacCatalog);
  const route = reproduceZoodiac(fixture);
  verifyMandatoryOperations(start, route, node =>
    node.lifecycle.kind === 'activate' && node.lifecycle.link.effect.effectKey === 'search-beast-warrior', [
    { key: 'detach-cost', operations: [{
      kind: 'detach', host: { instanceId: instance(start, 12786) },
      material: instance(start, cid.ratpier, 2), to: { zone: 'graveyard', player: 'self' },
    }] },
  ]);
});

it('[C86.12786.search-beast-warrior.r1.condition:1] [C86.12786.search-beast-warrior.r1.clause:detach-cost] refuses Broadbull from the wrong zone or with a material attached to another monster', () => {
  const broadbull = 12786;
  const wildbow = 12789;
  const base = { ...scene([broadbull, cid.ratpier, broadbull, wildbow, cid.ratpier], [cid.ram]),
    catalog: zoodiacCatalog };
  const [source, material, other, otherHost, foreignMaterial] = base.state.cards;
  const field = fieldMonster(0);
  const prepared = prepareCard(prepareCard(prepareCard(base, source.instanceId, field),
    material.instanceId, { zone: 'material',
      host: { instanceId: source.instanceId, occurrenceId: field.occurrenceId } }),
  other.instanceId, { zone: 'graveyard', player: 'self' });
  const draft = (route: RouteSession, id: InstanceId, payment = material.instanceId) => inspectAction(route,
    { kind: 'activation', source: id }, question => {
      if (question.kind === 'effect') return select(question.candidates.find(candidate =>
        candidate.effect?.effectKey === 'search-beast-warrior')!.id);
      if (question.clauseKey === 'detach-cost') return select(payment);
    }).draft;
  const composed = commitMoveDraft(prepared, draft(prepared, source.instanceId));
  if (composed.kind !== 'complete') throw Error(JSON.stringify(composed));
  const node = composed.session.nodes.at(-1)!.executable;
  const { lifecycle } = node;
  if (lifecycle.kind !== 'activate') throw Error('Expected Broadbull activation');
  expect(applyNode(prepared.state, node, zoodiacCatalog)).toMatchObject({ ok: true, value: {
    chain: { links: [{ link: { source: { instanceId: source.instanceId } } }] },
  } });
  const faceDown = { ...field, face: 'down', position: 'defense' } as const;
  const set = prepareCard(prepared, source.instanceId, faceDown);
  for (const [route, instanceId] of [[set, source.instanceId], [prepared, other.instanceId]] as const) {
    const location = route.state.cards.find(card => card.instanceId === instanceId)!.location;
    const direct = { ...node, lifecycle: { ...lifecycle, link: { ...lifecycle.link,
      source: { instanceId, location } } } };
    const diagnostic = { code: 'activation-condition-unmet' };
    expect(commitMoveDraft(route, draft(route, instanceId))).toMatchObject({ kind: 'refusal', diagnostic });
    expect(applyNode(route.state, direct, route.catalog)).toMatchObject({ ok: false, diagnostic });
  }
  const foreignField = fieldMonster(1);
  const both = prepareCard(prepareCard(prepared, otherHost.instanceId, foreignField),
    foreignMaterial.instanceId, { zone: 'material',
      host: { instanceId: otherHost.instanceId, occurrenceId: foreignField.occurrenceId } });
  const wrong = { ...node, clauses: node.clauses.map(clause => clause.clauseKey === 'detach-cost'
    ? { ...clause, choices: clause.choices.map(choice => choice.kind === 'cards'
      ? { ...choice, cards: [foreignMaterial.instanceId] } : choice),
    operations: clause.operations.map(operation => operation.kind === 'detach'
      ? { ...operation, material: foreignMaterial.instanceId } : operation) } : clause) };
  const diagnostic = { code: 'selector-mismatch' };
  expect(commitMoveDraft(both, draft(both, source.instanceId, foreignMaterial.instanceId)))
    .toMatchObject({ kind: 'refusal', diagnostic });
  expect(applyNode(both.state, wrong, both.catalog)).toMatchObject({ ok: false,
    diagnostic: { ...diagnostic, clauseKey: 'detach-cost' } });
});

it('[C86.22138.discard-and-release.r1.clause:discard] charges a hand Spell for Maiden and rejects a hand monster or graveyard Spell', () => {
  const maiden = 22138;
  const diactorus = 21443;
  const base = { ...scene([21419, cid.academy, cid.litera, cid.maecenas, cid.graflare]), catalog };
  const [, spell, monster, trap] = base.state.cards;
  const [source, tribute] = base.state.cards.filter(row => row.location.zone === 'extra');
  const withMaiden = { ...base, state: { ...base.state, cards: base.state.cards.map(row =>
    row.instanceId === source.instanceId ? { ...row, identity: { kind: 'known' as const, konamiId: maiden } }
      : row.instanceId === tribute.instanceId
        ? { ...row, identity: { kind: 'known' as const, konamiId: diactorus } }
        : row) } };
  const prepared = prepareCard(withMaiden, tribute.instanceId, fieldMonster(0));
  const draft = (route: RouteSession, payment: InstanceId) => inspectAction(route,
    { kind: 'specialProcedure' }, question => {
      if (question.kind === 'source') return select(source.instanceId);
      if (question.kind === 'operand' && question.clauseKey === 'discard') return select(payment);
      if (question.kind === 'cards' && question.clauseKey === 'verify-tribute') return select(tribute.instanceId);
      if (question.kind === 'option') return select('graveyard');
      if (question.kind === 'slot') return select(question.candidates[0].id);
      if (question.kind === 'position') return select('attack');
      if (question.kind === 'manualClause') return select('finish');
      if (question.kind === 'manualNotes') return { kind: 'notes', notes: {
        playerChoice: '手札を１枚捨ててディアクトロスをリリースします。',
        evidenceNote: 'カードの本文を確認しました。',
      } };
    }).draft;
  const composed = commitMoveDraft(prepared, draft(prepared, spell.instanceId));
  if (composed.kind !== 'complete') throw Error(JSON.stringify(composed));
  const node = composed.session.nodes.at(-1)!.executable;
  const discarded = { instanceId: spell.instanceId, location: { zone: 'graveyard', player: 'self' } };
  expect(composed.session.state.cards).toContainEqual(expect.objectContaining(discarded));
  expect(applyNode(prepared.state, node, catalog)).toMatchObject({ ok: true,
    value: { cards: expect.arrayContaining([expect.objectContaining(discarded)]) } });
  const trapResult = commitMoveDraft(prepared, draft(prepared, trap.instanceId));
  if (trapResult.kind !== 'complete') throw Error(JSON.stringify(trapResult));
  const discardedTrap = { instanceId: trap.instanceId, location: { zone: 'graveyard', player: 'self' } };
  expect(trapResult.session.state.cards).toContainEqual(expect.objectContaining(discardedTrap));
  expect(applyNode(prepared.state, trapResult.session.nodes.at(-1)!.executable, catalog))
    .toMatchObject({ ok: true, value: { cards: expect.arrayContaining([expect.objectContaining(discardedTrap)]) } });
  const grave = { zone: 'graveyard', player: 'self' } as const;
  for (const [route, payment, location, code] of [
    [prepared, monster.instanceId, monster.location, 'selector-mismatch'],
    [prepareCard(prepared, spell.instanceId, grave), spell.instanceId, grave, 'draft-answer-invalid'],
  ] as const) {
    const direct = { ...node, clauses: node.clauses.map(clause => clause.clauseKey === 'discard'
      ? { ...clause, operations: clause.operations.map(operation => operation.kind === 'move'
        ? { ...operation, card: { instanceId: payment, location } } : operation) } : clause) };
    expect(commitMoveDraft(route, draft(route, payment))).toMatchObject({ kind: 'refusal', diagnostic: { code } });
    expect(applyNode(route.state, direct, catalog)).toMatchObject({ ok: false,
      diagnostic: { code: 'selector-mismatch', clauseKey: 'discard' } });
  }
});

it('[C86.22520.recruit-from-deck-or-extra.r2.clause:shuffle-after-recruit-from-deck] shuffles Nerved recruitment from the Deck and leaves the Deck alone when recruiting from the Extra Deck', () => {
  const nerved = 22520;
  const zegred = 22521;
  const zegredCard = { konamiId: zegred, name: '獄神影機－ゼグレド', revision: '1',
    aliases: [], effects: [], evidenceIds: [], attributes: {
      kinds: ['monster'] as const, monsterTypes: ['pendulum', 'effect'] as const,
      archetypes: ['獄神'],
    } };
  const definitions = { ...catalog, cards: [...catalog.cards, zegredCard] };
  const base = { ...scene([cid.academy, cid.maecenas, cid.ram, cid.fineMelt, cid.graflare], [cid.litera]),
    catalog: definitions };
  const [source, extraCandidate] = base.state.cards.filter(row => row.location.zone === 'extra');
  const faceUpExtra = { zone: 'extra', player: 'self', face: 'up' } as const;
  const ready = { ...base, state: { ...base.state, cards: base.state.cards.map(row => {
    if (row.instanceId !== source.instanceId && row.instanceId !== extraCandidate.instanceId) return row;
    return { ...row, location: faceUpExtra, knownTo: ['self', 'opponent'] as const,
      identity: { kind: 'known' as const, konamiId: row === source ? nerved : zegred } };
  }) } };
  const effect = definitions.cards.find(row => row.konamiId === nerved)!.effects
    .find(row => row.effectKey === 'recruit-from-deck-or-extra')!;
  const link: ChainLink = { id: 'link:nerved-recruit', chainId: 'chain:nerved-recruit', number: 1,
    actor: 'self', committedAt: 'node:nerved-recruit', effect: reference(effect),
    source: { instanceId: source.instanceId, location: faceUpExtra } };
  const pending: RouteSession = { ...ready, state: { ...ready.state,
    window: { kind: 'link', id: 'window:nerved-recruit', chainId: link.chainId, linkId: link.id },
    chain: { id: link.chainId, links: [{ link, status: 'pending' }] },
  } };
  for (const origin of ['deck', 'other'] as const) {
    const { draft } = inspectAction(pending, { kind: 'resolution' }, question => {
      if (question.kind === 'searchName') return { kind: 'name', konamiId: cid.litera };
      if (question.kind === 'cards') {
        if (origin === 'other') return select(extraCandidate.instanceId);
        const copy = question.candidates.find(row => row.card?.instanceId === instance(pending, cid.litera));
        return copy ? select(copy.id) : { kind: 'name', konamiId: cid.litera };
      }
      if (question.kind === 'option') return select(origin);
      if (question.kind === 'slot') return select(question.candidates.find(candidate =>
        candidate.slot?.zone === (origin === 'deck' ? 'monster' : 'extraMonster'))!.id);
      if (question.kind === 'position') return select('attack');
      if (question.kind === 'manualClause') return select('finish');
      if (question.kind === 'manualNotes') return { kind: 'notes', notes: {
        playerChoice: '選んだモンスターを特殊召喚します。', evidenceNote: 'カードの本文を確認しました。',
      } };
    });
    const result = commitMoveDraft(pending, draft);
    if (result.kind !== 'complete') throw Error(JSON.stringify(result));
    const [pass, resolution] = result.session.nodes.map(row => row.executable);
    const passed = valueOf(applyNode(pending.state, pass, definitions));
    const direct = applyNode(passed, resolution, definitions);
    if (!direct.ok) throw Error(direct.diagnostic.code);
    const expected = origin === 'deck' ? { status: 'applied', operations: shuffle('shuffle').operations }
      : { status: 'skipped', operations: [] };
    for (const node of [resolution, direct.executable]) {
      expect(node.clauses.find(clause => clause.clauseKey === 'shuffle-after-recruit-from-deck'))
        .toMatchObject(expected);
    }
  }
});

for (const [card, key, optional, name] of [
  [cid.litera, 'summon-and-recover', 'recover', 'Litera'],
  [cid.fineMelt, 'summon-and-draw', 'draw', 'Finemelt'],
] as const) {
  const row = `C86.${card}.${key}.r1.clause`;
  it(`[${row}:summon] [${row}:${optional}] applies ${name}'s optional follow-up only after its own successful summon`, () => {
    const base = { ...scene([card, cid.academy, cid.maecenas, cid.ratpier, cid.ram], [cid.ram]), catalog };
    const id = instance(base, card);
    const candidate = instance(base, cid.maecenas);
    const ready = prepareCard(prepareCard(base, instance(base, cid.academy), {
      zone: 'fieldSpell', face: 'up', position: 'spellTrap', player: 'self', controller: 'self',
      occurrenceId: 'occurrence:study-academy',
    }), candidate, { zone: 'graveyard', player: 'self' });
    const activated = play(ready, { kind: 'activation', source: id }, { effect: key });
    for (const [sourceRemains, takeFollowUp] of [[true, true], [true, false], [false, false]] as const) {
      const input = sourceRemains ? activated : prepareCard(activated, id, { zone: 'graveyard', player: 'self' });
      const { draft } = inspectAction(input, { kind: 'resolution' }, prompt => {
        if (prompt.kind === 'clauseStatus' && prompt.clauseKey === 'summon' && !sourceRemains) return select('fail');
        if (prompt.kind === 'clauseStatus' && prompt.clauseKey === optional && !takeFollowUp) return select('skip');
        if (prompt.kind === 'slot') return select(prompt.candidates[0].id);
        if (prompt.kind === 'position') return select('attack');
        if (prompt.kind === 'operand') return select(candidate);
        if (prompt.kind === 'drawMode') return select('unknown');
      });
      const result = commitMoveDraft(input, draft);
      if (result.kind !== 'complete') throw Error(JSON.stringify(result));
      const [pass, resolve] = result.session.nodes.slice(input.nodes.length).map(row => row.executable);
      const passed = valueOf(applyNode(input.state, pass, catalog));
      const checked = applyNode(passed, resolve, catalog);
      if (!checked.ok) throw Error(checked.diagnostic.code);
      const followup = { clauseKey: optional, status: takeFollowUp ? 'applied' : 'skipped',
        operations: takeFollowUp ? [optional === 'recover'
          ? { kind: 'move', card: { instanceId: candidate }, to: { zone: 'hand' } }
          : { kind: 'draw', player: 'self', results: [expect.objectContaining({ kind: 'unknown' })] }]
          : [] };
      const main = { clauseKey: 'summon', status: sourceRemains ? 'applied' : 'failed',
        operations: sourceRemains ? [{ kind: 'summon', card: { instanceId: id } }] : [] };
      for (const node of [resolve, checked.executable]) {
        expect(node.clauses.find(clause => clause.clauseKey === 'summon')).toMatchObject(main);
        expect(node.clauses.find(clause => clause.clauseKey === optional)).toMatchObject(followup);
      }
    }
  });
}

for (const [card, key, title] of [
  [21443, 'recruit-medius', '[C86.21443.recruit-medius.r2.clause:select-origin] [C86.21443.recruit-medius.r2.clause:recruit-from-deck] [C86.21443.recruit-medius.r2.clause:shuffle-after-recruit-from-deck] shuffles Diactorus recruitment only when Medius comes from the Deck'],
  [12749, 'granted-summon', '[C86.12749.granted-summon.r2.clause:summon-from-hand] recruits the Ratpier selected in hand without using the Deck branch'],
] as const) {
  it(title, () => {
    const isDiactorus = card === 21443;
    const attached = 12789;
    const candidate = isDiactorus ? cid.medius : cid.ratpier;
    const source = isDiactorus ? card : attached;
    const definitions = isDiactorus ? catalog : zoodiacCatalog;
    const effect = definitions.cards.find(row => row.konamiId === card)!.effects
      .find(row => row.effectKey === key)!;
    const hand = isDiactorus ? [source, cid.ram, cid.academy, cid.litera]
      : [source, candidate, cid.ram, cid.academy];
    for (const origin of ['hand', 'deck', 'banished'] as const) {
      if (!isDiactorus && origin === 'banished') continue;
      const base = { ...scene([...hand, origin === 'deck' ? cid.burnish : candidate],
        origin === 'deck' ? [candidate] : [cid.ram]), catalog: definitions };
      const initial = prepareCard(base, instance(base, source), isDiactorus
        ? { zone: 'graveyard', player: 'self' } : fieldMonster(0));
      const ready = isDiactorus ? initial : prepareCard(initial,
        instance(base, candidate, 1), { zone: 'graveyard', player: 'self' });
      const active = origin === 'banished' ? prepareCard(ready, instance(base, candidate),
        { zone: 'banished', face: 'up', player: 'self' }) : ready;
      const instanceId = instance(base, source);
      const location = active.state.cards.find(row => row.instanceId === instanceId)!.location;
      const link: ChainLink = { id: 'link:recruit', number: 1, chainId: 'chain:recruit',
        committedAt: 'node:earlier-recruit', actor: 'self', effect: reference(effect),
        source: { instanceId, location },
        ...(!isDiactorus && { grantSource: { instanceId: instance(base, candidate, 1),
          location: { zone: 'material',
            host: { instanceId, occurrenceId: fieldMonster(0).occurrenceId } } } }),
      };
      let pending: RouteSession;
      if (isDiactorus) {
        const triggered: RouteSession = { ...active, state: { ...active.state,
          window: { kind: 'afterChain', id: 'window:after-destruction', chainId: 'chain:destruction' },
        } };
        pending = play(triggered, { kind: 'activation', source: instanceId },
          { timing: 'respond', effect: key });
        for (const state of [pending.state, replayAction(triggered, pending)]) {
          expect(state.chain?.links.at(-1)?.activationChoices ?? []).toEqual([]);
        }
      } else {
        pending = { ...active, state: { ...active.state,
          window: { kind: 'link', id: 'window:recruit', chainId: link.chainId, linkId: link.id },
          chain: { id: link.chainId, links: [{ link, status: 'pending' }] },
        } };
      }
      const selected = instance(base, candidate, isDiactorus ? 1 : 2);
      const resolution = play(pending, { kind: 'resolution' }, { slot: 1,
        options: { origin: origin === 'deck' || !isDiactorus ? origin : 'other' },
        cards: { 'recruit-from-deck': selected, 'recruit-from-other': selected,
          'summon-from-hand': selected, 'summon-from-deck': selected },
      });
      if (isDiactorus && origin === 'deck') {
        verifyMandatoryOperations(pending, resolution, node => node.lifecycle.kind === 'resolve',
          [{ key: 'recruit-from-deck', operations: [{ kind: 'summon', method: 'special',
            card: { instanceId: selected, location: { zone: 'deck' } } }] },
          shuffle('shuffle-after-recruit-from-deck')]);
      } else if (!isDiactorus && origin === 'hand') {
        verifyMandatoryOperations(pending, resolution, node => node.lifecycle.kind === 'resolve', [{
          key: 'summon-from-hand', operations: [{ kind: 'summon', method: 'special',
            card: { instanceId: selected, location: { zone: 'hand' } } }],
        }]);
      }
      const node = resolution.nodes.find(row => row.executable.lifecycle.kind === 'resolve')!.executable;
      const shuffleKey = isDiactorus ? 'shuffle-after-recruit-from-deck' : 'shuffle';
      if (isDiactorus) expect(node.clauses.find(clause => clause.clauseKey === 'select-origin'))
        .toMatchObject({ choices: [{ kind: 'option', choiceKey: 'origin',
          optionKey: origin === 'deck' ? 'deck' : 'other' }] });
      if (origin !== 'deck') {
        checkSkip(node.clauses, [shuffleKey, isDiactorus ? 'recruit-from-deck' : 'summon-from-deck']);
        for (const state of [resolution.state, replayAction(pending, resolution)]) {
          expect(state.cards.find(row => row.instanceId === selected)?.location.zone).toBe('monster');
        }
      }
      else if (!isDiactorus) checkSkip(node.clauses, ['summon-from-hand']);
    }
  });
}
