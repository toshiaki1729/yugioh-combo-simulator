import type { CardOutcome, ClauseOutcome, InstanceId } from '../../core';
import { describePlace } from './candidateRows';
import { manualScreenMessages as messages } from './manualScreenMessages';
import { questionMessages as words } from './questionMessages';
import { routeScreenMessages } from './routeScreenMessages';

type Operation = ClauseOutcome['operations'][number];

/** 操作の行に名前を出すのに使うもの。 */
export interface OperationNames {
  getName: (instanceId: InstanceId | undefined) => string | undefined;
  getCardName: (konamiId: number) => string | undefined;
}

function nameOf(names: OperationNames, instanceId: InstanceId) {
  return names.getName(instanceId) ?? words.unnamed;
}

function nameResults(names: OperationNames, results: readonly CardOutcome[]) {
  return results.map(result => nameOf(names, result.kind === 'unknown' ? result.resultId
    : result.instanceId)).join('・');
}

function describeMove(operation: Extract<Operation, { kind: 'move' }>, names: OperationNames) {
  const zone = operation.to.zone === 'material' ? routeScreenMessages.material
    : routeScreenMessages.zones[operation.to.zone];
  const verb = words.moveVerbs[operation.reason](zone);
  const prefix = operation.cause === 'cost' ? `${messages.cost} ` : '';
  return messages.operation(prefix + verb, nameOf(names, operation.card.instanceId),
    messages.arrow(describePlace(operation.card.location), describePlace(operation.to)));
}

// 操作の種類ごとに、何をしたかの語・対象のカード・所在の変化を 1 行にする。
function describeCardOperation(operation: Operation, names: OperationNames) {
  switch (operation.kind) {
    case 'move': return describeMove(operation, names);
    case 'summon': return messages.operation(words.summonVerbs[operation.method],
      nameOf(names, operation.card.instanceId),
      messages.arrow(describePlace(operation.card.location), describePlace(operation.to)));
    case 'attach': return messages.operation(words.actionVerbs.attach,
      nameOf(names, operation.card.instanceId), messages.hostOf(nameOf(names,
        operation.host.instanceId)));
    case 'detach': return messages.operation(words.actionVerbs.detach,
      nameOf(names, operation.material), messages.arrow(messages.hostOf(nameOf(names,
        operation.host.instanceId)), describePlace(operation.to)));
    case 'reveal': return messages.operation(words.actionVerbs.reveal,
      nameOf(names, operation.card.instanceId), '');
    case 'negateInstance': return messages.operation(words.actionVerbs.negateInstance,
      nameOf(names, operation.occurrence.instanceId), '');
  }
}

/** 下書きが組み立てた操作を、「捨てる: 下級（手札 → 墓地）」のような 1 行で示す。 */
export function describeOperation(operation: Operation, names: OperationNames): string {
  switch (operation.kind) {
    case 'draw': return messages.operation(words.drawBy(words.players[operation.player],
      operation.results.length), nameResults(names, operation.results), '');
    case 'banishTop': return messages.operation(words.banishTop(operation.results.length),
      nameResults(names, operation.results), '');
    case 'shuffle': case 'negateActivation': case 'negateEffect':
      return words.plainActions[operation.kind];
    case 'payLifePoints': return words.payLifePoints(operation.amount);
    case 'declareName': return messages.operation(words.plainActions.declareName,
      names.getCardName(operation.konamiId) ?? '', '');
    case 'applyRestriction': return words.plainActions.restrict;
    case 'expireRestriction': return messages.expireRestriction;
    default: return describeCardOperation(operation, names) ?? '';
  }
}
