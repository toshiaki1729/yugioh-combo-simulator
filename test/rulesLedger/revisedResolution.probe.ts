import { expect, it } from 'vitest';
import { applyNode, getExpectedUsageTransitions, type ClauseOutcome, type EffectDefinition,
  type ExecutableNode, type InstanceId } from '../../src/core';
import { commitMoveDraft, readMoveDraft, type RouteSession } from '../../src/moves';
import { getEffect, catalog } from '../core/helpers/artmageScene';
import { confirm, inspectAction, orderTriggers, requestOtherTriggers } from '../moves/chainScene';
import { clause, definition, select, selectorChoice } from '../moves/draftScene';
import { directActivation, fieldMonster, fieldSpellTrap, prepareCard } from './activationAuditScene';
import { scene } from './basicAuditScene';
import { activateNamed, applied, directResolve, dragonmaidRelaxation, failed, monsterRelief, normalTrap, openMaterialSpell,
  readZone, resolveNamed, selfField, selfHand, setTrapEffect, withCardDefinition,
  boundReturn, preparedActivation, getNamedCard, type ClauseOperation } from './revisedRuleScene';
import { extraDown, field, grave, hand, id, locate, main, prepare,
  runDefinedSummon, summon } from './summonAuditScene';

const mesena = 21486;
const graflare = 21421;
const diactorus = 21443;
const victim = 4028;
const evacuation = 5914;
const timingObserver = '最後の戻しを確認する監査用の効果';
const resolutionNotes = { playerChoice: '解決を記録します。', evidenceNote: '公式のカード本文を確認しました。' };

function print(label: string, value: unknown) {
  console.log('T118', label, JSON.stringify(value));
}

function move(card: Extract<ClauseOperation, { kind: 'move' }>) { return card; }

function recordOutcomes(route: RouteSession, result: ReturnType<typeof commitMoveDraft>) {
  if (result.kind !== 'complete') return { kind: result.kind,
    ...(result.kind === 'refusal' ? { code: result.diagnostic.code,
      status: 'status' in result.diagnostic ? result.diagnostic.status : undefined }
      : { question: result.question.kind }) };
  const node = result.session.nodes.slice(route.nodes.length).find(row =>
    ['activate', 'resolve'].includes(row.executable.lifecycle.kind))!;
  return { judgment: node.historical.judgment.status, code: node.historical.judgment.finding.code,
    clauses: node.executable.clauses.map(row => [row.clauseKey, row.status, ...row.operations.map(operation)]),
    zones: result.session.state.cards.filter(row => row.identity.kind === 'known').map(row =>
      [row.identity.kind === 'known' && row.identity.konamiId, row.location.zone]),
    route: result.session };
}

function operation(entry: ClauseOperation) {
  if (entry.kind === 'move') return [entry.card.instanceId, entry.reason, entry.to.zone];
  if (entry.kind === 'summon') return [entry.card.instanceId, entry.method, entry.treatedAs ?? null,
    entry.to.zone, entry.materials.length];
  return [entry.kind];
}

function directOutcomes(result: ReturnType<typeof applyNode>) {
  return result.ok ? { judgment: result.judgment?.status, code: result.judgment?.finding.code,
    clauses: result.executable.clauses.map(row => [row.clauseKey, row.status, ...row.operations.map(operation)]),
    zones: result.value.cards.filter(row => row.identity.kind === 'known').map(row =>
      [row.identity.kind === 'known' && row.identity.konamiId, row.location.zone]),
  } : { kind: 'refusal', status: result.status, code: result.diagnostic.code,
    clause: result.diagnostic.clauseKey };
}

function observeResolution(label: string, route: RouteSession,
  draft: ReturnType<typeof resolveNamed>, recorded: ReturnType<typeof applyNode>, watched: InstanceId[]) {
  const before = structuredClone(route.state);
  const outcome = commitMoveDraft(route, draft.draft);
  const composed = recordOutcomes(route, outcome);
  const { route: _result, zones: _zones, ...summary } = composed;
  const { zones: _directZones, ...direct } = directOutcomes(recorded);
  expect(route.state).toEqual(before);
  print(label, { composer: { ...summary, ...(outcome.kind === 'complete' &&
    { zones: watched.map(name => readZone(outcome.session.state, name)) }) },
    applyNode: { ...direct, ...(recorded.ok &&
      { zones: watched.map(name => readZone(recorded.value, name)) }) },
    questions: draft.questions.map(question => question.kind), unchangedInput: true });
  return outcome;
}

function makeMesenaBoard(extra: boolean, respondingPlayer?: 'self' | 'opponent') {
  const observerCard = { konamiId: 90001, revision: 'audit', aliases: [], evidenceIds: [],
    name: timingObserver, attributes: { kinds: ['monster' as const], monsterTypes: ['effect' as const],
      hasCompleteMonsterTypes: true }, effects: [definition([], { conditions: [{
        kind: 'unsupported', evidenceId: 'evidence',
        sourceText: 'このカードがモンスターゾーンに存在する状態で、他のモンスターが場から手札・ＥＸデッキに戻った時に発動できる。',
      }], timing: { phases: ['main1'], opportunity: 'trigger' } })] };
  const base = scene([mesena, graflare, victim, evacuation, observerCard.konamiId], []);
  const [source, mainMonster, opposing, trap] = base.state.cards;
  const observer = base.state.cards[4].instanceId;
  const fusion = base.state.cards.find(card => card.location.zone === 'extra')!;
  const target = extra ? fusion : mainMonster;
  const bounceSelector = { side: 'either', zones: ['monster', 'extraMonster'] } as const;
  const returnTo = extra && respondingPlayer === 'opponent' ? 'extra' : 'hand';
  const bounce = setTrapEffect([boundReturn(returnTo, bounceSelector)], bounceSelector);
  const state = { ...base.state, turn: 2, cards: base.state.cards.map(row =>
    row === fusion ? { ...row, identity: { kind: 'known' as const, konamiId: diactorus } } : row),
  window: { kind: 'afterProcedure', id: 'window:prepared-summon' } as const };
  const trapCard = { konamiId: evacuation, revision: 'audit', aliases: [], evidenceIds: [],
    name: '強制脱出装置', attributes: { kinds: ['trap' as const] },
    effects: [{ ...bounce, konamiId: evacuation }] };
  const opponentCard = { konamiId: victim, revision: 'audit', aliases: [], evidenceIds: [], effects: [],
    name: 'デーモンの召喚', attributes: { kinds: ['monster' as const], monsterTypes: ['normal' as const],
      hasCompleteMonsterTypes: true } };
  let ready: RouteSession = { ...base,
    catalog: { ...catalog, cards: [...catalog.cards, trapCard, opponentCard, observerCard] }, state };
  ready = prepareCard(ready, target.instanceId, fieldMonster(0));
  ready = prepareCard(ready, opposing.instanceId, fieldMonster(0, 'opponent'));
  ready = prepareCard(ready, source.instanceId, grave);
  ready = prepareCard(ready, observer, fieldMonster(1));
  if (respondingPlayer) {
    ready = prepareCard(ready, trap.instanceId, fieldSpellTrap(0, 'down', respondingPlayer), 1);
  }
  return { ready, source: source.instanceId, target: target.instanceId, opposing: opposing.instanceId,
    trap: trap.instanceId, observer };
}

function activateMesena(ready: RouteSession, source: InstanceId, target: InstanceId) {
  const effect = getEffect(mesena, 'return-and-destroy');
  const sourceCard = ready.state.cards.find(row => row.instanceId === source)!;
  const { draft } = inspectAction(ready, { kind: 'activation', source }, question => {
    if (question.kind === 'effect') {
      return select(question.candidates.find(row => row.effect?.effectKey === effect.effectKey)!.id);
    }
    if (question.kind === 'targets') return select(target);
    if (question.kind === 'face') return select('up');
  });
  const compared = directActivation(ready.state, source, effect, 'self', [
    { ...applied('banish', move({ kind: 'move', card: { instanceId: source, location: grave },
      to: { zone: 'banished', player: 'self', face: 'up' }, reason: 'banish', cause: 'cost' })),
    phase: 'activation' },
    { ...applied('target'), phase: 'activation', choices: [{ kind: 'targets', choiceKey: 'monster',
      cards: [target] }] },
  ]);
  if (compared.lifecycle.kind !== 'activate') throw Error('Expected activation');
  const link = compared.lifecycle.link;
  compared.usageTransitions = effect.usage.flatMap(policy =>
    getExpectedUsageTransitions(ready.state, compared, effect, policy, true, sourceCard, link) ?? []);
  const result = applyNode(ready.state, compared, ready.catalog, 'commit');
  const composed = confirm(ready, draft);
  expect(result).toMatchObject({ ok: true, judgment: { status: '合法' } });
  expect(readZone(composed.state, source)).toBe('banished');
  return composed;
}

function evac(ready: RouteSession, trap: InstanceId, target: InstanceId,
  actor: 'self' | 'opponent') {
  const active = confirm(ready, activateNamed(ready, trap.slice('instance:'.length),
    target.slice('instance:'.length), actor).draft);
  expect(active.state.chain?.links.at(-1)?.link).toMatchObject({ number: 2, actor });
  const reply = confirm(active, resolveNamed(active, question => select(question.candidates[0].id)).draft);
  let state = ready.state;
  for (const { executable } of reply.nodes.slice(ready.nodes.length)) {
    const applied = applyNode(state, executable, ready.catalog, 'commit');
    if (!applied.ok) throw Error(applied.diagnostic.code);
    state = applied.value;
  }
  expect(state).toEqual(reply.state);
  return reply;
}

function resolveMesena(route: RouteSession, ops: ClauseOperation[], status: 'applied' | 'failed',
  useFinish: boolean) {
  return resolveNamed(route, question => {
    if (question.kind === 'manualNotes') return { kind: 'notes', notes: resolutionNotes };
    if (question.kind === 'manualClause') {
      return useFinish ? select(status === 'applied' ? 'finish' : 'failed')
        : { kind: 'manual', status, operations: ops };
    }
    return select(question.candidates[0].id);
  });
}

function mesenaReply(route: RouteSession, label: string, ops: ClauseOperation[],
  watched: InstanceId[], status: 'applied' | 'failed' = 'applied', useFinish = false) {
  const results = status === 'failed' ? failed('return-and-destroy', ...ops) : applied('return-and-destroy', ...ops);
  const draft = resolveMesena(route, ops, status, useFinish);
  const processing: ExecutableNode['processing'] = { mode: 'manual', committedAt: 'node:audit-resolution',
    ...resolutionNotes, evidenceIds: [], remainingUnknowns: [] };
  return observeResolution(label, route, draft, directResolve(route, [results], processing), watched);
}

function tryTrigger(label: string, route: RouteSession, reply: ReturnType<typeof resolveNamed>,
  source: InstanceId, effect: EffectDefinition, directClauses: ClauseOutcome[] = []) {
  const getQuestion = (read: ReturnType<typeof readMoveDraft>) => read.kind === 'question' ? read.question
    : read.kind === 'complete' ? read.optionalQuestion : undefined;
  const initial = getQuestion(reply.read);
  const details = initial?.candidates.some(candidate => candidate.id === 'other-triggers')
    ? requestOtherTriggers(route, reply) : reply;
  const question = getQuestion(details.read);
  const candidate = question?.candidates.find(row => row.card?.instanceId === source);
  if (!candidate) throw Error('Expected a trigger-order candidate on the current baseline');
  const ordered = orderTriggers(route, details, source);
  let state = route.state;
  for (const { executable } of ordered.nodes.slice(route.nodes.length)) {
    const direct = applyNode(state, executable, route.catalog, 'commit');
    if (!direct.ok) throw Error(direct.diagnostic.code);
    state = direct.value;
  }
  const attempted = activateNamed(ordered, source.slice('instance:'.length));
  const result = commitMoveDraft(ordered, attempted.draft);
  const direct = applyNode(state, directActivation(state, source, effect, 'self', directClauses),
    route.catalog, 'commit');
  const { route: _result, zones: _zones, ...composer } = recordOutcomes(ordered, result);
  const { zones: _directZones, ...core } = directOutcomes(direct);
  const relevant = ordered.nodes.slice(route.nodes.length).filter(row => row.executable.lifecycle.kind === 'resolve');
  print(label, { offered: true, composerPending: ordered.state.pendingTriggers.length,
    resolution: relevant.map(row => row.executable.clauses.flatMap(entry => entry.operations.map(operation))),
    corePending: state.pendingTriggers.length, composer, applyNode: core });
}

it('observes the Monster Relief redirected return', () => {
  const { route, target } = monsterRelief(true);
  const activation = preparedActivation(route, 'モンスターレリーフ', target);
  expect(activation.result.kind).toBe('complete');
  expect(activation.direct.ok).toBe(true);
  if (activation.result.kind !== 'complete') throw Error('Expected activation');
  const active = activation.result.session;
  const draft = resolveNamed(active, question => select(question.candidates[0].id));
  const redirected = applied('return', move({ kind: 'move', card: locate(active, target), reason: 'return',
    cause: 'effect', to: extraDown }));
  const skipped: ClauseOutcome = { ...applied('summon'), status: 'skipped', code: 'condition-skipped',
    reason: '対象が手札に戻りませんでした。' };
  observeResolution('relief-redirect', active, draft, directResolve(active, [redirected, skipped]),
    [id(target), id('アレキサンドライドラゴン')]);
});

it('observes an omitted mandatory summon after Monster Relief succeeds in returning to hand', () => {
  const { route, target } = monsterRelief(false);
  const active = confirm(route, activateNamed(route, 'モンスターレリーフ', target).draft);
  const draft = resolveNamed(active, question => select(question.clauseKey === 'summon' ? 'fail' : 'apply'));
  expect(draft.questions.find(question => question.kind === 'clauseStatus'
    && question.clauseKey === 'summon')?.candidates).toContainEqual(expect.objectContaining({ id: 'fail' }));
  const returned = applied('return', move({ kind: 'move', card: locate(active, target),
    reason: 'return', cause: 'effect', to: hand }));
  observeResolution('relief-omit-summon', active, draft, directResolve(active, [returned, failed('summon')]),
    [id(target), id('アレキサンドライドラゴン')]);
});

it('observes the メセナ ② return matrix', () => {
  for (const extra of [false, true]) {
    const { ready, source, target, opposing, trap, observer } = makeMesenaBoard(extra);
    const active = activateMesena(ready, source, target);
    const located = (route: RouteSession, instanceId: typeof target) =>
      ({ instanceId, location: route.state.cards.find(row => row.instanceId === instanceId)!.location });
    const returned = (route: RouteSession) => move({ kind: 'move', card: located(route, target),
      cause: 'effect', reason: 'return', to: extra ? extraDown : hand });
    const destroyed = (route: RouteSession) => move({ kind: 'move', card: located(route, opposing),
      cause: 'effect', reason: 'destroy', to: { zone: 'graveyard', player: 'opponent' } });
    const key = extra ? 'extra' : 'main';
    mesenaReply(active, key + '-present', [returned(active), destroyed(active)], [target, opposing]);
    tryTrigger(key + '-simultaneous', active,
      resolveMesena(active, [returned(active), destroyed(active)], 'applied', false),
      observer, getNamedCard(active, observer.slice('instance:'.length)).effects[0]);
    mesenaReply(active, key + '-omit-required', [returned(active)], [target, opposing], 'failed');
    mesenaReply(active, key + '-false-total-failure', [], [target, opposing], 'failed', true);

    const opponentReply = makeMesenaBoard(extra, 'opponent');
    const opponentChain = activateMesena(opponentReply.ready, source, target);
    // 先に対象を返す効果のカード自体は、メセナの解決時にも相手の場に残ります。
    const targetGone = evac(opponentChain, trap, target, 'opponent');
    mesenaReply(targetGone, key + '-target-gone', [], [target, opposing], 'failed', true);
    mesenaReply(targetGone, key + '-false-tail', [destroyed(targetGone)], [target, opposing]);
    const targetSent = prepareCard(active, target, grave);
    mesenaReply(targetSent, key + '-target-grave', [], [target, opposing], 'failed', true);
    // 上のリンクの処理後に相手の場にカードがない解決時点を用意します。
    const ownReply = makeMesenaBoard(extra, 'self');
    const ownChain = activateMesena(ownReply.ready, source, target);
    const opposingGone = evac(ownChain, trap, opposing, 'self');
    mesenaReply(opposingGone, key + '-opposing-gone', [returned(opposingGone)], [target, opposing]);
  }
});

it('observes the optional 時 control after a separately recorded destruction', () => {
  for (const extra of [false, true]) {
    const { ready, source, target, observer, opposing } = makeMesenaBoard(extra);
    const enemies = { side: 'other', zones: ['monster'] } as const;
    const tail = clause('destroy', { kind: 'move', selector: enemies, to: 'graveyard',
      reason: 'destroy', cause: 'effect' }, { phase: 'resolution', requiresApplied: 'return',
      choices: [selectorChoice('victim', enemies)] });
    const sourceName = source.slice('instance:'.length);
    const sequential = definition([
      clause('target', { kind: 'choose' }, { choices: [{
        kind: 'targets', key: 'target', selector: selfField, minimum: 1, maximum: 1,
      }] }),
      boundReturn(extra ? 'extra' : 'hand'), tail,
    ], { domain: 'spellTrap', timing: { phases: ['main1'], opportunity: 'response' },
      conditions: [{ kind: 'present', selector: { side: 'actor', zones: ['graveyard'],
        relation: 'effectSource' }, minimum: 1 }] });
    const control = withCardDefinition(ready, sourceName, {}, [sequential]);
    const active = confirm(control, activateNamed(control, sourceName, target.slice('instance:'.length)).draft);
    const reply = resolveNamed(active, question => select(question.kind === 'cards' ? opposing : 'apply'));
    tryTrigger((extra ? 'extra' : 'main') + '-sequential-control', active, reply,
      observer, getNamedCard(active, observer.slice('instance:'.length)).effects[0]);
  }
});

it('observes a falsely failed mandatory destruction in a separate clause', () => {
  const source = '戻し先を指定する監査用の効果';
  const foe = 'デーモンの召喚';
  const victimSelector = { side: 'other', zones: ['monster'] } as const;
  for (const isFusion of [false, true]) {
    const target = isFusion ? '神芸獄徒 ディアクトロス' : '神芸学徒 グラフレア';
    const initial = prepare(
      { name: source, location: fieldSpellTrap(0, 'down'), types: [] },
      { name: target, location: field(target, main(0)), types: isFusion ? ['fusion'] : ['effect'] },
      { name: foe, location: field(foe, main(0, 'opponent'), 'opponent'), owner: 'opponent', types: ['normal'] },
    );
    const destroy = clause('destroy', { kind: 'move', selector: victimSelector, to: 'graveyard',
      cause: 'effect', reason: 'destroy' }, { phase: 'resolution', requiresApplied: 'return',
      choices: [selectorChoice('enemy', victimSelector)] });
    const route = normalTrap(initial, source, setTrapEffect([boundReturn(isFusion ? 'extra' : 'hand'),
      destroy], selfField));
    const active = confirm(route, activateNamed(route, source, target).draft);
    const returning = applied('return', move({ kind: 'move', reason: 'return', cause: 'effect',
      card: locate(active, target), to: isFusion ? extraDown : hand }));
    const draft = resolveNamed(active, question =>
      select(question.clauseKey === 'destroy' ? 'fail' : 'apply'));
    observeResolution('omit-tail-' + target, active, draft,
      directResolve(active, [returning, failed('destroy')]), [id(target), id(foe)]);
  }
});

it('observes the redirected return after Dragonmaid Downtime accepts a Fusion target', () => {
  for (const mixed of [false, true]) {
    const { route, source, fusion, mainDeck, opposingTrap } = dragonmaidRelaxation(mixed);
    for (const target of mixed ? [fusion, mainDeck] : [fusion]) {
      const activation = preparedActivation(route, source, target);
      expect(activation.direct).toMatchObject({ ok: true, judgment: { status: '合法' } });
      if (activation.result.kind !== 'complete') throw Error('Expected activation');
      const active = activation.result.session;
      const draft = resolveNamed(active, question =>
        select(question.kind === 'cards' ? id(opposingTrap) : 'apply'));
      const returnTarget = applied('return', move({ kind: 'move', card: locate(active, target),
        reason: 'return', cause: 'effect', to: target === fusion ? extraDown : hand }));
      const ownField = locate(active, opposingTrap);
      const followup: ClauseOutcome = target === fusion
        ? { ...applied('return-opposing'), status: 'skipped', code: 'condition-skipped',
          reason: '対象が手札に戻りませんでした。' }
        : { ...applied('return-opposing', move({ kind: 'move', card: ownField,
          reason: 'return', cause: 'effect', to: { zone: 'hand', player: 'opponent' } })),
          choices: [{ kind: 'cards', choiceKey: 'opposing', cards: [id(opposingTrap)] }] };
      observeResolution(`hand-only-resolution-${mixed ? 'mixed' : 'fusion-only'}-${target}`,
        active, draft, directResolve(active, [returnTarget, followup]), [id(target), id(opposingTrap)]);
    }
  }
});

it('observes whether Surge was already on the field at the destruction event', () => {
  const surge = 'サージ・ブリッツクリーク';
  const whisker = 'ウィスカ・ブリッツクリーク';
  const victimName = 'デーモンの召喚';
  const deckCard = 'デッキのウィスカ・ブリッツクリーク';
  for (const simultaneous of [true, false]) {
    const prepared = prepare(
      { name: surge, location: hand, types: ['effect'] },
      { name: whisker, location: hand, types: ['effect'] },
      { name: victimName, location: field(victimName, main(0, 'opponent'), 'opponent'),
        types: ['normal'], owner: 'opponent' },
      { name: deckCard, location: { zone: 'deck', player: 'self' }, types: ['effect'] },
    );
    const surgeInHand = { ...selfHand,
      konamiIds: [getNamedCard(prepared, surge).konamiId] };
    const enemy = { side: 'other', zones: ['monster'] } as const;
    const destroy = clause('destroy', { kind: 'move', reason: 'destroy', cause: 'effect',
      to: 'graveyard', selector: enemy }, { phase: 'resolution',
      ...(!simultaneous && { requiresApplied: 'summon' }) });
    const bring = clause('summon', { kind: 'summon', method: 'special', selector: surgeInHand },
      { phase: 'resolution', ...(simultaneous && { requiresApplied: 'destroy' }) });
    const starter = definition(simultaneous ? [destroy, bring] : [bring, destroy], {
      printedLabel: '①',
    });
    const deckWhisker = { side: 'actor', zones: ['deck'],
      konamiIds: [getNamedCard(prepared, deckCard).konamiId] } as const;
    const surgeTrigger = definition([clause('search', {
      kind: 'move', selector: deckWhisker, to: 'hand', reason: 'addToHand', cause: 'effect',
    }, { phase: 'resolution', choices: [selectorChoice('search-target', deckWhisker)] })], {
      effectKey: 'destruction-trigger', printedLabel: '②',
      timing: { phases: ['main1'], opportunity: 'trigger' },
      conditions: [{ kind: 'unsupported', evidenceId: 'evidence',
        sourceText: 'このカードがモンスターゾーンに存在する状態で、このカード以外のカードが効果で破壊された場合に発動できる。' }],
    });
    let route = withCardDefinition(prepared, deckCard, { name: whisker });
    route = simultaneous ? withCardDefinition(route, surge, {}, [starter, surgeTrigger])
      : withCardDefinition(withCardDefinition(route, surge, {}, [surgeTrigger]), whisker, {}, [starter]);
    const from = simultaneous ? surge : whisker;
    const action = inspectAction(route, { kind: 'activation', source: id(from) }, question => {
      if (question.kind === 'effect') return select(question.candidates.find(row =>
        row.effect?.effectKey === starter.effectKey)!.id);
    });
    // ウィスカの発動前の破壊はこの縮小定義で再現せず、解決で生じる出来事だけを調べます。
    const active = confirm(route, action.draft);
    expect(readZone(active.state, id(deckCard))).toBe('deck');
    const reply = resolveNamed(active, question => {
      if (question.kind === 'clauseStatus') return select('apply');
      return select(id(question.clauseKey === 'destroy' ? victimName : surge));
    });
    tryTrigger(simultaneous ? 'surge-simultaneous' : 'whisker-summons-before-destruction',
      active, reply, id(surge), getNamedCard(active, surge).effects.at(-1)!);
  }
});

it('observes an empty damage record enabling the dependent Snow Devil summon', () => {
  const source = 'ＶＳ 裏螺旋流雪風';
  const monster = 'ＶＳ ラゼン';
  const initial = prepare(
    { name: source, location: fieldSpellTrap(0, 'down'), types: [] },
    { name: monster, location: hand, types: ['effect'], level: 4 },
  );
  const damage = { key: 'damage', phase: 'resolution', isMandatory: true, choices: [],
    evidenceId: 'evidence', capability: 'unsupported',
    sourceText: '相手に４００ダメージを与える。' } as const;
  const summonable = { ...selfHand, konamiIds: [getNamedCard(initial, monster).konamiId] };
  const place = clause('flip', { kind: 'move', reason: 'place', cause: 'rule', to: 'spellTrap',
    selector: { side: 'actor', zones: ['spellTrap'], relation: 'effectSource' } });
  const show = clause('show', { kind: 'reveal', selector: summonable, recipient: 'other' },
    { choices: [selectorChoice('shown', summonable)] });
  const effect = definition([place, show, damage,
    clause('summon', { kind: 'summon', method: 'special', selector: summonable },
      { phase: 'resolution', isMandatory: false, requiresApplied: damage.key })],
  { domain: 'spellTrap', requiresSourceCleanup: true });
  const route = normalTrap(initial, source, effect);
  const activate = inspectAction(route, { kind: 'activation', source: id(source) }, question =>
    select(question.kind === 'cards' ? id(monster) : question.candidates[0].id));
  const active = confirm(route, activate.draft);
  const reply = resolveNamed(active, question => {
    if (question.kind === 'manualNotes') return { kind: 'notes', notes: resolutionNotes };
    if (question.kind === 'manualClause') return select('finish');
    if (question.kind === 'clauseStatus') return select('apply');
    return select(id(monster));
  });
  const composed = confirm(active, reply.draft);
  const record = composed.nodes.slice(active.nodes.length)
    .find(row => row.executable.lifecycle.kind === 'resolve')!.executable;
  if (record.processing.mode !== 'manual') throw Error('Expected manual damage');
  expect(record.clauses[0]).toMatchObject({ clauseKey: 'damage', status: 'applied', operations: [] });
  const direct = directResolve(active, [applied('damage'), record.clauses[1]], {
    ...record.processing, committedAt: 'node:audit-resolution',
  });
  observeResolution('snow-devil-empty-damage', active, reply, direct, [id(monster)]);
  expect(composed.state.players.opponent.lifePoints).toBe(active.state.players.opponent.lifePoints);
  if (direct.ok) expect(direct.value.players.opponent.lifePoints).toBe(active.state.players.opponent.lifePoints);
});

it('observes the last optional trigger after Ritual and Fusion material processing', () => {
  const clown = '闇・道化師のペーテン';
  const sangan = 'クリッター';
  for (const method of ['fusion', 'ritual'] as const) {
    const fusion = method === 'fusion';
    const source = fusion ? '融合' : '機械天使の絶対儀式';
    const initial = prepare(
      { name: source, location: hand, types: [] },
      { name: 'target', location: fusion ? extraDown : hand,
        types: fusion ? ['fusion', 'effect'] : ['ritual', 'effect'], level: fusion ? 8 : 6 },
      { name: clown, location: field(clown, main(1)), types: ['effect'], level: 3 },
      { name: sangan, location: field(sangan, main(2)), types: ['effect'], level: 3 },
      { name: '手札のペーテン', location: hand, types: ['effect'], level: 3 },
    );
    const sourceInGrave = { zones: ['graveyard'], relation: 'effectSource', side: 'actor' } as const;
    const trigger = definition([clause('banish', {
      kind: 'move', reason: 'banish', cause: 'cost', selector: sourceInGrave, to: 'banished',
      destinationFace: 'up',
    })], { timing: { phases: ['main1'], opportunity: 'trigger' },
      conditions: [{ kind: 'unsupported', evidenceId: 'evidence',
        sourceText: 'このカードが墓地へ送られた時に発動できる。' }] });
    const named = withCardDefinition(initial, 'target', { name: fusion
      ? 'スターヴ・ヴェノム・フュージョン・ドラゴン' : 'サイバー・エンジェル－弁天－' });
    const patched = withCardDefinition(named, clown, {}, [trigger]);
    const prepared: RouteSession = { ...patched, state: { ...patched.state,
      cards: patched.state.cards.map(card => card.instanceId === id('手札のペーテン')
        ? { ...card, identity: { kind: 'known', konamiId: getNamedCard(patched, clown).konamiId } } : card),
    } };
    const members = { side: 'actor', zones: ['monster'],
      konamiIds: [clown, sangan].map(name => getNamedCard(prepared, name).konamiId) } as const;
    const active = openMaterialSpell(prepared, source, method,
      { side: 'actor', zones: [fusion ? 'extra' : 'hand'] }, members, 2);
    const action = runDefinedSummon(active, summon(active, method, main(1), [clown, sangan]));
    tryTrigger(method + '-material-event', active, action, id(clown), getNamedCard(active, clown).effects[0],
      [{ ...applied('banish', { kind: 'move', card: { instanceId: id(clown), location: grave },
        reason: 'banish', cause: 'cost', to: { zone: 'banished', player: 'self', face: 'up' } }),
      phase: 'activation' }]);
  }
});

it('observes the Shailene replacement and the dependent Deck send', () => {
  const shailene = 'ティアラメンツ・シェイレーン';
  const sent = 'アレキサンドライドラゴン';
  const deckCards = ['デーモンの召喚', 'クリッター', 'サイバー・プチ・エンジェル'];
  const initial = prepare(
    { name: shailene, location: hand, types: ['effect'] },
    { name: sent, location: hand, types: ['normal'], level: 4 },
    { name: 'ディメンション・アトラクター', location: grave, types: ['effect'] },
    ...deckCards.map(name => ({ name, location: { zone: 'deck', player: 'self' } as const,
      types: ['effect' as const] })),
  );
  const summonSource = { ...selfHand, relation: 'effectSource' } as const;
  const handMonster = { ...selfHand, konamiIds: [getNamedCard(initial, sent).konamiId] };
  const deck = { side: 'actor', zones: ['deck'] } as const;
  const effect = definition([
    clause('summon', { kind: 'summon', method: 'special', selector: summonSource },
      { phase: 'resolution' }),
    clause('send-hand', { kind: 'move', selector: handMonster, to: 'graveyard', reason: 'send', cause: 'effect' },
      { phase: 'resolution' }),
    clause('send-deck', { kind: 'move', selector: deck, to: 'graveyard', reason: 'send', cause: 'effect' },
      { phase: 'resolution', requiresApplied: 'send-hand', choices: [
        { kind: 'cards', key: 'top', selector: deck, minimum: 3, maximum: 3 },
      ] }),
  ]);
  const ready = withCardDefinition(initial, shailene, {}, [effect]);
  const active = confirm(ready, activateNamed(ready, shailene).draft);
  const reply = resolveNamed(active, question => {
    if (question.kind === 'cards') return select(...deckCards.map(id));
    if (question.kind === 'clauseStatus') return select('apply');
    return select(id(question.clauseKey === 'send-hand' ? sent : shailene));
  });
  const composed = confirm(active, reply.draft);
  const node = composed.nodes.slice(active.nodes.length)
    .find(row => row.executable.lifecycle.kind === 'resolve')!.executable;
  const redirected = failed('send-hand', move({ kind: 'move', cause: 'effect', reason: 'send',
    card: locate(active, sent), to: { zone: 'banished', player: 'self', face: 'up' } }));
  const skipped: ClauseOutcome = { ...applied('send-deck'), status: 'skipped', code: 'condition-skipped',
    reason: '手札のモンスターを墓地へ送れませんでした。' };
  const zones = [shailene, sent, ...deckCards].map(id);
  observeResolution('shailene-no-replacement', active, reply, directResolve(active, node.clauses), zones);
  // 置換を表せない同じ盤面で、定義が許していない行き先を直接渡します。
  const recorded = directResolve(active, [node.clauses[0], redirected, skipped]);
  print('shailene-unbound-destination', { applyNode: directOutcomes(recorded) });
});
