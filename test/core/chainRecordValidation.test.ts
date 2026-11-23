import { expect, it } from 'vitest';
import { applyNode, decodeGameState, type GameState, type ResponseWindow } from '../../src/core';
import { context, hand, openBoard } from './helpers/reducerBoards';
import { activation, chainId, close, commit, openHistory, pass, resolve, response, step, summonStarter } from './helpers/historyNodes';

it('rejects resolving the lower link even when both links have the same actor', () => {
  const start = openHistory();
  const first = commit(start, activation(start, 'first', start.cards[0])).value;
  const second = commit(first, activation(first, 'second', first.cards[1])).value;
  const waiting = pass(second);
  const wrong = step(waiting, 'node:resolve', { kind: 'resolve', chainId, linkId: 'link:first' });
  expect(applyNode(waiting, wrong, context.catalog)).toMatchObject({ ok: false,
    diagnostic: { code: 'resolution-order-invalid' } });
});

it('rejects a response differing only in the window ID', () => {
  const start = openHistory();
  const first = commit(start, activation(start, 'first', start.cards[0])).value;
  const node = response(first, 'second');
  const respondsTo = { ...first.window!, id: 'window:wrong' as const };
  expect(applyNode(first, { ...node, lifecycle: { ...node.lifecycle, respondsTo } }, context.catalog))
    .toMatchObject({ ok: false, diagnostic: { code: 'window-mismatch' } });
});

it('rejects closure after passing while the sole link still awaits resolution', () => {
  const start = openHistory();
  const waiting = pass(commit(start, activation(start, 'first', start.cards[0])).value);
  const node = step(waiting, 'node:close', { kind: 'closeChain', chainId,
    opens: { kind: 'afterChain', chainId, id: 'window:next' } });
  expect(applyNode(waiting, node, context.catalog)).toMatchObject({ ok: false,
    diagnostic: { code: 'chain-close-invalid' } });
});

it('requires the last passer for each kind of response window', () => {
  const { state, source } = summonStarter();
  const first = commit(state, activation(state, 'first', source)).value;
  const second = commit(first, response(first, 'second')).value;
  const finished = resolve(resolve(pass(second)).value).value;
  const after = commit(finished, step(finished, 'node:close', { kind: 'closeChain', chainId,
    opens: { kind: 'afterChain', chainId, id: 'window:next' } })).value;
  for (const [board, actor] of [[state, 'opponent'], [first, 'self'], [second, 'opponent'],
    [after, 'opponent']] as const) {
    const node = step(board, 'node:both-pass', { kind: 'pass', window: board.window! }, { actor });
    expect(applyNode(board, node, context.catalog)).toMatchObject({ ok: true, value: { window: null } });
    expect(applyNode(board, { ...node, actor: actor === 'self' ? 'opponent' : 'self' }, context.catalog))
      .toMatchObject({ ok: false, diagnostic: { code: 'pass-actor-invalid', path: ['actor'] } });
  }
});

it('rejects a saved lower-link or resolving window on decode and direct use', () => {
  const start = openHistory();
  const first = commit(start, activation(start, 'first', start.cards[0])).value;
  const second = commit(first, response(first, 'second')).value;
  const resolved = resolve(pass(second)).value;
  for (const corrupted of [{ ...second, window: first.window }, { ...resolved, window: second.window }]) {
    // 古い盤面でも、履歴を根拠にせず、実際のチェーンと照合する。
    const board = { ...corrupted, history: undefined };
    expect(decodeGameState(JSON.parse(JSON.stringify(board)))).toMatchObject({ ok: false,
      diagnostic: { code: 'invalid-link-window', path: ['window'] } });
    const third = response(board, 'third');
    expect(applyNode(board, third, context.catalog)).toMatchObject({ ok: false,
      diagnostic: { code: 'invalid-link-window' } });
  }
});

it('checks ordered trigger locations on the post-procedure board before committing', () => {
  const { opening, procedure, source } = summonStarter();
  if (procedure.lifecycle.kind !== 'procedure') throw new Error('expected procedure');
  const effect = procedure.versions.definitions[0];
  const good = { effect, source };
  const bad = { effect, source: { ...source, location: hand } };
  const before = structuredClone(opening);
  const node = { ...procedure, lifecycle: { ...procedure.lifecycle, triggerOrder: [good, bad] } };
  expect(applyNode(opening, node, context.catalog, 'replay')).toMatchObject({ ok: false,
    diagnostic: { path: ['lifecycle', 'triggerOrder', 1, 'source'] } });
  expect(opening).toStrictEqual(before);
});

it('checks window presence, kind and identity against the saved path before decoding or replay', () => {
  const { state: procedure, source } = summonStarter();
  const active = commit(procedure, activation(procedure, 'first', source)).value;
  const passed = pass(active);
  const resolved = resolve(passed).value;
  const closed = close(resolved);
  const afterPass = pass(closed);
  const cases: [GameState, ResponseWindow | null][] = [
    [active, null], [procedure, null], [closed, null],
    [passed, active.window], [resolved, active.window], [afterPass, closed.window],
    [closed, { kind: 'afterProcedure', id: closed.window!.id }],
    [procedure, { kind: 'afterChain', id: procedure.window!.id, chainId }],
    [closed, { kind: 'afterChain', id: 'window:wrong', chainId }],
    [closed, { kind: 'afterChain', id: closed.window!.id, chainId: 'chain:other' }],
    [procedure, { kind: 'afterProcedure', id: 'window:wrong' }],
  ];
  for (const [parent, window] of cases) {
    const board = { ...parent, window };
    const expected = { ok: false, diagnostic: { code: 'invalid-link-window', path: ['window'] } };
    expect(decodeGameState(JSON.parse(JSON.stringify(board)))).toMatchObject(expected);
    const node = window ? step(board, 'node:pass-forged', { kind: 'pass', window })
      : step(board, 'node:resolve-forged', { kind: 'resolve', chainId, linkId: 'link:first' });
    expect(applyNode(board, node, context.catalog)).toMatchObject(expected);
  }
  for (const board of [procedure, active, passed, resolved, closed, afterPass]) {
    expect(decodeGameState(JSON.parse(JSON.stringify(board)))).toEqual({ ok: true, value: board });
    const legacy = { ...board, history: undefined };
    expect(decodeGameState(JSON.parse(JSON.stringify(legacy))).ok).toBe(true);
  }
});

it('recovers the post-chain window from older history with a chain ID only on its first link', () => {
  const { state, source } = summonStarter();
  const first = commit(state, activation(state, 'first', source)).value;
  const second = commit(first, response(first, 'second')).value;
  const closed = close(resolve(resolve(pass(second)).value).value);
  const history = closed.history!.map(({ chainId: recorded, ...entry }) =>
    entry.linkId === 'link:first' ? { ...entry, chainId: recorded } : entry);
  const board = { ...closed, history };
  expect(decodeGameState(JSON.parse(JSON.stringify(board)))).toEqual({ ok: true, value: board });
  expect(pass(board).window).toBeNull();
  const window = { kind: 'afterProcedure', id: closed.window!.id } as const;
  expect(decodeGameState({ ...board, window })).toMatchObject({ ok: false,
    diagnostic: { code: 'invalid-link-window' } });
});

it.each(['source', 'grantSource'] as const)('rejects a side-deck %s before paying any cost', field => {
  const state = openBoard();
  const card = state.cards.find(entry => entry.location.zone === 'side')!;
  const node = activation(state, 'first', state.cards[0]);
  const link = { ...node.lifecycle.link, [field]: { instanceId: card.instanceId, location: card.location } };
  expect(applyNode(state, { ...node, lifecycle: { ...node.lifecycle, link } }, context.catalog))
    .toMatchObject({ ok: false, diagnostic: { code: 'side-deck-in-duel', path: ['lifecycle', 'link', field] } });
});
