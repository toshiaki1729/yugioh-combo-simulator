import { confirmHandSource, confirmHiddenSelection, describeUnnamedSelection,
  getDeckSelectionIdentity, listSelectionCards,
  getConcealedSlotIdentity, getUnrevealedPaymentIdentity,
  projectHandSource,
  checkActivationConditions, checkSelector, findEffectDefinition, getDeclaredChoiceName,
  isCardActivation,
  findPendingDisposal, getActivationSource, getRespondedLink, type ChainLink,
  type EffectClause, type EffectDefinition, type EffectReference,
  type GameState, type LocatedCard, type Player,
  type Selector } from '../core';
import { describeRouteDiagnostic, getBoardCardName } from './board';
import { locate, cardCandidate } from './draftQuestions';
import { moveMessages, refuseMove } from './moveMessages';
import type { DraftCandidate, DraftDiagnostic, DraftFrame } from './draftTypes';
import type { RouteSession, StepContext } from './routeSession';

/** 分岐の候補と警戒する誘発の判定で同じ応答タイミングを使う。 */
export function hasResponseTiming(effect: EffectDefinition) {
  const timing = effect.timing.opportunity;
  const timings = typeof timing === 'string' ? [timing] : timing;
  return [...timings, effect.timing.conditional?.opportunity]
    .some(value => value === 'linkResponse' || value === 'response');
}

/** リンクに記録する項目だけを定義から取り出す。 */
export function pinEffect(reference: EffectReference) {
  const { konamiId, effectKey, revision, printedLabel, domain } = reference;
  return { konamiId, effectKey, revision, printedLabel, domain };
}

/** リンクの効果がカードの発動か。定義の見つからない効果とプレイヤーが記述した効果は含めない。 */
export function isCardActivationLink(session: Pick<RouteSession, 'catalog'>, link: ChainLink) {
  const effect = findEffectDefinition(session.catalog, link.effect);
  return effect !== undefined && isCardActivation(effect);
}

// 場に表側表示で残っているカードは、カードとしてもう一度は発動できない。裏側のセットや手札の別の個体は対象外。
function checkFaceUpActivation(session: RouteSession, card: GameState['cards'][number],
  effect: EffectDefinition): DraftDiagnostic | undefined {
  const { location } = card;
  const isOnField = location.zone === 'spellTrap' || location.zone === 'fieldSpell';
  if (!isOnField || location.face !== 'up' || !isCardActivation(effect)) return;
  const { diagnostic } = refuseMove('card-activation-face-up', ['lifecycle', 'link', 'source'],
    getBoardCardName(session, card.identity));
  return { ...diagnostic, status: 'ルール上不可能' };
}

/** 発動元と付与元を区別し、個体ごとの現行の発動効果を列挙する。 */
export function listDraftEffects(session: RouteSession, source: LocatedCard, actor: Player,
  isOrderingTriggers = false) {
  session = { ...session, state: projectHandSource(session.state, source, session.catalog, actor) };
  const effects = new Map(session.catalog.cards.map(card => [card.konamiId, card.effects]));
  const window = session.state.window;
  const previous = window?.kind === 'link' && session.state.chain?.links.find(
    item => item.link.id === window.linkId);
  const trigger = getActivationSource(session.state, previous ? previous.link : undefined);
  const candidates = [];
  for (const card of listSelectionCards(session.state, session.catalog, actor, ['hand'])) {
    if (card.identity.kind !== 'known') continue;
    for (const effect of effects.get(card.identity.konamiId) ?? []) {
      const granted = effect.domain === 'granted';
      const summonProcedure = effect.domain === 'procedure'
        && effect.timing.opportunity === 'procedure';
      if (effect.timing.opportunity === 'continuous' || summonProcedure
        || (!granted && source.instanceId !== card.instanceId)) continue;
      let diagnostic: DraftDiagnostic | undefined;
      let canGrant = true;
      if (granted) {
        const selector = effect.grantSource ?? { side: 'either', zones: ['material'],
          relation: 'itsMaterial' };
        const issue = checkSelector(session.state, selector, card, session.catalog, actor, source,
          undefined, trigger ?? null);
        canGrant = issue?.status !== '条件を満たさない';
        diagnostic = issue && describeRouteDiagnostic(session, session.state, issue.diagnostic);
      }
      if (!canGrant) continue;
      if (card.location.zone === 'hand') {
        const checked = confirmHandSource(session.state, card, session.catalog, actor, true);
        diagnostic = checked.ok ? diagnostic : { ...checked.diagnostic, status: checked.status };
      }
      diagnostic ??= checkFaceUpActivation(session, card, effect);
      const condition = checkActivationConditions(session.state, session.catalog, effect,
        actor, source, isOrderingTriggers ? undefined : trigger ?? null,
        { getName: identity => getBoardCardName(session, identity) });
      if (!diagnostic && condition.kind === 'disproved') {
        diagnostic = { ...condition.finding, status: condition.status };
      }
      const pin = pinEffect(effect);
      const finding: DraftDiagnostic | undefined = isOrderingTriggers
        && condition.kind === 'undecidable'
        ? { ...condition.finding, status: condition.status } : undefined;
      candidates.push({ id: JSON.stringify([card.instanceId, pin]), effect: pin,
        isCardActivation: isCardActivation(effect),
        label: getBoardCardName(session, card.identity), definition: effect, diagnostic,
        ...(finding && { finding }),
        effectLabel: effect.printedLabel ?? (granted ? moveMessages.grantedEffect : undefined),
        ...(granted && { grantSource: locate(card) }) });
    }
  }
  return candidates;
}

/** 発動元は現在のコントローラー、場以外ではそのゾーンのプレイヤーから選ぶ。 */
export function hasController(card: GameState['cards'][number], actor: Player) {
  if ('controller' in card.location) return card.location.controller === actor;
  if ('player' in card.location) return card.location.player === actor;
  return card.owner === actor;
}

/** 一つの効果の処理中だけ共有する元のリンクと入力順の採番。 */
export interface EffectFrame extends DraftFrame {
  actor: Player;
  source: LocatedCard;
  effect: EffectDefinition;
  link?: ChainLink;
  procedure?: import('./procedureChoices').ProcedureKind | 'special';
  phase: 'activation' | 'resolution' | 'procedure';
  step: StepContext;
  activation: readonly import('../core').ActivationChoices[];
  choices: import('../core').RecordedChoice[];
  preceding: import('../core').ClauseOutcome['operations'];
  clause?: {
    before: import('../core').ClauseOutcome[];
    operations: DraftFrame['operations'];
    after: import('../core').ClauseOutcome[];
  };
  auxiliary?: Set<EffectDefinition>;
}

/** 代表を発動元にした場合も、節の入力からその個体を参照できるようにする。 */
export function projectActivationSources(frame: EffectFrame, link: ChainLink) {
  for (const card of [link.source, link.grantSource]) {
    if (card) frame.state = projectHandSource(frame.state, card, frame.session.catalog, link.actor);
  }
}

/** 手動の操作でも選択条件を照合するための所在と選択履歴。 */
export type SelectorFrame = DraftFrame
  & Pick<EffectFrame, 'actor' | 'source' | 'choices' | 'link' | 'step'>;

/** 選択時・操作直前の両方で、その時点の宣言名と誘発元を使って照合する。 */
export function checkDraftSelector(frame: SelectorFrame, selector: Selector,
  card: GameState['cards'][number]) {
  const declared = getDeclaredChoiceName(frame.choices);
  const { byHand, action, reason } = frame.legend;
  if (card.location.zone === 'hand' && selector.zones.includes('hand') && action !== 'reveal') {
    const result = confirmHiddenSelection(frame.state, [card.location], [card.instanceId],
      frame.session.catalog, frame.actor);
    if (!result.ok) return result;
    const identity = getDeckSelectionIdentity(result.value, card.instanceId, frame.actor);
    card = { ...card, identity };
  }
  if (byHand && action === 'move' && (reason === 'destroy' || reason === 'banish'
    || reason === 'place') && findPendingDisposal(frame.state, card)?.disposalNode
      === frame.step.id) {
    return checkSelector(frame.state, { ...selector, relation: 'triggerSource' }, card,
      frame.session.catalog, frame.actor, frame.source, declared, card);
  }
  const trigger = getActivationSource(frame.state, getRespondedLink(frame.state, frame.link));
  let identity = getConcealedSlotIdentity(frame.state, frame.actor, card);
  if (frame.link?.committedAt === frame.step.id && frame.operations.some(operation =>
    operation.kind === 'move' && operation.cause === 'cost'
      && operation.card.instanceId === card.instanceId)) {
    identity = getUnrevealedPaymentIdentity(frame.step.state, frame.actor, card.instanceId)
      ?? identity;
  }
  const selected = identity ? { ...card, identity } : card;
  const issue = checkSelector(frame.state, selector, selected, frame.session.catalog,
    frame.actor, frame.source, declared, trigger ?? null);
  return describeUnnamedSelection(frame.state, selected, issue);
}

/** 盤面の枠と、指定領域にあると分かる個体を入力の候補にする。 */
export function listDraftCards(frame: DraftFrame & { actor: Player }, zones: Selector['zones']) {
  return listSelectionCards(frame.state, frame.session.catalog, frame.actor, zones);
}

/** 所在・属性が不一致または不明な個体も、コアの診断とともに返す。 */
export function listSelectorCandidates(frame: SelectorFrame, selector: Selector,
  cards = listDraftCards(frame, selector.zones)) {
  return cards.map(card => {
    const issue = checkDraftSelector(frame, selector, card);
    let match: DraftCandidate['match'] = 'matches';
    if (issue) match = issue.status === '情報不足' ? 'informationMissing' : 'doesNotMatch';
    return { ...cardCandidate(frame, card), match,
      diagnostic: issue && { ...issue.diagnostic, status: issue.status } };
  });
}

/** 現在のプレビューから個体を取り直し、過去の所在を流用しない。 */
export function findDraftCard(state: GameState, card: LocatedCard['instanceId']) {
  return state.cards.find(entry => entry.instanceId === card);
}

/** 選択中の節と操作の範囲を表示する。 */
export function makeLegend(frame: EffectFrame, entry: EffectClause) {
  const action = entry.capability === 'supported' ? entry.action : undefined;
  return { action: action?.kind ?? 'manual' as const, effect: pinEffect(frame.effect),
    clauseKey: entry.key, source: frame.source, sourceText: entry.sourceText,
    ...(action && 'selector' in action && { zones: action.selector.zones }),
    ...(action && 'count' in action && { quantity: action.count }),
    ...(action && 'to' in action && { destination: action.to }) };
}
