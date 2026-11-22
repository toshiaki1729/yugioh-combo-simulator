import type { LifecyclePoint } from './history';
import type { ChainLink, ChainState, RecordedChoice, ResponseWindow } from './chain';
import type { Decoder } from '../decoding/decoder';
import { decodeEffectReference } from '../catalog/decodeDefinitions';
import {
  array, literals, object, optional, readPositive, readString, uniqueArray, variants,
} from '../decoding/decoder';
import { chainId, instanceId, linkId, nodeId, player, windowId } from '../decoding/vocabulary';
import { decodeLocatedCard } from '../state/decodeCards';

const selected = { cards: array(instanceId) };
/** カード・対象・選択肢・宣言の記録を区別する。 */
const decodeRecordedChoice: Decoder<RecordedChoice> = variants('kind', { choiceKey: readString }, {
  cards: selected, targets: selected, option: { optionKey: readString },
  declareName: { konamiId: readPositive },
});
/** 発動元と付与元の所在を保持してチェーンのリンクを読む。 */
const decodeChainLink: Decoder<ChainLink> = object({
  id: linkId, committedAt: nodeId, chainId, number: readPositive, actor: player,
  source: decodeLocatedCard, grantSource: optional(decodeLocatedCard),
  effect: decodeEffectReference,
});
const windows = { link: { chainId, linkId }, afterChain: { chainId }, afterProcedure: {} };
const windowFields = { id: windowId };
/** 応答の機会ごとに必要な参照を読む。 */
const decodeResponseWindow: Decoder<ResponseWindow> = variants('kind', windowFields, windows);
/** 応答の機会とその種類が、手順の段階に合うことを確認する。 */
const decodeLifecyclePoint: Decoder<LifecyclePoint> = variants('kind', {}, {
  procedure: { opens: variants('kind', windowFields, { afterProcedure: windows.afterProcedure }) },
  activate: { link: decodeChainLink, respondsTo: optional(decodeResponseWindow),
    opens: variants('kind', windowFields, { link: windows.link }) },
  pass: { window: decodeResponseWindow }, resolve: { chainId, linkId },
  closeChain: { chainId,
    opens: variants('kind', windowFields, { afterChain: windows.afterChain }) },
});
const chainEntry = object({
  link: decodeChainLink,
  status: literals('pending', 'activationNegated', 'effectNegated', 'resolved'),
});
/** リンクごとの現在の解決状況を読む。 */
const decodeChainState: Decoder<ChainState> = object({
  id: chainId, links: uniqueArray(chainEntry, entry => entry.link.id, ['link', 'id']),
});

export {
  decodeChainLink, decodeChainState, decodeLifecyclePoint, decodeRecordedChoice,
  decodeResponseWindow,
};
