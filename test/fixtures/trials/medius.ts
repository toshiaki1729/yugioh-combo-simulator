import { expect } from 'vitest';
import { applyNode, startOpening, type CardDefinition } from '../../../src/core';
import { getRouteArchive, type BookEditor } from '../../../src/moves';
import { clause, step } from '../../core/helpers/historyNodes';
import { hand, move } from '../../core/helpers/reducerBoards';
import { getEffect, pass, selectCard } from '../../core/helpers/artmageScene';
import { valueOf } from '../../core/helpers/branchRoute';
import { inspectAction } from '../../moves/chainScene';
import { select } from '../../moves/draftScene';
import { reproduceMedius } from '../../moves/reproduceMedius';
import { instance } from '../../moves/routeChoices';
import { activateResponse, commitDraft, openFixtureBook, playBook } from '../../moves/windowForkScene';
import { academy, beast, burnish, diactorus, fineMelt, graflare, litera, maecenas, medius, spellTrapIndex } from '../routes/artmageScenario';
import { buildMediusBaselineRoute } from '../routes/mediusBaseline';
import { summonMaiden } from './maiden';
import { activate, ash, describe, findCard, impermanence, land, maiden, nervedo, ogre, resolution } from './trialBook';

export const vandalism = 21468;
const spell: CardDefinition = {
  konamiId: vandalism, name: 'アルトメギア・ヴァンダリズム－襲撃－', revision: '1',
  attributes: { kinds: ['spell'], archetypes: ['アルトメギア'] },
  aliases: [], effects: [], evidenceIds: [],
};

export function runMedius() {
  const fixture = buildMediusBaselineRoute(getEffect(graflare, 'summon-and-set').revision);
  // 共通の初手と無名枠の順を保ち、試行 1 だけ未登録の 1 枚を登録する。
  const original = fixture.decks[0];
  if (original.registration !== 'partial') throw Error('Expected partial deck');
  const main = [...original.entries.main, { konamiId: vandalism, copies: 1, certainty: 'minimum' as const }];
  const deck = { ...original, revision: 'trial-1', entries: { ...original.entries, main } };
  const { opening } = valueOf(startOpening(deck, { method: 'specified', id: fixture.openings[0].id, hand: [
    { card: { kind: 'card', konamiId: medius }, use: 'available' },
    { card: { kind: 'entry', entryIndex: spellTrapIndex }, use: 'available' },
    ...Array.from({ length: 3 }, () => ({ card: { kind: 'unregistered' }, use: 'reserved' } as const)),
  ] }));
  expect(opening.hand).toEqual(fixture.openings[0].hand);
  const session = reproduceMedius({ ...fixture, decks: [deck], openings: [opening] });
  const catalog = { ...session.catalog, cards: [...session.catalog.cards, spell] };
  // 手書き ID 用の読込ヘルパーなので、下書きで進んだ採番位置を戻す。
  const loaded = openFixtureBook(valueOf(getRouteArchive(session)), catalog);
  const baseline = land({ ...loaded, book: { ...loaded.book, counter: session.counter.toString() },
    session: { ...loaded.session, counter: session.counter } },
    'ディアクトロス②、グラフレア③、ファインメルト③、リテラ③、墓地のメセナ②');
  const source = instance(session, medius);
  function respond(cid: number) {
    const fork = activateResponse(baseline, session.nodes[1].executable.id, cid,
      question => question.kind === 'targets' ? select(source) : undefined);
    return playBook(fork, resolution, cid === ogre
      ? { options: { destination: 'graveyard' }, cards: { 'identify-source': source } } : {});
  }
  function setOpening(cid: number) {
    const resolved = playBook(respond(cid), resolution);
    const set = playBook(resolved, { kind: 'procedure', procedure: 'spellTrapSet' },
      { source: session.opening.hand[1].card.instanceId, slot: 0 });
    return land(set, 'なし（正体の分からない魔法・罠をセット）');
  }
  const recruit = instance(session, nervedo);
  const recruited = playBook(respond(ogre), resolution, {
    slot: 0, options: { destination: 'summon' }, cards: { select: recruit } });
  const order = [maiden, nervedo];
  return { baseline, wrongZone: activate(recruited, maiden, 'set-spell-trap', 'respond'),
    spent: summonMaiden(recruited, [maiden]),
    ash: setOpening(ash), impermanence: setOpening(impermanence),
    ...continueOgre(summonMaiden(recruited, order)) };
}

function continueOgre(editor: BookEditor) {
  const card = (cid: number) => instance(editor.session, cid);
  editor = playBook(editor, resolution, { slot: 1, options: { origin: 'deck' },
    cards: { 'verify-recruit': card(beast) } });
  editor = playBook(editor, resolution, { options: { 'set-zone': 'field' },
    cards: { 'set-field': card(academy) } });
  expect(findCard(editor, academy).location).toMatchObject({ zone: 'fieldSpell', face: 'down' });
  editor = playBook(editor, { kind: 'activation', source: card(academy) },
    { effect: 'activate-field-spell', cards: { 'check-face-up-activation': card(academy) } });
  editor = playBook(editor, resolution);
  editor = activate(editor, medius, 'return-and-revive');
  editor = playBook(editor, resolution, { slot: 0, cards: { 'return-monster': card(maiden), revive: card(medius) } });
  expect(findCard(editor, maiden).location).toMatchObject({ zone: 'extra', face: 'down' });
  expect(findCard(editor, medius).location.zone).toBe('monster');
  const revived = editor;
  // T131 が蘇生後の除外を記録するまで、通しの経路だけ従来の手動処理を残す。
  // T1-S47・S48 の現行定義は revived から除外を設定した準備盤面で確かめる。
  const previous = getEffect(beast, 'fusion-summon', '4');
  const { catalog } = editor.session;
  const cards = catalog.cards.map(row => row.konamiId !== beast ? row : {
    ...row, effects: row.effects.map(effect => effect.effectKey === previous.effectKey ? previous : effect),
  });
  editor = activate({ ...editor, session: { ...editor.session, catalog: { ...catalog, cards } } },
    beast, 'fusion-summon');
  editor = { ...editor, session: { ...editor.session, catalog } };
  const destinations = ['graveyard', 'banished'];
  const fusion = inspectAction(editor.session, resolution, question => {
    switch (question.kind) {
      case 'option': return select('other-materials');
      case 'manualClause': return select(question.clauseKey === 'verify-materials'
        || question.candidates.some(c => c.id === 'remove') ? 'finish' : 'summon');
      case 'manualNotes': return { kind: 'notes', notes: { playerChoice: '21423 + 21419', evidenceNote: '21419 ②' } };
      case 'summonMethod': return select('fusion');
      case 'operand': return select(card(diactorus));
      case 'materials': return select(card(beast), card(medius));
      case 'slot': return select('monster/self/0');
      case 'position': return select('attack');
      case 'destination': return select(destinations.shift()!);
      case 'face': return select('up');
    }
  });
  editor = commitDraft(editor, fusion.draft);
  expect(findCard(editor, beast).location.zone).toBe('graveyard');
  expect(findCard(editor, medius).location).toMatchObject({ zone: 'banished', face: 'up' });
  const defined = activate(editor, beast, 'search-spell-trap', 'respond');
  const attempted = inspectAction(defined.session, resolution, question => {
    if (question.kind === 'searchName') return { kind: 'name', konamiId: vandalism };
    if (question.kind === 'cards' || question.kind === 'operand') return select(card(vandalism));
  });
  const diagnostic = { code: 'selector-fact-unknown', status: '情報不足' };
  expect(attempted.read).toMatchObject({ kind: 'refusal', diagnostic });
  const target = findCard(defined, vandalism);
  const add = move(target, hand, 'addToHand', 'effect');
  const reveal = { kind: 'reveal', card: { instanceId: target.instanceId, location: hand }, toPlayer: 'opponent' } as const;
  const shuffle = { kind: 'shuffle', player: 'self', outcome: 'unknown' } as const;
  const state = pass(defined.session.state);
  const { link } = state.chain!.links[0];
  const node = step(state, 'node:search', { kind: 'resolve', chainId: link.chainId, linkId: link.id }, { clauses: [
    selectCard('check-graveyard-names', 'resolution', 'spell-trap', target),
    clause('search', 'resolution', add), clause('reveal-added-card', 'resolution', reveal),
    clause('shuffle-after-search', 'resolution', shuffle),
  ] });
  node.versions = { ...node.versions, definitions: [link.effect] };
  expect(applyNode(state, node, defined.session.catalog, 'commit'))
    .toMatchObject({ ok: false, status: diagnostic.status, diagnostic: { code: diagnostic.code } });
  expect(findCard(defined, vandalism).location.zone).toBe('deck');
  // 初手の魔法・罠を特定せず、墓地のカードと名前が重ならない選択を手動で記録する。
  editor = describe(editor, { kind: 'manualActivation', source: card(beast), description: { domain: 'monster' } },
    '21423 ③', 'respond');
  editor = commitDraft(editor, { request: resolution, answers: [{ kind: 'manual', status: 'applied',
    operations: [add, reveal, shuffle], notes: {
      playerChoice: 'アルトメギア・ヴァンダリズム－襲撃－を選びました。',
      evidenceNote: '墓地に同名のカードがないことを手動で確認しました。',
    } }] });
  const search = editor.session.nodes.at(-2)!.executable;
  expect(search, 'T1-S50').toMatchObject({
    lifecycle: { kind: 'resolve' },
    processing: {
      mode: 'manual', playerChoice: 'アルトメギア・ヴァンダリズム－襲撃－を選びました。',
      evidenceNote: '墓地に同名のカードがないことを手動で確認しました。',
    },
    premises: [],
    clauses: [{ clauseKey: 'manual', status: 'applied', operations: [
      { kind: 'move', reason: 'addToHand', cause: 'effect', to: hand,
        card: { instanceId: card(vandalism), location: { zone: 'deck', player: 'self' } } },
      { kind: 'reveal', card: { instanceId: card(vandalism), location: hand }, toPlayer: 'opponent' },
      { kind: 'shuffle', player: 'self', outcome: 'unknown' },
    ] }],
  });
  function declareAndSearch(cid: number, discard: number) {
    expect(findCard(editor, discard).location.zone).toBe('hand');
    editor = playBook(editor, { kind: 'activation', source: card(academy) },
      { effect: 'declare-and-search', name: cid, cards: { discard: card(discard) } });
    expect(findCard(editor, discard).location.zone).toBe('graveyard');
    editor = playBook(editor, resolution, { cards: { 'check-academy-source': card(academy), search: card(cid) } });
    expect(findCard(editor, cid).location.zone).toBe('hand');
  }
  declareAndSearch(graflare, vandalism);
  editor = activate(editor, graflare, 'summon-and-set');
  editor = playBook(editor, resolution, { slot: 1, slots: { 'set-spell-trap': 0 }, options: { 'set-zone': 'spell-trap' },
    cards: { 'select-set-zone': card(burnish) } });
  editor = playBook(editor, { kind: 'activation', source: card(burnish) },
    { effect: 'place-or-search', cards: { 'check-face-up-activation': card(burnish) } });
  editor = playBook(editor, resolution, { options: { result: 'search' },
    cards: { 'check-academy': card(academy), search: card(maecenas) } });
  declareAndSearch(litera, maecenas);
  editor = activate(editor, litera, 'summon-and-recover');
  editor = playBook(editor, resolution, { slot: 2, cards: { recover: card(maecenas) } });
  declareAndSearch(fineMelt, maecenas);
  editor = activate(editor, fineMelt, 'summon-and-draw');
  expect(editor.session.state.players.self.remainingDeckCount).toBe(26);
  editor = playBook(editor, resolution, { slot: 3 });
  expect(editor.session.state.players.self.remainingDeckCount).toBe(25);
  return { revived, defined, ogre: land(editor, 'ディアクトロス②、グラフレア③、ファインメルト③、リテラ③、墓地のメセナ②（メディウスは除外）') };
}
