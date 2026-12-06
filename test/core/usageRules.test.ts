import { expect, it } from 'vitest';
import {
  applyNode, decodeCatalog, decodeGameState, type LocatedCard, type UsagePolicy, type UsageSubject, type UsageTransition,
} from '../../src/core';
import { cost, payment, scene, checked } from './helpers/bindingScene';
import { valueOf } from './helpers/branchRoute';
import { activation, chainId, clause, close, effect, pass, step } from './helpers/historyNodes';
import { apply, graveyard, hand, monster, move, summon } from './helpers/reducerBoards';
import { endTurn, negate, negations, withResponses } from './helpers/ruleScenes';

const policy: UsagePolicy = { key: 'shared', scope: 'cardName', period: 'turn',
  limit: 1, reserveAt: 'activation', consumeOn: 'use' };
const names: UsageSubject = { scope: 'cardName', player: 'self', policyKey: policy.key, konamiId: effect.konamiId };
type Activation = ReturnType<typeof activation>;

function changes(node: Activation, subject: UsageSubject, ...transitions: UsageTransition['transition'][]): UsageTransition[] {
  return transitions.map(transition => ({ kind: 'usage', subject, transition, effect: node.lifecycle.link.effect,
    commitment: { linkId: node.lifecycle.link.id } }));
}

for (const consumeOn of ['use', 'successfulActivation', 'application'] as const) {
  it.each(negations)(`checks the second attempt under ${consumeOn} after %s`, kind => {
    const { state, node, catalog: initial } = scene([{ ...cost, phase: 'resolution' }], { usage: [{ ...policy, consumeOn }] });
    const catalog = withResponses(initial);
    const reserve = consumeOn === 'use' ? changes(node, names, 'reserve', 'consume') : changes(node, names, 'reserve');
    const pending = valueOf(applyNode(state, { ...node, usageTransitions: reserve }, catalog));
    expect(pending.usages[0].reservations).toEqual(consumeOn === 'use' ? [] : [{ linkId: node.lifecycle.link.id }]);
    const ready = valueOf(decodeGameState(JSON.parse(JSON.stringify(negate(pending, catalog, kind)))));
    const shouldCount = consumeOn === 'use' || (consumeOn === 'successfulActivation' && kind === 'negateEffect');
    const finish = step(ready, 'node:settle', { kind: 'resolve', chainId, linkId: node.lifecycle.link.id }, {
      clauses: [{ ...clause('pay', 'resolution'), status: 'skipped',
        code: kind === 'negateActivation' ? 'link-activation-negated' : 'link-effect-negated', reason: '無効になりました。' }],
      usageTransitions: consumeOn === 'use' ? [] : changes(node, names, shouldCount ? 'confirm' : 'release'),
    });
    const resolved = valueOf(applyNode(ready, finish, catalog));
    expect(resolved.usages).toEqual([{ subject: names, turn: 1, reservations: [], consumed: Number(shouldCount) }]);
    const after = pass(close(resolved));
    const second = activation(after, 'second', state.cards[1], 'self', 'chain:second');
    const result = applyNode(after, { ...second, usageTransitions: reserve.map(record =>
      ({ ...record, commitment: { linkId: second.lifecycle.link.id } })) }, catalog);
    if (shouldCount) expect(result).toMatchObject({ ok: false, status: '条件を満たさない', diagnostic: { code: 'usage-limit-reached' } });
    else expect(result).toMatchObject({ ok: true, judgment: { status: '合法' } });
  });
}

it('consumes an application only when a resolution operation applies', () => {
  const { state, node, catalog } = scene([{ ...cost, phase: 'resolution' }], { usage: [{ ...policy, consumeOn: 'application' }] });
  const ready = pass(valueOf(applyNode(state, { ...node, usageTransitions: changes(node, names, 'reserve') }, catalog)));
  for (const success of [false, true]) {
    const result = clause('pay', 'resolution', payment);
    const finish = step(ready, 'node:settle', { kind: 'resolve', chainId, linkId: node.lifecycle.link.id }, {
      clauses: [success ? result : { ...result, operations: [], status: 'failed', code: 'failed', reason: '支払えませんでした。' }],
      usageTransitions: changes(node, names, success ? 'consume' : 'release'),
    });
    expect(valueOf(applyNode(ready, finish, catalog)).usages[0].consumed).toBe(Number(success));
    expect(applyNode(ready, { ...finish, usageTransitions: [] }, catalog).ok).toBe(false);
    expect(applyNode(ready, { ...finish, usageTransitions: changes(node, names, success ? 'release' : 'consume') }, catalog).ok).toBe(false);
  }
});

it('counts separate field occurrences independently and refuses a forged subject or commitment', () => {
  const { catalog, state } = scene([], { usage: [{ ...policy, scope: 'occurrence' }], timing: { phases: ['main1'], opportunity: 'response' } });
  const setup = step(state, 'node:summon', { kind: 'procedure', opens: { id: 'window:summon', kind: 'afterProcedure' } });
  const [a, b] = state.cards;
  const field = apply(state, summon(a, monster(a), 'special'), summon(b, monster(b, 1), 'special'));
  const ready = valueOf(applyNode(field, setup, catalog));
  const [first, second] = ready.cards;
  const subject = (card: typeof first): UsageSubject => ({ player: 'self', policyKey: policy.key,
    scope: 'occurrence', occurrence: { instanceId: card.instanceId, occurrenceId: monster(card).occurrenceId } });
  const node = activation(ready, 'first', first);
  const use = changes(node, subject(first), 'reserve', 'consume');
  const pending = valueOf(applyNode(ready, { ...node, usageTransitions: use }, catalog));
  const same = activation(pending, 'same', first);
  expect(applyNode(pending, { ...same, usageTransitions: changes(same, subject(first), 'reserve', 'consume') }, catalog))
    .toMatchObject({ ok: false, diagnostic: { code: 'usage-limit-reached' } });
  const other = activation(pending, 'other', second);
  const records = changes(other, subject(second), 'reserve', 'consume');
  expect(valueOf(applyNode(pending, { ...other, usageTransitions: records }, catalog)).usages).toHaveLength(2);
  for (const invalid of [[], use, changes(other, subject(first), 'reserve', 'consume'), records.slice().reverse()]) {
    expect(applyNode(pending, { ...other, usageTransitions: invalid }, catalog)).toMatchObject({
      ok: false, diagnostic: { code: 'usage-transition-invalid' } });
  }
});

function drawOccurrence(consumeOn: UsagePolicy['consumeOn'], limit = 1, scope: 'instance' | 'occurrence' = 'occurrence') {
  const { state, catalog } = scene([], { usage: [{ ...policy, scope, consumeOn, limit }] });
  const original = state.cards.find(card => card.location.zone === 'deck'
    && card.identity.kind === 'known' && card.identity.konamiId === effect.konamiId)!.instanceId;
  const result = 'instance:drawn';
  const drawn = { instanceId: result, location: hand } as const;
  const location = monster(drawn);
  const board = apply(state, { kind: 'draw', player: 'self', results: [
    { kind: 'unknown', resultId: result, candidates: [original] },
  ] }, summon(drawn, location, 'special'));
  const subject = (instanceId: typeof original): UsageSubject => ({ player: 'self', policyKey: policy.key,
    scope: 'occurrence', occurrence: { instanceId, occurrenceId: location.occurrenceId } });
  return { board, catalog, original, result, location, subject } as const;
}

it.each(['result', 'original'] as const)('preserves an instance allowance across IDs and field visits after first using the %s ID', first => {
  const draw = drawOccurrence('use', 1, 'instance');
  const { board, location, catalog } = draw;
  const use = (state: typeof board, source: LocatedCard, name: string) => {
    const node = activation(state, name, source, 'self', `chain:${name}`);
    const subject: UsageSubject = { scope: 'instance', instanceId: source.instanceId, player: 'self', policyKey: policy.key };
    return applyNode(state, { ...node, usageTransitions: changes(node, subject, 'reserve', 'consume') }, catalog);
  };
  const pending = valueOf(use(board, { instanceId: draw[first], location }, 'one'));
  const ready = pass(pending);
  const finish = step(ready, 'node:settle', { kind: 'resolve', chainId: 'chain:one', linkId: 'link:one' });
  const after = pass(close(valueOf(applyNode(ready, finish, catalog))));
  const alias = first === 'result' ? draw.original : draw.result;
  const exhausted = { ok: false, diagnostic: { code: 'usage-limit-reached' } };
  expect(use(after, { instanceId: alias, location }, 'alias')).toMatchObject(exhausted);
  const nextLocation = monster({ instanceId: alias, location }, 0, 1);
  const returned = apply(after, move({ instanceId: alias, location }, graveyard, 'destroy', 'effect'),
    summon({ instanceId: alias, location: graveyard }, nextLocation, 'special'));
  expect(use(returned, { instanceId: alias, location: nextLocation }, 'return')).toMatchObject(exhausted);
  expect(valueOf(use(returned, board.cards[0], 'copy')).usages.map(row => row.consumed)).toEqual([1, 1]);
});

it.each(['available', 'missing'])('settles an instance reservation through a verified alias with the definition %s', availability => {
  const { board, catalog: originalCatalog, original, result, location } = drawOccurrence('successfulActivation', 1, 'instance');
  const catalog = availability === 'available' ? originalCatalog : { ...originalCatalog,
    cards: originalCatalog.cards.map(card => ({ ...card, effects: [] })) };
  const node = activation(board, 'reserve', { instanceId: result, location });
  const subject = (instanceId: typeof original): UsageSubject => ({ scope: 'instance', instanceId, player: 'self', policyKey: policy.key });
  const records = (instanceId: typeof original) => changes(node, subject(instanceId), 'reserve');
  expect(applyNode(board, { ...node, usageTransitions: records(board.cards[0].instanceId) }, catalog))
    .toMatchObject({ ok: false, diagnostic: { code: 'usage-transition-invalid' } });
  const pending = valueOf(applyNode(board, { ...node, usageTransitions: records(original) }, catalog));
  const ready = pass(valueOf(decodeGameState(JSON.parse(JSON.stringify(pending)))));
  const finish = step(ready, 'node:confirm', { kind: 'resolve', chainId, linkId: node.lifecycle.link.id },
    { usageTransitions: changes(node, subject(result), 'confirm') });
  expect(valueOf(applyNode(ready, finish, catalog)).usages).toEqual([
    { turn: 1, subject: pending.usages[0].subject, consumed: 1, reservations: [] },
  ]);
});

it.each(['result', 'original'] as const)('shares a spent occurrence limit through both IDs after first using the %s ID', first => {
  const scene = drawOccurrence('use');
  const { board, catalog, result, original, location, subject } = scene;
  const instanceId = scene[first];
  const node = activation(board, 'first', { instanceId, location });
  const pending = valueOf(applyNode(board, { ...node, usageTransitions: changes(node, subject(instanceId), 'reserve', 'consume') }, catalog));
  const ready = pass(pending);
  const finish = step(ready, 'node:settle', { kind: 'resolve', chainId, linkId: node.lifecycle.link.id });
  const closed = close(valueOf(applyNode(ready, finish, catalog)));
  const saved = pass(valueOf(decodeGameState(JSON.parse(JSON.stringify(closed)))));
  for (const alias of [result, original]) {
    const retry = activation(saved, 'retry', { instanceId: alias, location }, 'self', 'chain:retry');
    const usageTransitions = changes(retry, subject(alias), 'reserve', 'consume');
    expect(applyNode(saved, { ...retry, usageTransitions }, catalog)).toMatchObject({
      ok: false, status: '条件を満たさない', diagnostic: { code: 'usage-limit-reached' } });
  }
  expect(saved.usages).toEqual([{ turn: 1, reservations: [], consumed: 1, subject: subject(instanceId) }]);
  const returnedLocation = monster({ instanceId: original, location }, 0, 1);
  const returned = apply(saved, move({ instanceId: original, location }, graveyard, 'destroy', 'effect'),
    summon({ instanceId: result, location: graveyard }, returnedLocation, 'special'));
  const next = activation(returned, 'returned', { instanceId: original, location: returnedLocation }, 'self', 'chain:returned');
  const nextSubject: UsageSubject = { scope: 'occurrence', player: 'self', policyKey: policy.key,
    occurrence: { instanceId: result, occurrenceId: returnedLocation.occurrenceId } };
  const accepted = applyNode(returned, { ...next, usageTransitions: changes(next, nextSubject, 'reserve', 'consume') }, catalog);
  expect(accepted).toMatchObject({ ok: true, judgment: { status: '合法' } });
  expect(valueOf(accepted).usages).toHaveLength(2);
});

it.each(['available', 'missing'])('validates alternate occurrence references and settles one ledger row with the definition %s', availability => {
  const { board, catalog: defined, result, original, location, subject } = drawOccurrence('successfulActivation', 2);
  const catalog = availability === 'available' ? defined : { ...defined, cards: defined.cards.map(card => ({ ...card, effects: [] })) };
  let saved = board;
  for (const [i, instanceId] of [result, original].entries()) {
    const node = activation(saved, String(i), { instanceId, location }, 'self', `chain:${i}`);
    const otherId = instanceId === result ? original : result;
    const wrong = changes(node, subject(board.cards[0].instanceId), 'reserve');
    expect(applyNode(saved, { ...node, usageTransitions: wrong }, catalog)).toMatchObject({
      ok: false, diagnostic: { code: 'usage-transition-invalid' } });
    const pending = valueOf(applyNode(saved, { ...node, usageTransitions: changes(node, subject(otherId), 'reserve') }, catalog));
    const ready = pass(valueOf(decodeGameState(JSON.parse(JSON.stringify(pending)))));
    const finish = step(ready, `node:settle-${i}`, { kind: 'resolve', chainId: node.lifecycle.link.chainId, linkId: node.lifecycle.link.id },
      { usageTransitions: changes(node, subject(instanceId), 'confirm') });
    saved = pass(close(valueOf(applyNode(ready, finish, catalog))));
    expect(saved.usages).toEqual([expect.objectContaining({ consumed: i + 1, reservations: [] })]);
  }
});

it.each(['turn', 'duel'] as const)('shares a %s group across distinct effects and policy keys', period => {
  const fields = { usage: [{ ...policy, scope: 'group', groupKey: 'pool', period }],
    timing: { phases: ['main1', 'draw'], opportunity: 'open' } };
  const { state, node, catalog: initial } = scene([], fields);
  const ref = { ...effect, effectKey: 'other' };
  const secondEffect = { ...checked, ...fields, ...ref, clauses: [], usage: [{ ...fields.usage[0], key: 'other-key' }] };
  const catalog = valueOf(decodeCatalog({ ...initial, cards: initial.cards.map(card => card.konamiId === ref.konamiId
    ? { ...card, effects: [...card.effects, secondEffect] } : card) }));
  const group: UsageSubject = { scope: 'group', groupKey: 'pool', policyKey: policy.key, player: 'self' };
  const pending = pass(valueOf(applyNode(state, { ...node, usageTransitions: changes(node, group, 'reserve', 'consume') }, catalog)));
  const finish = step(pending, 'node:resolve', { kind: 'resolve', chainId, linkId: node.lifecycle.link.id });
  const after = close(valueOf(applyNode(pending, finish, catalog)));
  for (const board of [pass(after), endTurn(after, catalog)]) {
    const second = activation(board, 'second', board.cards[0], 'self', 'chain:second');
    const changed = { ...second, lifecycle: { ...second.lifecycle, link: { ...second.lifecycle.link, effect: ref } } };
    const result = applyNode(board, { ...changed, usageTransitions: changes(changed, { ...group, policyKey: 'other-key' }, 'reserve', 'consume') }, catalog);
    expect(result.ok).toBe(board.turn === 2 && period === 'turn');
  }
});

it('consumes a procedure use atomically and protects its declared limit', () => {
  const ref = { ...effect, domain: 'procedure' as const };
  const { state, catalog } = scene([{ ...cost, phase: 'procedure' }], {
    ...ref, timing: { phases: ['main1'], opportunity: 'procedure' }, usage: [{ ...policy, reserveAt: 'procedure' }] });
  const procedure = (board: typeof state, id: 'first' | 'second') => {
    const node = step(board, `node:${id}`, { kind: 'procedure', opens: { kind: 'afterProcedure', id: `window:${id}` } },
      { clauses: [clause('pay', 'procedure', payment)] });
    const transition: UsageTransition = { subject: names, effect: ref, kind: 'usage', transition: 'consume',
      commitment: { procedureNodeId: node.id } };
    return { ...node, versions: { ...node.versions, definitions: [ref] }, usageTransitions: [transition] };
  };
  const first = procedure(state, 'first');
  expect(applyNode(state, { ...first, usageTransitions: [] }, catalog).ok).toBe(false);
  const after = pass(valueOf(applyNode(state, first, catalog)));
  expect(applyNode(after, procedure(after, 'second'), catalog)).toMatchObject({ ok: false,
    judgment: { status: '条件を満たさない', finding: { code: 'usage-limit-reached' } } });
  expect(after.players.self.lifePoints).toBe(7900);
});

it('includes unresolved reservations in a player limit and settles only the matching link', () => {
  const { catalog, state } = scene([], { usage: [{ ...policy, scope: 'player', limit: 2, consumeOn: 'successfulActivation' }],
    conditions: [{ kind: 'unsupported', sourceText: 'test', evidenceId: 'example' }],
    timing: { phases: ['main1'], opportunity: 'response' } });
  const subject: UsageSubject = { scope: 'player', player: 'self', policyKey: policy.key };
  const setup = step(state, 'node:open', { kind: 'procedure', opens: { kind: 'afterProcedure', id: 'window:open' } });
  let board = valueOf(applyNode(state, setup, catalog));
  for (const name of ['one', 'two', 'three']) {
    const node = activation(board, name, state.cards[0]);
    const result = applyNode(board, { ...node, usageTransitions: changes(node, subject, 'reserve') }, catalog);
    if (name === 'three') expect(result).toMatchObject({ ok: false, diagnostic: { code: 'usage-limit-reached' } });
    else board = valueOf(result);
  }
  board = pass(board);
  const record: UsageTransition = { kind: 'usage', effect, subject, transition: 'confirm', commitment: { linkId: 'link:two' } };
  const finish = step(board, 'node:resolve', { kind: 'resolve', chainId, linkId: 'link:two' });
  expect(applyNode(board, { ...finish, usageTransitions: [{ ...record, commitment: { linkId: 'link:one' } }] }, catalog).ok).toBe(false);
  expect(valueOf(applyNode(board, { ...finish, usageTransitions: [record] }, catalog)).usages[0])
    .toMatchObject({ consumed: 1, reservations: [{ linkId: 'link:one' }] });
});

it('carries recorded uses of a missing definition into the next card’s shared group', () => {
  const { state, node, catalog: initial } = scene([]);
  const group: UsageSubject = { scope: 'group', policyKey: 'once', groupKey: 'pool', player: 'self' };
  const ref = { ...effect, konamiId: 90002 };
  const catalog = valueOf(decodeCatalog({ ...initial, cards: initial.cards.map(card => ({
    ...card, effects: card.konamiId === ref.konamiId ? [{ ...checked, ...ref, clauses: [],
      usage: [{ ...policy, scope: 'group', groupKey: group.groupKey, key: group.policyKey }] }] : [] })) }));
  const records = changes(node, group, 'reserve', 'consume');
  const first = applyNode(state, { ...node, usageTransitions: records }, catalog);
  expect(first).toMatchObject({ ok: true, judgment: { status: '情報不足' } });
  const waiting = pass(valueOf(first));
  const finish = step(waiting, 'node:settle', { kind: 'resolve', chainId, linkId: node.lifecycle.link.id });
  const board = pass(close(valueOf(applyNode(waiting, finish, catalog))));
  const next = activation(board, 'next', board.cards[2], 'self', 'chain:next');
  const other = { ...next, lifecycle: { ...next.lifecycle, link: { ...next.lifecycle.link, effect: ref } } };
  expect(applyNode(board, { ...other, usageTransitions: changes(other, group, 'reserve', 'consume') }, catalog))
    .toMatchObject({ ok: false, diagnostic: { code: 'usage-limit-reached' } });
});

it('checks missing-definition commitments and reservations at their real lifecycle points', () => {
  const { state, node, catalog: original } = scene([]);
  const catalog = { ...original, cards: original.cards.map(card => ({ ...card, effects: [] })) };
  const [reserve, consume] = changes(node, names, 'reserve', 'consume');
  const waiting = pass(valueOf(applyNode(state, { ...node, usageTransitions: [reserve] }, catalog)));
  const finish = step(waiting, 'node:settle', { kind: 'resolve', chainId, linkId: node.lifecycle.link.id });
  const release = { ...reserve, transition: 'release' as const };
  for (const wrong of [[{ ...release, commitment: { linkId: 'link:never' as const } }],
    [release, release], [], [{ ...release, subject: { ...names, policyKey: 'other' } }]]) {
    expect(applyNode(waiting, { ...finish, usageTransitions: wrong }, catalog)).toMatchObject({
      ok: false, diagnostic: { code: 'usage-transition-invalid' } });
  }
  expect(valueOf(applyNode(waiting, { ...finish, usageTransitions: [release] }, catalog)).usages[0])
    .toMatchObject({ consumed: 0, reservations: [] });
  const procedure = step(state, 'node:procedure', { kind: 'procedure', opens: { kind: 'afterProcedure', id: 'window:procedure' } });
  expect(applyNode(state, { ...procedure, usageTransitions: [consume] }, catalog)).toMatchObject({
    ok: false, diagnostic: { code: 'usage-transition-invalid' } });
});

it('binds declarations on a failed manual resolution before settling its reserved usage', () => {
  const nameChoice = { kind: 'declareName', key: 'name', distinctWithin: 'names' };
  const declaration = { key: 'declare', phase: 'resolution', isMandatory: true, evidenceId: 'example',
    capability: 'unsupported', sourceText: 'test', choices: [nameChoice] };
  const first = { ...cost, key: 'first-name', choices: [nameChoice], action: { kind: 'declareName' } };
  const { state, node, catalog } = scene([first, declaration], { usage: [{ ...policy, consumeOn: 'application' }] });
  const declare = (konamiId: number) => ({ kind: 'declareName', player: 'self', historyKey: 'names', konamiId } as const);
  const choose = (konamiId: number) => ({ kind: 'declareName', choiceKey: 'name', konamiId } as const);
  const firstDeclaration = { ...clause('first-name', 'activation', declare(90001)), choices: [choose(90001)] };
  const ready = pass(valueOf(applyNode(state, { ...node, clauses: [firstDeclaration],
    usageTransitions: changes(node, names, 'reserve') }, catalog, 'commit')));
  const before = structuredClone(ready);
  const resolution = step(ready, 'node:partial', { kind: 'resolve', chainId, linkId: node.lifecycle.link.id });
  const processing = { mode: 'manual', committedAt: resolution.id, playerChoice: 'カード名を宣言します。',
    evidenceNote: '宣言の結果を記録しました。', evidenceIds: [], remainingUnknowns: [] } as const;
  const finish = (choices: ReturnType<typeof choose>[], declared: number[], transition: 'consume' | 'release') => {
    const partial = { ...clause('declare', 'resolution', ...declared.map(declare)), status: 'failed' as const,
      code: 'partial', reason: '処理を完了できませんでした。', choices };
    return applyNode(ready, { ...resolution, processing, clauses: [partial],
      usageTransitions: changes(node, names, transition) }, catalog, 'commit');
  };
  for (const result of [finish([], [90001], 'consume'), finish([], [90002], 'consume'),
    finish([choose(90002)], [90002, 90003], 'consume'), finish([choose(90002)], [90003], 'consume')]) {
    expect(result).toMatchObject({ ok: false, diagnostic: { code: 'clause-choice-invalid', clauseKey: 'declare' } });
  }
  for (const transition of ['consume', 'release'] as const) {
    expect(finish([choose(90001)], [90001], transition)).toMatchObject({
      ok: false, diagnostic: { code: 'declaration-repeated', clauseKey: 'declare' } });
  }
  expect(ready).toStrictEqual(before);
  expect(ready.usages[0]).toMatchObject({ consumed: 0, reservations: [{ linkId: node.lifecycle.link.id }] });
  const applied = valueOf(finish([choose(90002)], [90002], 'consume'));
  expect(applied.declarations.map(record => record.konamiId)).toEqual([90001, 90002]);
  expect(applied.usages[0]).toMatchObject({ consumed: 1, reservations: [] });
  const failed = valueOf(finish([], [], 'release'));
  expect(failed.declarations).toEqual(ready.declarations);
  expect(failed.usages[0]).toMatchObject({ consumed: 0, reservations: [] });
});

it.each([false, true])('settles application from executed operations after a choice and a partial result (%s)', moved => {
  const choose = { ...cost, key: 'choose', phase: 'resolution', action: { kind: 'choose' },
    choices: [{ key: 'option', kind: 'option', optionKeys: ['send'] }] };
  const select = { key: 'cards', kind: 'cards', minimum: 2, maximum: 2, selector: { side: 'actor', zones: ['hand'] } };
  const send = { ...cost, key: 'send', phase: 'resolution', choices: [select], action: { kind: 'move',
    reason: 'send', cause: 'effect', to: 'graveyard', selector: select.selector } };
  const { state, node, catalog } = scene(moved ? [send] : [choose, send], { usage: [{ ...policy, consumeOn: 'application' }] });
  const board = pass(valueOf(applyNode(state, { ...node, usageTransitions: changes(node, names, 'reserve') }, catalog)));
  const chosen = { ...clause('choose', 'resolution'),
    choices: [{ kind: 'option' as const, choiceKey: 'option', optionKey: 'send' }] };
  const cards = board.cards.slice(1, 3);
  const partial = { ...clause('send', 'resolution'), status: 'failed' as const, code: 'partial', reason: '選んだカードをすべて墓地へ送ることはできませんでした。',
    choices: [{ kind: 'cards' as const, choiceKey: 'cards', cards: cards.map(card => card.instanceId) }],
    operations: moved ? [move(cards[0], graveyard, 'send', 'effect')] : [] };
  const finish = step(board, 'node:settle', { kind: 'resolve', chainId, linkId: node.lifecycle.link.id },
    { clauses: moved ? [partial] : [chosen, partial] });
  const result = valueOf(applyNode(board, { ...finish, usageTransitions: changes(node, names, moved ? 'consume' : 'release') }, catalog));
  expect(result.usages[0]).toMatchObject({ consumed: Number(moved), reservations: [] });
  expect(result.cards[1].location).toEqual(moved ? graveyard : cards[0].location);
  expect(applyNode(board, { ...finish, usageTransitions: changes(node, names, moved ? 'release' : 'consume') }, catalog).ok).toBe(false);
});
