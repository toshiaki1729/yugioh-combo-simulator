import { getChoiceDeckPlayer, matchesRecord, type ExecutableNode, type OrderedTrigger,
  type RecordedChoice } from '../core';

// 同じ選択内の個体だけを並べ替え、各個体の選択元を一緒に比較する。
function describeChoice(choice: RecordedChoice) {
  if (!('cards' in choice)) return choice;
  const cards = choice.cards.map((id, i) => ({
    id, fromDeck: getChoiceDeckPlayer(choice.fromDeck, i) ?? null,
    fromHand: choice.fromHand?.[i] ?? null,
    rejudgmentFromDeck: getChoiceDeckPlayer(choice.rejudgmentFromDeck, i) ?? null,
    rejudgmentFromHand: choice.rejudgmentFromHand?.[i] ?? null,
  })).sort((a, b) => a.id.localeCompare(b.id));
  return { kind: choice.kind, choiceKey: choice.choiceKey, cards };
}

/** 誘発順の選び直しで参照の並びが変わるため、操作本体の定義だけを照合する。 */
export function getActionDefinitions({ lifecycle, versions }: ExecutableNode) {
  return versions.definitions.filter(pin => !('triggerOrder' in lifecycle
    && lifecycle.triggerOrder?.some(trigger => matchesRecord(trigger.effect, pin))));
}

// 採番、注記、判定結果、誘発順を除いて操作本体を比べる。
function describeDecision(node: ExecutableNode) {
  const { lifecycle, clauses, premises } = node;
  let action;
  if (lifecycle.kind === 'activate') {
    const { source, grantSource, effect, handActivationPermission } = lifecycle.link;
    action = { source, grantSource, handActivationPermission, respondsTo: lifecycle.respondsTo,
      effect: effect.kind ? { ...effect, revision: undefined } : effect };
  } else if (lifecycle.kind === 'procedure') {
    action = { description: lifecycle.description };
  } else action = lifecycle;
  const definitions = getActionDefinitions(node);
  const steps = clauses.map(({ clauseKey, effect, choices, status, operations }) => ({
    clauseKey: effect || definitions.length ? clauseKey : undefined,
    effect, choices: choices.map(describeChoice), status,
    // 同時に使う素材は移動先と組にして比べ、操作自体の順番は保つ。
    operations: operations.map(op => op.kind === 'summon' ? { ...op,
      materials: [...op.materials].sort((a, b) =>
        a.card.instanceId.localeCompare(b.card.instanceId)),
    } : op),
  }));
  const value = { kind: lifecycle.kind, action, premises, definitions, steps };
  return JSON.parse(JSON.stringify(value, (key, entry) => {
    if (key === 'occurrenceId' || key === 'resultId') return;
    if (key === 'restriction') return { definition: entry.definition, player: entry.player,
      source: entry.source };
    return entry;
  }));
}

/** 誘発順だけを選び直した場合は、分岐や訂正でも同じ操作として扱う。 */
export function matchesDecisionAction(before: ExecutableNode, after: ExecutableNode) {
  return before.actor === after.actor
    && matchesRecord(describeDecision(before), describeDecision(after));
}

/** 場の識別子が新しくなっても、同じ個体の同じ誘発効果を元の添字で指す。 */
export function getTriggerPermutation(original: readonly OrderedTrigger[],
  reordered: readonly OrderedTrigger[]) {
  if (original.length !== reordered.length) return;
  const order = reordered.map(next => original.findIndex(trigger =>
    trigger.source.instanceId === next.source.instanceId
    && matchesRecord(trigger.effect, next.effect)));
  if (order.includes(-1) || new Set(order).size !== order.length) return;
  return order;
}
