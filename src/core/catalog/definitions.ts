import type { ActivationContract } from './activationContract';
import type { BattleRestriction } from './restrictions';
import type { CardAttributes, FieldSlot, Location } from '../state/cards';
import type { Evidence } from './evidence';

/** 安定したキーと参照版で、印刷された番号のない付与効果も指定する。 */
export interface EffectReference {
  konamiId: number;
  effectKey: string;
  revision: string;
  printedLabel: string | null;
  domain: 'monster' | 'pendulum' | 'spellTrap' | 'procedure' | 'granted';
}

/** カード名・略称と、処理で使う属性を分ける。 */
export interface CardDefinition {
  konamiId: number;
  name: string;
  aliases: readonly string[];
  isQuickPlaySpell?: boolean;
  isFieldSpell?: boolean;
  isCounterTrap?: boolean;
  attributes: CardAttributes;
  revision: string;
  effects: readonly EffectDefinition[];
  /** 保存済みの手順が参照する旧版。新しい手の候補には含めない。 */
  previousEffects?: readonly EffectDefinition[];
  evidenceIds: readonly string[];
}

/** 参照できる範囲と、そこで選べるカードの条件。 */
export interface Selector {
  zones: readonly Location['zone'][];
  side: 'actor' | 'other' | 'either';
  attributes?: CardAttributes;
  minLevel?: number;
  maxLevel?: number;
  konamiIds?: readonly number[];
  excludedKonamiIds?: readonly number[];
  relation?: 'effectSource' | 'itsMaterial' | 'triggerSource' | 'declaredName';
  face?: 'up' | 'down';
  forEffectNegation?: boolean | 'effectMonster';
  forPositionChange?: boolean;
  canNormalSummon?: boolean;
  spellTrapSetZone?: 'fieldSpell' | 'spellTrap';
  faceUpWhenPublic?: boolean;
  excludeNamesInOwnGraveyard?: boolean;
  archetypeGroups?: readonly (readonly string[])[];
  /** 融合・儀式の素材選びでだけ下書きと確定処理が設定する。 */
  forOwnFaceDownMaterial?: boolean;
  /** 発動時の対象選択でだけ、対象にできない制約を照合する。 */
  forTarget?: boolean;
}

/** 応答先の解決に含まれる処理を、移動理由や召喚元まで指定して照合する。 */
export type ResolutionActionPattern =
  | { kind: 'move'; from: Location['zone']; to: Location['zone']; reason: MoveReason }
  | { kind: 'summon'; from: Location['zone']; method: SummonMethod }
  | { kind: 'draw' };

/** ルートで選んだ個体と区別して定義する発動条件。 */
export type Condition =
  | { kind: 'present'; selector: Selector; minimum: number }
  | { kind: 'absent'; selector: Selector }
  | { kind: 'distinctRaces'; selector: Selector; minimum: number }
  | { kind: 'turnPlayer'; side: 'actor' | 'other' }
  | { kind: 'outsideDamageStep' }
  | { kind: 'outsideCounterTrapResponse' }
  | { kind: 'controlsNoCards' }
  | { kind: 'targetAvailable'; clauseKey: string; choiceKey: string }
  | { kind: 'respondedResolution'; actions: readonly ResolutionActionPattern[] }
  | { kind: 'respondedFieldEffect'; domains: readonly EffectReference['domain'][];
      source: ResponseFieldSource; side?: 'actor' | 'other'; includesCardActivation?: boolean;
      sourceAtActivation?: boolean }
  | { kind: 'summoned'; selector: Selector; methods: readonly SummonMethod[] }
  | { kind: 'moved'; from: readonly Location['zone'][]; to: Selector }
  | { kind: 'addedFromDeckToHand'; side: 'actor' | 'other' }
  | { kind: 'respondsTo'; operations: readonly ClauseAction['kind'][] }
  | { kind: 'all' | 'any'; conditions: readonly Condition[] }
  | { kind: 'unsupported'; evidenceId: string; sourceText: string };

/** 召喚手順と、効果による特殊召喚の違いを残す。 */
export type SummonMethod =
  | 'normal' | 'special' | 'fusion' | 'synchro' | 'xyz' | 'link' | 'pendulum' | 'ritual';

/** 効果による特殊召喚を、指定された召喚方法として扱う。 */
export type TreatedAsSummon = 'xyz' | 'fusion' | 'synchro' | 'link' | 'ritual';

/** 効果でカードをモンスターとして扱うことと、召喚方法の扱いを区別する。 */
export type SummonSpecification<MonsterTreatment> =
  | { method: SummonMethod; treatedAs?: never; asMonster?: never }
  | { method: 'special'; treatedAs: TreatedAsSummon; asMonster?: never }
  | { method: 'special'; asMonster: MonsterTreatment; treatedAs?: never };

/** 発動時と解決時では、選べる情報が異なる。 */
export type ClausePhase = 'activation' | 'resolution' | 'procedure';

/** 各選択に安定したキーを与え、実際の選択と結ぶ。 */
export type ChoiceDefinition = { key: string } & (
  | { kind: 'cards'; selector: Selector; minimum: number; maximum: number }
  | { kind: 'targets'; selector: Selector; minimum: number; maximum: number;
      requiredWhenAvailable?: boolean }
  | { kind: 'option'; optionKeys: readonly string[];
      optionLabels?: Readonly<Record<string, string>> }
  | { kind: 'declareName'; selector?: Pick<Selector, 'attributes' | 'konamiIds'>
      & { relation?: 'effectSource' }; distinctWithin?: string;
      period?: 'turn' | 'duel' }
);

/** 制約が切れる時点を相対的に表す。 */
export type Duration = 'endOfTurn' | 'whileOnField' | 'whileFaceUp' | 'endOfChain' | 'permanent';

/** ターンなどの期限とは別に、裏側表示になった時点で無効が切れるかを記録する。 */
export interface NegationPeriod {
  duration: Duration;
  resetsWhenFaceDown?: boolean;
  /** 未指定の旧記録では、場を離れてもその登場で発動した効果の無効が続く。 */
  negatesPendingAfterDeparture?: boolean;
}

/** 召喚先や召喚元、例外はカード定義側で指定する。 */
export type RestrictionDefinition = {
  key: string;
  forbidden: Selector;
  affectedSide?: 'actor' | 'other';
  /** どれか一つに該当すれば制約から除く。 */
  exceptAny?: readonly Selector[];
  sourceZones?: readonly FieldSlot['zone'][];
  starts: 'activation' | 'application' | 'fieldEntry';
  duration: Duration;
} & (
  /** special は融合・儀式などを含む特殊召喚全体を指す。 */
  | { action: 'summon'; methods?: readonly SummonMethod[] }
  | { action: 'activate'; appliesTo?: 'target' }
  /** 手札への移動に限る場合、制約がかかるのは手札に加える側。 */
  | { action: 'move'; to?: 'hand' }
);

/** 共通処理が受け取る選択や移動先。複数の処理は節を並べて表す。 */
export type ClauseAction =
  | { kind: 'move'; selector: Selector; to: Location['zone']; reason: MoveReason; cause: MoveCause;
      destinationSide?: 'actor' | 'other'; destinationFace?: 'up' | 'down';
      grantsSetTurnActivation?: boolean; returnsToExtraDeck?: boolean }
  | ({ kind: 'summon'; selector: Selector; destinationSide?: 'actor' | 'other';
      destinationFace?: 'up' | 'down'; banishOnDeparture?: boolean;
      materials?: { choiceKey: string; to: Location['zone']; face?: 'up' | 'down';
        requiresSource?: boolean; releaseAsFusionMaterial?: boolean } }
      & SummonSpecification<'effect'>)
  | { kind: 'attach' | 'detach'; selector: Selector }
  | { kind: 'reveal'; selector: Selector; recipient?: 'actor' | 'other' }
  | { kind: 'draw'; count: number; recipient?: 'actor' | 'other' }
  | { kind: 'banishTop'; count: number; face?: 'up' | 'down' }
  | { kind: 'choose' | 'declareName' }
  | { kind: 'shuffle'; ruleDeck?: 'actor' | 'other'; afterDeckRemoval?: boolean }
  | { kind: 'negateActivation' | 'negateEffect'; link?: 'respondedLink' }
  | { kind: 'checkPresence'; subject: 'respondedLink' | 'triggerSource' }
  | { kind: 'checkPresence'; subject: 'condition'; condition: Condition }
  | { kind: 'checkPresence'; subject: 'faceUpSourceInZone'; requiredField?: {
      zones: readonly FieldSlot['zone'][];
      requiresSameSlot?: boolean;
      requiresSameController?: boolean;
    } }
  | ({ kind: 'negateInstance'; selector: Selector } & NegationPeriod)
  | { kind: 'payLifePoints'; amount: number; payer?: 'actor' | 'other' }
  | { kind: 'restrict'; restriction: RestrictionDefinition };

/** 墓地に置かれても、破壊・捨てる・墓地へ送るでは意味が異なる。 */
export type MoveReason =
  | 'discard' | 'send' | 'destroy' | 'release' | 'material' | 'addToHand' | 'return' | 'banish'
  | 'place';

/** 捨てるなどの移動の内容とは別に、何による移動かを残す。 */
export type MoveCause = 'cost' | 'effect' | 'rule' | 'summonMaterial';

/** 順序は配列順。前の節の成否や選んだ分岐も条件にできる。 */
export type EffectClause = {
  key: string;
  phase: ClausePhase;
  isMandatory: boolean;
  requiresApplied?: string;
  /** 同時に処理する節には、共通の目印としてそのうちの一つの節のキーを指定する。 */
  simultaneousGroup?: string;
  subjectChoice?: string;
  whenOption?: { choiceKey: string; optionKey: string };
  choices: readonly ChoiceDefinition[];
  evidenceId: string;
} & (
  | { capability: 'supported'; action: ClauseAction; sourceText?: string }
  | { capability: 'unsupported'; sourceText: string;
      fieldEntryZones?: readonly FieldSlot['zone'][] }
);

/** 発動時に仮押さえし、指定の時点で消費する。その時点に達しなければ解放する。 */
export interface UsagePolicy {
  key: string;
  groupKey?: string;
  scope: 'player' | 'group' | 'cardName' | 'instance' | 'occurrence';
  period: 'turn' | 'duel';
  limit: number;
  reserveAt: 'activation' | 'procedure';
  consumeOn: 'use' | 'successfulActivation' | 'application';
}

/** チェーンを作る効果が発動できる機会。 */
export type ActivationOpportunity = 'open' | 'trigger' | 'response' | 'linkResponse';

/** 直前の効果が発動した領域と、その時点で必要な表示形式。 */
export interface ResponseFieldSource {
  zones: readonly FieldSlot['zone'][];
  face?: 'up' | 'down';
}

/** 番号・領域・条件・コスト・選択・解決を定義の版ごとに保存する。 */
export interface EffectDefinition extends EffectReference {
  /** どちらのプレイヤーのどの領域から素材を選べるかは、融合召喚を行う効果が定める。 */
  fusionMaterials?: readonly Pick<Selector, 'attributes' | 'konamiIds'>[];
  /** 融合召喚と指定の召喚手順に限り、成功した回数を共有する。 */
  summonPolicy?: { methods: readonly SummonMethod[]; procedureKey: string; usage: UsagePolicy };
  /** 付与元となる個体の条件。省略した付与効果は発動元のエクシーズ素材から得る。 */
  grantSource?: Selector;
  /** 発動したカードが同じ登場のまま場に残っていれば、チェーン終了時に場を離れる。 */
  requiresSourceCleanup?: boolean;
  canActivateOnSetTurn?: boolean;
  permitsQuickPlayFromHand?: { sourceZones: readonly FieldSlot['zone'][]; selector: Selector };
  discardReplacement?: { to: 'banished'; face: 'up' | 'down'; evidenceId: string };
  activationContract?: ActivationContract;
  battleRestriction?: BattleRestriction;
  timing: {
    phases: readonly Phase[];
    /** この発動に直接チェーンするモンスター効果を禁止する。 */
    forbidsMonsterResponses?: boolean;
    responseFieldSource?: ResponseFieldSource | { anyOf: readonly ResponseFieldSource[] };
    opportunity: ActivationOpportunity | readonly ActivationOpportunity[] | 'continuous'
      | 'procedure';
    conditional?: { condition: Condition; opportunity: ActivationOpportunity };
  };
  conditions: readonly Condition[];
  clauses: readonly EffectClause[];
  usage: readonly UsagePolicy[];
  evidenceIds: readonly string[];
}

/** 発動時点の照合に使うフェイズ。 */
export type Phase = 'draw' | 'standby' | 'main1' | 'battle' | 'main2' | 'end';

/** カードを追加するために読み込む定義と出典。 */
export interface Catalog {
  cards: readonly CardDefinition[];
  evidence: readonly Evidence[];
}
