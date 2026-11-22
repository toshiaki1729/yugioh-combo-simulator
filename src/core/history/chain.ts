import type { EffectReference } from '../catalog/definitions';
import type { ChainId, InstanceId, LinkId, NodeId, Player, WindowId } from '../identifiers';
import type { LocatedCard } from '../state/cards';

/** 選択した時点の節にだけ保存し、未解決のサーチ先を先に決めない。 */
export type RecordedChoice = { choiceKey: string } & (
  | { kind: 'cards' | 'targets'; cards: readonly InstanceId[] }
  | { kind: 'option'; optionKey: string }
  | { kind: 'declareName'; konamiId: number }
);

/** コスト支払い前の所在を保存し、付与元が離れた後の解決にも使う。 */
export interface ChainLink {
  readonly id: LinkId;
  readonly committedAt: NodeId;
  readonly chainId: ChainId;
  readonly number: number;
  readonly actor: Player;
  readonly source: LocatedCard;
  readonly grantSource?: LocatedCard;
  readonly effect: EffectReference;
}

/** 直接チェーンする機会と、チェーンを作らない手順の直後の機会を区別する。 */
export type ResponseWindow = { id: WindowId } & (
  | { kind: 'link'; chainId: ChainId; linkId: LinkId }
  | { kind: 'afterChain'; chainId: ChainId }
  | { kind: 'afterProcedure' }
);

/** 未解決のリンクに対する発動無効・効果無効を別々に保持する。 */
export interface ChainState {
  id: ChainId;
  links: readonly { link: ChainLink; status: 'pending' | 'activationNegated' |
    'effectNegated' | 'resolved' }[];
}
