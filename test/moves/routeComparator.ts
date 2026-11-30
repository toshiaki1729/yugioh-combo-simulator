/**
 * Opening instances keep the core's section/entry/copy IDs, taken from the opening before either
 * route is read. Generated node, window, chain, link, occurrence, introduced card, result and restriction IDs get
 * separate ordinal namespaces at their introduction. Every later reference uses the same ordinal.
 * A player-described effect identifies its activation by node ID in revision. An authored revision
 * is catalog data and compares literally, even when its text looks like a generated node ID.
 * A manual declaration keyed by its own node keeps that reference in its operation and in the
 * corresponding declaration row (replay appends rows in operation order). Authored keys stay literal.
 * Ordered arrays stay ordered. Compare each executable (including pins, manual claims, choices,
 * operation reasons and operands), then replay from the opening and compare the entire GameState.
 * Exclude historical summaries and diagnostic prose, clause skip codes, manual note texts and
 * evidence IDs, memo references, scenario evidence and branch goals/notes. Critical-window marks
 * and the baseline's branch name are fixture annotations; check its tip and every actual window.
 */
import { expect } from 'vitest';
import { applyNode, createInitialState, type Catalog, type ExecutableNode, type GameState, type Landing,
  type Opening } from '../../src/core';
import { isPlayerDescribed } from '../../src/core/manual/playerDescribed';
import { startBinding } from '../../src/core/history/bindClauses';
import { getClauseBinding } from '../../src/core/history/bindingReferences';
import { valueOf } from '../core/helpers/branchRoute';

function canonicalIds(opening: Opening) {
  const anchors = new Set<string>([...opening.hand.map(row => row.card), ...opening.remaining.main,
    ...opening.remaining.extra, ...opening.remaining.side].map(row => row.instanceId));
  const kinds = ['node', 'window', 'chain', 'link', 'occurrence', 'introduced', 'result', 'restriction'] as const;
  type Kind = typeof kinds[number];
  const ids = new Map(kinds.map(kind => [kind, new Map<string, string>()]));
  const declarationNodes: (string | undefined)[] = [];
  function introduce(kind: Kind, id: string) {
    const map = ids.get(kind)!;
    if ((kind === 'result' || kind === 'introduced') && anchors.has(id)) {
      throw Error('Generated instance reused an opening ID: ' + id);
    }
    if (!map.has(id)) map.set(id, kind + '#' + map.size);
  }
  function register(node: ExecutableNode) {
    introduce('node', node.id);
    for (const premise of node.premises) {
      if (premise.kind === 'introduce') {
        for (const card of premise.cards) introduce('introduced', card.instanceId);
      }
    }
    const point = node.lifecycle;
    if ('opens' in point) introduce('window', point.opens.id);
    if (point.kind === 'activate') {
      introduce('link', point.link.id);
      introduce('chain', point.link.chainId);
    }
    for (const op of node.clauses.flatMap(clause => clause.operations)) {
      if ('to' in op && 'occurrenceId' in op.to) introduce('occurrence', op.to.occurrenceId);
      if (op.kind === 'applyRestriction') introduce('restriction', op.restriction.id);
      if ('results' in op) {
        for (const result of op.results) if (result.kind === 'unknown') introduce('result', result.resultId);
      }
    }
  }
  function normalize(value: unknown, key = '', parent?: Record<string, unknown>): unknown {
    if (Array.isArray(value)) return value.map(item => normalize(item, key, parent));
    if (value && typeof value === 'object') {
      const object = value as Record<string, unknown>;
      return Object.fromEntries(Object.entries(object).filter(([field, item]) =>
        item !== undefined && field !== 'evidenceId' && field !== 'evidenceIds')
        .map(([field, item]) => [field, normalize(item, field, object)]));
    }
    if (typeof value !== 'string') return value;
    if (key === 'restrictionId' || (key === 'id' && parent && 'startsAt' in parent)) {
      return ids.get('restriction')!.get(value) ?? value;
    }
    if (parent?.kind === 'playerDescribed') {
      if (key === 'revision') return ids.get('node')!.get(value) ?? value;
      if (key === 'effectKey') return ids.get('introduced')!.get(value) ?? ids.get('result')!.get(value) ?? value;
    }
    if (/Key$|^revision$|^printedLabel$/.test(key) || anchors.has(value)) return value;
    if (value.startsWith('instance:slot:')) {
      const [resultId, index] = JSON.parse(value.slice('instance:slot:'.length).replace(/:+$/, ''));
      return ['slot', normalize(resultId), index, value.match(/:+$/)?.[0] ?? ''];
    }
    const prefix = value.split(':', 1)[0];
    if (prefix === 'instance' && ids.get('introduced')!.has(value)) return ids.get('introduced')!.get(value);
    const map = ids.get(prefix === 'instance' ? 'result' : prefix as Kind);
    return map?.get(value) ?? value;
  }
  function normalizeDeclaration<T extends { historyKey: string }>(row: T, nodeId?: string) {
    if (row.historyKey !== nodeId) return row;
    return { ...row, historyKey: { declarationNode: ids.get('node')!.get(nodeId) } };
  }
  function normalizeNode(node: ExecutableNode, state: GameState, catalog: Catalog) {
    register(node);
    const comparable = comparableNode(node);
    const clauses = comparable.clauses.map((clause, index) => {
      const operations = clause.operations.map(op => {
        if (op.kind !== 'declareName') return op;
        const isGenerated = op.historyKey === node.id && node.processing.mode === 'manual'
          && (isPlayerDescribed(node) || getClauseBinding(node.clauses[index],
            startBinding(state, node, catalog), catalog).entry?.capability === 'unsupported');
        const origin = isGenerated ? node.id : undefined;
        declarationNodes.push(origin);
        return normalizeDeclaration(op, origin);
      });
      return { ...clause, operations };
    });
    return normalize({ ...comparable, clauses });
  }
  function normalizeBoard(board: Pick<GameState, 'declarations'>) {
    const declarations = board.declarations.map((row, index) => normalizeDeclaration(row, declarationNodes[index]));
    return normalize({ ...board, declarations });
  }
  return { normalizeNode, normalizeBoard };
}

function comparableNode(node: ExecutableNode) {
  const { memo, clauses, processing, ...rest } = node;
  const mode = processing.mode === 'automatic' ? processing : {
    mode: processing.mode, committedAt: processing.committedAt,
    manualClauses: processing.manualClauses, manualPermission: processing.manualPermission,
  };
  return { ...rest, processing: mode, clauses: clauses.map(clause => {
    const { reason, ...fields } = clause;
    if (fields.status !== 'skipped') return fields;
    const { code, ...skipped } = fields;
    return skipped;
  }) };
}

function comparableLanding(landing: Landing) {
  const { unresolved, stopReason, interruptionDetails, goal, criticalWindows, baseline, ...board } = landing;
  return { ...board, tip: baseline?.tip };
}

export function compareRoute(opening: Opening, expected: readonly ExecutableNode[],
  actual: readonly ExecutableNode[], catalog: Catalog) {
  expect(actual).toHaveLength(expected.length);
  const reference = canonicalIds(opening), recorded = canonicalIds(opening);
  let referenceState = createInitialState(opening), recordedState = createInitialState(opening);
  for (const [i, node] of expected.entries()) {
    const other = actual[i];
    expect(recorded.normalizeNode(other, recordedState, catalog), 'record at ' + node.id)
      .toEqual(reference.normalizeNode(node, referenceState, catalog));
    referenceState = valueOf(applyNode(referenceState, node, catalog, 'replay'));
    recordedState = valueOf(applyNode(recordedState, other, catalog, 'replay'));
    expect(recorded.normalizeBoard(recordedState), 'board after ' + node.id)
      .toEqual(reference.normalizeBoard(referenceState));
  }
  return (expectedLanding: Landing, actualLanding: Landing) =>
    expect(recorded.normalizeBoard(comparableLanding(actualLanding)))
      .toEqual(reference.normalizeBoard(comparableLanding(expectedLanding)));
}
