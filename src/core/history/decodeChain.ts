import type { LifecyclePoint } from './history';
import type { ChainLink, ChainState, ChoiceDeckOrigin, RecordedChoice, ResponseWindow }
  from './chain';
import type { Decoder } from '../decoding/decoder';
import { fail } from '../decoding/messages';
import { isField } from '../state/locations';
import { decodeEffectReference } from '../catalog/decodeDefinitions';
import {
  array, byPresence, literals, nullable, object, optional, readBoolean, readCount, readPositive,
  readString, uniqueArray, variants,
} from '../decoding/decoder';
import { chainId, instanceId, linkId, nodeId, player, windowId } from '../decoding/vocabulary';
import { decodeFieldOccurrence, decodeFieldPlacement, decodeLocatedCard }
  from '../state/decodeCards';

const deckPlayers = array(nullable(player));
const deckOrigin: Decoder<ChoiceDeckOrigin> = (input, path) =>
  Array.isArray(input) ? deckPlayers(input, path) : player(input, path);
const selected = { cards: array(instanceId), fromDeck: optional(deckOrigin),
  rejudgmentFromDeck: optional(deckOrigin), fromHand: optional(deckPlayers),
  rejudgmentFromHand: optional(deckPlayers) };
/** カード・対象・選択肢・宣言の記録を区別する。 */
const readRecordedChoice: Decoder<RecordedChoice> = variants('kind', { choiceKey: readString }, {
  cards: selected, targets: selected, option: { optionKey: readString },
  declareName: { konamiId: readPositive },
});
const decodeRecordedChoice: Decoder<RecordedChoice> = (input, path = []) => {
  const result = readRecordedChoice(input, path);
  if (!result.ok || !('cards' in result.value)) return result;
  const { cards } = result.value;
  for (const key of ['fromDeck', 'rejudgmentFromDeck', 'fromHand', 'rejudgmentFromHand'] as const) {
    const origin = result.value[key];
    if (!origin || typeof origin === 'string') continue;
    if (origin.length < cards.length) {
      return fail('missing-entry', [...path, key, origin.length], cards[origin.length]);
    }
    if (origin.length > cards.length) return fail('unexpected-field', [...path, key, cards.length]);
  }
  return result;
};
const described = literals('playerDescribed');
const describedEffect = variants('domain', { kind: described, effectKey: instanceId,
  revision: nodeId, printedLabel: nullable(readString), konamiId: readCount }, {
  monster: {}, spellTrap: { activation: literals('effect', 'sendToGraveyard', 'stayOnField') },
});
/** 発動元と付与元の所在を保持してチェーンのリンクを読む。 */
const decodeChainLink: Decoder<ChainLink> = object({
  id: linkId, committedAt: nodeId, chainId, number: readPositive, actor: player,
  source: decodeLocatedCard, grantSource: optional(decodeLocatedCard),
  handActivationPermission: optional(object({ source: decodeFieldOccurrence,
    effect: decodeEffectReference })),
  effect: byPresence('kind', describedEffect, decodeEffectReference),
});
const windows = { link: { chainId, linkId },
  afterChain: { chainId, turnPlayerYielded: optional(readBoolean) }, afterProcedure: {} };
const windowFields = { id: windowId };
/** 選んだ発動順を盤面にも引き継ぐ。 */
const decodeTriggerOrder = array(object({
  source: decodeLocatedCard, effect: decodeEffectReference,
}));
const triggerOrder = optional(decodeTriggerOrder);
/** 応答の機会ごとに必要な参照を読む。 */
const decodeResponseWindow: Decoder<ResponseWindow> = variants('kind', windowFields, windows);
/** 応答の機会とその種類が、手順の段階に合うことを確認する。 */
const decodeLifecyclePoint: Decoder<LifecyclePoint> = variants('kind', {}, {
  procedure: { triggerOrder,
    description: optional(object({ kind: described, domain: literals('procedure'),
      source: decodeLocatedCard, label: optional(readString) })),
    opens: variants('kind', windowFields, { afterProcedure: windows.afterProcedure }) },
  activate: { link: decodeChainLink, respondsTo: optional(decodeResponseWindow),
    opens: variants('kind', windowFields, { link: windows.link }) },
  endTurn: {}, pass: { window: decodeResponseWindow },
  resolve: { chainId, linkId, description: optional(described) },
  closeChain: { chainId, triggerOrder,
    opens: variants('kind', windowFields, { afterChain: windows.afterChain }) },
});
const readChainEntry = variants('status', {
  link: decodeChainLink,
  activationPlacement: optional(decodeFieldPlacement),
  permissionSource: optional(decodeLocatedCard),
  cleanupSource: optional(decodeFieldOccurrence),
  disposalNode: optional(nullable(nodeId)),
  respondsTo: optional(decodeResponseWindow),
  activationChoices: optional(array(object({ clauseKey: readString,
    effect: optional(decodeEffectReference), choices: array(decodeRecordedChoice),
    targetLocations: optional(uniqueArray(decodeLocatedCard, card => card.instanceId,
      ['instanceId'])) }))),
  auxiliaryEffects: optional(array(decodeEffectReference)),
  appliedActivationClauses: optional(array(readString)),
}, {
  pending: {}, activationNegated: {}, effectNegated: {},
  resolved: { resolution: optional(literals('normal', 'activationNegated', 'effectNegated',
    'instanceNegated')) },
});
const chainEntry: Decoder<ChainState['links'][number]> = (input, path = []) => {
  const result = readChainEntry(input, path);
  if (!result.ok) return result;
  const { link, permissionSource } = result.value;
  const grant = link.handActivationPermission?.source;
  const at = [...path, 'permissionSource'];
  if (!grant && !permissionSource) return result;
  if (!grant || !permissionSource) return fail('permission-source-mismatch', at);
  if (permissionSource.instanceId !== grant.instanceId) {
    return fail('permission-source-mismatch', [...at, 'instanceId']);
  }
  const location = permissionSource.location;
  if (!isField(location) || location.occurrenceId !== grant.occurrenceId) {
    return fail('permission-source-mismatch', [...at, 'location', 'occurrenceId']);
  }
  return result;
};
/** リンクごとの現在の解決状況を読む。 */
const decodeChainState: Decoder<ChainState> = object({
  id: chainId, links: uniqueArray(chainEntry, entry => entry.link.id, ['link', 'id']),
});

export {
  decodeChainLink, decodeChainState, decodeLifecyclePoint, decodeRecordedChoice,
  decodeResponseWindow, decodeTriggerOrder,
};
