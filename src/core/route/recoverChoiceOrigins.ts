import type { ReadArchive } from '../archive/readArchive';
import type { Catalog, EffectReference } from '../catalog/definitions';
import { usesResponseRules, type ExecutableNode } from '../history/history';
import { evaluateNode } from '../history/applyNode';
import type { ObserveChoice } from '../history/activationTargets';
import { findRecordedActivation, getBindingDefinitions } from '../history/bindingReferences';
import { resolveChoiceDeckOrigin } from '../history/deckSelectionOrigins';
import type { RecordedChoice } from '../history/chain';
import type { OperationFailure } from '../operations/operationMessages';
import { findCurrentDefinitions, findEffectDefinition } from '../operations/effectPlacement';
import type { NodeId } from '../identifiers';
import type { Branch } from './route';
import { readNodePath, checkRootOpening, readBranchPath } from './readBranchPath';
import { includeArchiveEvidence, replayPath } from './replayBranch';
import { bindRecordedChoice } from './checkChoiceBindings';

function needsChoiceOrigins(choice: RecordedChoice) {
  if (!('cards' in choice)) return false;
  const deck = choice.fromDeck ?? choice.rejudgmentFromDeck;
  return !deck || (Array.isArray(deck) && deck.includes(null)
    && !choice.fromHand && !choice.rejudgmentFromHand);
}

/** 複数領域の旧記録は、当時の定義と経路で選んだ時点の所在を引き継ぐ。 */
export function recoverChoiceOrigins(archive: ReadArchive, branch: Branch, node: ExecutableNode,
  sourceId: NodeId, catalog: Catalog, rejudging = false):
  { executable: ExecutableNode; checkOrigin?: ObserveChoice } {
  if (!node.clauses.some(clause => clause.choices.some(needsChoiceOrigins))) {
    return { executable: node };
  }
  const path = readNodePath(archive, sourceId, []);
  if (!path.ok) return { executable: node };
  const pinned = path.value.at(-1)!;
  const link = findRecordedActivation(pinned, path.value);
  const { mainPin } = getBindingDefinitions(pinned, catalog, link);
  const prepared = preparePinnedOrigins(node, pinned, catalog, mainPin, rejudging);
  if (!prepared.uncertain.size) return { executable: prepared.executable };
  const executable = recoverAtChoicePoint(archive, branch, prepared.executable, path.value,
    catalog, prepared.uncertain);
  // 元の盤面で所在が判明した選択は差し替わる。残った選択だけを、その順番で止める。
  return { executable, checkOrigin: (index, position) =>
    prepared.uncertain.get(executable.clauses[index].choices[position]) };
}

function recoverAtChoicePoint(archive: ReadArchive, branch: Branch, node: ExecutableNode,
  path: readonly ExecutableNode[], catalog: Catalog,
  uncertain: ReadonlyMap<RecordedChoice, OperationFailure>) {
  const opening = archive.openings.find(row => row.ok && row.value.id === branch.openingId);
  if (!opening?.ok
    || checkRootOpening(archive.index, path[0].id, opening.value.id, [])) return node;
  const previous = archive.branches.find(row => row.ok && row.value.id === branch.id
    && row.value.revision === branch.previousRevision);
  const owner = previous?.ok ? previous.value : branch;
  const prefix = replayPath(opening.value, owner, path.slice(0, -1), catalog, [], archive);
  if (!prefix.ok) return node;
  const state = prefix.value.state;
  const original = bindRecordedChoice(archive, owner, path.at(-1)!, state, catalog, []);
  if (!original.ok) return node;
  const clauses = [...node.clauses];
  evaluateNode(state, original.value, catalog, 'replay', undefined, undefined,
    (index, position, resolved) => {
      if (!resolved || !('cards' in resolved) || !resolved.fromDeck) return;
      const clause = clauses[index];
      const choice = clause?.choices[position];
      if (!choice || !uncertain.has(choice)) return;
      const choices = [...clause.choices];
      choices[position] = retainOrigins(node, choice, resolved);
      clauses[index] = { ...clause, choices };
    });
  return { ...node, clauses };
}

function retainOrigins(node: ExecutableNode, choice: RecordedChoice,
  resolved: Extract<RecordedChoice, { cards: readonly unknown[] }>) {
  const current = usesResponseRules(node.versions.evaluator);
  const deck = current ? 'fromDeck' : 'rejudgmentFromDeck';
  const hand = current ? 'fromHand' : 'rejudgmentFromHand';
  const hasNonDeck = Array.isArray(resolved.fromDeck) && resolved.fromDeck.includes(null);
  return { ...choice, [deck]: resolved.fromDeck,
    ...(hasNonDeck && resolved.fromHand && { [hand]: resolved.fromHand }) };
}

/** 解決手順の版一覧が空でも、選択元は発動したリンクの版と節の補助定義で決める。 */
function preparePinnedOrigins(node: ExecutableNode, pinned: ExecutableNode,
  catalog: Catalog, mainPin: EffectReference | undefined, rejudging: boolean) {
  const uncertain = new Map<RecordedChoice, OperationFailure>();
  const clauses = node.clauses.map((clause, index) => {
    const original = pinned.clauses[index];
    if (!original || original.clauseKey !== clause.clauseKey) return clause;
    const ref = original.effect ?? mainPin;
    const before = ref && findEffectDefinition(catalog, ref);
    const after = rejudging && ref ? findCurrentDefinitions(catalog, ref)[0] : before;
    const entry = before?.clauses.find(row => row.key === original.clauseKey);
    const current = after?.clauses.find(row => row.key === original.clauseKey);
    const choices = clause.choices.map((choice, position) => {
      if (!('cards' in choice) || !needsChoiceOrigins(choice)) return choice;
      const source = original.choices[position];
      if (source?.kind !== choice.kind || source.choiceKey !== choice.choiceKey
        || source.cards.length !== choice.cards.length
        || !source.cards.every((id, i) => id === choice.cards[i])) return choice;
      const prior = entry?.choices.find(row => row.key === choice.choiceKey);
      const selector = prior && 'minimum' in prior ? prior.selector : undefined;
      const next = current?.choices.find(row => row.key === choice.choiceKey);
      const mixed = selector && (selector.zones.includes('deck') || selector.zones.includes('hand'))
        && (selector.zones.length > 1 || selector.side === 'either');
      if (selector && !mixed && before === after) return choice;
      if (selector && next && 'minimum' in next && ![...selector.zones, ...next.selector.zones]
        .some(zone => zone === 'deck' || zone === 'hand')) return choice;
      const origin = resolveChoiceDeckOrigin(undefined, source, original, pinned.actor, entry);
      if (origin.ok) {
        return 'cards' in origin.choice ? retainOrigins(node, choice, origin.choice) : choice;
      }
      uncertain.set(choice, { ...origin, diagnostic: { ...origin.diagnostic, nodeId: node.id,
        clauseKey: clause.clauseKey, path: ['clauses', index, 'choices', position] } });
      return choice;
    });
    return { ...clause, choices };
  });
  return { executable: { ...node, clauses }, uncertain };
}

/** 選択の共通部分を比べるため、元の手順を含む枝でその直前まで再生する。 */
export function replayBeforeChoice(archive: ReadArchive, nodeId: NodeId, catalog: Catalog) {
  return replayBeforeRecordedNode(archive, nodeId, catalog)?.state;
}

/** 判断の直前まで再生し、当時その手を実行した枝と根拠も返す。 */
export function replayBeforeRecordedNode(archive: ReadArchive, nodeId: NodeId, catalog: Catalog,
  owner?: Branch) {
  for (const entry of archive.branches) {
    if (!entry.ok) continue;
    if (owner && (entry.value.id !== owner.id || entry.value.revision !== owner.revision)) continue;
    const result = readBranchPath(archive, entry.value, nodeId);
    if (!result.ok) continue;
    const { opening, branch, path, at } = result.value;
    const combined = includeArchiveEvidence(catalog, archive);
    const prefix = replayPath(opening, branch, path.slice(0, -1), combined, at, archive);
    if (prefix.ok) return { state: prefix.value.state, branch, catalog: combined };
  }
}
