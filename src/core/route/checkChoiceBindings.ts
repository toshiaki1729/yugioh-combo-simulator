import type { ReadArchive } from '../archive/readArchive';
import { branchKey } from '../archive/decodeIndex';
import type { Catalog } from '../catalog/definitions';
import type { DecodeResult, RecordPath } from '../decoding/decoder';
import { evaluateNode } from '../history/applyNode';
import type { ExecutableNode } from '../history/history';
import type { GameState } from '../state/gameState';
import { getSharedFieldPins, locateChoice, locateChoiceCounterparts, matchesChoicePrefix,
  refersToSameChoice } from './choiceFork';
import { checkRootOpening, readNodePath } from './readBranchPath';
import type { Branch, ChoiceOrigin } from './route';
import { failRoute } from './routeMessages';
import { matchesRecord } from '../decoding/recordEquality';
import { findResolvingLink } from '../history/bindingReferences';

/** 選択を変えた手順を共有するすべての枝で、同じ元の手順を参照する。 */
export function bindRecordedChoice(archive: ReadArchive, branch: Branch, node: ExecutableNode,
  state: GameState, catalog: Catalog, branchPath: RecordPath,
  intent: 'replay' | 'rejudge' = 'replay'): DecodeResult<ExecutableNode> {
  function check(origin: ChoiceOrigin, at: RecordPath) {
    const invalid = () => failRoute('fork-point-invalid', at, node.id, origin.nodeId);
    if (origin.nodeId === node.id || !archive.index.nodeIds.includes(origin.nodeId)
      || !locateChoice(node, origin)) return invalid();
    const source = archive.nodes.find(({ executable }) =>
      executable.ok && executable.value.id === origin.nodeId)?.executable;
    if (source?.ok && source.value.parentId !== node.parentId) {
      // 親が壊れた元の手順の診断は、その手順を再生する枝に残す。
      if (readNodePath(archive, origin.nodeId, at).ok) return invalid();
      return;
    }
    if (node.parentId === null) {
      const mismatch = checkRootOpening(archive.index, origin.nodeId, branch.openingId, at);
      if (mismatch) return mismatch;
    }
    if (!source?.ok) return;
    const match = locateChoice(source.value, origin);
    if (!match) return invalid();
    const version = node.versions.evaluator;
    const shared = version === '1' || version === '2' ? undefined
      : getSharedFieldPins(source.value, match.index, state);
    const local = shared && getSharedFieldPins(node, match.index, state);
    const changed = shared && [...shared].some(([id, pins]) =>
      !matchesRecord(pins, local?.get(id)));
    const resolving = findResolvingLink(state, node);
    const matches = matchesChoicePrefix(source.value, node, origin, catalog,
      resolving?.link, state);
    if ((changed || !matches)
      && evaluateNode(state, source.value, catalog, intent).ok) return invalid();
  }

  const own = branch.fork;
  if (own?.kind === 'choice' && own.alternativeNodeId === node.id && node.choiceOrigin
    && !refersToSameChoice(node.choiceOrigin, own)) {
    const at = [...branchPath, 'fork'];
    return check(own, at) ?? failRoute('fork-point-invalid', at, node.id, own.nodeId);
  }
  if (node.choiceOrigin) {
    const index = archive.nodes.findIndex(({ executable }) =>
      executable.ok && executable.value.id === node.id);
    const at = ['nodes', index, 'executable', 'choiceOrigin'];
    return check(node.choiceOrigin, at) ?? { ok: true, value: node };
  }
  // 旧形式では、差し替えた手順に対応する選択は枝にだけ記録されている。
  let origin: ChoiceOrigin | undefined;
  for (const [index, record] of archive.branches.entries()) {
    if (!record.ok || record.value.openingId !== branch.openingId) continue;
    const fork = record.value.fork;
    if (fork?.kind !== 'choice' || fork.alternativeNodeId !== node.id) continue;
    if (!archive.index.branches.some(ref => branchKey(ref) === branchKey(record.value))) continue;
    const at = ['branches', index, 'fork'];
    if (!readNodePath(archive, record.value.tip, at, node.id).ok) continue;
    const source = archive.nodes.find(({ executable }) =>
      executable.ok && executable.value.id === fork.nodeId)?.executable;
    if (branchKey(record.value) !== branchKey(branch)) {
      if (!source?.ok || !locateChoiceCounterparts(source.value, node, fork)) continue;
      if (node.parentId === null && checkRootOpening(archive.index, fork.nodeId,
        branch.openingId, at)) continue;
    }
    const issue = check(fork, at);
    if (issue) return issue;
    if (origin && !refersToSameChoice(origin, fork)) {
      return failRoute('fork-point-invalid', at, node.id, fork.nodeId);
    }
    origin = { nodeId: fork.nodeId, clauseKey: fork.clauseKey, choiceKey: fork.choiceKey };
  }
  return { ok: true, value: origin ? { ...node, choiceOrigin: origin } : node };
}
