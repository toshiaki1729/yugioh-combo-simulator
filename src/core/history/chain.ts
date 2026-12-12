import type { GameState } from '../state/gameState';
import type { EffectReference } from '../catalog/definitions';
import type { ChainId, InstanceId, LinkId, NodeId, Player, WindowId } from '../identifiers';
import type { FieldOccurrence, FieldPlacement, LocatedCard } from '../state/cards';

/** 全個体が同じデッキなら所有者だけを、領域が混在する選択では個体順に記録する。 */
export type ChoiceDeckOrigin = Player | readonly (Player | null)[];

/** 選択した個体に対応するデッキだけを返す。 */
export function getChoiceDeckPlayer(origin: ChoiceDeckOrigin | undefined, index: number) {
  return typeof origin === 'string' ? origin : origin?.[index];
}

/** 選択した時点の節にだけ保存し、未解決のサーチ先を先に決めない。 */
export type RecordedChoice = { choiceKey: string } & (
  | { kind: 'cards' | 'targets'; cards: readonly InstanceId[]; fromDeck?: ChoiceDeckOrigin;
    /** 旧判定の選択を訂正したとき、現行判定にだけ渡す当時の選択元。 */
    rejudgmentFromDeck?: ChoiceDeckOrigin;
    fromHand?: readonly (Player | null)[];
    rejudgmentFromHand?: readonly (Player | null)[] }
  | { kind: 'option'; optionKey: string }
  | { kind: 'declareName'; konamiId: number }
);

/** 旧判定で対象の所在を再現するため、復元した選択元は現行判定にだけ渡す。 */
export function getChoiceForEvaluation(choice: RecordedChoice, intent: 'replay' | 'rejudge') {
  if (!('cards' in choice) || (!choice.rejudgmentFromDeck && !choice.rejudgmentFromHand)) {
    return choice;
  }
  const { rejudgmentFromDeck, rejudgmentFromHand, ...recorded } = choice;
  if (intent === 'replay') return recorded;
  return { ...recorded,
    ...(rejudgmentFromDeck && !recorded.fromDeck && { fromDeck: rejudgmentFromDeck }),
    ...(rejudgmentFromHand && !recorded.fromHand && { fromHand: rejudgmentFromHand }) };
}

/** プレイヤーが記録した効果は、発動元の個体とその手順で識別する。 */
export type PlayerDescribedEffect = {
  kind: 'playerDescribed';
  konamiId: number;
  effectKey: InstanceId;
  revision: NodeId;
  printedLabel: string | null;
} & ({ domain: 'monster' } | { domain: 'spellTrap';
  activation: 'effect' | 'sendToGraveyard' | 'stayOnField' });

/** コスト支払い前の所在を保存し、付与元が離れた後の解決にも使う。 */
export interface ChainLink {
  readonly id: LinkId;
  readonly committedAt: NodeId;
  readonly chainId: ChainId;
  readonly number: number;
  readonly actor: Player;
  readonly source: LocatedCard;
  readonly grantSource?: LocatedCard;
  readonly handActivationPermission?: { source: FieldOccurrence; effect: EffectReference };
  readonly effect: (EffectReference & { kind?: never }) | PlayerDescribedEffect;
}

/** 発動の可否だけを照会するため、記録内の識別子と重ならないリンクを作る。 */
export function createQueryLink(state: GameState, source: LocatedCard, actor: Player,
  effect: EffectReference): ChainLink {
  let index = state.history?.length ?? 0;
  while (state.history?.some(step => step.nodeId === `node:query-${index}`
    || step.windowId === `window:query-${index}` || step.linkId === `link:query-${index}`
    || step.chainId === `chain:query-${index}`) || state.window?.id === `window:query-${index}`
    || state.chain?.links.some(entry => entry.link.id === `link:query-${index}`)) index++;
  return { id: `link:query-${index}`, committedAt: `node:query-${index}`, actor, source, effect,
    number: (state.chain?.links.length ?? 0) + 1,
    chainId: state.chain?.id ?? `chain:query-${index}` };
}

/** 直接チェーンする機会と、チェーンを作らない手順の直後の機会を区別する。 */
export type ResponseWindow = { id: WindowId } & (
  | { kind: 'link'; chainId: ChainId; linkId: LinkId }
  /** 応答先では、ターンプレイヤーが発動を見送ったことも記録できる。 */
  | { kind: 'afterChain'; chainId: ChainId; turnPlayerYielded?: boolean }
  | { kind: 'afterProcedure' }
);

/** 発動が成立したかと、解決時に効果を適用できたかを区別する。 */
export type LinkResolution = 'normal' | 'activationNegated' | 'effectNegated' | 'instanceNegated';

/** 同時に発動する効果は、プレイヤーが選んだ順でリンクに積む。 */
export interface OrderedTrigger {
  source: LocatedCard;
  effect: EffectReference;
}

/** 解決時に参照する選択と、各対象を選んだ時点の所在。 */
export interface ActivationChoices {
  clauseKey: string;
  effect?: EffectReference;
  choices: readonly RecordedChoice[];
  targetLocations?: readonly LocatedCard[];
}

/** 解決を記録した後も、発動の無効と効果の無効を区別する。 */
export interface ChainState {
  id: ChainId;
  links: readonly ({
    link: ChainLink;
    activationPlacement?: FieldPlacement;
    permissionSource?: LocatedCard;
    cleanupSource?: FieldOccurrence;
    /** この登場を場のカードとして扱わず、無効にした手順での処分だけを許す。 */
    disposalNode?: NodeId | null;
    respondsTo?: ResponseWindow;
    auxiliaryEffects?: readonly EffectReference[];
    appliedActivationClauses?: readonly string[];
    activationChoices?: readonly ActivationChoices[];
  } & (
    | { status: 'pending' | 'activationNegated' | 'effectNegated'; resolution?: never }
    | { status: 'resolved'; resolution?: LinkResolution }
  ))[];
}
