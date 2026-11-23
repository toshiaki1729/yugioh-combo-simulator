import {
  array, byPresence, identifier, literals, object, optional, readBoolean, readString, type Decoder,
} from './decoder';

const instanceId = identifier('instance');
const occurrenceId = identifier('occurrence');
const nodeId = identifier('node');
const branchId = identifier('branch');
const windowId = identifier('window');
const chainId = identifier('chain');
const linkId = identifier('link');
const player = literals('self', 'opponent');
const face = literals('up', 'down');
const strings = array(readString);
const phase = literals('draw', 'standby', 'main1', 'battle', 'main2', 'end');
const clausePhases = ['activation', 'resolution', 'procedure'] as const;
const clausePhase = literals(...clausePhases);
const outcomePhase = literals(...clausePhases, 'chainClose', 'turnEnd');
const handUse = literals('available', 'reserved');
const duration = literals('endOfTurn', 'whileOnField', 'whileFaceUp', 'endOfChain', 'permanent');
const negationPeriod = { duration, resetsWhenFaceDown: optional(readBoolean),
  negatesPendingAfterDeparture: optional(readBoolean) };
const summonMethod = literals('normal', 'special', 'fusion', 'synchro', 'xyz', 'link', 'pendulum',
  'ritual');
const moveReason = literals('discard', 'send', 'destroy', 'release', 'material', 'addToHand',
  'return', 'banish', 'place');
const treatedAsSummon = literals('xyz', 'fusion', 'synchro', 'link', 'ritual');
const moveCause = literals('cost', 'effect', 'rule', 'summonMaterial');

// 特殊召喚だけに指定できる項目は、効果定義と操作記録で同じ方法で読み分ける。
function withSummonTreatments<T, F extends Record<string, Decoder<unknown>>, M>(
  standard: Decoder<T>, fields: F, asMonster: Decoder<M>,
) {
  const special = { ...fields, kind: literals('summon'), method: literals('special') };
  return byPresence('asMonster', object({ ...special, asMonster }),
    byPresence('treatedAs', object({ ...special, treatedAs: treatedAsSummon }), standard));
}

export {
  branchId, chainId, clausePhase, duration, face, handUse, instanceId, linkId, moveCause,
  negationPeriod, outcomePhase,
  moveReason, nodeId, occurrenceId, phase, player, strings, summonMethod, treatedAsSummon, windowId,
  withSummonTreatments,
};
