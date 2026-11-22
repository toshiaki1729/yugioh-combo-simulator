import { array, identifier, literals, readString } from './decoder';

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
const clausePhase = literals('activation', 'resolution', 'procedure');
const handUse = literals('available', 'reserved');
const duration = literals('endOfTurn', 'whileOnField', 'whileFaceUp', 'endOfChain', 'permanent');
const summonMethod = literals('normal', 'special', 'fusion', 'synchro', 'xyz', 'link', 'pendulum',
  'ritual');
const moveReason = literals('discard', 'send', 'destroy', 'release', 'material', 'addToHand',
  'return', 'banish');
const moveCause = literals('cost', 'effect', 'rule', 'summonMaterial');

export {
  branchId, chainId, clausePhase, duration, face, handUse, instanceId, linkId, moveCause,
  moveReason, nodeId, occurrenceId, phase, player, strings, summonMethod, windowId,
};
