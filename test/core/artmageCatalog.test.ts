import { expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import originalPins from './helpers/artmageT13Pins.json';
import data from '../../data/catalog/artmage.json';
import {
  applyNode, applyOperations, checkCatalogReferences, decodeCatalog, decodeGameState, getProcessingLabels, recheckManualNode,
  replayBranch, type Branch, type ClauseOutcome, type EffectReference, type ExecutableNode,
  type GameState, type HistoryNode, type LocatedCard, type RecordedOperation,
} from '../../src/core';
import { readSaved, saveNode, valueOf, writeArchive } from './helpers/branchRoute';
import { activation, clause, step } from './helpers/historyNodes';
import { fullDeck, partialDeck, spellTrap, start } from './helpers/openingDecks';
import { context, faceUpExtra, graveyard, monster, move, specify, summon } from './helpers/reducerBoards';

import { catalog, getEffect, reference, startBoard, activateEffect, resolveEffect, manualRecord,
  pass, finishChain, skip, failClause, selectCard, openMedius, activateSpellTrap, placeBeast, installBeast } from './helpers/artmageScene';

const roster: [number, string, string[]][] = [
  [21419, '無垢なる者 メディウス', ['メディウス']],
  [21423, 'アルトメギアの獄神獣', ['獄神獣']],
  [21443, '神芸獄徒 ディアクトロス', ['ディアクトロス']],
  [21465, '神芸学都アルトメギア', ['学都', '神芸学都']],
  [21469, 'アルトメギア・バーニッシュ－改変－', ['バーニッシュ']],
  [21421, '神芸学徒 グラフレア', ['グラフレア']],
  [21422, '神芸学徒 リテラ', ['リテラ']],
  [21420, '神芸学徒 ファインメルト', ['ファインメルト']],
  [21486, 'アルトメギア・メセナ－覚醒－', ['メセナ']],
  [22520, '獄神影獣－ネルヴェド', ['ネルヴェド']],
  [22138, '神芸なる知恵の乙女', ['ノンフィニート', 'アルトメギア＝ノンフィニート', '乙女']],
  [12950, '灰流うらら', ['うらら']], [13631, '無限泡影', ['泡影']], [11708, '幽鬼うさぎ', ['うさぎ']],
  [21444, '創獄神ネルヴァ', ['ネルヴァ']],
];

function respondWithOgre(board: GameState, definitions = catalog) {
  const ogre = { instanceId: 'instance:ogre', owner: 'opponent', identity: { kind: 'known', konamiId: 11708 },
    location: { zone: 'hand', player: 'opponent' } } as const;
  const node = activateEffect(board, ogre, reference(11708, 'quick-response'), 'ogre',
    [clause('hand-cost', 'activation', move(ogre, { zone: 'graveyard', player: 'opponent' }, 'send', 'cost'))], 'opponent');
  return applyNode(board, { ...node, premises: [{ kind: 'introduce', cards: [ogre], assumptions: [], evidenceIds: [] }] }, definitions);
}

function setSpellTrap(board: GameState, card: LocatedCard) {
  const location = { zone: 'spellTrap', slot: 0, player: 'self', controller: 'self',
    position: 'spellTrap', face: 'down', occurrenceId: 'occurrence:set' } as const;
  const node = step(board, 'node:set', { kind: 'procedure', opens: { kind: 'afterProcedure', id: 'window:set' } },
    { clauses: [clause('set', 'procedure', move(card, location, 'place', 'rule'))] });
  return pass(valueOf(applyNode(board, { ...node, versions: { ...node.versions, definitions: [] } }, catalog)));
}

function nextOwnMainPhase(state: GameState, draw?: LocatedCard): GameState {
  let next = state;
  do {
    const node = step(next, `node:end-${next.turn}`, { kind: 'endTurn' }, { actor: next.turnPlayer });
    next = valueOf(applyNode(next, { ...node, versions: { ...node.versions, definitions: [] } }, catalog));
  } while (next.turnPlayer !== state.turnPlayer);
  if (draw) {
    const node = step(next, 'node:turn-draw', { kind: 'procedure', opens: { kind: 'afterProcedure', id: 'window:draw' } },
      { clauses: [clause('draw', 'procedure', { kind: 'draw', player: next.turnPlayer,
        results: [{ kind: 'specified', instanceId: draw.instanceId }] })] });
    next = pass(valueOf(applyNode(next, { ...node, versions: { ...node.versions, definitions: [] } }, catalog)));
  }
  return { ...next, phase: 'main1' };
}

it('decodes every production entry and resolves each memo alias to exactly one official CID', () => {
  expect(catalog).toStrictEqual(data);
  expect(checkCatalogReferences(catalog, catalog)).toEqual([]);
  expect(catalog.cards.find(card => card.konamiId === 21444)).toMatchObject({
    attributes: { monsterTypes: ['fusion', 'effect'], race: '幻想魔族', attribute: 'earth', level: 10, archetypes: ['獄神'] },
    evidenceIds: ['card-21444'],
  });
  expect(catalog.cards).toHaveLength(roster.length);
  for (const [konamiId, name, aliases] of roster) {
    const card = catalog.cards.find(entry => entry.konamiId === konamiId);
    expect(card).toMatchObject({ name, aliases });
    for (const spelling of [name, ...aliases]) {
      expect(catalog.cards.filter(entry => entry.name === spelling || entry.aliases.includes(spelling))
        .map(entry => entry.konamiId)).toEqual([konamiId]);
    }
  }
});

it('resolves every evidence reference and distinguishes official OCG sources from unconfirmed MD application', () => {
  const evidence = new Map(catalog.evidence.map(entry => [entry.id, entry]));
  for (const entry of catalog.evidence) {
    const url = new URL(entry.url);
    expect(url.origin).toBe(entry.id === 'chain-speed-rule'
      ? 'https://img.yugioh-card.com' : 'https://www.db.yugioh-card.com');
    for (const id of entry.derivedFrom) expect(evidence.has(id)).toBe(true);
  }
  for (const card of catalog.cards) {
    if (card.konamiId !== 21444) expect(card.effects.length).toBeGreaterThan(0);
    for (const effect of card.effects) {
      const references = effect.evidenceIds.map(id => evidence.get(id));
      expect(references).not.toContain(undefined);
      expect(references).toContainEqual(expect.objectContaining({ kind: 'cardText', context: { format: 'OCG' },
        url: expect.stringContaining(`cid=${card.konamiId}`), isUnconfirmed: false }));
      expect(references).toContainEqual(expect.objectContaining({ kind: 'application', context: { format: 'MD' },
        isUnconfirmed: true, premises: ['マスターデュエルでの再現は未確認です。'] }));
      for (const source of [...effect.clauses, ...effect.conditions]) {
        if ('evidenceId' in source) expect(effect.evidenceIds).toContain(source.evidenceId);
        if ('sourceText' in source) expect(source.sourceText?.trim().length).toBeGreaterThan(0);
      }
    }
    for (const id of card.evidenceIds) expect(evidence.has(id)).toBe(true);
  }
});

it('separates the Beast continuous Fusion-monster restriction from its numbered Fusion Summon', () => {
  const continuous = getEffect(21423, 'fusion-only-from-extra');
  expect(continuous).toMatchObject({ printedLabel: '①', timing: { opportunity: 'continuous' } });
  expect(continuous.clauses[0]).toMatchObject({ action: { kind: 'restrict', restriction: {
    starts: 'fieldEntry', duration: 'whileFaceUp', methods: ['special'], forbidden: { zones: ['extra'] },
    exceptAny: [{ attributes: { monsterTypes: ['fusion'] } }],
  } } });
  const fusion = getEffect(21423, 'fusion-summon');
  expect(fusion).toMatchObject({ printedLabel: '②', timing: { phases: ['main1', 'main2'] } });
  expect(fusion.clauses).toContainEqual(expect.objectContaining({ action: expect.objectContaining({
    kind: 'summon', method: 'fusion', materials: { choiceKey: 'artmage-pair-materials', to: 'graveyard' },
  }) }));
});

it('records both proper Non Finito summons, their shared limit and the continuing revival prohibition', () => {
  const procedures = ['fusion-materials', 'discard-and-release'].map(key => getEffect(22138, key));
  for (const procedure of procedures) {
    expect(procedure).toMatchObject({ printedLabel: null, domain: 'procedure' });
    expect(procedure.conditions).toContainEqual(expect.objectContaining({ kind: 'unsupported',
      evidenceId: 'supplement-22138', sourceText: expect.stringContaining('他の効果で特殊召喚できません。') }));
  }
  expect(procedures[0]).toMatchObject({ timing: { opportunity: 'continuous' }, clauses: [
    { key: 'verify-fusion-materials', phase: 'resolution', sourceText: '「アルトメギア」モンスター×２' },
    { key: 'verify-summon-limit', phase: 'resolution', sourceText: expect.stringContaining('１ターンに１度') },
  ] });
  expect(procedures[1]).toMatchObject({ timing: { opportunity: 'procedure' },
    usage: [{ scope: 'cardName', key: 'summon-once', limit: 1, period: 'turn', reserveAt: 'procedure' }] });
  expect(procedures[1].clauses).toContainEqual(expect.objectContaining({ action: expect.objectContaining({
    kind: 'move', reason: 'release', to: 'extra' }), subjectChoice: 'tribute' }));
  expect(catalog.cards.find(card => card.konamiId === 22520)?.attributes).toMatchObject({
    level: 10, monsterTypes: expect.arrayContaining(['pendulum']), archetypes: ['アルトメギア', '獄神'],
  });
});

it('binds the three hand traps to link negation, occurrence negation and destruction respectively', () => {
  const ash = getEffect(12950, 'quick-response'), impermanence = getEffect(13631, 'negate-monster');
  const ogre = getEffect(11708, 'quick-response');
  expect(ash.clauses).toMatchObject([{ action: { reason: 'discard', cause: 'cost' } },
    { key: 'identify-response-link', action: { kind: 'checkPresence', subject: 'respondedLink' } },
    { action: { kind: 'negateEffect', link: 'respondedLink' } }]);
  expect(impermanence.clauses).toContainEqual(expect.objectContaining({ subjectChoice: 'monster',
    action: expect.objectContaining({ kind: 'negateInstance', duration: 'endOfTurn',
      resetsWhenFaceDown: true, negatesPendingAfterDeparture: true }) }));
  expect(ogre.clauses[0]).toMatchObject({ action: { reason: 'send', cause: 'cost' } });
  expect(ogre.clauses.filter(entry => entry.phase === 'resolution' && entry.capability === 'supported')
    .map(entry => entry.capability === 'supported' && entry.action)).toMatchObject([
    { kind: 'checkPresence', subject: 'triggerSource' },
    { kind: 'move', reason: 'destroy', to: 'graveyard' }, { kind: 'move', reason: 'destroy', to: 'extra' },
  ]);
});

it.each(['hand', 'field', 'treated-as-material'] as const)('replays the Non Finito tribute from %s', origin => {
  const one = { copies: 1, certainty: 'exact' } as const;
  const deck = { ...partialDeck, mainTotal: 5, entries: {
    main: [{ ...one, konamiId: 22520 }, { ...one, attributes: spellTrap }],
    extra: [{ ...one, konamiId: 22138 }, { ...one, konamiId: 21444 }], side: [],
  } };
  const { state } = start(deck, specify([{ kind: 'card', konamiId: 22520 }, { kind: 'entry', entryIndex: 1 },
    { kind: 'unregistered' }, { kind: 'unregistered' }, { kind: 'unregistered' }]));
  const [nervedo, discard] = state.cards;
  expect(discard.identity).toEqual({ kind: 'anonymous', attributes: spellTrap });
  const destination = origin === 'field' ? faceUpExtra : graveyard;
  const material = origin === 'treated-as-material' ? state.cards.find(card =>
    card.identity.kind === 'known' && card.identity.konamiId === 21444)! : nervedo;
  const placement = summon(material, monster(material), 'special');
  const board = origin === 'hand' ? state : valueOf(applyOperations(state, [
    origin === 'treated-as-material' ? { ...placement, treatedAs: 'fusion' } : placement,
  ], { ...context, catalog }));
  const tribute = board.cards.find(card => card.instanceId === material.instanceId)!;
  const maiden = board.cards.find(card => card.identity.kind === 'known' && card.identity.konamiId === 22138)!;
  const { konamiId, effectKey, revision, printedLabel, domain } = getEffect(22138, 'discard-and-release');
  const ref = { konamiId, effectKey, revision, printedLabel, domain };
  const node = step(board, 'node:maiden', { kind: 'procedure', opens: { kind: 'afterProcedure', id: 'window:maiden' } });
  const release = ['graveyard', 'extra'].map(zone => {
    const entry = clause('release-to-' + zone, 'procedure');
    if (zone === destination.zone) return { ...entry, operations: [move(tribute, destination, 'release', 'cost')] };
    return { ...entry, status: 'skipped' as const, code: 'other-destination', reason: '別の場所に移動します。' };
  });
  const result = valueOf(applyNode(board, { ...node, versions: { ...node.versions, definitions: [ref] },
    processing: { mode: 'manual', committedAt: node.id, playerChoice: '選んだモンスターをリリースします。',
      evidenceNote: origin === 'treated-as-material' ? 'ヴァンダリズムの②を適用済みです。' : 'レベルと融合素材の条件を確認しました。',
      evidenceIds: ['card-22138', 'qa-24243'], remainingUnknowns: [] },
    usageTransitions: [{ kind: 'usage', transition: 'consume', commitment: { procedureNodeId: node.id }, effect: ref,
      subject: { player: 'self', scope: 'cardName', konamiId, policyKey: 'summon-once' } }],
    clauses: [clause('verify-summon-limit', 'procedure'), clause('discard', 'procedure', move(discard, graveyard, 'discard', 'cost')),
      { ...clause('verify-tribute', 'procedure'), choices: [
        { kind: 'cards', choiceKey: 'tribute', cards: [tribute.instanceId] },
        { kind: 'option', choiceKey: 'tribute-destination', optionKey: destination.zone },
      ] }, ...release, clause('special-summon', 'procedure', summon(maiden, monster(maiden), 'special'))] }, catalog));
  expect(result.cards.find(card => card.instanceId === tribute.instanceId)?.location).toEqual(destination);
  expect(result.cards.find(card => card.instanceId === discard.instanceId)?.location).toEqual(graveyard);
  expect(result.cards.find(card => card.instanceId === maiden.instanceId)?.location).toEqual(monster(maiden));
  expect(result.chain).toBeNull();
});

it.each(['negateActivation', 'negateEffect', 'failed-search', 'destroyed', 'reentered'] as const)(
  'keeps the Academy discard and declaration and checks its summon lock after %s', outcome => {
  const handIds = [21465, 21486, 21419, 21421, 22520];
  const deck = { ...fullDeck, mainTotal: 6, entries: {
    main: [...handIds, 21422].map(konamiId => ({ konamiId, copies: 1 })), extra: [], side: [],
  } };
  const { state } = start(deck, specify(handIds.map(konamiId => ({ kind: 'card', konamiId }))));
  const [academy, cost] = state.cards;
  const field = { zone: 'fieldSpell', controller: 'self', player: 'self', face: 'up',
    position: 'spellTrap', occurrenceId: 'occurrence:academy' } as const;
  const placed = valueOf(applyOperations(state, [move(academy, field, 'place', 'rule')], { ...context, catalog }));
  const source = { instanceId: academy.instanceId, location: field };
  const activate = activation(placed, 'declare', source);
  const { konamiId, effectKey, revision, printedLabel, domain, clauses } = getEffect(21465, 'declare-and-search');
  const ref: EffectReference = { konamiId, effectKey, revision, printedLabel, domain };
  const link = { ...activate.lifecycle.link, effect: ref };
  const declaration = { kind: 'declareName', player: 'self', konamiId: 21422,
    historyKey: 'artmage-academy-declarations' } as const;
  const pending = valueOf(applyNode(placed, { ...activate, versions: { ...activate.versions, definitions: [ref] },
    lifecycle: { ...activate.lifecycle, link }, clauses: [clause('discard', 'activation', move(cost, graveyard, 'discard', 'cost')),
      { ...clause('declare', 'activation', declaration), choices: [{ kind: 'declareName', choiceKey: 'name', konamiId: 21422 }] }] }, catalog));
  expect(pending.cards.find(card => card.instanceId === cost.instanceId)?.location).toEqual(graveyard);
  expect(pending.declarations).toEqual([{ player: 'self', turn: 1, konamiId: 21422, historyKey: declaration.historyKey }]);
  expect(pending.restrictions).toHaveLength(0);
  const ready = pass(pending);
  const node = step(ready, 'node:resolve', { kind: 'resolve', chainId: link.chainId, linkId: link.id });
  const pinned = { ...node, versions: { ...node.versions, definitions: [ref] } };
  if (outcome === 'negateEffect' || outcome === 'negateActivation') {
    const negated = valueOf(applyOperations(ready, [{ kind: outcome, linkId: link.id }], { ...context, catalog }));
    const code = outcome === 'negateEffect' ? 'link-effect-negated' : 'link-activation-negated';
    const skipped = clauses.filter(entry => entry.phase === 'resolution').map(entry => ({
      ...clause(entry.key, 'resolution'), status: 'skipped' as const, code, reason: '無効になりました。',
    }));
    const settled = valueOf(applyNode(negated, { ...pinned, clauses: skipped }, catalog));
    expect(settled.declarations).toEqual(pending.declarations);
    expect(settled.cards.find(card => card.instanceId === cost.instanceId)?.location).toEqual(graveyard);
    expect(settled.restrictions).toEqual([]);
    return;
  }
  const limit = clauses.find(entry => entry.key === 'summon-limit');
  if (limit?.capability !== 'supported' || limit.action.kind !== 'restrict') throw new Error('Missing summon restriction');
  const definition = limit.action.restriction;
  expect(definition).toMatchObject({ methods: ['special'], starts: 'application', duration: 'endOfTurn',
    exceptAny: [{ zones: ['extra'] }, { attributes: { archetypes: ['アルトメギア'], kinds: ['monster'] } }, { konamiIds: [21419] }] });
  const failed: ClauseOutcome = { ...clause('search', 'resolution'), status: 'failed',
    code: 'search-failed', reason: '手札に加えられませんでした。' };
  const restriction = { id: 'summon-lock', startsAt: node.id, source, player: 'self', definition } as const;
  const guard = selectCard('check-academy-source', 'resolution', 'check-academy-source-card', source);
  const lock = clause('summon-limit', 'resolution', { kind: 'applyRestriction', restriction });
  if (outcome !== 'failed-search') {
    const removed = valueOf(applyOperations(ready, [move(source, graveyard, 'destroy', 'effect')], { ...context, catalog }));
    const board = outcome === 'destroyed' ? removed : valueOf(applyOperations(removed, [
      move({ ...source, location: graveyard }, { ...field, occurrenceId: 'occurrence:new' }, 'place', 'effect'),
    ], { ...context, catalog }));
    const target = board.cards.find(card => card.location.zone === 'deck')!;
    const search = { ...selectCard('search', 'resolution', 'searched-card', target),
      operations: [move(target, { zone: 'hand', player: 'self' }, 'addToHand', 'effect')] };
    const reveal = clause('reveal-added-card', 'resolution', { kind: 'reveal', toPlayer: 'opponent',
      card: { instanceId: target.instanceId, location: { zone: 'hand', player: 'self' } } });
    expect(applyNode(board, { ...pinned, clauses: [guard, search, reveal, lock, clause('shuffle-after-search', 'resolution', shuffle)] }, catalog))
      .toMatchObject({ ok: false, diagnostic: { code: 'clause-outcome-invalid', clauseKey: 'check-academy-source' } });
    const failure = { ...pinned, clauses: [failClause('check-academy-source'), skip('search'), skip('reveal-added-card'), skip('summon-limit'), skip('shuffle-after-search')] };
    expect(applyNode(ready, failure, catalog)).toMatchObject({ ok: false,
      diagnostic: { code: 'clause-outcome-invalid', clauseKey: 'check-academy-source' } });
    const reviewed = applyNode(board, failure, catalog);
    expect(reviewed).toMatchObject({ ok: true, judgment: { status: '合法', scope: 'clause' } });
    const settled = valueOf(reviewed);
    expect(settled.restrictions).toEqual([]);
    expect(settled.declarations).toEqual(pending.declarations);
    expect(settled.cards.find(card => card.instanceId === cost.instanceId)?.location).toEqual(graveyard);
    expect(settled.cards.find(card => card.instanceId === target.instanceId)?.location.zone).toBe('deck');
    return;
  }
  const result = valueOf(applyNode(ready, { ...pinned, clauses: [
    guard, failed, skip('reveal-added-card'), lock, skip('shuffle-after-search')] }, catalog));
  expect(result.restrictions).toEqual([restriction]);
});

const shuffle = { kind: 'shuffle', player: 'self', outcome: 'unknown' } as const satisfies RecordedOperation;

it('requires the Beast continuous restriction on Medius recruitment and blocks a non-Fusion Extra Deck summon', () => {
  const initial = startBoard([21419, 22520, 21421, 21422, 21465], [21423, 21469, 21486]);
  const pendulum = initial.cards[1], zone = monster(pendulum, 2);
  const board = valueOf(applyOperations(initial, [summon(pendulum, zone, 'special'),
    move({ ...pendulum, location: zone }, faceUpExtra, 'release', 'cost')], { ...context, catalog }));
  const ready = pass(openMedius(board));
  const beast = ready.cards.find(card => card.identity.kind === 'known' && card.identity.konamiId === 21423)!;
  const to = monster(beast, 1);
  const select = selectCard('select', 'resolution', 'monster', beast);
  const recruit: ClauseOutcome[] = [{ ...select, choices: [...select.choices,
    { kind: 'option', choiceKey: 'destination', optionKey: 'summon' }] }, skip('add'), skip('reveal-added-monster'),
    clause('summon', 'resolution', summon(beast, to, 'special'))];
  expect(resolveEffect(ready, recruit).ok).toBe(false);
  const continuous = getEffect(21423, 'fusion-only-from-extra');
  const limit = continuous.clauses[0];
  if (limit.capability !== 'supported' || limit.action.kind !== 'restrict') throw new Error('Expected field restriction');
  const record = { ...clause(limit.key, 'resolution', { kind: 'applyRestriction', restriction: {
    id: 'beast-limit', definition: limit.action.restriction, player: 'self',
    startsAt: 'node:resolve-link:medius', source: { instanceId: beast.instanceId, location: to },
  } }), effect: reference(21423, continuous.effectKey) };
  const outcomes = [...recruit, skip('shuffle-after-add'), clause('shuffle-after-summon', 'resolution', shuffle)];
  for (const manual of [false, true]) {
    expect(resolveEffect(ready, outcomes, manual)).toMatchObject({ ok: false, diagnostic: { code: 'field-entry-missing' } });
  }
  const resolved = valueOf(resolveEffect(ready, [...outcomes, record]));
  expect(resolved.restrictions).toHaveLength(1);
  const extra = resolved.cards.find(card => card.location.zone === 'extra')!;
  const attempt = summon(extra, { zone: 'extraMonster', controller: 'self', slot: 0, face: 'up', position: 'attack',
    occurrenceId: 'occurrence:extra' }, 'special');
  expect(applyOperations(ready, [attempt], { ...context, catalog }).ok).toBe(true);
  expect(applyOperations(resolved, [attempt], { ...context, catalog }))
    .toMatchObject({ ok: false, diagnostic: { code: 'restriction-violated' } });
});

it('resolves Medius after Mesena recruits its only eligible monster at chain link two', () => {
  const pending = chainMesenaToMedius();
  expect(pending.chain?.links.map(row => row.link.effect.konamiId)).toEqual([21419, 21486]);
  const eligible = pending.cards.filter(card => card.location.zone === 'deck');
  expect(eligible.map(card => card.identity)).toEqual([{ kind: 'known', konamiId: 21423 }]);
  const beast = eligible[0], zone = monster(beast, 1);
  const effect = reference(21423, 'fusion-only-from-extra');
  const entry = getEffect(21423, effect.effectKey).clauses[0];
  if (entry.capability !== 'supported' || entry.action.kind !== 'restrict') throw new Error('Expected field restriction');
  const ready = valueOf(resolveEffect(pass(pending), [
    { ...clause('recruit', 'resolution'), choices: [
      { kind: 'option', choiceKey: 'recruit-kind', optionKey: 'artmage' }], },
    clause('recruit-artmage', 'resolution', summon(beast, zone, 'special')),
    skip('recruit-named'),
    { ...clause(entry.key, 'resolution', { kind: 'applyRestriction', restriction: {
      id: 'beast-limit', definition: entry.action.restriction, player: 'self', startsAt: 'node:resolve-link:mesena',
      source: { instanceId: beast.instanceId, location: zone } } }), effect },
    clause('protect-fusion', 'resolution'), clause('shuffle-after-recruit-artmage', 'resolution', shuffle),
    skip('shuffle-after-recruit-named'),
  ], true));
  expect(ready.chain?.links.map(row => row.status)).toEqual(['pending', 'resolved']);
  expect(ready.players.self.remainingDeckCount).toBe(0);
  const outcomes = getEffect(21419, 'on-summon').clauses.map(entry =>
    entry.key === 'select' ? failClause(entry.key) : skip(entry.key));
  const resolved = resolveEffect(ready, outcomes);
  expect(resolved).toMatchObject({ ok: true, resolution: 'normal' });
  expect(valueOf(resolved).cards).toEqual(ready.cards);
});

it('reveals the Medius search to both players and requires a rule shuffle before the Fine Melt draw', () => {
  const board = startBoard([21419, 21420, 21421, 21422, 21465], [21486, 21423, 21469]);
  const deck = board.cards.filter(card => card.location.zone === 'deck');
  const field = { zone: 'fieldSpell', player: 'self', controller: 'self', face: 'up', position: 'spellTrap',
    occurrenceId: 'occurrence:academy' } as const;
  const ordered = valueOf(applyOperations(board, [move(board.cards[4], field, 'place', 'rule'),
    { kind: 'shuffle', player: 'self', outcome: 'specified',
    order: { knownTop: deck.map(card => card.instanceId), unordered: [], knownBottom: [] } }], { ...context, catalog }));
  const ready = pass(openMedius(ordered));
  expect(ready.players.self.recordedDeckOrder?.knownTop[0]).toBe(deck[0].instanceId);
  const beast = deck[1];
  const select = selectCard('select', 'resolution', 'monster', beast);
  const outcomes: ClauseOutcome[] = [{ ...select, choices: [...select.choices,
    { kind: 'option', choiceKey: 'destination', optionKey: 'hand' }] },
    clause('add', 'resolution', move(beast, { zone: 'hand', player: 'self' }, 'addToHand', 'effect'))];
  const inHand = { instanceId: beast.instanceId, location: { zone: 'hand', player: 'self' } } as const;
  const reveal = clause('reveal-added-monster', 'resolution', { kind: 'reveal', card: inHand, toPlayer: 'opponent' });
  const recordSearch = (shuffleOutcome: ClauseOutcome) => [...outcomes, reveal, skip('summon'),
    shuffleOutcome, skip('shuffle-after-summon')];
  const failedShuffle = { ...failClause('shuffle-after-add'), code: 'shuffle-failed', reason: 'シャッフルできませんでした。' };
  const complete = recordSearch(clause('shuffle-after-add', 'resolution', shuffle));
  const concealed = complete.map(row => {
    if (row.clauseKey === 'add') return { ...failClause('add'), operations: row.operations };
    return ['shuffle-after-add', 'reveal-added-monster'].includes(row.clauseKey) ? skip(row.clauseKey) : row;
  });
  expect(resolveEffect(ready, concealed)).toMatchObject({ ok: false, diagnostic: { clauseKey: 'add' } });
  const recruitment = [
    { ...select, choices: [...select.choices, { kind: 'option', choiceKey: 'destination', optionKey: 'summon' } as const] },
    skip('add'), skip('reveal-added-monster'),
    { ...failClause('summon'), operations: [summon(beast, monster(beast, 1), 'special')] },
    installBeast(beast, 1, 'node:resolve-link:medius', 'resolution'),
    skip('shuffle-after-add'), skip('shuffle-after-summon'),
  ];
  expect(resolveEffect(ready, recruitment)).toMatchObject({ ok: false,
    diagnostic: { code: 'clause-outcome-invalid', clauseKey: 'summon' } });

  for (const key of ['reveal-added-monster', 'shuffle-after-add']) {
    expect(resolveEffect(ready, complete.filter(c => c.clauseKey !== key))).toMatchObject({
      ok: false, diagnostic: { code: 'clause-missing', clauseKey: key } });
  }
  const shownToSelf = complete.map(entry => entry === reveal ? clause(entry.clauseKey, 'resolution',
    { kind: 'reveal', card: inHand, toPlayer: 'self' }) : entry);
  for (const manual of [false, true]) {
    expect(resolveEffect(ready, recordSearch(failedShuffle), manual)).toMatchObject({ ok: false,
      diagnostic: { code: 'clause-outcome-invalid', clauseKey: 'shuffle-after-add' } });
    expect(resolveEffect(ready, shownToSelf, manual)).toMatchObject({ ok: false,
      diagnostic: { code: 'clause-operation-invalid', clauseKey: 'reveal-added-monster' } });
  }
  const resolved = valueOf(resolveEffect(ready, complete));
  expect(resolved.cards.find(card => card.instanceId === beast.instanceId)).toMatchObject({
    ...inHand, knownTo: expect.arrayContaining(['self', 'opponent']) });
  expect(resolved.players.self.recordedDeckOrder).toMatchObject({ knownTop: [], unordered: [deck[0].instanceId, deck[2].instanceId] });
  for (const viewer of ['self', 'opponent'] as const) {
    expect(resolved.players.self.deckKnowledgeByViewer[viewer]).toEqual(resolved.players.self.recordedDeckOrder);
  }
  const open = finishChain(resolved), student = open.cards[1];
  const pending = valueOf(applyNode(open, activateEffect(open, student, reference(21420, 'summon-and-draw'), 'draw'), catalog));
  const draw = valueOf(resolveEffect(pass(pending), [clause('summon', 'resolution', summon(student, monster(student, 1), 'special')),
    clause('draw', 'resolution', { kind: 'draw', player: 'self', results: [
      { kind: 'unknown', resultId: 'instance:draw', candidates: [deck[0].instanceId, deck[2].instanceId] },
    ] })]));
  expect(draw.cards.find(card => card.instanceId === 'instance:draw')?.identity).toMatchObject({
    kind: 'unresolved', candidates: expect.arrayContaining([deck[0].instanceId, deck[2].instanceId]) });
});

it('opens or chains Beast ② on either Main Phase and shares its once-per-turn use', () => {
  const original = startBoard([21419, 21423, 21422, 21420, 21465]);
  const placed = placeBeast(original, original.cards[1], 1);
  const beast = placed.cards[1];
  const ref = reference(21423, 'fusion-summon');
  for (const phase of ['main1', 'main2'] as const) {
    for (const turnPlayer of ['self', 'opponent'] as const) {
      const board = { ...placed, phase, turnPlayer };
      const first = valueOf(applyNode(board, activateEffect(board, beast, ref, 'fusion'), catalog));
      expect(first.chain?.links).toHaveLength(1);
      expect(applyNode(first, activateEffect(first, beast, ref, 'second'), catalog)).toMatchObject({
        ok: false, diagnostic: { code: 'usage-limit-reached' } });
    }
  }
  const waiting = openMedius(placed);
  const chained = valueOf(applyNode(waiting, activateEffect(waiting, beast, ref, 'fusion'), catalog));
  expect(chained.chain?.links).toHaveLength(2);
  for (const state of [placed, waiting]) {
    const battle = { ...state, phase: 'battle' as const };
    expect(applyNode(battle, activateEffect(battle, beast, ref, 'invalid'), catalog))
      .toMatchObject({ ok: false, diagnostic: { code: 'effect-timing-invalid' } });
  }
});

it('keeps both pinned Beast timing variants and their shared usage', () => {
  const opening = startBoard([21419, 21423, 21421, 21422, 21420]);
  const placed = placeBeast(opening, opening.cards[1], 1);
  const beast = placed.cards[1], waiting = openMedius(placed);
  const open = reference(21423, 'fusion-summon-open', '1'), response = reference(21423, 'fusion-summon', '1');
  const attempt = (state: GameState, ref: EffectReference, id: string) =>
    applyNode(state, activateEffect(state, beast, ref, id), catalog);
  expect(attempt(placed, response, 'closed')).toMatchObject({ ok: false, diagnostic: { code: 'effect-timing-invalid' } });
  expect(attempt(waiting, open, 'closed')).toMatchObject({ ok: false, diagnostic: { code: 'effect-timing-invalid' } });
  expect(attempt(waiting, response, 'old-response')).toMatchObject({ ok: true });
  const opened = valueOf(attempt(placed, open, 'old-open'));
  for (const ref of [response, reference(21423, 'fusion-summon')]) {
    expect(attempt(opened, ref, 'reuse')).toMatchObject({ ok: false, diagnostic: { code: 'usage-limit-reached' } });
  }
});

it('resolves Beast ② after Ghost Ogre removes one of its only two Fusion Materials', () => {
  const initial = startBoard([21423, 21421, 21465, 21469, 21486], [], [22138]);
  const placed = placeBeast(initial, initial.cards[0], 0);
  const beast = placed.cards[0], effect = reference(21423, 'fusion-summon');
  const first = valueOf(applyNode(placed, activateEffect(placed, beast, effect, 'fusion'), catalog));
  const materials = (board: GameState) => board.cards.filter(card => card.identity.kind === 'known'
    && (card.location.zone === 'monster' || card.location.zone === 'hand')
    && [21423, 21421].includes(card.identity.konamiId)).map(card => card.instanceId);
  expect(materials(first)).toEqual([beast.instanceId, placed.cards[1].instanceId]);
  expect(first.cards.filter(card => card.location.zone === 'extra').map(card => card.identity))
    .toEqual([{ kind: 'known', konamiId: 22138 }]);
  const ogre = { instanceId: 'instance:ogre', owner: 'opponent', identity: { kind: 'known', konamiId: 11708 },
    location: { zone: 'hand', player: 'opponent' } } as const;
  const reply = activateEffect(first, ogre, reference(11708, 'quick-response'), 'ogre',
    [clause('hand-cost', 'activation', move(ogre, { zone: 'graveyard', player: 'opponent' }, 'send', 'cost'))], 'opponent');
  const second = valueOf(applyNode(first, { ...reply, premises: [{ kind: 'introduce', cards: [ogre], assumptions: [], evidenceIds: [] }] }, catalog));
  const choice = selectCard('identify-source', 'resolution', 'activated-card', beast);
  const ready = valueOf(resolveEffect(pass(second), [
    { ...choice, choices: [...choice.choices, { kind: 'option', choiceKey: 'destination', optionKey: 'graveyard' }] },
    clause('response', 'resolution', move(beast, graveyard, 'destroy', 'effect')), skip('destroy-to-extra'),
  ]));
  expect(ready.chain?.links.map(row => row.status)).toEqual(['pending', 'resolved']);
  expect(ready.cards.find(card => card.instanceId === beast.instanceId)?.location).toEqual(graveyard);
  expect(materials(ready)).toEqual([placed.cards[1].instanceId]);
  const unavailable = getEffect(21423, effect.effectKey).clauses.map(entry =>
    entry.key === 'verify-materials' ? failClause(entry.key) : skip(entry.key));
  const settled = resolveEffect(ready, unavailable, true);
  expect(settled).toMatchObject({ ok: true, resolution: 'normal' });
  expect(valueOf(settled).cards).toEqual(ready.cards);
});

it('rejects Ghost Ogre against hand-activated Ash and allows a no-op after Medius leaves', () => {
  const initial = startBoard([21419, 12950, 21423, 21420, 21422], [22520], [21443]);
  const first = openMedius(placeBeast(initial, initial.cards[2], 1));
  const ash = first.cards[1];
  const second = valueOf(applyNode(first, activateEffect(first, ash, reference(12950, 'quick-response'), 'ash',
    [clause('hand-cost', 'activation', move(ash, graveyard, 'discard', 'cost'))]), catalog));
  const original = structuredClone(second);
  expect(respondWithOgre(second)).toMatchObject({ ok: false, status: '条件を満たさない',
    diagnostic: { code: 'response-source-invalid' } });
  expect(second).toEqual(original);
  const departed = (state: GameState) => valueOf(applyOperations(state,
    [move(state.cards[0], graveyard, 'destroy', 'effect')], { ...context, catalog }));
  expect(respondWithOgre(departed(first))).toMatchObject({ ok: false });
  const pending = valueOf(respondWithOgre(first));
  const outcomes = [failClause('identify-source'), skip('response'), skip('destroy-to-extra')];
  expect(resolveEffect(pass(pending), outcomes)).toMatchObject({ ok: false });
  const beast = pending.cards[2], materials = [beast, pending.cards[0]];
  const fusion = pending.cards.find(card => card.location.zone === 'extra')!;
  const third = valueOf(applyNode(pending, activateEffect(pending, beast, reference(21423, 'fusion-summon'), 'fusion'), catalog));
  const gone = valueOf(resolveEffect(pass(third), [
    { ...clause('verify-materials', 'resolution'), choices: [{ kind: 'option', choiceKey: 'recipe', optionKey: 'artmage-pair' }] },
    { ...clause('verify-fusion-materials', 'resolution'), effect: reference(21443, 'fusion-materials') },
    { ...clause('artmage-pair', 'resolution', summon(fusion, monster(fusion), 'fusion',
      materials.map(({ instanceId, location }) => ({ card: { instanceId, location }, to: graveyard })))),
      choices: [{ kind: 'cards', choiceKey: 'artmage-pair-materials', cards: materials.map(card => card.instanceId) }] },
    skip('nerva-trio'), skip('other-materials'),
  ], true));
  expect(gone.cards[0].location).toEqual(graveyard);
  const resolved = resolveEffect(gone, outcomes);
  expect(resolved).toMatchObject({ ok: true, resolution: 'normal', judgment: { status: '合法' } });
  expect(valueOf(resolved).cards).toEqual(gone.cards);
  expect(valueOf(resolved).chain?.links[0].status).toBe('pending');
});

it('binds response choices, presence and destruction to a Field Spell placed from hand', () => {
  const board = startBoard([21465, 21419, 21423, 21421, 21422]);
  const field = { zone: 'fieldSpell', player: 'self', controller: 'self', position: 'spellTrap',
    occurrenceId: 'occurrence:field', face: 'up' } as const;
  const first = valueOf(applyNode(board, activateSpellTrap(board, board.cards[0],
    reference(21465, 'activate-field-spell'), 'field', field), catalog));
  expect(respondWithOgre(first)).toMatchObject({ ok: false, diagnostic: { code: 'response-source-invalid' } });

  const ref = reference(21419, 'on-summon');
  const selector = { zones: ['fieldSpell'], side: 'either', relation: 'triggerSource' };
  const check = { key: 'present', phase: 'resolution', isMandatory: true, capability: 'supported',
    choices: [], evidenceId: 'example', action: { kind: 'checkPresence', subject: 'triggerSource' } };
  const remove = { ...check, key: 'remove', requiresApplied: 'present',
    action: { kind: 'move', selector, to: 'graveyard', reason: 'destroy', cause: 'effect' } };
  const negate = { ...check, key: 'negate', action: { kind: 'negateActivation', link: 'respondedLink' } };
  const choose = { ...check, key: 'select', phase: 'activation', action: { kind: 'choose' },
    choices: [{ kind: 'cards', key: 'source', selector, minimum: 1, maximum: 1 }] };
  const extended = valueOf(decodeCatalog({ ...catalog, cards: catalog.cards.map(card => card.konamiId !== ref.konamiId ? card
    : { ...card, effects: card.effects.map(effect => effect.effectKey !== ref.effectKey ? effect : {
      ...effect, activationContract: { obligation: 'optional', requirement: { kind: 'none' },
        evidenceIds: ['card-21419'] }, clauses: [choose, negate, check, remove], conditions: [], usage: [], timing: { phases: ['main1'], opportunity: 'linkResponse' } }) }) }));
  const selected = selectCard('select', 'activation', 'source', first.cards[0]);
  const response = activateEffect(first, first.cards[1], ref, 'response', [selected]);
  const second = valueOf(applyNode(first, { ...response, usageTransitions: [] }, extended));
  const ready = valueOf(decodeGameState(JSON.parse(JSON.stringify(pass(second)))));
  const resolve = (state: GameState, clauses: ClauseOutcome[]) => {
    const node = step(state, 'node:resolve', { kind: 'resolve', chainId: 'chain:field', linkId: 'link:response' },
      { clauses: [clause('negate', 'resolution', { kind: 'negateActivation', linkId: 'link:field' }), ...clauses] });
    return applyNode(state, { ...node, versions: { ...node.versions, definitions: [ref] } }, extended);
  };
  const destroy = (state: GameState) => resolve(state, [clause('present', 'resolution'),
    clause('remove', 'resolution', move(state.cards[0], graveyard, 'destroy', 'effect'))]);
  const absent = [failClause('present'), skip('remove')];
  expect(resolve(ready, absent)).toMatchObject({ ok: false });
  const removed = valueOf(destroy(ready));
  expect(removed.chain?.links[0].status).toBe('activationNegated');
  expect(removed.cards[0].location).toEqual(graveyard);
  const returned = valueOf(applyOperations(ready, [move(ready.cards[0], graveyard, 'destroy', 'effect'),
    move({ instanceId: ready.cards[0].instanceId, location: graveyard }, { ...field, occurrenceId: 'occurrence:back' },
      'place', 'effect')], { ...context, catalog: extended }));
  expect(destroy(returned)).toMatchObject({ ok: false });
  expect(resolve(returned, absent)).toMatchObject({ ok: true, judgment: { status: '合法' } });
});

it.each([
  ['monster', 'down', true], ['monster', 'up', true], ['fieldSpell', 'down', false], ['fieldSpell', 'up', true],
] as const)('checks Ghost Ogre against an effect activated in %s while %s', (zone, face, eligible) => {
  const sourceId = zone === 'monster' ? 21419 : 21465;
  const board = startBoard([sourceId, 21423, 21420, 21421, 21422]);
  const source = board.cards[0];
  const field = zone === 'monster' ? { ...monster(source), face, position: 'defense' as const }
    : { zone, player: 'self', controller: 'self', position: 'spellTrap', occurrenceId: 'occurrence:spell', face } as const;
  const placement = field.zone === 'monster' ? summon(source, field, 'normal') : move(source, field, 'place', 'rule');
  const placed = valueOf(applyOperations(board, [placement], { ...context, catalog }));
  const ref = reference(sourceId, zone === 'monster' ? 'on-summon' : 'declare-and-search');
  // 発動元の比較だけを試すため、先行リンクには発動コストのないテスト用の効果を使う。
  const flip = field.zone === 'fieldSpell' && face === 'down';
  const conditions = zone === 'monster' && face === 'down' ? [{ kind: 'present', minimum: 1,
    selector: { side: 'actor', zones: ['monster'], face: 'down', relation: 'effectSource' } }] : [];
  const flipClause = { key: 'flip', phase: 'activation', isMandatory: true, choices: [], evidenceId: 'qa-191',
    capability: 'supported', action: { kind: 'move', reason: 'place', cause: 'rule', to: 'fieldSpell',
      selector: { side: 'actor', zones: ['fieldSpell'], relation: 'effectSource' } } };
  const definitions = valueOf(decodeCatalog({ ...catalog, cards: catalog.cards.map(card => card.konamiId !== sourceId ? card
    : { ...card, effects: card.effects.map(effect => effect.effectKey !== ref.effectKey ? effect : {
      ...effect, activationContract: { obligation: 'optional', requirement: { kind: 'none' },
        evidenceIds: [`card-${sourceId}`] }, usage: [], conditions, clauses: flip ? [flipClause] : [], timing: { phases: ['main1'], opportunity: 'open' } }) }) }));
  const first = activateEffect(placed, placed.cards[0], ref, 'field-source', flip ? [
    clause('flip', 'activation', move(placed.cards[0], { ...field, face: 'up' }, 'place', 'rule'))] : []);
  const pending = valueOf(applyNode(placed, { ...first, usageTransitions: [] }, definitions));
  const response = respondWithOgre(pending, definitions);
  if (!eligible) {
    expect(response).toMatchObject({ ok: false, diagnostic: { code: 'response-source-invalid' } });
    return;
  }
  const chosen = selectCard('identify-source', 'resolution', 'activated-card', placed.cards[0]);
  const result = resolveEffect(pass(valueOf(response)), [
    { ...chosen, choices: [...chosen.choices, { kind: 'option', choiceKey: 'destination', optionKey: 'graveyard' }] },
    clause('response', 'resolution', move(placed.cards[0], graveyard, 'destroy', 'effect')), skip('destroy-to-extra'),
  ]);
  expect(valueOf(result).cards[0].location).toEqual(graveyard);
});

it('binds a Field Spell activation from hand to its placed occurrence through JSON', () => {
  const ref = reference(21465, 'activate-field-spell');
  const extended = valueOf(decodeCatalog({ ...catalog, cards: catalog.cards.map(card => card.konamiId !== ref.konamiId ? card
    : { ...card, effects: card.effects.map(effect => effect.effectKey !== ref.effectKey ? effect : {
      ...effect, clauses: [...effect.clauses, { key: 'present', phase: 'resolution', isMandatory: true,
        capability: 'supported', action: { kind: 'checkPresence', subject: 'faceUpSourceInZone' },
        choices: [], evidenceId: 'field-spell-at-resolution' }] }) }) }));
  const start = startBoard([21465, 21419, 21423, 21421, 21422]), source = start.cards[0];
  const field = { zone: 'fieldSpell', player: 'self', controller: 'self', position: 'spellTrap',
    occurrenceId: 'occurrence:activation', face: 'up' } as const;
  const node = activateSpellTrap(start, source, ref, 'field', field);
  const ready = valueOf(decodeGameState(JSON.parse(JSON.stringify(pass(valueOf(applyNode(start, node, extended)))))));
  expect(ready.chain?.links[0].link.source.location.zone).toBe('hand');
  const check = (state: GameState, outcome: ClauseOutcome) => {
    const row = step(state, 'node:resolve-field', { kind: 'resolve', chainId: 'chain:field', linkId: 'link:field' }, { clauses: [outcome] });
    return applyNode(state, { ...row, versions: { ...row.versions, definitions: [ref] } }, extended);
  };
  const present = clause('present', 'resolution'), failed = failClause('present');
  const left = valueOf(applyOperations(ready, [move(ready.cards[0], graveyard, 'destroy', 'effect')], { ...context, catalog: extended }));
  const returned = valueOf(applyOperations(left, [move(left.cards[0], { ...field, occurrenceId: 'occurrence:return' },
    'place', 'effect')], { ...context, catalog: extended }));
  expect(check(ready, present)).toMatchObject({ ok: true, judgment: { status: '合法' } });
  expect(check(ready, failed)).toMatchObject({ ok: false });
  for (const state of [left, returned]) {
    expect(check(state, present)).toMatchObject({ ok: false });
    expect(check(state, failed)).toMatchObject({ ok: true, judgment: { status: '合法' } });
  }
  const negated = valueOf(applyOperations(ready, [{ kind: 'negateInstance', duration: 'endOfTurn',
    occurrence: { instanceId: source.instanceId, occurrenceId: field.occurrenceId } }], { ...context, catalog: extended }));
  expect(check(negated, present)).toMatchObject({ ok: false });
  expect(check(negated, { ...present, status: 'skipped', code: 'instance-effects-negated', reason: '無効になりました。' }))
    .toMatchObject({ ok: true, resolution: 'instanceNegated' });
});

it.each([21465, 21469])('rejects face-down activation of spell %i', konamiId => {
  const state = startBoard([konamiId, 21419, 21423, 21421, 21422], [21465]);
  const card = state.cards[0], isFieldSpell = konamiId === 21465;
  const ref = reference(konamiId, isFieldSpell ? 'activate-field-spell' : 'place-or-search');
  for (const face of ['down', 'up'] as const) {
    const field = { player: 'self', controller: 'self', occurrenceId: 'occurrence:spell', position: 'spellTrap', face } as const;
    const to = isFieldSpell ? { ...field, zone: 'fieldSpell' as const } : { ...field, zone: 'spellTrap' as const, slot: 0 };
    const node = activateSpellTrap(state, card, ref, 'spell', to);
    const result = applyNode(state, node, catalog);
    if (face === 'up') expect(result.ok).toBe(true);
    else expect(result).toMatchObject({ ok: false, diagnostic: { code: 'selector-mismatch', clauseKey: 'check-face-up-activation' } });
  }
});

it.each(['open', 'response'])('checks face-up Impermanence activation at the %s opportunity', opportunity => {
  const initial = startBoard([21419, 21420, 21421, 21422, 21465], [21423]);
  const board = opportunity === 'response' ? openMedius(initial) : valueOf(applyOperations(initial,
    [summon(initial.cards[0], monster(initial.cards[0]), 'normal')], { ...context, catalog }));
  const source = { instanceId: 'instance:impermanence', identity: { kind: 'known', konamiId: 13631 },
    owner: 'opponent', location: { zone: 'hand', player: 'opponent' } } as const;
  const ref = reference(13631, 'negate-monster');
  for (const face of ['down', 'up'] as const) {
    const to = { zone: 'spellTrap', slot: 0, position: 'spellTrap', face, player: 'opponent', controller: 'opponent',
      occurrenceId: 'occurrence:trap' } as const;
    const node = activateSpellTrap(board, source, ref, 'trap', to, 'opponent', board.cards[0]);
    const result = applyNode(board, { ...node, premises: [{ kind: 'introduce', cards: [source], assumptions: [], evidenceIds: [] }] }, catalog);
    if (face === 'down') expect(result).toMatchObject({ ok: false, diagnostic: { code: 'selector-mismatch' } });
    else expect(valueOf(result).chain?.links).toHaveLength(opportunity === 'open' ? 1 : 2);
  }
});

it.each([
  [21469, 'place-or-search', false], [13631, 'negate-monster', false],
  [13631, 'negate-monster', true], [21486, 'recruit-and-protect', true],
] as const)('checks Set slot and applicable Set-turn rules for %i/%s', (konamiId, key, response) => {
  const initial = startBoard([21419, konamiId, 21420, 21465, 21422],
    konamiId === 21469 ? [21423, 21465] : [21423]);
  const target = initial.cards[2];
  const opposingZone = { ...monster(target), player: 'opponent', controller: 'opponent' } as const;
  const field = valueOf(applyOperations(initial, [summon(target, opposingZone, 'special')], { ...context, catalog }));
  const placed = setSpellTrap(field, field.cards[1]);
  const isTrap = konamiId !== 21469;
  for (const state of [placed, nextOwnMainPhase(placed)]) {
    const board = response ? openMedius(state) : state;
    const source = board.cards[1];
    if (source.location.zone !== 'spellTrap') throw new Error('Expected Set card');
    for (const slot of [source.location.slot, source.location.slot + 1]) {
      const to = { ...source.location, slot, face: 'up' } as const;
      const node = activateSpellTrap(board, source, reference(konamiId, key), 'activate-set', to, 'self',
        konamiId === 13631 ? board.cards[2] : undefined);
      const result = applyNode(board, node, catalog, 'commit');
      if (slot !== source.location.slot) {
        expect(result).toMatchObject({ ok: false, diagnostic: { code: 'set-slot-invalid' } });
      } else if (isTrap && state.turn === placed.turn) {
        expect(result).toMatchObject({ ok: false, diagnostic: { code: 'set-turn-invalid' } });
      } else {
        expect(valueOf(result).cards.find(card => card.instanceId === source.instanceId)?.location).toEqual(to);
        expect(valueOf(result).manualNodeIds).toEqual([]);
      }
    }
  }
});

function chainMesenaToMedius() {
  const board = startBoard([21419, 21486, 21422, 21421, 21420], [21423, 21469]);
  const placed = setSpellTrap(board, board.cards[1]);
  const turnDraw = placed.cards.find(card => card.identity.kind === 'known' && card.identity.konamiId === 21469)!;
  const next = nextOwnMainPhase(placed, turnDraw);
  expect(next.cards.find(card => card.instanceId === turnDraw.instanceId)?.location.zone).toBe('hand');
  expect(next.cards.filter(card => card.location.zone === 'deck').map(card => card.identity)).toEqual([
    { kind: 'known', konamiId: 21423 },
  ]);
  const first = openMedius(next);
  expect(first.turn).toBe(placed.turn + 2);
  const trap = first.cards[1];
  if (trap.location.zone !== 'spellTrap') throw new Error('Expected Set Mesena');
  const node = activateSpellTrap(first, trap, reference(21486, 'recruit-and-protect'), 'mesena', { ...trap.location, face: 'up' });
  return valueOf(applyNode(first, node, catalog));
}

it('binds Ash at chain link three to the immediately preceding link', () => {
  const second = chainMesenaToMedius();
  const ash = { instanceId: 'instance:ash', owner: 'opponent', identity: { kind: 'known', konamiId: 12950 },
    location: { zone: 'hand', player: 'opponent' } } as const;
  const third = activateEffect(second, ash, reference(12950, 'quick-response'), 'ash',
    [clause('hand-cost', 'activation', move(ash, { zone: 'graveyard', player: 'opponent' }, 'discard', 'cost'))], 'opponent');
  const ready = pass(valueOf(applyNode(second, { ...third,
    premises: [{ kind: 'introduce', cards: [ash], assumptions: [], evidenceIds: [] }] }, catalog)));
  for (const linkId of ['link:medius', 'link:mesena'] as const) {
    const outcomes = [clause('identify-response-link', 'resolution'), clause('response', 'resolution', { kind: 'negateEffect', linkId })];
    const result = resolveEffect(ready, outcomes);
    if (linkId === 'link:medius') {
      expect(result).toMatchObject({ ok: false, diagnostic: { code: 'clause-operation-invalid', clauseKey: 'response' } });
    } else {
      expect(result).toMatchObject({ ok: true, judgment: { status: '合法', scope: 'clause' } });
      expect(valueOf(result).chain?.links.map(entry => entry.status)).toEqual(['pending', 'effectNegated', 'resolved']);
    }
  }
});

it('replays a two-node T13 archive pinned to negate-monster-open after the Normal Summon', () => {
  const ids = [21419, 21421, 21422, 21420, 21465];
  const deck = { ...fullDeck, mainTotal: ids.length, entries: { main: ids.map(konamiId => ({ konamiId, copies: 1 })),
    side: [], extra: [] } };
  const { opening, state } = start(deck, specify(ids.map(konamiId => ({ kind: 'card', konamiId }))));
  const normal = step(state, 'node:summon', { kind: 'procedure', opens: { id: 'window:summon', kind: 'afterProcedure' } },
    { clauses: [clause('summon', 'procedure', summon(state.cards[0], monster(state.cards[0]), 'normal'))] });
  const first = { ...normal, versions: { ...normal.versions, definitions: [] } };
  const summoned = valueOf(applyNode(state, first, catalog));
  const source = { instanceId: 'instance:trap', owner: 'opponent', identity: { kind: 'known', konamiId: 13631 },
    location: { zone: 'hand', player: 'opponent' } } as const;
  const field = { zone: 'spellTrap', slot: 0, position: 'spellTrap', face: 'up', player: 'opponent', controller: 'opponent',
    occurrenceId: 'occurrence:trap' } as const;
  const pin = reference(13631, 'negate-monster-open', '1');
  const reply = activateSpellTrap(summoned, source, pin, 'trap', field, 'opponent', summoned.cards[0]);
  const second: ExecutableNode = { ...reply, versions: { ...reply.versions, evaluator: '1' }, premises: [{ kind: 'introduce', cards: [source], evidenceIds: [], assumptions: [] }] };
  const branch: Branch = { id: 'branch:trap', revision: '1', openingId: opening.id, context: deck.context,
    tip: second.id, fork: null, criticalWindows: [], memo: [], goal: { description: '', deadline: '', result: 'unassessed' } };
  const archive = readSaved(writeArchive(branch, { decks: [deck], openings: [opening], nodes: [saveNode(first), saveNode(second)],
    evidence: catalog.evidence }));
  const originalData = { ...data, evidence: data.evidence.filter(entry =>
    !['supplement-16516', 'confirm-before-set', 'qa-23996', 'qa-24163', 'qa-20585', 'qa-24162', 'qa-15063',
      'qa-22086', 'qa-20586', 'qa-24226', 'chain-speed-rule', 'qa-15748-t91',
      'p24-mesena-activation', 'mesena-return-destinations'].includes(entry.id)), cards: data.cards.map(card => {
    const { previousEffects, isCounterTrap: _counterTrap, isFieldSpell: _fieldSpell, ...current } = card;
    const [, pins] = originalPins.find(([id]) => id === card.konamiId)!;
    return { ...current, effects: (pins as string[][]).map(([key, version]) =>
      [...card.effects, ...previousEffects ?? []].find(effect => effect.effectKey === key && effect.revision === version)) };
  }) };
  // 9d62764:data/catalog/artmage.json を JSON.stringify した値と照合する。
  expect(createHash('sha256').update(JSON.stringify(originalData)).digest('hex')).toBe('99f3c934a5f49ea0e3f02143e2cab66970738e1c528b14d149a394248ce4b34c');
  const original = valueOf(decodeCatalog(originalData));
  const replay = valueOf(replayBranch(archive, branch, catalog));
  expect(valueOf(replayBranch(archive, branch, original))).toEqual(replay);
  expect(replay.path.map(node => node.id)).toEqual([first.id, second.id]);
  expect(replay.state.chain?.links[0]).toMatchObject({ link: { effect: pin },
    respondsTo: { kind: 'afterProcedure', id: 'window:summon' }, activationPlacement: field });
  for (const definitions of [original, catalog]) {
    expect(applyNode(summoned, second, definitions, 'commit')).toMatchObject({
      ok: false, diagnostic: { code: 'effect-timing-invalid' } });
    const current = { ...second, versions: { ...reply.versions } };
    expect(applyNode(summoned, current, definitions)).toMatchObject({
      ok: false, diagnostic: { code: 'effect-timing-invalid' } });
  }
});

it('replays the pinned manual Medius recruitment without retroactively requiring a Beast installation', () => {
  const ids = [21419, 21420, 21421, 21422, 21465, 21423];
  const deck = { ...fullDeck, mainTotal: ids.length, entries: { main: ids.map(konamiId => ({ konamiId, copies: 1 })),
    extra: [], side: [] } };
  const opening = start(deck, specify(ids.slice(0, 5).map(konamiId => ({ kind: 'card', konamiId }))));
  const records: HistoryNode[] = [];
  let board = opening.state;
  function record(node: ExecutableNode, definitions: EffectReference[]) {
    const old = { ...node, versions: { ...node.versions, evaluator: '1', definitions } };
    const result = applyNode(board, old, catalog, 'replay');
    board = valueOf(result);
    if (result.ok) records.push(saveNode(result.executable));
  }
  const source = board.cards[0];
  record(step(board, 'node:summon', { kind: 'procedure', opens: { id: 'window:summon', kind: 'afterProcedure' } },
    { clauses: [clause('normal', 'procedure', summon(source, monster(source), 'normal'))] }), []);
  const pin = reference(21419, 'on-summon', '2');
  record(activateEffect(board, board.cards[0], pin, 'medius'), [pin]);
  record(step(board, 'node:pass', { kind: 'pass', window: board.window! }), []);
  const beast = board.cards.at(-1)!;
  const select = selectCard('select', 'resolution', 'monster', beast);
  const node = step(board, 'node:resolve', { kind: 'resolve', linkId: 'link:medius', chainId: 'chain:medius' }, {
    clauses: [{ ...select, choices: [...select.choices, { kind: 'option', choiceKey: 'destination', optionKey: 'summon' }] },
      skip('add'), skip('reveal-added-monster'), clause('summon', 'resolution', summon(beast, monster(beast, 1), 'special')),
      clause('check-field-entry', 'resolution'), skip('shuffle-after-add'), failClause('shuffle-after-summon'),
      clause('check-search-shuffle', 'resolution'), skip('check-reveal-recipient')],
  });
  record(manualRecord(node, ['supplement-21423', 'shuffle-after-search']), [pin]);
  const branch: Branch = { id: 'branch:legacy', revision: '1', openingId: opening.opening.id, context: deck.context,
    tip: node.id, fork: null, criticalWindows: [], memo: [] };
  const archive = readSaved(writeArchive(branch, { decks: [deck], openings: [opening.opening], nodes: records,
    evidence: catalog.evidence }));
  const replay = valueOf(replayBranch(archive, branch, catalog));
  expect(replay.state.manualNodeIds).toEqual([node.id]);
  expect(replay.state.restrictions).toEqual([]);
  expect(valueOf(archive.nodes.at(-1)!.historical).labels).toContain('手動処理');
  expect(replay.path.at(-1)?.processing).toMatchObject({ manualClauses: [
    { clauseKey: 'check-field-entry', effect: pin }, { clauseKey: 'check-search-shuffle', effect: pin }] });
});

it('reopens an archived manual Ash resolution with its original revision and labels', () => {
  const old = { ...reference(12950, 'quick-response'), revision: '2' };
  const card = catalog.cards.find(entry => entry.konamiId === old.konamiId)!;
  const original = valueOf(decodeCatalog({ ...catalog, cards: catalog.cards.map(entry =>
    entry === card ? { ...card, effects: card.previousEffects, previousEffects: undefined } : entry) }));
  const ids = [21419, 21421, 21422, 21420, 21465, 21423];
  const deck = { ...fullDeck, mainTotal: ids.length, entries: { main: ids.map(konamiId => ({ konamiId, copies: 1 })),
    side: [], extra: [] } };
  const { opening, state } = start(deck, specify(ids.slice(0, 5).map(konamiId => ({ kind: 'card', konamiId }))));
  const records: HistoryNode[] = [];
  let board = state;
  function record(node: ExecutableNode) {
    const result = applyNode(board, node, original, 'commit');
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostic));
    records.push(saveNode(result.executable));
    board = result.value;
  }
  const summonNode = step(board, 'node:summon', { kind: 'procedure', opens: { id: 'window:summon', kind: 'afterProcedure' } },
    { clauses: [clause('summon', 'procedure', summon(board.cards[0], monster(board.cards[0]), 'normal'))] });
  record({ ...summonNode, versions: { ...summonNode.versions, definitions: [] } });
  record(activateEffect(board, board.cards[0], reference(21419, 'on-summon'), 'medius'));
  const ash = { instanceId: 'instance:ash', owner: 'opponent', identity: { kind: 'known', konamiId: 12950 },
    location: { zone: 'hand', player: 'opponent' } } as const;
  const answer = activateEffect(board, ash, old, 'ash',
    [clause('hand-cost', 'activation', move(ash, { zone: 'graveyard', player: 'opponent' }, 'discard', 'cost'))], 'opponent');
  record({ ...answer, premises: [{ kind: 'introduce', cards: [ash], assumptions: [], evidenceIds: [] }] });
  const passNode = step(board, 'node:pass', { kind: 'pass', window: board.window! }, { actor: 'opponent' });
  record({ ...passNode, versions: { ...passNode.versions, definitions: [] } });
  const node = step(board, 'node:resolve', { kind: 'resolve', linkId: 'link:ash', chainId: 'chain:medius' },
    { actor: 'opponent', clauses: [clause('identify-response-link', 'resolution'),
      clause('response', 'resolution', { kind: 'negateEffect', linkId: 'link:medius' })] });
  const pinned = { ...node, versions: { ...node.versions, definitions: [old] } };
  expect(applyNode(board, pinned, original)).toMatchObject({ ok: false, diagnostic: { code: 'manual-required' } });
  record(manualRecord(pinned, ['supplement-12950']));
  const branch: Branch = { id: 'branch:ash', revision: '1', openingId: opening.id, context: deck.context,
    tip: node.id, fork: null, criticalWindows: [], memo: [], goal: { description: '', deadline: '', result: 'unassessed' } };
  const archive = readSaved(writeArchive(branch, { decks: [deck], openings: [opening], nodes: records,
    evidence: original.evidence }));
  const replay = valueOf(replayBranch(archive, branch, catalog));
  const leaf = replay.path.at(-1)!;
  expect(replay.state).toEqual(board);
  expect(valueOf(archive.nodes.at(-1)!.historical).labels).toContain('手動処理');
  expect(getProcessingLabels(leaf.processing, replay.state.manualNodeIds)).toEqual(['手動処理', '手動処理を含む']);
  expect(recheckManualNode(leaf, catalog)).toMatchObject({ status: 'now-verifiable' });
});

it('makes the Pendulum application optional without charging the opposing player', () => {
  const initial = startBoard([21420, 21465, 22520, 21422, 21419], [21423]);
  const [student, academy, nervedo] = initial.cards;
  const field = { zone: 'fieldSpell', face: 'up', position: 'spellTrap', controller: 'self', player: 'self',
    occurrenceId: 'occurrence:academy' } as const;
  const scale = { ...field, zone: 'spellTrap', slot: 0, position: 'pendulum', occurrenceId: 'occurrence:scale' } as const;
  const board = valueOf(applyOperations(initial, [move(academy, field, 'place', 'rule'), move(nervedo, scale, 'place', 'rule')],
    { ...context, catalog }));
  const first = valueOf(applyNode(board, activateEffect(board, student, reference(21420, 'summon-and-draw'), 'student'), catalog));
  const ash = { instanceId: 'instance:ash', owner: 'opponent', identity: { kind: 'known', konamiId: 12950 },
    location: { zone: 'hand', player: 'opponent' } } as const;
  const node = activateEffect(first, ash, reference(12950, 'quick-response'), 'ash',
    [clause('hand-cost', 'activation', move(ash, { zone: 'graveyard', player: 'opponent' }, 'discard', 'cost'))], 'opponent');
  const effect = reference(22520, 'pendulum-negate');
  const waiting = valueOf(applyNode(first, { ...node, versions: { ...node.versions, definitions: [...node.versions.definitions, effect] },
    premises: [{ kind: 'introduce', cards: [ash], assumptions: [], evidenceIds: [] }] }, catalog));
  const ready = pass(waiting);
  const identify = clause('identify-response-link', 'resolution');
  const negate = clause('response', 'resolution', { kind: 'negateEffect', linkId: 'link:student' });
  const declined = valueOf(resolveEffect(ready, [identify, negate]));
  expect(declined.cards.find(card => card.instanceId === nervedo.instanceId)?.location).toEqual(scale);
  const applied = resolveEffect(ready, [identify, { ...clause('negate-and-destroy', 'resolution',
    move({ ...nervedo, location: scale }, faceUpExtra, 'destroy', 'effect')), effect },
    { ...clause('response', 'resolution'), status: 'failed', code: 'negated-at-resolution', reason: '処理時に無効になりました。' }], true);
  expect(applied).toMatchObject({ ok: true, judgment: { status: '自動判定未対応' } });
  const resolved = valueOf(applied);
  expect(resolved.chain?.links[0].status).toBe('pending');
  expect(resolved.cards.find(card => card.instanceId === nervedo.instanceId)?.location).toEqual(faceUpExtra);
  for (const state of [waiting, declined, resolved]) {
    expect(state.usages.filter(row => row.subject.player === 'opponent').map(row => row.subject.policyKey)).toEqual(['quick-response']);
  }
});

it('requires a manual shared-limit check for a release procedure following an actual Fusion Summon', () => {
  const initial = startBoard([21423, 21421, 22520, 21486, 21419], [], [22138, 22138]);
  const [beast, partner, tribute, discard, , first, second] = initial.cards;
  const board = placeBeast(initial, beast, 0);
  const ready = pass(valueOf(applyNode(board,
    activateEffect(board, board.cards[0], reference(21423, 'fusion-summon'), 'fusion'), catalog)));
  const recipe = reference(22138, 'fusion-materials');
  const materials = [board.cards[0], partner];
  const fused = valueOf(resolveEffect(ready, [
    { ...clause('verify-materials', 'resolution'), choices: [{ kind: 'option', choiceKey: 'recipe', optionKey: 'artmage-pair' }] },
    { ...clause('verify-fusion-materials', 'resolution'), effect: recipe },
    { ...clause('verify-summon-limit', 'resolution'), effect: recipe },
    { ...clause('artmage-pair', 'resolution', summon(first, monster(first), 'fusion', materials.map(card => ({
      card: { instanceId: card.instanceId, location: card.location }, to: graveyard })))),
      choices: [{ kind: 'cards', choiceKey: 'artmage-pair-materials', cards: materials.map(card => card.instanceId) }] },
    skip('nerva-trio'), skip('other-materials'),
  ], true));
  expect(fused.cards.find(card => card.instanceId === first.instanceId)?.location.zone).toBe('monster');
  const open = finishChain(fused);
  const node = step(open, 'node:second-maiden', { kind: 'procedure', opens: { kind: 'afterProcedure', id: 'window:second' } });
  const effect = reference(22138, 'discard-and-release');
  const attempt = applyNode(open, { ...node, versions: { ...node.versions, definitions: [effect] },
    usageTransitions: [{ kind: 'usage', transition: 'consume', effect, commitment: { procedureNodeId: node.id },
      subject: { scope: 'cardName', konamiId: 22138, policyKey: 'summon-once', player: 'self' } }],
    clauses: [clause('verify-summon-limit', 'procedure'), clause('discard', 'procedure', move(discard, graveyard, 'discard', 'cost')),
      { ...clause('verify-tribute', 'procedure'), choices: [
        { kind: 'cards', choiceKey: 'tribute', cards: [tribute.instanceId] },
        { kind: 'option', choiceKey: 'tribute-destination', optionKey: 'graveyard' }] },
      clause('release-to-graveyard', 'procedure', move(tribute, graveyard, 'release', 'cost')),
      skip('release-to-extra', 'procedure'), clause('special-summon', 'procedure', summon(second, monster(second, 1), 'special'))] }, catalog);
  expect(attempt).toMatchObject({ ok: false, diagnostic: { code: 'manual-required', clauseKey: 'verify-summon-limit' } });
  expect(open.cards.find(card => card.instanceId === second.instanceId)?.location.zone).toBe('extra');
  expect(open.cards.find(card => card.instanceId === discard.instanceId)?.location.zone).toBe('hand');
});

it('records Graphlare battle protection on entry without resolving a battle', () => {
  const opening = startBoard([21421, 21419, 21422, 21420, 21465]);
  const field = { zone: 'fieldSpell', player: 'self', controller: 'self', face: 'up',
    position: 'spellTrap', occurrenceId: 'occurrence:academy' } as const;
  const initial = valueOf(applyOperations(opening, [move(opening.cards[4], field, 'place', 'rule')],
    { ...context, catalog }));
  const source = initial.cards[0], to = monster(source);
  const node = activateEffect(initial, source, reference(21421, 'summon-and-set'), 'graphlare');
  const ready = pass(valueOf(applyNode(initial, node, catalog)));
  const outcomes = [clause('summon', 'resolution', summon(source, to, 'special')),
    ...['select-set-zone', 'reveal-before-set', 'set-field', 'set-spell-trap', 'shuffle-after-set-field', 'shuffle-after-set-spell-trap'].map(key => skip(key))];
  const result = resolveEffect(ready, outcomes);
  expect(result).toMatchObject({ ok: true, judgment: { status: '自動判定未対応', evidenceIds: ['card-21421'],
    finding: { code: 'field-entry-unsupported', clauseKey: 'battle-protection' } } });
  if (!result.ok) throw new Error(result.diagnostic.reason);
  const record = result.executable;
  expect(record.fieldEntries).toEqual([{ source: { occurrenceId: to.occurrenceId, instanceId: source.instanceId },
    effect: reference(21421, 'battle-protection'), clauseKey: 'battle-protection', capability: 'unsupported' }]);
  expect(result.value.manualNodeIds).toEqual([]);
  expect(result.value.usages).toEqual(ready.usages);
  expect(record.clauses).toEqual(outcomes);
  const old = catalog.cards.find(c => c.konamiId === 21421)!;
  const updated = { ...catalog, cards: catalog.cards.map(c => c !== old ? c : { ...c,
    effects: c.effects.filter(e => e.effectKey !== 'battle-protection'),
    previousEffects: [...c.previousEffects ?? [], getEffect(21421, 'battle-protection')] }) };
  expect(applyNode(ready, JSON.parse(JSON.stringify(record)), updated, 'replay')).toEqual(result);
  expect(record.fieldEntryDefinitions).toEqual([reference(21421, 'battle-protection')]);
  const empty = applyNode(ready, record, updated, 'commit');
  expect(empty).toMatchObject({ ok: true, executable: { fieldEntries: [], fieldEntryDefinitions: [] } });
  if (!empty.ok) throw new Error(empty.diagnostic.reason);
  expect(applyNode(ready, JSON.parse(JSON.stringify(empty.executable)), catalog, 'replay')).toEqual(empty);
  const corrupted = JSON.stringify({ ...record, fieldEntries: [] });
  for (const definitions of [catalog, updated]) {
    expect(applyNode(ready, JSON.parse(corrupted), definitions, 'replay')).toMatchObject({ ok: false,
      diagnostic: { code: 'field-entry-record-mismatch', path: ['fieldEntries'], clauseKey: 'battle-protection' } });
  }

});

it('binds the Burnish search to a face-up Academy and excludes another Burnish', () => {
  const initial = startBoard([21469, 21465, 21421, 21420, 21419], [21469, 21486]);
  const field = { zone: 'fieldSpell', controller: 'self', player: 'self', position: 'spellTrap',
    occurrenceId: 'occurrence:academy', face: 'up' } as const;
  const spell = { ...field, zone: 'spellTrap', slot: 1, occurrenceId: 'occurrence:burnish' } as const;
  const burnish = reference(21469, 'place-or-search');
  const board = valueOf(applyOperations(initial, [move(initial.cards[1], field, 'place', 'effect')], { ...context, catalog }));
  const ready = pass(valueOf(applyNode(board, activateSpellTrap(board, board.cards[0], burnish, 'burnish', spell), catalog)));
  const select = { ...clause('select-result', 'resolution'), choices: [{ kind: 'option', choiceKey: 'result', optionKey: 'search' }] } as const;
  function search(academy: LocatedCard, target: LocatedCard) {
    return [select, selectCard('check-academy', 'resolution', 'academy', academy),
      ...['check-absence-place-from-deck', 'check-absence-place-from-graveyard', 'place-from-deck', 'place-from-graveyard'].map(key => skip(key)),
      { ...selectCard('search', 'resolution', 'searched-card', target), operations: [move(target, { zone: 'hand', player: 'self' }, 'addToHand', 'effect')] },
      clause('reveal-added-card', 'resolution', { kind: 'reveal', card: { instanceId: target.instanceId,
        location: { zone: 'hand', player: 'self' } }, toPlayer: 'opponent' }), skip('shuffle-after-place-from-deck'),
      clause('shuffle-after-search', 'resolution', shuffle)];
  }
  const target = ready.cards.find(c => c.identity.kind === 'known' && c.identity.konamiId === 21486)!;
  const excluded = ready.cards.find(c => c.location.zone === 'deck' && c.identity.kind === 'known' && c.identity.konamiId === 21469)!;
  expect(resolveEffect(ready, search(ready.cards[1], target))).toMatchObject({ ok: true, judgment: { status: '合法' } });
  expect(resolveEffect(ready, search(ready.cards[0], target))).toMatchObject({ ok: false, diagnostic: { code: 'selector-mismatch', clauseKey: 'check-academy' } });
  expect(resolveEffect(ready, search(ready.cards[1], excluded))).toMatchObject({ ok: false, diagnostic: { code: 'selector-mismatch', clauseKey: 'search' } });
  const placement = getEffect(21469, 'place-or-search').clauses.filter(c => c.key.startsWith('check-absence-'));
  expect(placement.map(c => [c.capability, c.whenOption?.optionKey])).toEqual([
    ['supported', 'place-from-deck'], ['supported', 'place-from-graveyard']]);
});
