import evaluatorOnePartialSearch from './helpers/evaluatorOnePartialSearch.json';
import { expect, it } from 'vitest';
import { recheckManualNode, rejudgeBranch, startOpening, type ExecutableNode, type HistoryNode } from '../../src/core';
import { applyNode, applyOperations, CURRENT_EVALUATOR_VERSION, decodeExecutableNode, decodeCatalog, decodeGameState, type ClauseOutcome, type GameState } from '../../src/core';
import { deck, readSaved, saveNode, valueOf, writeArchive } from './helpers/branchRoute';
import { ruleStep } from './helpers/manualGrant';
import { base, cost, scene } from './helpers/bindingScene';
import { activation, chainId, clause, close, effect, pass, step } from './helpers/historyNodes';
import { context, graveyard, hand, monster, move, openBoard, specify, summon } from './helpers/reducerBoards';

it.each(['trap', 'quick-play spell'] as const)('checks the Set occurrence, slot, turn and effect exception for a synthetic %s', kind => {
  const initial = openBoard();
  const source = initial.cards[0];
  const set = { zone: 'spellTrap', slot: 1, player: 'self', controller: 'self', position: 'spellTrap',
    face: 'down', occurrenceId: 'occurrence:first' } as const;
  const ref = { ...effect, domain: 'spellTrap' as const };
  const flip = { ...cost, key: 'flip', action: { kind: 'move', reason: 'place', cause: 'rule', to: 'spellTrap',
    selector: { side: 'actor', zones: ['spellTrap'], face: 'down', relation: 'effectSource' } } };
  const setup = (canActivateOnSetTurn: boolean) => valueOf(decodeCatalog({ ...context.catalog,
    cards: context.catalog.cards.map(card => card.konamiId === ref.konamiId ? { ...card,
      attributes: { kinds: [kind === 'trap' ? 'trap' : 'spell'] }, isQuickPlaySpell: kind !== 'trap',
      effects: [{ ...base, ...ref, canActivateOnSetTurn, clauses: [flip] }] } : card) }));
  const catalog = setup(false);
  const placed = valueOf(applyOperations(initial, [move(source, set, 'place', 'rule')], { ...context, catalog }));
  const saved = valueOf(decodeGameState(JSON.parse(JSON.stringify(placed))));
  expect(saved.cards[0].setTurn).toBe(1);
  const future = { ...saved, cards: saved.cards.map((c, i) => i === 0 ? { ...c, setTurn: 3 } : c) };
  expect(decodeGameState(future)).toMatchObject({ ok: false, diagnostic: { path: ['cards', 0, 'setTurn'] } });
  function activate(board: GameState, slot: number, definitions = catalog, intent?: 'commit' | 'replay') {
    const card = board.cards[0];
    if (card.location.zone !== 'spellTrap') throw new Error('Expected Set spell/trap');
    const node = activation(board, 'flip', card, 'self', 'chain:flip');
    const record = { ...node, versions: { ...node.versions, evaluator: '1', definitions: [ref] },
      lifecycle: { ...node.lifecycle, link: { ...node.lifecycle.link, effect: ref } },
      clauses: [clause('flip', 'activation', move(card, { ...card.location, face: 'up', slot }, 'place', 'rule'))] };
    return intent ? applyNode(board, record, definitions, intent) : applyNode(board, record, definitions);
  }
  expect(activate(future, 1)).toMatchObject({ ok: false, diagnostic: { code: 'future-set-turn' } });
  expect(activate(saved, 1)).toMatchObject({ ok: false, diagnostic: { code: 'set-turn-invalid' } });
  const unknown = { ...saved, cards: saved.cards.map(card => ({ ...card, setTurn: undefined })) };
  expect(activate(unknown, 1)).toMatchObject({ ok: false, status: '情報不足', diagnostic: { code: 'set-turn-unknown' } });
  const recorded = activate(saved, 1, setup(true));
  expect(recorded).toMatchObject({ ok: true, executable: { versions: { evaluator: CURRENT_EVALUATOR_VERSION } } });
  if (!recorded.ok) throw new Error(recorded.diagnostic.reason);
  const reopened = valueOf(decodeExecutableNode(JSON.parse(JSON.stringify(recorded.executable))));
  expect(applyNode(saved, reopened, setup(false), 'replay')).toMatchObject({ ok: false, diagnostic: { code: 'set-turn-invalid' } });
  expect(activate(saved, 2, setup(true))).toMatchObject({ ok: false, diagnostic: { code: 'set-slot-invalid' } });
  expect(activate(saved, 1, setup(false), 'replay').ok).toBe(true);
  const allowed = valueOf(recorded);
  expect(allowed.cards[0].location).toEqual({ ...set, face: 'up' });
  const end = step(saved, 'node:end', { kind: 'endTurn' });
  const next = valueOf(applyNode(saved, { ...end, versions: { ...end.versions, definitions: [] } }, catalog));
  const main = { ...next, phase: 'main1' as const };
  expect(activate(main, 2)).toMatchObject({ ok: false, diagnostic: { code: 'set-slot-invalid' } });
  expect(valueOf(activate(main, 1)).cards[0].location).toEqual({ ...set, face: 'up' });
  const gone = valueOf(applyOperations(main, [move(main.cards[0], graveyard, 'send', 'rule')], { ...context, catalog }));
  expect(gone.cards[0].setTurn).toBeUndefined();
  const reset = valueOf(applyOperations(gone, [move(gone.cards[0], { ...set, occurrenceId: 'occurrence:second' },
    'place', 'effect')], { ...context, catalog }));
  expect(reset.cards[0].setTurn).toBe(2);
  expect(activate(reset, 1)).toMatchObject({ ok: false, diagnostic: { code: 'set-turn-invalid' } });

  const setter = initial.cards.find(c => c.identity.kind === 'known' && c.identity.konamiId === 90002)!;
  const setterRef = { ...effect, konamiId: 90002, effectKey: 'allow-set-card' };
  const setterClause = { ...cost, key: 'set', phase: 'resolution', action: { kind: 'move',
    selector: { side: 'actor', zones: ['hand'] }, to: 'spellTrap', reason: 'place', cause: 'effect', grantsSetTurnActivation: true } };
  const grantedCatalog = valueOf(decodeCatalog({ ...catalog, cards: catalog.cards.map(c => c.konamiId !== 90002 ? c
    : { ...c, effects: [{ ...base, ...setterRef, clauses: [setterClause] }] }) }));
  const start = activation(initial, 'setter', setter);
  const first = valueOf(applyNode(initial, { ...start, versions: { ...start.versions, definitions: [setterRef] },
    lifecycle: { ...start.lifecycle, link: { ...start.lifecycle.link, effect: setterRef } } }, grantedCatalog));
  const waiting = pass(first);
  const resolve = step(waiting, 'node:set-target', { kind: 'resolve', chainId, linkId: start.lifecycle.link.id },
    { clauses: [clause('set', 'resolution', move(source, set, 'place', 'effect'))] });
  const granted = valueOf(applyNode(waiting, { ...resolve, versions: { ...resolve.versions, definitions: [setterRef] } }, grantedCatalog));
  const open = valueOf(decodeGameState(JSON.parse(JSON.stringify(pass(close(granted))))));
  expect(valueOf(activate(open, 1, grantedCatalog)).cards[0].location).toEqual({ ...set, face: 'up' });
  const resetGrant = valueOf(applyOperations(open, [move(open.cards[0], graveyard, 'send', 'rule'),
    move({ ...source, location: graveyard }, { ...set, occurrenceId: 'occurrence:new' }, 'place', 'rule')], { ...context, catalog }));
  expect(activate(resetGrant, 1, grantedCatalog)).toMatchObject({ ok: false, diagnostic: { code: 'set-turn-invalid' } });
});

it('discovers a synthetic continuous restriction during a procedure even without an effect pin', () => {
  const rule = { key: 'limit', starts: 'fieldEntry', sourceZones: ['monster'], duration: 'whileFaceUp',
    action: 'summon', methods: ['special'], forbidden: { zones: ['extra'], side: 'actor' } } as const;
  const continuous = { ...base, effectKey: 'continuous', timing: { ...base.timing, opportunity: 'continuous' },
    clauses: [{ ...cost, key: 'install', phase: 'procedure', action: { kind: 'restrict', restriction: rule } }] };
  const catalog = valueOf(decodeCatalog({ ...context.catalog, cards: context.catalog.cards.map(card =>
    card.konamiId === effect.konamiId ? { ...card, effects: [continuous] } : card) }));
  const state = openBoard(), card = state.cards[0], location = monster(card);
  const node = step(state, 'node:enter', { kind: 'procedure', opens: { kind: 'afterProcedure', id: 'window:entry' } });
  const entry = clause('summon', 'procedure', summon(card, location, 'normal'));
  const plain = { ...node, versions: { ...node.versions, definitions: [] }, clauses: [entry] };
  expect(applyNode(state, plain, catalog, 'commit')).toMatchObject({ ok: false,
    diagnostic: { code: 'field-entry-missing', detail: card.instanceId } });
  expect(state.cards[0].location).toEqual(hand);
  const ref = { ...effect, effectKey: continuous.effectKey };
  const install = { ...clause('install', 'procedure', { kind: 'applyRestriction', restriction: {
    source: { instanceId: card.instanceId, location }, definition: rule, id: 'lock', startsAt: node.id, player: 'self' } }), effect: ref };
  // 効果定義のない通常召喚は独立した操作なので、制約の節と同じ手順に記録する。
  const committed = applyNode(state, { ...plain, versions: { ...plain.versions, evaluator: '1' },
    clauses: [entry, install] }, catalog, 'commit');
  const bound = valueOf(committed);
  if (!committed.ok) throw new Error(committed.diagnostic.reason);
  expect(committed.executable.versions.evaluator).toBe(CURRENT_EVALUATOR_VERSION);
  expect(committed.executable.fieldEntries).toEqual([{ effect: ref, clauseKey: 'install', capability: 'restriction',
    source: { instanceId: card.instanceId, occurrenceId: location.occurrenceId } }]);
  const changed = valueOf(decodeCatalog({ ...catalog, cards: catalog.cards.map(c => c.konamiId !== effect.konamiId ? c : {
    ...c, previousEffects: c.effects, effects: [{ ...continuous, revision: '2', clauses: [{ ...continuous.clauses[0],
      action: { kind: 'restrict', restriction: { ...rule, forbidden: { zones: ['hand'], side: 'actor' } } } }] }] }) }));
  const archived = valueOf(decodeExecutableNode(JSON.parse(JSON.stringify(committed.executable))));
  expect(valueOf(applyNode(state, archived, changed, 'replay'))).toEqual(bound);
  const noOriginal = { ...changed, cards: changed.cards.map(c => ({ ...c, previousEffects: [] })) };
  expect(applyNode(state, archived, noOriginal, 'replay')).toMatchObject({ ok: false, status: '情報不足',
    diagnostic: { code: 'definition-missing', path: ['fieldEntryDefinitions', 0] } });
  expect(applyNode(state, archived, changed, 'commit').ok).toBe(false);
  expect(bound.restrictions.map(r => r.id)).toEqual(['lock']);
  const frame = { ...context, nodeId: node.id, catalog, actor: 'self', phase: 'procedure' } as const;
  const other = state.cards[2];
  const independent = summon(other, monster(other, 1), 'special');
  const batch = [...entry.operations, independent, ...install.operations];
  expect(valueOf(applyOperations(state, batch, frame)).restrictions).toEqual(bound.restrictions);
  const earlyExtra = state.cards.find(c => c.location.zone === 'extra')!;
  expect(applyOperations(state, [...entry.operations, summon(earlyExtra, monster(earlyExtra, 1), 'special'),
    ...install.operations], frame)).toMatchObject({ ok: false, diagnostic: { code: 'restriction-violated' } });
  const extra = bound.cards.find(c => c.location.zone === 'extra')!;
  expect(applyOperations(bound, [summon(extra, monster(extra, 1), 'special')], { ...context, catalog }))
    .toMatchObject({ ok: false, diagnostic: { code: 'restriction-violated' } });
});

it('requires an installation for each of two copies summoned in one clause', () => {
  const state = openBoard();
  const pair = state.cards.filter(c => c.identity.kind === 'known' && c.identity.konamiId === effect.konamiId
    && c.location.zone === 'hand');
  expect(pair).toHaveLength(2);
  const summoner = { ...effect, konamiId: 90002, effectKey: 'bring-pair' };
  const selector = { zones: ['hand'], side: 'actor' };
  const recruit = { ...cost, key: 'bring', phase: 'resolution', action: { kind: 'summon', method: 'special', selector },
    choices: [{ kind: 'cards', key: 'pair', selector, minimum: 2, maximum: 2 }] };
  const rule = { key: 'lock', starts: 'fieldEntry', duration: 'whileFaceUp', action: 'summon',
    forbidden: { zones: ['extra'], side: 'actor' } } as const;
  const limit = { ...cost, key: 'install', phase: 'resolution', action: { kind: 'restrict', restriction: rule } };
  const catalog = valueOf(decodeCatalog({ ...context.catalog, cards: context.catalog.cards.map(card => {
    if (card.konamiId === summoner.konamiId) return { ...card, effects: [{ ...base, ...summoner, clauses: [recruit] }] };
    if (card.konamiId === effect.konamiId) return { ...card, effects: [{ ...base, timing: { ...base.timing, opportunity: 'continuous' }, clauses: [limit] }] };
    return card;
  }) }));
  const source = state.cards.find(c => c.identity.kind === 'known' && c.identity.konamiId === summoner.konamiId)!;
  const node = activation(state, 'pair', source);
  const waiting = pass(valueOf(applyNode(state, { ...node, versions: { ...node.versions, definitions: [summoner] },
    lifecycle: { ...node.lifecycle, link: { ...node.lifecycle.link, effect: summoner } } }, catalog)));
  const moves = pair.map((card, slot) => summon(card, monster(card, slot), 'special'));
  const install = moves.map(op => ({ kind: 'applyRestriction', restriction: { id: op.card.instanceId,
    startsAt: 'node:pair-resolution', source: { instanceId: op.card.instanceId, location: op.to }, player: 'self', definition: rule } } as const));
  const resolve = step(waiting, 'node:pair-resolution', { kind: 'resolve', chainId, linkId: node.lifecycle.link.id });
  const run = (count: number) => applyNode(waiting, { ...resolve, versions: { ...resolve.versions, definitions: [summoner, effect] },
    clauses: [{ ...clause('bring', 'resolution', ...moves), choices: [{ kind: 'cards', choiceKey: 'pair', cards: pair.map(c => c.instanceId) }] },
      { ...clause('install', 'resolution', ...install.slice(0, count)), effect }] }, catalog, 'commit');
  expect(run(1)).toMatchObject({ ok: false, diagnostic: { code: 'field-entry-missing', detail: pair[1].instanceId } });
  expect(valueOf(run(2)).restrictions.map(r => r.source.instanceId)).toEqual(pair.map(c => c.instanceId));
});

it('binds a synthetic search to its reveal recipient and its rule shuffle', () => {
  const selected = { side: 'actor', zones: ['deck'] };
  const search = { ...cost, phase: 'resolution', key: 'add', choices: [
    { kind: 'cards', key: 'card', selector: selected, minimum: 1, maximum: 2 }],
    action: { kind: 'move', reason: 'addToHand', cause: 'effect', to: 'hand', selector: selected } };
  const reveal = { ...cost, phase: 'resolution', key: 'confirm', requiresApplied: 'add', subjectChoice: 'card',
    action: { kind: 'reveal', selector: { side: 'actor', zones: ['hand'] }, recipient: 'other' } };
  const shuffle = { ...cost, phase: 'resolution', key: 'mix', requiresApplied: 'add', action: { kind: 'shuffle', ruleDeck: 'actor' } };
  const { state, node, catalog } = scene([search, reveal, shuffle]);
  const ready = pass(valueOf(applyNode(state, node, catalog)));
  const card = ready.cards.find(c => c.location.zone === 'deck')!;
  const added = { ...clause('add', 'resolution', move(card, hand, 'addToHand', 'effect')),
    choices: [{ kind: 'cards', choiceKey: 'card', cards: [card.instanceId] }] } as const;
  const target = { instanceId: card.instanceId, location: hand };
  const show = clause('confirm', 'resolution', { kind: 'reveal', toPlayer: 'opponent', card: target });
  const mix = clause('mix', 'resolution', { kind: 'shuffle', player: 'self', outcome: 'unknown' });
  const run = (reveal: ClauseOutcome, shuffle: ClauseOutcome, search: ClauseOutcome = added) => applyNode(ready, step(ready, 'node:resolve',
    { kind: 'resolve', chainId, linkId: node.lifecycle.link.id }, { clauses: [search, reveal, shuffle] }), catalog);
  expect(valueOf(run(show, mix)).cards.find(c => c.instanceId === card.instanceId)?.knownTo).toEqual(['self', 'opponent']);
  const other = ready.cards.find(c => c.location.zone === 'deck' && c.instanceId !== card.instanceId)!;
  const partial = { ...added, status: 'failed', code: 'partial', reason: '一部のカードだけを手札に加えました。',
    choices: [{ kind: 'cards', choiceKey: 'card', cards: [card.instanceId, other.instanceId] }] } as const;
  expect(run(show, mix, partial)).toMatchObject({ ok: true, judgment: { status: '自動判定未対応' } });
  for (const obligation of [show, mix]) {
    const skipped = { ...obligation, status: 'skipped' as const, code: 'unavailable', reason: '適用できませんでした。', operations: [] };
    expect(run(obligation === show ? skipped : show, obligation === mix ? skipped : mix, partial))
      .toMatchObject({ ok: false, diagnostic: { code: 'clause-outcome-invalid', clauseKey: obligation.clauseKey } });
  }
  const wrongCard = clause('confirm', 'resolution', { kind: 'reveal', card: other, toPlayer: 'opponent' });
  expect(run(wrongCard, mix, partial)).toMatchObject({ ok: false, diagnostic: { code: 'clause-choice-invalid' } });
  for (const failed of [show, mix]) {
    const outcome = { ...failed, status: 'failed' as const, operations: [], reason: '未確認です。', code: 'unconfirmed' };
    expect(run(failed === show ? outcome : show, failed === mix ? outcome : mix)).toMatchObject({
      ok: false, diagnostic: { code: 'clause-outcome-invalid', clauseKey: failed.clauseKey } });
  }
  expect(run(clause('confirm', 'resolution', { kind: 'reveal', toPlayer: 'self', card: target }), mix))
    .toMatchObject({ ok: false, diagnostic: { code: 'clause-operation-invalid' } });
  expect(run(clause('confirm', 'resolution', { kind: 'reveal', toPlayer: 'opponent', card: ready.cards[1] }), mix))
    .toMatchObject({ ok: false, diagnostic: { code: 'clause-choice-invalid' } });
  expect(run(show, clause('mix', 'resolution', { kind: 'shuffle', player: 'opponent', outcome: 'unknown' })))
    .toMatchObject({ ok: false, diagnostic: { code: 'clause-operation-invalid' } });
});

it.each(['self', 'opponent'] as const)('checks a Normal Spell Set by effect on the %s turn', turnPlayer => {
  const ref = { ...effect, domain: 'spellTrap' as const };
  const selector = { zones: ['spellTrap'], side: 'actor', face: 'down', relation: 'effectSource' };
  const flip = { ...cost, key: 'flip', action: { kind: 'move', selector, reason: 'place', cause: 'rule', to: 'spellTrap' } };
  const catalog = valueOf(decodeCatalog({ ...context.catalog, cards: context.catalog.cards.map(c => c.konamiId === ref.konamiId
    ? { ...c, attributes: { kinds: ['spell'] }, effects: [{ ...base, ...ref, clauses: [flip] }] } : c) }));
  const state = { ...openBoard(), turnPlayer };
  const location = { zone: 'spellTrap', slot: 1, player: 'self', controller: 'self', position: 'spellTrap',
    face: 'down', occurrenceId: 'occurrence:spell' } as const;
  const placed = valueOf(applyOperations(state, [move(state.cards[0], location, 'place', 'effect')], { ...context, catalog }));
  const source = placed.cards[0];
  const node = activation(placed, 'flip', source);
  const record = { ...node, versions: { ...node.versions, definitions: [ref] },
    lifecycle: { ...node.lifecycle, link: { ...node.lifecycle.link, effect: ref } },
    clauses: [clause('flip', 'activation', move(source, { ...location, face: 'up' }, 'place', 'rule'))] };
  const result = applyNode(placed, record, catalog);
  if (turnPlayer === 'self') expect(valueOf(result).cards[0].location).toEqual({ ...location, face: 'up' });
  else expect(result).toMatchObject({ ok: false, diagnostic: { code: 'set-turn-invalid' } });
});

it.each(['hand', 'extra'] as const)('installs only the restriction chosen for %s on entry', zone => {
  const state = openBoard(), card = state.cards[0], location = monster(card);
  const rule = (blocked: 'hand' | 'extra') => ({ key: blocked, starts: 'fieldEntry', duration: 'whileFaceUp',
    action: 'summon', forbidden: { side: 'actor', zones: [blocked] } } as const);
  const choose = { ...cost, key: 'select', phase: 'procedure', action: { kind: 'choose' },
    choices: [{ kind: 'option', key: 'mode', optionKeys: ['hand', 'extra'] }] };
  const options = ['hand', 'extra'] as const;
  const enable = { ...cost, key: 'enable', phase: 'procedure', isMandatory: false, action: { kind: 'choose' } };
  const definitions = options.map(key => ({ ...cost, key, phase: 'procedure', whenOption: { choiceKey: 'mode', optionKey: key },
    requiresApplied: 'enable', action: { kind: 'restrict', restriction: rule(key) } }));
  const { catalog } = scene([choose, enable, ...definitions], { timing: { phases: ['main1'], opportunity: 'continuous' } });
  const procedure = step(state, 'node:install', { kind: 'procedure', opens: { kind: 'afterProcedure', id: 'window:install' } });
  const summonCard = clause('summon', 'procedure', summon(card, location, 'normal'));
  const select = { ...clause('select', 'procedure'), effect, choices: [{ kind: 'option', choiceKey: 'mode', optionKey: zone }] } as const;
  const install = options.map(key => key === zone ? { ...clause(key, 'procedure', { kind: 'applyRestriction',
    restriction: { id: key, startsAt: procedure.id, definition: rule(key), player: 'self', source: { instanceId: card.instanceId, location } } }), effect }
    : { ...clause(key, 'procedure'), effect, status: 'skipped' as const, reason: '選択しませんでした。', code: 'unselected' });
  const enabled = { ...clause('enable', 'procedure'), effect };
  const record = { ...procedure, clauses: [summonCard, select, enabled, ...install] };
  const result = applyNode(state, record, catalog);
  expect(valueOf(result).restrictions.map(r => r.id)).toEqual([zone]);
  if (!result.ok) throw new Error(result.diagnostic.reason);
  expect(result.executable.fieldEntries?.map(entry => entry.clauseKey)).toEqual([zone]);
  expect(valueOf(applyNode(state, result.executable, catalog, 'replay'))).toEqual(result.value);
  expect(applyNode(state, { ...record, clauses: record.clauses.filter(c => c.clauseKey !== zone) }, catalog))
    .toMatchObject({ ok: false, diagnostic: { code: 'clause-missing', clauseKey: zone } });
  const wrong = { ...select, choices: [{ kind: 'option', choiceKey: 'mode', optionKey: zone === 'extra' ? 'hand' : 'extra' }] } as const;
  expect(applyNode(state, { ...record, clauses: [summonCard, wrong, enabled, ...install] }, catalog))
    .toMatchObject({ ok: false, diagnostic: { code: 'clause-outcome-invalid' } });
  const decline = { status: 'skipped', code: 'declined', reason: '選択しませんでした。', operations: [] } as const;
  const declined = applyNode(state, { ...procedure, clauses: [summonCard, select, { ...enabled, ...decline },
    ...install.map(row => ({ ...row, ...decline }))] }, catalog);
  expect(declined).toMatchObject({ ok: true, executable: { fieldEntries: [] }, value: { restrictions: [] } });
});

it('replays the evaluator-1 manual partial search with its recorded moves and skipped shuffle', () => {
  const selector = { zones: ['deck'], side: 'actor' };
  const search = { ...cost, key: 'search', phase: 'resolution', choices: [
    { kind: 'cards', key: 'selected', minimum: 2, maximum: 2, selector }],
    action: { kind: 'move', selector, reason: 'addToHand', cause: 'effect', to: 'hand' } };
  const shuffle = { ...cost, key: 'mix', phase: 'resolution', requiresApplied: 'search', action: { kind: 'shuffle' } };
  const manual = { key: 'verify', phase: 'resolution', isMandatory: true, choices: [],
    capability: 'unsupported', evidenceId: 'example', sourceText: '処理を確認します。' };
  const { state, node, catalog } = scene([search, shuffle, manual]);
  const ready = pass(valueOf(applyNode(state, node, catalog)));
  const [first, second] = ready.cards.filter(card => card.location.zone === 'deck');
  const saved = valueOf(decodeExecutableNode(JSON.parse(JSON.stringify(evaluatorOnePartialSearch))));
  const replay = applyNode(ready, saved, catalog, 'replay');
  expect(replay).toMatchObject({ ok: true, executable: { processing: saved.processing }, value: { manualNodeIds: [saved.id] } });
  expect(valueOf(replay).cards.find(card => card.instanceId === first.instanceId)?.location).toEqual(hand);
  expect(valueOf(replay).cards.find(card => card.instanceId === second.instanceId)?.location.zone).toBe('deck');
  const current = { ...saved, versions: { ...saved.versions, evaluator: CURRENT_EVALUATOR_VERSION } };
  for (const result of [applyNode(ready, saved, catalog), applyNode(ready, current, catalog, 'replay')]) {
    expect(result).toMatchObject({ ok: false, diagnostic: { code: 'clause-outcome-invalid', clauseKey: 'mix' } });
  }
});

it.each(['normal spell', 'trap', 'quick-play spell'] as const)(
  'checks the activation window of a %s after the turn it was Set', kind => {
    const ref = { ...effect, domain: 'spellTrap' as const };
    const selector = { zones: ['hand', 'spellTrap'], side: 'actor', relation: 'effectSource' };
    const flip = { ...cost, key: 'activate', action: { kind: 'move', selector, reason: 'place', cause: 'rule', to: 'spellTrap' } };
    const timing = { phases: ['main1', 'main2', 'battle'], opportunity: ['open', 'response'] };
    const { state, catalog: original } = scene([flip], { ...ref, timing });
    const catalog = valueOf(decodeCatalog({ ...original, cards: original.cards.map(c => c.konamiId === ref.konamiId
      ? { ...c, attributes: { kinds: [kind === 'trap' ? 'trap' : 'spell'] }, isQuickPlaySpell: kind === 'quick-play spell' } : c) }));
    const set = { zone: 'spellTrap', slot: 1, player: 'self', controller: 'self', position: 'spellTrap',
      face: 'down', occurrenceId: 'occurrence:spell' } as const;
    const placed = valueOf(applyOperations(state, [move(state.cards[0], set, 'place', 'effect')], { ...context, catalog }));
    function endTurn(board: GameState) {
      const end = step(board, `node:end-${board.turn}`, { kind: 'endTurn' }, { actor: board.turnPlayer });
      return valueOf(applyNode(board, { ...end, versions: { ...end.versions, definitions: [] } }, catalog));
    }
    function activate(board: GameState) {
      const source = board.cards[0];
      const node = activation(board, 'spell', source);
      return applyNode(board, { ...node, versions: { ...node.versions, definitions: [ref] },
        lifecycle: { ...node.lifecycle, link: { ...node.lifecycle.link, effect: ref } },
        clauses: [clause('activate', 'activation', move(source, { ...set, face: 'up' }, 'place', 'rule'))] }, catalog);
    }
    const opponent = { ...endTurn(placed), phase: 'main1' as const };
    const own = { ...endTurn(opponent), phase: 'main2' as const };
    expect(opponent).toMatchObject({ turn: 2, turnPlayer: 'opponent' });
    expect(own).toMatchObject({ turn: 3, turnPlayer: 'self' });
    expect(valueOf(activate(own)).cards[0].location).toEqual({ ...set, face: 'up' });
    const window = step(own, 'node:summon-window', { kind: 'procedure', opens: { kind: 'afterProcedure', id: 'window:summon' } });
    const waiting = valueOf(applyNode(own, { ...window, versions: { ...window.versions, definitions: [] } }, catalog));
    for (const board of [opponent, { ...own, phase: 'battle' as const }, waiting]) {
      if (kind === 'normal spell') {
        expect(activate(board)).toMatchObject({ ok: false, diagnostic: { code: 'effect-timing-invalid' } });
      } else {
        expect(valueOf(activate(board)).cards[0].location).toEqual({ ...set, face: 'up' });
      }
    }
    if (kind === 'quick-play spell') {
      const openResponse = (board: GameState) => valueOf(applyNode(board, {
        ...step(board, 'node:opponent-procedure', window.lifecycle, { actor: 'opponent' }),
        versions: { ...window.versions, definitions: [] },
      }, catalog));
      const inHand = { ...endTurn(state), phase: 'main1' as const };
      expect(activate(openResponse(inHand))).toMatchObject({ ok: false, diagnostic: { code: 'effect-timing-invalid' } });
      expect(valueOf(activate(openResponse(opponent))).cards[0].location).toEqual({ ...set, face: 'up' });
    }
    if (kind !== 'trap') {
      expect(activate({ ...state, turnPlayer: 'opponent' })).toMatchObject({ ok: false, diagnostic: { code: 'effect-timing-invalid' } });
      expect(valueOf(activate(state)).cards[0].location).toEqual({ ...set, face: 'up' });
    }
  });

function handPermissionScene(fields = {}) {
  const ref = { ...effect, domain: 'spellTrap' as const };
  const selector = { side: 'actor', zones: ['hand'] };
  const place = { ...cost, key: 'activate', action: { kind: 'move', selector, reason: 'place', cause: 'rule', to: 'spellTrap' } };
  const { state, catalog: original } = scene([place], { ...ref, timing: { phases: ['main1'], opportunity: 'open' } });
  const grant = { ...ref, konamiId: 90003, effectKey: 'hand-permission' };
  const permission = { ...base, ...grant, timing: { phases: ['main1'], opportunity: 'continuous' },
    clauses: [], evidenceIds: ['fountain-precedent'], permitsQuickPlayFromHand: { sourceZones: ['fieldSpell'], selector: {
      ...selector, attributes: { archetypes: ['permitted'] } } }, ...fields };
  const catalog = valueOf(decodeCatalog({ ...original, evidence: [...original.evidence, {
    id: 'fountain-precedent', kind: 'supplement', context: { format: 'OCG' }, capturedOn: '2026-11-23',
    url: 'https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=4&cid=17381&request_locale=ja',
    isUnconfirmed: false, derivedFrom: [], premises: [],
  }], cards: original.cards.map(card =>
    card.konamiId === ref.konamiId ? { ...card, isQuickPlaySpell: true, attributes: { kinds: ['spell'], archetypes: ['permitted'] } }
      : card.konamiId === grant.konamiId ? { ...card, effects: [permission] } : card) }));
  const provider = state.cards.find(card => card.identity.kind === 'known' && card.identity.konamiId === grant.konamiId)!;
  const field = { zone: 'fieldSpell', player: 'self', controller: 'self', position: 'spellTrap',
    occurrenceId: 'occurrence:permission', face: 'up' } as const;
  const board = { ...valueOf(applyOperations(state, [move(provider, field, 'place', 'rule')], { ...context, catalog })),
    turnPlayer: 'opponent' as const };
  const spell = board.cards[0];
  const node = activation(board, 'quick', spell);
  const record = { ...node, versions: { ...node.versions, evaluator: '2', definitions: [ref] },
    lifecycle: { ...node.lifecycle, link: { ...node.lifecycle.link, effect: ref } },
    clauses: [clause('activate', 'activation', move(spell,
      { ...field, zone: 'spellTrap', slot: 0, occurrenceId: 'occurrence:quick' }, 'place', 'rule'))] };
  const occurrence = { instanceId: provider.instanceId, occurrenceId: field.occurrenceId };
  const permitted = valueOf(decodeExecutableNode({ ...record, lifecycle: { ...record.lifecycle,
    link: { ...record.lifecycle.link, handActivationPermission: { source: occurrence, effect: grant } } } }));
  return { catalog, board, record, permitted, provider, field, ref, occurrence, grant };
}

it('replays a deck condition on a hand-activation permission with its recorded evaluator', () => {
  const conditions = [{ kind: 'present', selector: { side: 'actor', zones: ['deck'], konamiIds: [90003] }, minimum: 2 }];
  const { board, permitted, catalog } = handPermissionScene({ conditions });
  const old = { ...permitted, versions: { ...permitted.versions, evaluator: '5' } };
  expect(applyNode(board, old, catalog, 'replay')).toMatchObject({ ok: true, judgment: { status: '合法' } });
  expect(applyNode(board, old, catalog)).toMatchObject({ ok: false, status: '情報不足',
    diagnostic: { code: 'permission-zone-unknown' } });
});

it('charges the permission occurrence once per duel and requires its 500 LP cost', () => {
  const policy = { key: 'allow', scope: 'occurrence', period: 'duel', limit: 1, reserveAt: 'activation', consumeOn: 'use' };
  const toll = { ...cost, key: 'toll', action: { kind: 'payLifePoints', amount: 500 } };
  const { catalog, board, permitted, grant, occurrence } = handPermissionScene({ usage: [policy], clauses: [toll] });
  const subject = { player: 'self', policyKey: 'allow', scope: 'occurrence', occurrence } as const;
  const rows = (['reserve', 'consume'] as const).map(transition => ({ kind: 'usage' as const,
    transition, effect: grant, subject, commitment: { linkId: 'link:quick' as const } }));
  const pay = { ...clause('toll', 'activation', { kind: 'payLifePoints', player: 'self', amount: 500 }), effect: grant };
  const record = { ...permitted, usageTransitions: rows, clauses: [...permitted.clauses, pay] };
  expect(applyNode(board, permitted, catalog)).toMatchObject({ ok: false,
    diagnostic: { code: 'clause-missing', clauseKey: 'toll' } });
  expect(applyNode(board, { ...record, clauses: permitted.clauses }, catalog)).toMatchObject({ ok: false,
    diagnostic: { code: 'clause-missing', clauseKey: 'toll' } });
  expect(applyNode(board, { ...record, usageTransitions: [] }, catalog)).toMatchObject({ ok: false,
    diagnostic: { code: 'usage-transition-invalid' } });
  const first = valueOf(applyNode(board, record, catalog));
  expect(first.players.self.lifePoints).toBe(board.players.self.lifePoints - 500);
  expect(first.usages).toEqual([{ subject, turn: board.turn, reservations: [], consumed: 1 }]);
  const later = { ...board, turn: board.turn + 2, usages: first.usages };
  expect(applyNode(later, record, catalog)).toMatchObject({ ok: false, diagnostic: { code: 'usage-limit-reached' } });
  expect(later.players.self.lifePoints).toBe(board.players.self.lifePoints);
});

it('settles a grant reservation against its original occurrence after reopening the pending link', () => {
  const policy = { key: 'allow', scope: 'occurrence', period: 'duel', limit: 1,
    reserveAt: 'activation', consumeOn: 'successfulActivation' };
  const check = { ...cost, key: 'present', phase: 'resolution',
    action: { kind: 'checkPresence', subject: 'faceUpSourceInZone' } };
  const { catalog, board, permitted, grant, occurrence } = handPermissionScene({ usage: [policy], clauses: [check] });
  const subject = { player: 'self', policyKey: policy.key, scope: 'occurrence', occurrence } as const;
  const reserve = { kind: 'usage', transition: 'reserve', subject, effect: grant, commitment: { linkId: 'link:quick' } } as const;
  expect(applyNode(board, permitted, catalog)).toMatchObject({ ok: false, diagnostic: { code: 'usage-transition-invalid' } });
  const pending = valueOf(applyNode(board, { ...permitted, usageTransitions: [reserve] }, catalog));
  const provider = pending.cards.find(card => card.instanceId === occurrence.instanceId)!;
  const left = valueOf(applyOperations(pending, [move(provider, graveyard, 'destroy', 'effect')], { ...context, catalog }));
  const present = { ...clause('present', 'resolution'), effect: grant };
  const absent = { ...present, status: 'failed', code: 'unavailable', reason: '適用できません。' } as const;
  for (const [state, expected, incorrect] of [[pending, present, absent], [left, absent, present]] as const) {
    const ready = pass(valueOf(decodeGameState(JSON.parse(JSON.stringify(state)))));
    const node = step(ready, 'node:settle', { kind: 'resolve', chainId, linkId: 'link:quick' }, {
      usageTransitions: [{ ...reserve, transition: 'confirm' }], clauses: [expected] });
    const resolved = valueOf(applyNode(ready, { ...node, versions: { ...node.versions, definitions: [] } }, catalog));
    expect(resolved.usages).toEqual([{ subject, turn: 1, consumed: 1, reservations: [] }]);
    expect(applyNode(ready, { ...node, clauses: [incorrect] }, catalog)).toMatchObject({ ok: false,
      diagnostic: { code: 'clause-outcome-invalid', clauseKey: 'present' } });
    expect(applyNode(ready, { ...node, clauses: [] }, catalog)).toMatchObject({ ok: false,
      diagnostic: { code: 'clause-missing', clauseKey: 'present' } });
  }
});

it('rejects an irrelevant permission on an otherwise legal own-turn activation', () => {
  const { board, permitted, catalog, record, grant } = handPermissionScene();
  const own = { ...board, turnPlayer: 'self' as const };
  expect(applyNode(own, record, catalog)).toMatchObject({ ok: true, judgment: { status: '合法' } });
  const invalid = { ...record, lifecycle: { ...record.lifecycle, link: { ...record.lifecycle.link,
    handActivationPermission: { effect: grant, source: { instanceId: 'instance:absent' as const, occurrenceId: 'occurrence:absent' as const } } } } };
  for (const candidate of [permitted, invalid]) {
    expect(applyNode(own, candidate, catalog)).toMatchObject({ ok: false, diagnostic: { code: 'effect-timing-invalid' } });
  }
});

it('replays the same evaluator-2 Quick-Play activation bytes but requires a live permission on a new commit', () => {
  const { catalog, board, record, permitted, provider, field, ref, occurrence } = handPermissionScene();
  const bytes = JSON.stringify(record);
  const read = () => valueOf(decodeExecutableNode(JSON.parse(bytes)));
  expect(applyNode(board, read(), catalog, 'replay')).toMatchObject({ ok: true, executable: { versions: { evaluator: '2' } } });
  const denied = { ok: false, diagnostic: { code: 'effect-timing-invalid' } };
  expect(applyNode(board, read(), catalog, 'commit')).toMatchObject(denied);
  const committed = applyNode(board, permitted, catalog);
  expect(committed).toMatchObject({ ok: true, executable: { versions: { evaluator: CURRENT_EVALUATOR_VERSION } },
    judgment: { status: '合法', evidenceIds: expect.arrayContaining(['fountain-precedent']) } });
  if (!committed.ok) throw new Error(committed.diagnostic.reason);
  const saved = valueOf(decodeExecutableNode(JSON.parse(JSON.stringify(committed.executable))));
  expect(applyNode(board, saved, catalog, 'replay')).toEqual(committed);
  for (const location of [{ ...field, face: 'down' as const }, { ...field, occurrenceId: 'occurrence:new' as const },
    { ...field, player: 'opponent' as const, controller: 'opponent' as const }]) {
    expect(applyNode({ ...board, cards: board.cards.map(card => card.instanceId === provider.instanceId
      ? { ...card, location } : card) }, saved, catalog)).toMatchObject(denied);
  }
  expect(applyNode({ ...board, negatedEffects: [{ occurrence, duration: 'whileFaceUp' }] }, saved, catalog)).toMatchObject(denied);
  const ineligible = { ...catalog, cards: catalog.cards.map(card => card.konamiId === ref.konamiId
    ? { ...card, attributes: { ...card.attributes, archetypes: ['other'] } } : card) };
  expect(applyNode(board, saved, ineligible)).toMatchObject(denied);
});

it('requires a rule shuffle when only one of two selected monsters leaves the deck', () => {
  const selector = { zones: ['deck'], side: 'actor' };
  const recruit = { ...cost, key: 'recruit', phase: 'resolution',
    choices: [{ key: 'pair', kind: 'cards', selector, minimum: 2, maximum: 2 }],
    action: { kind: 'summon', method: 'special', selector } };
  const mix = { ...cost, key: 'mix', phase: 'resolution', requiresApplied: 'recruit', action: { kind: 'shuffle', ruleDeck: 'actor' } };
  const { state, node, catalog: original } = scene([recruit, mix]);
  const catalog = valueOf(decodeCatalog({ ...original, cards: original.cards.map(c => c.konamiId === 90003
    ? { ...c, attributes: { kinds: ['monster'] } } : c) }));
  const ready = pass(valueOf(applyNode(state, node, catalog)));
  const pair = ready.cards.filter(c => c.location.zone === 'deck').slice(0, 2);
  const partial = { ...clause('recruit', 'resolution', summon(pair[0], monster(pair[0]), 'special')),
    status: 'failed', reason: '適用できませんでした。', code: 'partial',
    choices: [{ kind: 'cards', choiceKey: 'pair', cards: pair.map(c => c.instanceId) }] } as const;
  const shuffle = clause('mix', 'resolution', { kind: 'shuffle', player: 'self', outcome: 'unknown' });
  const skipped = { ...shuffle, status: 'skipped', reason: '適用できませんでした。', code: 'unavailable', operations: [] } as const;
  const run = (outcomes: ClauseOutcome[]) => applyNode(ready, step(ready, 'node:recruit', {
    kind: 'resolve', chainId, linkId: node.lifecycle.link.id }, { clauses: outcomes }), catalog);
  expect(run([partial, skipped])).toMatchObject({ ok: false, diagnostic: { clauseKey: 'mix', code: 'clause-outcome-invalid' } });
  const applied = valueOf(run([partial, shuffle]));
  expect(applied.cards.find(c => c.instanceId === pair[0].instanceId)?.location.zone).toBe('monster');
  expect(applied.cards.find(c => c.instanceId === pair[1].instanceId)?.location.zone).toBe('deck');
  expect(run([{ ...partial, operations: [] }, skipped]).ok).toBe(true);
});

const providerPresent = { kind: 'present', selector: { side: 'actor', zones: ['fieldSpell'],
  relation: 'effectSource', face: 'up' }, minimum: 1 };
const unsupportedPermission = { kind: 'unsupported', evidenceId: 'fountain-precedent', sourceText: '未確認の条件です。' };

function recordManualQuickPlay() {
  const { catalog, permitted, provider, field, grant } = handPermissionScene({ conditions: [unsupportedPermission] });
  function inDrawPhase(revision: string, conditions: unknown[]) {
    return valueOf(decodeCatalog({ ...catalog, cards: catalog.cards.map(card => ({ ...card,
      effects: card.effects.map(def => ({ ...def, timing: { ...def.timing, phases: ['draw'] },
        clauses: def.clauses.map(row => row.key === 'activate' ? { ...row,
          choices: [{ key: 'mode', kind: 'option', optionKeys: ['first', 'other'] }] } : row),
        ...(def.effectKey === grant.effectKey && { conditions, revision }) })) })) }));
  }
  const original = inDrawPhase('1', [unsupportedPermission]);
  const initial = valueOf(startOpening(deck,
    specify([90001, 90001, 90002, 90002, 90003].map(konamiId => ({ kind: 'card', konamiId })))));
  let state = initial.state;
  const nodes: HistoryNode[] = [];
  function commit(node: ExecutableNode) {
    const result = applyNode(state, node, original);
    if (!result.ok) throw new Error(result.diagnostic.reason);
    const record = saveNode(result.executable);
    if (result.judgment) record.historical.judgment = result.judgment;
    nodes.push(record);
    state = result.value;
  }
  commit(ruleStep(state, 'node:place', { kind: 'procedure', opens: { kind: 'afterProcedure', id: 'window:place' } },
    { clauses: [clause('place', 'procedure', move(provider, field, 'place', 'rule'))] }));
  commit(ruleStep(state, 'node:pass-place', { kind: 'pass', window: state.window! }, { actor: 'opponent' }));
  commit(ruleStep(state, 'node:end', { kind: 'endTurn' }));
  commit({ ...permitted, parentId: 'node:end', phase: state.phase, clauses: permitted.clauses.map(row => ({
    ...row, choices: [{ choiceKey: 'mode', kind: 'option', optionKey: 'first' }] })),
    processing: { mode: 'manual', committedAt: permitted.id,
    playerChoice: '手札から発動します。', evidenceNote: '公式補足を確認しました。', evidenceIds: ['fountain-precedent'], remainingUnknowns: [] } });
  commit(ruleStep(state, 'node:pass-quick', { kind: 'pass', window: state.window! }));
  const branch = { id: 'branch:quick', revision: '1', tip: 'node:pass-quick', openingId: initial.opening.id,
    context: deck.context, criticalWindows: [], fork: null, memo: [] } as const;
  const entries = { decks: [deck], openings: [initial.opening], nodes, evidence: original.evidence };
  return { branch, entries, permitted, inDrawPhase };
}

it('rechecks a manual Quick-Play permission on the board where the provider satisfies any', () => {
  const { branch, entries, permitted, inDrawPhase } = recordManualQuickPlay();
  const read = readSaved(writeArchive(branch, entries));
  for (const [condition, canCheckPermission] of [[providerPresent, true], [{ kind: 'absent', selector: providerPresent.selector }, false]] as const) {
    const updated = inDrawPhase('2', [{ kind: 'any', conditions: [unsupportedPermission, condition] }]);
    const report = valueOf(rejudgeBranch(read, branch, updated));
    expect(report.blockedAt).toBeUndefined();
    expect(report.awaitingRecheck).toEqual([]);
    expect(report.manual).toMatchObject([{ nodeId: permitted.id, canCheckPermission,
      status: canCheckPermission ? 'now-verifiable' : 'not-verifiable' }]);
    expect(report.changed.find(row => row.nodeId === permitted.id)?.current.judgment.status)
      .toBe(canCheckPermission ? '合法' : undefined);
  }
  const historical = valueOf(read.nodes[3].historical);
  expect(historical.labels).toContain('手動処理');
  expect(historical.judgment.status).toBe('自動判定未対応');
});

it('checks the shared choice prefix when its original Quick-Play permission becomes verifiable', () => {
  const { branch, entries, permitted, inDrawPhase } = recordManualQuickPlay();
  const source = entries.nodes.find(node => node.executable.id === permitted.id)!.executable;
  if (source.lifecycle.kind !== 'activate' || source.processing.mode !== 'manual') throw new Error(source.id);
  const id = 'node:other-mode';
  const alternative: ExecutableNode = { ...source, id, processing: { ...source.processing, committedAt: id },
    lifecycle: { ...source.lifecycle, link: { ...source.lifecycle.link, committedAt: id } },
    clauses: source.clauses.map(row => ({ ...row, choices: [{ kind: 'option', choiceKey: 'mode', optionKey: 'other' }] })) };
  const fork = { ...branch, tip: id, id: 'branch:other-mode', fork: { kind: 'choice',
    nodeId: source.id, clauseKey: 'activate', choiceKey: 'mode', alternativeNodeId: id } } as const;
  const updated = inDrawPhase('2', [{ kind: 'any', conditions: [unsupportedPermission, providerPresent] }]);
  for (const rules of [source.versions.rules, 'different-rules']) {
    const node = { ...alternative, versions: { ...alternative.versions, rules } };
    const read = readSaved(writeArchive(branch, { ...entries, nodes: [...entries.nodes, saveNode(node)] }, [fork]));
    const report = valueOf(rejudgeBranch(read, fork, updated));
    if (rules === source.versions.rules) expect(report.blockedAt).toBeUndefined();
    else expect(report.blockedAt).toMatchObject({ code: 'fork-point-invalid', nodeId: id });
  }
});

it('checks satisfied and unsatisfied Quick-Play permission conditions before placing the spell', () => {
  const absent = { kind: 'absent', selector: providerPresent.selector };
  for (const [conditions, allowed] of [
    [[providerPresent], true],
    [[{ kind: 'any', conditions: [unsupportedPermission, providerPresent] }], true],
    [[absent], false],
    [[{ kind: 'all', conditions: [unsupportedPermission, absent] }], false],
  ] as const) {
    const { board, permitted, catalog } = handPermissionScene({ conditions });
    const result = applyNode(board, permitted, catalog);
    expect(result).toMatchObject(allowed ? { ok: true, judgment: { status: '合法' } }
      : { ok: false, status: '条件を満たさない' });
  }
});

it('requires an evidence-backed manual decision for an unsupported Quick-Play permission', () => {
  const { board, permitted, catalog } = handPermissionScene({ conditions: [unsupportedPermission] });
  expect(applyNode(board, permitted, catalog)).toMatchObject({ ok: false, status: '自動判定未対応' });
  const manual = { ...permitted, processing: { mode: 'manual', committedAt: permitted.id,
    playerChoice: '手札から発動します。', evidenceNote: '公式補足を確認しました。',
    evidenceIds: ['fountain-precedent'], remainingUnknowns: [] } } as const;
  const result = applyNode(board, manual, catalog);
  expect(result).toMatchObject({ ok: true, judgment: { status: '自動判定未対応' },
    value: { manualNodeIds: [permitted.id] } });
  if (!result.ok) throw new Error(result.diagnostic.reason);
  expect(result.executable.processing).toMatchObject({ manualClauses: [], manualPermission: { effectKey: 'hand-permission' } });
  expect(recheckManualNode(result.executable, catalog).status).toBe('not-verifiable');
  const supported = handPermissionScene({ conditions: [providerPresent] });
  expect(recheckManualNode(result.executable, supported.catalog).status).toBe('now-verifiable');
  expect(applyNode(board, manual, supported.catalog)).toMatchObject({ ok: false,
    diagnostic: { code: 'manual-clause-mismatch' } });
  expect(applyNode(board, valueOf(decodeExecutableNode(JSON.parse(JSON.stringify(result.executable)))),
    catalog, 'replay')).toEqual(result);
  for (const evidenceIds of [[], ['missing']]) {
    expect(applyNode(board, { ...manual, processing: { ...manual.processing, evidenceIds } }, catalog).ok).toBe(false);
  }
});

it('keeps an unknown permission fact distinct from an unsupported predicate', () => {
  const unknownHand = { kind: 'absent', selector: { side: 'other', zones: ['hand'] } };
  const { board, permitted, catalog } = handPermissionScene({ conditions: [unsupportedPermission, unknownHand] });
  expect(applyNode(board, permitted, catalog)).toMatchObject({ ok: false, status: '情報不足',
    diagnostic: { code: 'permission-zone-unknown', detail: 'hand' } });
});

it.each(['absent', 'present'] as const)('checks %s against the public face-up Extra Deck before consulting registration', kind => {
  for (const face of ['up', 'down', undefined] as const) {
    const selector = { side: 'other', zones: ['extra'], face };
    const condition = kind === 'present' ? { kind, selector, minimum: 1 } : { kind, selector };
    const { board, permitted, catalog } = handPermissionScene({ conditions: [condition] });
    expect(board.players.opponent.registeredDeck).toBeNull();
    expect(board.cards.some(card => card.location.zone === 'extra' && card.location.player === 'opponent')).toBe(false);
    const result = applyNode(board, permitted, catalog);
    if (face !== 'up') {
      expect(result).toMatchObject({ ok: false, status: '情報不足', diagnostic: { code: 'permission-zone-unknown' } });
    } else if (kind === 'absent') {
      expect(result).toMatchObject({ ok: true, judgment: { status: '合法' } });
    } else {
      expect(result).toMatchObject({ ok: false, status: '条件を満たさない', diagnostic: { code: 'permission-condition-unmet' } });
    }
  }
});

it.each(['hand contents', 'spell archetype'] as const)('reports known usage and LP violations before unknown %s', fact => {
  const conditions = fact === 'hand contents' ? [{ kind: 'absent', selector: { side: 'other', zones: ['hand'] } }] : [];
  const policy = { key: 'allow', scope: 'occurrence', period: 'duel', limit: 1, reserveAt: 'activation', consumeOn: 'use' };
  const toll = { ...cost, key: 'toll', action: { kind: 'payLifePoints', amount: 500 } };
  const { board, catalog: original, permitted, ref, grant, occurrence } = handPermissionScene({ conditions, usage: [policy], clauses: [toll] });
  const catalog = fact === 'hand contents' ? original : { ...original, cards: original.cards.map(card =>
    card.konamiId === ref.konamiId ? { ...card, attributes: { ...card.attributes, archetypes: undefined } } : card) };
  const subject = { player: 'self', policyKey: policy.key, scope: 'occurrence', occurrence } as const;
  const usageTransitions = (['reserve', 'consume'] as const).map(transition =>
    ({ kind: 'usage', transition, subject, effect: grant, commitment: { linkId: 'link:quick' } } as const));
  const pay = { ...clause('toll', 'activation', { kind: 'payLifePoints', player: 'self', amount: 500 }), effect: grant };
  const input = { ...permitted, clauses: [...permitted.clauses, pay], usageTransitions };
  const before = structuredClone(board);
  expect(applyNode(board, { ...input, usageTransitions: [] }, catalog)).toMatchObject({ ok: false, status: 'ルール上不可能',
    diagnostic: { code: 'usage-transition-invalid' } });
  const short = { ...board, players: { ...board.players, self: { ...board.players.self, lifePoints: 400 } } };
  expect(applyNode(short, input, catalog)).toMatchObject({ ok: false, status: 'ルール上不可能',
    diagnostic: { code: 'life-point-payment-invalid' } });
  expect(applyNode(board, input, catalog)).toMatchObject({ ok: false, status: '情報不足',
    diagnostic: fact === 'hand contents' ? { code: 'permission-zone-unknown', detail: 'hand' } : { code: 'selector-fact-unknown' } });
  expect(board).toEqual(before);
});

it('rejects a pending permission snapshot naming a different instance or field occurrence', () => {
  const { board, permitted, catalog } = handPermissionScene();
  const pending = valueOf(applyNode(board, permitted, catalog));
  const snapshot = JSON.stringify(pending);
  for (const key of ['instanceId', 'occurrenceId'] as const) {
    const saved = JSON.parse(snapshot);
    const provider = saved.chain.links[0].permissionSource;
    if (key === 'instanceId') provider.instanceId = saved.chain.links[0].link.source.instanceId;
    else provider.location.occurrenceId = 'occurrence:different';
    expect(decodeGameState(saved)).toMatchObject({ ok: false, diagnostic: {
      path: ['chain', 'links', 0, 'permissionSource', ...(key === 'instanceId' ? [] : ['location']), key] } });
  }
});
