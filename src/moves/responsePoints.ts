import { checkResponseWindow, getFirstResponsePlayer, isCardActivation, findEffectDefinition,
  refuseRecord, type DecodeResult, type GameState, type HistoryNode, type NodeId, type Player,
  type WindowId } from '../core';
import { getBoardCardName } from './board';
import { replayBookRevision } from './bookEditor';
import { findBlockedAction } from './bookHistory';
import { startBookFork } from './bookFork';
import { getBookNode, getBookRevision, refuseDamagedRoute, type BookBranchRef, type BookEditor }
  from './routeBook';
import type { RouteSession } from './routeSession';
import type { MoveDraft } from './draftTypes';
import { forkMessages as words } from './forkMessages';

/** 枝・版と、その経路で窓を開いたノードを組にする。 */
export interface BookResponsePoint {
  branch: BookBranchRef;
  nodeId: NodeId;
  windowId: WindowId;
  firstPlayer: Player;
  description: string;
  branchTiming: string;
}

/** 表示文と枝名を同じ発動元・印刷番号から作る。 */
export function describeResponsePoint(session: Pick<RouteSession, 'catalog' | 'getCard'>,
  node: Pick<HistoryNode, 'executable'>, state: GameState) {
  const { lifecycle, clauses } = node.executable;
  let timing: string = words.afterChain;
  if (lifecycle.kind === 'activate') {
    const { effect, source } = lifecycle.link;
    const card = state.cards.find(row => row.instanceId === source.instanceId);
    const name = getBoardCardName(session, card?.identity ?? { kind: 'known',
      konamiId: effect.konamiId });
    const definition = findEffectDefinition(session.catalog, effect);
    const isCard = effect.kind === 'playerDescribed'
      ? effect.domain === 'spellTrap' && effect.activation !== 'effect'
      : !!definition && isCardActivation(definition);
    if (!isCard) {
      const label = words.effect(name, effect.printedLabel);
      return { description: words.onEffect(label), branchTiming: words.onAction(label) };
    }
    timing = words.cardActivation(name);
  } else if (lifecycle.kind === 'procedure') {
    const summon = clauses.flatMap(row => row.operations).filter(op => op.kind === 'summon').at(-1);
    const card = summon && state.cards.find(row => row.instanceId === summon.card.instanceId);
    timing = card && summon ? words.summon(getBoardCardName(session, card.identity), summon.method)
      : words.procedure;
  }
  return { description: words.onAction(timing), branchTiming: words.onAction(timing) };
}

/** 窓を開いた手と、それに直接応えた相手の発動から、その版の枝名を作る。 */
export function getWindowReplyName(session: RouteSession, opener: HistoryNode,
  reply: HistoryNode | undefined, atWindow: GameState, afterReply: GameState) {
  const point = opener.executable.lifecycle, response = reply?.executable.lifecycle;
  if (!('opens' in point) || response?.kind !== 'activate' || response.link.actor !== 'opponent'
    || response.respondsTo?.id !== point.opens.id) return;
  const { source, effect } = response.link;
  const card = afterReply.cards.find(row => row.instanceId === source.instanceId);
  const name = getBoardCardName(session, card?.identity ?? { kind: 'known',
    konamiId: effect.konamiId });
  return words.branchName(name, describeResponsePoint(session, opener, atWindow).branchTiming);
}

/** 開いている枝だけを一度再生し、各窓で相手が応答できる盤面を順番に返す。 */
export function listBookResponsePoints(editor: Pick<BookEditor, 'book' | 'ref'>
  & { session: Pick<RouteSession, 'catalog' | 'getCard'> },
  visit?: (point: BookResponsePoint, state: GameState) => void): DecodeResult<BookResponsePoint[]> {
  const { book, ref, session } = editor;
  const points: BookResponsePoint[] = [];
  function inspect(state: GameState) {
    const nodeId = state.history?.at(-1)?.nodeId;
    const window = state.window;
    const executable = nodeId && getBookNode(book, nodeId)?.executable;
    if (!nodeId || !executable || !window
      || checkResponseWindow(state, window, 'opponent', session.catalog)) {
      return;
    }
    const point = { branch: ref, nodeId, windowId: window.id,
      firstPlayer: getFirstResponsePlayer(state),
      ...describeResponsePoint(session, { executable }, state) };
    points.push(point);
    visit?.(point, state);
  }
  const revision = getBookRevision(book, ref);
  if (!revision.ok) return revision;
  const blocked = findBlockedAction(book, revision.value);
  const replay = replayBookRevision(book, ref, session.catalog, session.getCard,
    (_id, state) => inspect(state), revision.value.actions[blocked]?.[0]);
  if (!replay.ok) return replay;
  inspect(replay.value.state);
  return { ok: true, value: points };
}

/** 分岐元を残して仮の編集先を開く。画面は発動の確定時だけその正本を採用する。 */
export function startWindowForkDraft(editor: BookEditor, point: BookResponsePoint,
  warned: readonly number[], getBaseDefinition = editor.session.getBaseDefinition) {
  const { book, ref, session } = editor;
  const refusal = refuseDamagedRoute(book);
  if (refusal) return refusal;
  if (point.branch.id !== ref.id || point.branch.revision !== book.heads[ref.id]
    || point.branch.revision !== ref.revision) return refuseRecord('missing-entry', ['revisions']);
  const { nodeId, windowId } = point;
  const staged = startBookFork(book, ref.id, { kind: 'window', nodeId, windowId },
    session.catalog, session.getCard);
  if (!staged.ok) return staged;
  const { state, catalog } = staged.value.session;
  const issue = checkResponseWindow(state, state.window!, 'opponent', catalog);
  if (issue) return issue;
  const draft: MoveDraft = { request: { kind: 'windowResponse', branch: staged.value.ref,
    windowId, warned }, answers: [] };
  const editing = { ...staged.value, session: { ...staged.value.session, getBaseDefinition } };
  return { ok: true, value: { editor: editing, draft } } as const;
}
