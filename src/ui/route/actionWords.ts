import type { ClauseAction, EffectClause, InstanceId, Location, MoveReason, SummonMethod }
  from '../../core';
import type { DraftQuestion, DraftRequest, OptionPart } from '../../moves';
import { questionMessages as words } from './questionMessages';
import { routeScreenMessages, type BoardZone } from './routeScreenMessages';

/** 見出しと候補の説明に使う、問いの外の情報。 */
export interface QuestionContext {
  /** 下書きの種類。発動時の節だけを「コストとして」と書く。 */
  phase: DraftRequest['kind'];
  /** 問いが属する定義の節。処理の理由や召喚方法を語に使う。 */
  clause: EffectClause | undefined;
  getName: (instanceId: InstanceId | undefined) => string | undefined;
}

interface ActionDetail {
  action?: DraftQuestion['action'];
  reason?: MoveReason;
  method?: SummonMethod;
  destination?: Location['zone'];
  quantity?: number;
}

function isBoardZone(zone: Location['zone']): zone is BoardZone {
  return zone !== 'material';
}

function describeZones(zones: readonly Location['zone'][] | undefined) {
  const named = (zones ?? []).filter(isBoardZone);
  if (!named.length || named.length !== zones?.length) return '';
  return words.from(named.map(zone => routeScreenMessages.zones[zone]).join('・'));
}

function describeMove(reason: MoveReason | undefined, destination: Location['zone'] | undefined) {
  const zone = destination && isBoardZone(destination)
    ? routeScreenMessages.zones[destination] : '';
  if (reason) return words.moveVerbs[reason](zone);
  const byDestination: Partial<Record<Location['zone'], string>> = words.moveByDestination;
  if (destination && byDestination[destination]) return byDestination[destination];
  return zone ? words.moveVerbs.place(zone) : undefined;
}

// 処理の種類ごとに、カードに何をするかの語と、選ぶものの呼び方を返す。
function describeVerb(detail: ActionDetail) {
  const { card, monster, material } = words.nouns;
  switch (detail.action) {
    case 'move': {
      const verb = describeMove(detail.reason, detail.destination);
      return verb ? { verb, noun: card } : undefined;
    }
    case 'summon': return { verb: words.summonVerbs[detail.method ?? 'special'], noun: monster };
    case 'detach': return { verb: words.actionVerbs.detach, noun: material };
    case 'attach': case 'reveal': case 'negateInstance':
      return { verb: words.actionVerbs[detail.action], noun: card };
  }
}

function readQuantity(action: ClauseAction | undefined) {
  if (action && 'count' in action) return action.count;
  if (action && 'amount' in action) return action.amount;
}

function readSupportedAction(clause: EffectClause | undefined) {
  return clause?.capability === 'supported' ? clause.action : undefined;
}

// 手動処理の操作は定義の節を持たないため、下書きが問いに添えた理由と召喚方法を使う。
function readDetail(question: DraftQuestion, clause: EffectClause | undefined): ActionDetail {
  const action = readSupportedAction(clause);
  const byHand: Pick<DraftQuestion, 'reason' | 'method'> = question.byHand ? question : {};
  return { action: action?.kind ?? question.action,
    reason: action?.kind === 'move' ? action.reason : byHand.reason,
    method: action?.kind === 'summon' ? action.method : byHand.method,
    destination: question.destination ?? (action && 'to' in action ? action.to : undefined),
    quantity: readQuantity(action) ?? question.quantity };
}

function describePhrase(detail: ActionDetail, zones: readonly Location['zone'][] | undefined) {
  const { action, quantity } = detail;
  if (quantity !== undefined) {
    if (action === 'draw') return words.draw(quantity);
    if (action === 'banishTop') return words.banishTop(quantity);
    if (action === 'payLifePoints') return words.payLifePoints(quantity);
  }
  const found = describeVerb(detail);
  if (found) return `${describeZones(zones)}${found.verb}`;
  return words.plainActions[action ?? ''] ?? '';
}

function readPrefix(question: DraftQuestion, context: QuestionContext) {
  if (question.byHand && question.cause === 'cost') return words.cost;
  const action = readSupportedAction(context.clause);
  const isCost = context.phase === 'activation' && (action?.kind === 'detach'
    || (action?.kind === 'move' && action.cause === 'cost'));
  if (isCost) return words.cost;
  return question.kind === 'targets' ? words.target : '';
}

/** カードを選ぶ問いの見出し。処理の種類・移動の理由・ゾーン・枚数から組み立てる。 */
export function describeCardQuestion(question: DraftQuestion, context: QuestionContext) {
  const { minimum, maximum } = question;
  const action = readSupportedAction(context.clause);
  const isMaterial = action?.kind === 'summon' && question.choiceKey !== undefined
    && action.materials?.choiceKey === question.choiceKey;
  const found = isMaterial ? { verb: words.moveVerbs.material(''), noun: words.nouns.monster }
    : describeVerb(readDetail(question, context.clause));
  if (!found) {
    return question.kind === 'targets' ? words.targets(minimum, maximum)
      : words.any(minimum, maximum);
  }
  return words.cards({ ...found, prefix: readPrefix(question, context),
    from: isMaterial ? '' : describeZones(question.zones),
    count: words.cardCount(minimum, maximum) });
}

/** 問いが属する節の処理を、「デッキから墓地へ送る」のような短い句で示す。 */
export function describeClauseAction(question: DraftQuestion, context: QuestionContext) {
  return describePhrase(readDetail(question, context.clause), question.zones);
}

// 破壊のように行き先を語に含まない移動は、行き先で選択肢を見分けられるよう、行き先を添える。
function addDestination(phrase: string, part: OptionPart) {
  if (!phrase || part.action !== 'move' || !part.destination
    || part.destination === 'material') return phrase;
  const zone = routeScreenMessages.zones[part.destination];
  return phrase.includes(zone) ? phrase : words.toDestination(phrase, zone);
}

/** 選択肢の先の処理を、記された操作・ゾーン・数から説明する。 */
export function describeOptionParts(parts: readonly OptionPart[]) {
  return parts.map(part => {
    if (part.action === 'manual') return part.sourceText ?? words.plainActions.manual;
    const zones = part.choices?.[0]?.selector.zones ?? part.selector?.zones;
    return addDestination(describePhrase(part, zones), part);
  }).filter(Boolean).join('、');
}
