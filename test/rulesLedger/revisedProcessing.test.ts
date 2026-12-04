import { expect, it } from 'vitest';
import type { ActiveRestriction, ResponseWindow, Selector } from '../../src/core';
import { commitMoveDraft, type RouteSession } from '../../src/moves';
import { fieldSpellTrap, prepareCard, spellTrapActivation } from './activationAuditScene';
import { extraDown, field, grave, hand, id, locate, main, prepare,
  runDefinedSummon, summon } from './summonAuditScene';
import { activateNamed, applied, coverResolution, directResolve, dragonmaidRelaxation, monsterRelief,
  getNamedCard, openMaterialSpell, preparedActivation, readZone, resolveNamed, selfHand, type ClauseOperation,
  withCardDefinition } from './revisedRuleScene';
import { clause, definition, reference, select, selectorChoice } from '../moves/draftScene';
import { confirm } from '../moves/chainScene';

it('[P15.TextOrder] [P15.HandReturnThen] returns a Main Deck monster before Monster Relief Special Summons a Level 4', () => {
  const { route: start, target } = monsterRelief(false);
  const active = confirm(start, activateNamed(start, 'モンスターレリーフ', target).draft);
  const { composed, node } = coverResolution(active, resolveNamed(active, question =>
    select(question.kind === 'cards' ? id('アレキサンドライドラゴン') : question.candidates[0].id),
  'monster/self/0'));
  expect(node.clauses.map(row => [row.clauseKey, row.status, row.operations[0]?.kind]))
    .toEqual([['return', 'applied', 'move'], ['summon', 'applied', 'summon']]);
  expect(readZone(composed.state, id(target))).toBe('hand');
  expect(readZone(composed.state, id('アレキサンドライドラゴン'))).toBe('monster');
  expect(composed.state.cards.find(card => card.instanceId === id('アレキサンドライドラゴン'))
    ?.location).toMatchObject(main(0));
  const direct = directResolve(active, node.clauses);
  expect(direct).toMatchObject({ ok: true, judgment: { status: '合法' } });
  if (!direct.ok) throw Error(direct.diagnostic.code);
  expect(readZone(direct.value, id(target))).toBe('hand');
  expect(direct.value.cards.find(card => card.instanceId === id('アレキサンドライドラゴン'))
    ?.location).toMatchObject(main(0));
  const reversed = directResolve(active, [...node.clauses].reverse());
  expect(reversed).toMatchObject({ ok: false, diagnostic: { code: 'clause-outcome-invalid', clauseKey: 'summon' } });
  const wrongDestination = directResolve(active, [applied('return', {
    kind: 'move', card: locate(active, target), reason: 'return', cause: 'effect',
    to: { zone: 'extra', face: 'down', player: 'self' },
  }), node.clauses[1]]);
  expect(wrongDestination).toMatchObject({ ok: false, diagnostic: { code: 'clause-operation-invalid',
    clauseKey: 'return' } });
});

it('[P15.HandOnlyJointActivation] [P15.HandOnlyJointTarget] accepts a Fusion target for Dragonmaid Downtime on both boards', () => {
  for (const mixed of [false, true]) {
    const { route, source, fusion, mainDeck } = dragonmaidRelaxation(mixed);
    for (const target of mixed ? [fusion, mainDeck] : [fusion]) {
      const before = structuredClone(route.state);
      const { result, direct } = preparedActivation(route, source, target);
      const link = { activationChoices: [{ clauseKey: 'choose',
        choices: [{ kind: 'targets', choiceKey: 'target', cards: [id(target)] }] }] };
      expect(result).toMatchObject({ kind: 'complete',
        session: { state: { chain: { links: [link] } } } });
      expect(direct).toMatchObject({ ok: true, judgment: { status: '合法' },
        value: { chain: { links: [link] } } });
      if (result.kind !== 'complete') throw Error('Expected activation');
      expect(result.session.nodes.at(-1)?.historical.judgment.status).toBe('合法');
      expect(result.session.state.chain?.links).toHaveLength(1);
      expect(readZone(result.session.state, id(target))).toBe('monster');
      expect(route.state).toEqual(before);
    }
  }
});

it('[B09.FusionMaterialOrder] places the Fusion Monster in a zone vacated by its material', () => {
  const source = '融合';
  const target = 'target';
  const feather = 'Ｅ・ＨＥＲＯ フェザーマン';
  const burst = 'Ｅ・ＨＥＲＯ バーストレディ';
  const initial = prepare(
    { name: source, location: hand, types: [] },
    { name: target, location: extraDown, types: ['fusion', 'effect'] },
    { name: feather, location: field(feather, main(1)), types: ['normal'] },
    { name: burst, location: hand, types: ['normal'] },
    { name: '青眼の白龍', location: field('青眼の白龍', main(3)), types: ['normal'] },
  );
  const prepared = withCardDefinition(initial, target, { name: 'Ｅ・ＨＥＲＯ フレイム・ウィングマン' });
  const members = { side: 'actor', zones: ['hand', 'monster'],
    konamiIds: [feather, burst].map(name => getNamedCard(prepared, name).konamiId) } as const;
  const active = openMaterialSpell(prepared, source, 'fusion', { side: 'actor', zones: ['extra'] },
    members, 2);
  const chosen = summon(active, 'fusion', main(1), [feather, burst]);
  const { node, composed } = coverResolution(active, runDefinedSummon(active, chosen));
  expect(node.clauses[0].operations).toMatchObject([{
    kind: 'summon', method: 'fusion', card: { instanceId: id(target) },
    materials: [{ card: { instanceId: id(feather) }, to: grave },
      { card: { instanceId: id(burst) }, to: grave }], to: main(1),
  }]);
  expect(readZone(composed.state, id(feather))).toBe('graveyard');
  expect(readZone(composed.state, id(burst))).toBe('graveyard');
  expect(readZone(composed.state, id(target))).toBe('monster');
  const occupiedByNonMaterial = summon(active, 'fusion', main(3), [feather, burst]);
  const blockedDraft = runDefinedSummon(active, occupiedByNonMaterial);
  expect(blockedDraft.read).toMatchObject({ kind: 'refusal', diagnostic: { code: 'draft-answer-invalid' } });
  const blocked = directResolve(active, [{ ...node.clauses[0], operations: [occupiedByNonMaterial] }]);
  expect(blocked).toMatchObject({ ok: false, diagnostic: { code: 'field-slot-occupied', clauseKey: 'bring' } });
});

it('[B09.RitualMaterialOrder] removes the Tribute before placing the Ritual Monster in its vacated zone', () => {
  const source = '機械天使の絶対儀式';
  const tribute = 'サイバー・エンジェル－弁天－';
  const initial = prepare(
    { name: source, location: hand, types: [] },
    { name: 'target', location: hand, types: ['ritual', 'effect'], level: 6 },
    { name: tribute, location: field(tribute, main(1)), types: ['ritual', 'effect'], level: 6 },
    { name: 'クリッター', location: field('クリッター', main(2)), types: ['effect'], level: 3 },
  );
  const prepared = withCardDefinition(initial, 'target', { name: 'サイバー・エンジェル－韋駄天－' });
  const active = openMaterialSpell(prepared, source, 'ritual',
    { side: 'actor', zones: ['hand'], attributes: { monsterTypes: ['ritual'] } },
    { side: 'actor', zones: ['monster'], attributes: { level: 6 } }, 1);
  const { node, composed } = coverResolution(active, runDefinedSummon(active,
    summon(active, 'ritual', main(1), [tribute])));
  expect(node.clauses[0].operations).toMatchObject([{
    kind: 'summon', method: 'ritual', materials: [{ card: { instanceId: id(tribute) }, to: grave }],
    to: main(1),
  }]);
  expect(readZone(composed.state, id(tribute))).toBe('graveyard');
  expect(readZone(composed.state, id('target'))).toBe('monster');
  const occupiedByNonTribute = summon(active, 'ritual', main(1), ['クリッター']);
  const refusal = runDefinedSummon(active, occupiedByNonTribute);
  expect(refusal.read).toMatchObject({ kind: 'refusal', diagnostic: { code: 'selector-mismatch' } });
  const bad = { ...node.clauses[0], operations: [occupiedByNonTribute],
    choices: [{ kind: 'cards' as const, choiceKey: 'materials', cards: [id('クリッター')] }] };
  expect(directResolve(active, [bad])).toMatchObject({ ok: false,
    diagnostic: { code: 'selector-mismatch', clauseKey: 'bring' } });
});

it('[P15.BlockOrder] [P15.BlockReevaluation] permits the last search only after the earlier bullet removes the search restriction', () => {
  const source = '揺れる眼差し';
  const thunderKing = 'ライオウ';
  const other = 'デーモンの召喚';
  const searchCopy = 'デッキの揺れる眼差し';
  const pendulum = '竜剣士ラスターＰ';
  const ownDeck = { zone: 'deck', player: 'self' } as const;
  const start = prepare(
    { name: source, location: hand, types: [] },
    { name: thunderKing, location: field(thunderKing, main(0, 'opponent'), 'opponent'),
      types: ['effect'], owner: 'opponent' },
    { name: other, location: field(other, main(1, 'opponent'), 'opponent'),
      types: ['normal'], owner: 'opponent' },
    { name: pendulum, location: ownDeck, types: ['pendulum', 'effect'] },
    { name: searchCopy, location: ownDeck, types: [] },
  );
  const deckSelector = { side: 'actor', zones: ['deck'] } as const;
  const enemy = { side: 'other', zones: ['monster'] } as const;
  const search = (key: string, selector: Selector) => clause(key,
    { kind: 'move', reason: 'addToHand', cause: 'effect', selector, to: 'hand' },
    { phase: 'resolution', isMandatory: false, choices: [selectorChoice(key + '-choice', selector)] });
  // 4 枚を破壊した直後の盤面で、デッキから手札に加える処理と除外だけを入力します。
  const spell = spellTrapActivation(getNamedCard(start, source).konamiId, 'hand', 'open');
  const effect = { ...spell, requiresSourceCleanup: true, clauses: [...spell.clauses,
    search('two', { ...deckSelector, attributes: { monsterTypes: ['pendulum'] } }),
    clause('three', { kind: 'move', reason: 'banish', cause: 'effect', to: 'banished',
      destinationFace: 'up', selector: enemy },
    { phase: 'resolution', isMandatory: false, choices: [selectorChoice('banish', enemy)] }),
    search('four', { ...deckSelector, konamiIds: [start.catalog.cards.find(card => card.name === searchCopy)!.konamiId] }),
  ] };
  const prepared = withCardDefinition(start, source, {
    attributes: { kinds: ['spell'] }, isQuickPlaySpell: true,
  }, [effect]);
  const ready = withCardDefinition(prepared, searchCopy, { name: source, attributes: { kinds: ['spell'] } });
  const restriction: ActiveRestriction = { id: 'restriction:audit-search', startsAt: 'node:prepared',
    source: locate(ready, thunderKing), player: 'self', definition: {
      key: 'search-lock', action: 'move', forbidden: deckSelector, affectedSide: 'other',
      duration: 'whileFaceUp', starts: 'application',
    } };
  const board: RouteSession = { ...ready, state: { ...ready.state, restrictions: [restriction] } };
  const active = confirm(board, activateNamed(board, source).draft);
  const answer = (banish: string, applySecond: boolean) => resolveNamed(active, question => {
    if (question.kind === 'clauseStatus') {
      return select(question.clauseKey !== 'two' || applySecond ? 'apply' : 'skip');
    }
    if (question.clauseKey === 'two') return select(id(pendulum));
    return select(id(question.clauseKey === 'three' ? banish : searchCopy));
  });
  const { node, composed } = coverResolution(active, answer(thunderKing, false));
  expect(node.clauses.map(row => [row.clauseKey, row.status]))
    .toEqual([['two', 'skipped'], ['three', 'applied'], ['four', 'applied']]);
  expect(readZone(composed.state, id(thunderKing))).toBe('banished');
  expect(readZone(composed.state, id(searchCopy))).toBe('hand');
  expect(readZone(composed.state, id(pendulum))).toBe('deck');
  for (const attempt of [answer(thunderKing, true), answer(other, false)]) {
    expect(commitMoveDraft(active, attempt.draft)).toMatchObject({ kind: 'refusal',
      diagnostic: { code: 'restriction-violated' } });
  }
  const wronglySearched: ClauseOperation = { kind: 'move', card: locate(active, pendulum),
    reason: 'addToHand', cause: 'effect', to: hand };
  const second = { ...applied('two', wronglySearched), choices: [{ kind: 'cards' as const,
    choiceKey: 'two-choice', cards: [id(pendulum)], fromDeck: 'self' as const }] };
  expect(directResolve(active, [second, ...node.clauses.slice(1)])).toMatchObject({ ok: false,
    diagnostic: { code: 'restriction-violated', clauseKey: 'two' } });
  const banishment = node.clauses[1].operations[0];
  if (banishment.kind !== 'move') throw Error('Expected banishment');
  const third = { ...node.clauses[1], choices: [{ kind: 'cards' as const, choiceKey: 'banish', cards: [id(other)] }],
    operations: [{ ...banishment, card: locate(active, other) }] };
  expect(directResolve(active, [node.clauses[0], third, node.clauses[2]])).toMatchObject({ ok: false,
    diagnostic: { code: 'restriction-violated', clauseKey: 'four' } });
});

it('[P15.BlockOrder] continues to the next independent bullets when Harmonia is absent at resolution', () => {
  const source = '調和ノ天救竜';
  const material = 'スターダスト・ドラゴン';
  const enemy = 'デーモンの召喚';
  const otherSynchros = ['レッド・デーモンズ・ドラゴン', 'ブラック・ローズ・ドラゴン',
    'エンシェント・フェアリー・ドラゴン', 'パワー・ツール・ドラゴン', '氷結界の龍 トリシューラ'];
  const ready = prepare(
    { name: source, location: hand, types: ['effect'] },
    { name: material, location: extraDown, types: ['synchro', 'effect'] },
    ...otherSynchros.map(name => ({
      name, location: extraDown, types: ['synchro' as const, 'effect' as const],
    })),
    { name: enemy, location: field(enemy, main(0, 'opponent'), 'opponent'),
      owner: 'opponent', types: ['normal'] },
  );
  const eligible = { ...selfHand, relation: 'effectSource' } as const;
  const revealed = { side: 'actor', zones: ['extra'] } as const;
  const enemyField = { side: 'other', zones: ['monster'] } as const;
  // 6 体を見せたリンクの解決部分だけを調べます。
  const effect = definition([clause('two', { kind: 'summon', method: 'special', selector: eligible },
    { phase: 'resolution' }), clause('four', { kind: 'move', reason: 'send', cause: 'effect',
    selector: revealed, to: 'graveyard' }, { phase: 'resolution',
    choices: [selectorChoice('revealed', revealed)] }),
  clause('six', { kind: 'move', reason: 'destroy', cause: 'effect', selector: enemyField, to: 'graveyard' },
    { phase: 'resolution', choices: [selectorChoice('enemy', enemyField)] })],
  { timing: { phases: ['main1'], opportunity: 'linkResponse' } });
  const prepared = withCardDefinition(ready, source, {}, [effect]);
  const window: Extract<ResponseWindow, { kind: 'link' }> = {
    kind: 'link', id: 'window:harmonia-resolution', chainId: 'chain:harmonia', linkId: 'link:harmonia',
  };
  // 相手のチェーン 1 の効果に応答して 6 体を見せ、残ったハルモニアのリンクを解決する時点です。
  const activated: RouteSession = { ...prepared, state: { ...prepared.state, window, chain: {
    id: window.chainId, links: [{ status: 'pending', link: {
      id: window.linkId, chainId: window.chainId, number: 2, committedAt: 'node:harmonia-activated',
      source: locate(prepared, source), actor: 'self', effect: reference(getNamedCard(prepared, source).effects[0]),
    } }],
  } } };
  let successfulClauses: RouteSession['nodes'][number]['executable']['clauses'] = [];
  for (const removed of [false, true]) {
    const active = removed ? { ...activated, state: { ...activated.state,
      cards: activated.state.cards.map(card => card.instanceId === id(source)
        ? { ...card, location: grave, knownTo: ['self', 'opponent'] as const } : card),
    } } : activated;
    const reply = resolveNamed(active, question => {
      if (question.kind === 'clauseStatus') return select(removed && question.clauseKey === 'two' ? 'fail' : 'apply');
      if (question.clauseKey === 'two') return select(id(source));
      return select(id(question.clauseKey === 'four' ? material : enemy));
    });
    const composed = confirm(active, reply.draft);
    const resolved = composed.nodes.slice(active.nodes.length).find(row => row.executable.lifecycle.kind === 'resolve')!;
    const { clauses } = resolved.executable;
    if (!removed) successfulClauses = clauses;
    expect(clauses.map(row => [row.clauseKey, row.status])).toEqual([
      ['two', removed ? 'failed' : 'applied'], ['four', 'applied'], ['six', 'applied'],
    ]);
    const direct = directResolve(active, clauses);
    if (!direct.ok) throw Error(direct.diagnostic.code);
    for (const state of [composed.state, direct.value]) {
      expect(readZone(state, id(source))).toBe(removed ? 'graveyard' : 'monster');
      expect(readZone(state, id(material))).toBe('graveyard');
      expect(readZone(state, id(enemy))).toBe('graveyard');
    }
    expect(directResolve(active, [clauses[0], clauses[2], clauses[1]])).toMatchObject({
      ok: false, diagnostic: { code: 'clause-outcome-invalid', clauseKey: 'four' },
    });
    if (removed) {
      const before = structuredClone(active.state);
      const attempt = resolveNamed(active, question => select(question.kind === 'clauseStatus'
        ? 'apply' : id(source)));
      expect(commitMoveDraft(active, attempt.draft)).toMatchObject({ kind: 'refusal',
        diagnostic: { code: 'selector-mismatch' } });
      expect(directResolve(active, [successfulClauses[0], ...clauses.slice(1)])).toMatchObject({
        ok: false, diagnostic: { code: 'instance-not-in-origin', clauseKey: 'two' },
      });
      expect(active.state).toEqual(before);
    }
  }
});

function salamandraFusion() {
  const source = 'サラマンドラ・フュージョン';
  const equipped = '炎の剣士';
  const incoming = '極炎の剣士';
  // 炎の剣士に装備済みの準備盤面で、③の解決を調べます。
  const initial = prepare(
    { name: source, location: fieldSpellTrap(0, 'up'), types: [] },
    { name: equipped, location: field(equipped, main(0)), types: ['fusion'] },
    { name: incoming, location: extraDown, types: ['fusion', 'effect'] },
    { name: '禁じられた聖槍', location: grave, types: [] },
  );
  const nameSelector = (name: string, zones: Selector['zones']): Selector =>
    ({ side: 'actor', zones, konamiIds: [initial.catalog.cards.find(card => card.name === name)!.konamiId] });
  const sending = (key: string, selector: Selector, requiresApplied?: string) =>
    clause(key, { kind: 'move', reason: 'send', cause: 'effect', selector, to: 'graveyard' },
      { phase: 'resolution', choices: [selectorChoice(key + '-card', selector)], requiresApplied });
  const sendEquip = sending('send-equip', nameSelector(source, ['spellTrap']));
  const sendMonster = sending('send-monster', nameSelector(equipped, ['monster']), sendEquip.key);
  const summonable = nameSelector(incoming, ['extra']);
  const effect = definition([sendEquip, sendMonster, clause('summon', {
    kind: 'summon', selector: summonable, method: 'special', treatedAs: 'fusion',
  }, { phase: 'resolution', requiresApplied: sendMonster.key,
    choices: [selectorChoice('fusion-target', summonable)] })], { domain: 'spellTrap' });
  const ready = withCardDefinition(initial, source, { attributes: { kinds: ['spell'] } }, [effect]);
  const active = confirm(ready, activateNamed(ready, source).draft);
  const resolve = (route: RouteSession, failedClause?: string) => resolveNamed(route, question => {
    if (question.kind === 'clauseStatus') return select(question.clauseKey === failedClause ? 'fail' : 'apply');
    if (question.clauseKey === 'send-equip') return select(id(source));
    if (question.clauseKey === 'send-monster') return select(id(equipped));
    return select(id(incoming));
  }, 'monster/self/0');
  return { active, resolve, source, equipped, incoming };
}

it('[B09.TreatedAsFusion] records a material-free Special Summon as a Fusion Summon and checks its treatment', () => {
  const { active, resolve, source, equipped, incoming } = salamandraFusion();
  const { node, composed } = coverResolution(active, resolve(active));
  expect(node.clauses.map(row => [row.clauseKey, row.status]))
    .toEqual([['send-equip', 'applied'], ['send-monster', 'applied'], ['summon', 'applied']]);
  expect(readZone(composed.state, id(source))).toBe('graveyard');
  expect(readZone(composed.state, id(equipped))).toBe('graveyard');
  expect(readZone(composed.state, id(incoming))).toBe('monster');
  const record = node.clauses[2].operations[0];
  if (record.kind !== 'summon') throw Error('Expected summon');
  expect(record).toMatchObject({ method: 'special', treatedAs: 'fusion', materials: [] });
  const withoutTreatment = { ...record, treatedAs: undefined };
  expect(directResolve(active, [...node.clauses.slice(0, 2),
    { ...node.clauses[2], operations: [withoutTreatment] }])).toMatchObject({
    ok: false, diagnostic: { code: 'clause-operation-invalid', clauseKey: 'summon' },
  });
});

it('[B09.TreatedAsFusionSendRequirement] skips the Fusion-treated summon when either required send fails', () => {
  const { active, resolve, source, equipped, incoming } = salamandraFusion();
  const { node } = coverResolution(active, resolve(active));
  // チェーン 2 でコズミック・サイクロンにより装備魔法だけが除外された準備盤面です。
  const equipGone = prepareCard(active, id(source), { zone: 'banished', player: 'self', face: 'up' });
  // 禁じられた聖槍が適用された準備盤面で、③による装備先の移動だけを制限します。
  const protectedMonster: RouteSession = {
    ...active, state: { ...active.state, restrictions: [{
      id: 'restriction:lance', startsAt: 'node:prepared-lance', player: 'self',
      source: locate(active, '禁じられた聖槍'),
      definition: { key: 'spell-immunity', action: 'move', duration: 'endOfTurn', starts: 'application',
        forbidden: { zones: ['monster'], side: 'actor', konamiIds: [getNamedCard(active, equipped).konamiId] } },
    }] },
  };
  for (const [route, failedKey, equipZone, states] of [
    [equipGone, 'send-equip', 'banished', ['failed', 'skipped', 'skipped']],
    [protectedMonster, 'send-monster', 'graveyard', ['applied', 'failed', 'skipped']],
  ] as const) {
    const before = structuredClone(route.state);
    const reply = resolve(route, failedKey);
    expect(reply.questions.some(question => question.clauseKey === 'summon')).toBe(false);
    const result = confirm(route, reply.draft);
    const clauses = result.nodes.slice(route.nodes.length)
      .find(row => row.executable.lifecycle.kind === 'resolve')!.executable.clauses;
    expect(clauses.map(row => row.status)).toEqual(states);
    expect(clauses[2].operations).toEqual([]);
    const direct = directResolve(route, clauses);
    if (!direct.ok) throw Error(direct.diagnostic.code);
    for (const board of [result.state, direct.value]) {
      expect(readZone(board, id(source))).toBe(equipZone);
      expect(readZone(board, id(equipped))).toBe('monster');
      expect(readZone(board, id(incoming))).toBe('extra');
    }
    expect(directResolve(route, [...clauses.slice(0, 2), node.clauses[2]])).toMatchObject({
      ok: false, diagnostic: { code: 'clause-outcome-invalid', clauseKey: 'summon' },
    });
    expect(route.state).toEqual(before);
  }
  expect(commitMoveDraft(protectedMonster, resolve(protectedMonster).draft)).toMatchObject({
    kind: 'refusal', diagnostic: { code: 'restriction-violated' },
  });
  expect(directResolve(protectedMonster, node.clauses)).toMatchObject({
    ok: false, diagnostic: { code: 'restriction-violated', clauseKey: 'send-monster' },
  });
});
