import { bindChoiceInstances, checkReservedInstance, confirmHandSource } from '../core';
import type { ChoiceDeckOrigin, Diagnostic, GameState, InstanceId, LocatedCard, Player,
  RecordedChoice, Selector } from '../core';
import { describeRouteDiagnostic, getBoardCardName } from './board';
import { groupDeckCandidates } from './groupDeckCandidates';
import { moveMessages } from './moveMessages';
import type { RouteSession } from './routeSession';
import type { DraftCandidate, DraftDiagnostic, DraftFrame, DraftQuestion, PendingDraftQuestion,
  QuestionKind, Walk } from './draftTypes';

type Problem = keyof typeof moveMessages.draftProblems;

/** 名前から補った定義は、この入力が確定した経路にだけ引き継ぐ。 */
export function createDraftFrame(session: RouteSession): DraftFrame {
  return { session: { ...session, catalog: { ...session.catalog } }, state: session.state,
    identityPremises: [], operations: [], legend: {}, selectedInstances: new Set(), manual: {} };
}

/** 表示する質問だけ、候補のグループと盤面に対応する診断を組み立てる。 */
export function describeQuestion(frame: DraftFrame, pending: PendingDraftQuestion): DraftQuestion {
  const { listCardGroups, continuationFor, ...question } = pending;
  if (listCardGroups) {
    const cardGroups = listCardGroups();
    return { ...question, cardGroups, candidates: cardGroups.flatMap(group => group.candidates) };
  }
  const { session, state } = frame;
  const diagnostic = question.diagnostic && describeRouteDiagnostic(session, state,
    question.diagnostic);
  const candidates = question.candidates.map(row => row.diagnostic
    ? { ...row, diagnostic: describeRouteDiagnostic(session, state, row.diagnostic) } : row);
  const groupedCandidates = groupDeckCandidates(frame, candidates);
  return { ...question, ...(diagnostic && { diagnostic, notice: diagnostic.reason }), candidates,
    ...(groupedCandidates && { groupedCandidates }) };
}

/** 診断が出た位置で回答の消費を止める。再開時は初手側から回答を読み直す。 */
export function* stopDraft(diagnostic: DraftDiagnostic): Walk<never> {
  while (true) yield diagnostic;
}

/** フォームの理由と、定義のどの節に戻るかをまとめる。 */
export function draftProblem(frame: Pick<DraftFrame, 'session' | 'state' | 'legend'>,
  code: Problem): Diagnostic {
  const { clauseKey, operand, source } = frame.legend;
  const card = frame.state.cards.find(row => row.instanceId === (operand ?? source)?.instanceId);
  const detail = card && getBoardCardName(frame.session, card.identity);
  return { code, reason: moveMessages.draftProblems[code](detail ?? ''),
    path: clauseKey ? ['clauses', clauseKey] : [], clauseKey, detail };
}

/** この時点の表示と操作に必要な個体と所在だけを残す。 */
export function locate({ instanceId, location }: LocatedCard): LocatedCard {
  return { instanceId, location };
}

/** 同名でも別の個体の選択は別の答えとして扱う。 */
export function cardCandidate(frame: DraftFrame, card: GameState['cards'][number]) {
  return { id: card.instanceId, card: locate(card), label: getBoardCardName(frame.session,
    card.identity) };
}

/** 手札からの発動でまだ分からない事実を、発動元を選ぶ時点で示す。 */
export function activationSourceCandidate(frame: DraftFrame, card: GameState['cards'][number],
  actor: Player, requiresName: boolean) {
  const row = cardCandidate(frame, card);
  const reserved = card.location.zone === 'hand'
    ? checkReservedInstance(frame.state, card.instanceId, [], 'reserved-hand-choice') : undefined;
  const checked = reserved ?? confirmHandSource(frame.state, card, frame.session.catalog, actor,
    requiresName);
  return { ...row, diagnostic: checked.ok ? undefined
    : { ...checked.diagnostic, status: checked.status } };
}

/** デッキ外の宣言名も、入力と履歴の表示で同じ出典から引く。 */
export function findDraftCardName(session: DraftFrame['session'], konamiId: number) {
  const name = session.getCard(konamiId)?.name
    ?? session.catalog.cards.find(card => card.konamiId === konamiId)?.name;
  return name === String(konamiId) ? getBoardCardName(session, { kind: 'known', konamiId }) : name;
}

/** 元の個体をまとめて表示し、公開や抽選の記録には選ばれた個体を使う。 */
export function* pickOriginalCard(frame: DraftFrame, kind: 'observedCard' | 'drawCard',
  ids: readonly InstanceId[]): Walk<InstanceId> {
  const originals = frame.state.identitySources ?? frame.state.cards;
  const candidates = ids.map(id => ({ id, label: getBoardCardName(frame.session,
    originals.find(row => row.instanceId === id)!.identity) }));
  const groupedCandidates = groupDeckCandidates(frame, candidates, true);
  const answer = yield { ...frame.legend, kind, minimum: 1, maximum: 1, candidates,
    ...(groupedCandidates && { groupedCandidates }) };
  const [selected] = yield* readSelection(frame, answer, candidates, 1, 1);
  frame.selectedInstances.add(selected.id);
  return selected.id;
}

/** 宣言名はデッキ外のカードも検索できる。採用する値は共通のカード ID で照合する。 */
export function* pickCardName(frame: DraftFrame, acceptsName?: (konamiId: number) => boolean):
  Walk<number> {
  const named = ({ konamiId, name }: { konamiId: number; name: string }) =>
    ({ id: String(konamiId), konamiId, label: name });
  const search = frame.searchCards;
  const list = (cards: readonly { konamiId: number; name: string }[]) =>
    cards.filter(card => !acceptsName || acceptsName(card.konamiId)).map(named);
  const candidates = list(frame.session.catalog.cards);
  const answer = yield { ...frame.legend, kind: 'declareName', minimum: 1, maximum: 1, candidates,
    ...(search && { search: (text: string) => list(search(text)) }) };
  if (answer.kind !== 'name' || findDraftCardName(frame.session, answer.konamiId) === undefined) {
    return yield* stopDraft(draftProblem(frame, 'draft-answer-invalid'));
  }
  return answer.konamiId;
}

/** 選択数と候補を一か所で照合し、回答の順序を維持する。 */
export function* pick<T extends DraftCandidate>(frame: DraftFrame, kind: QuestionKind,
  candidates: readonly T[], minimum = 1, maximum = 1, notice?: string): Walk<T[]> {
  if (candidates.length < minimum || maximum < minimum) {
    return yield* stopDraft(draftProblem(frame, 'draft-no-candidate'));
  }
  const answer = yield { ...frame.legend, kind, minimum, maximum, candidates,
    ...(notice && { notice }) };
  return yield* readSelection(frame, answer, candidates, minimum, maximum);
}

/** 自動で一意に決まった個体も、後の質問で別の枠とまとめないように記録する。 */
export function recordCardChoice(frame: DraftFrame,
  choice: { kind: 'cards' | 'targets'; key: string; selector: Selector },
  cards: readonly InstanceId[], fromDeck?: ChoiceDeckOrigin,
  selected?: readonly LocatedCard[]): RecordedChoice {
  cards.forEach(id => frame.selectedInstances.add(id));
  frame.state = bindChoiceInstances(frame.state, cards);
  const { side, zones } = choice.selector;
  const mixed = zones.includes('hand') && (side === 'either'
    || zones.some(zone => zone !== 'hand' && zone !== 'deck'));
  const fromHand = mixed && typeof fromDeck !== 'string' && cards.map((id, i) => {
    if (fromDeck?.[i]) return null;
    const location = selected?.[i].location
      ?? frame.state.cards.find(card => card.instanceId === id)?.location;
    return location?.zone === 'hand' ? location.player : null;
  });
  return { kind: choice.kind, choiceKey: choice.key, cards, ...(fromDeck && { fromDeck }),
    ...(fromHand && { fromHand }) };
}

function rememberCandidate<T extends DraftCandidate>(frame: DraftFrame, item: T) {
  if (item.card) frame.selectedInstances.add(item.card.instanceId);
  if (item.grantSource) frame.selectedInstances.add(item.grantSource.instanceId);
  return item;
}

/** 名前と個体のどちらから選んでも、同じ条件で回答を照合する。 */
export function* readSelection<T extends DraftCandidate>(frame: DraftFrame,
  answer: import('./draftTypes').DraftAnswer, candidates: readonly T[],
  minimum: number, maximum: number): Walk<T[]> {
  if (answer.kind !== 'select' || answer.ids.length < minimum || answer.ids.length > maximum
    || new Set(answer.ids).size !== answer.ids.length) {
    return yield* stopDraft(draftProblem(frame, 'draft-answer-invalid'));
  }
  const selected: T[] = [];
  for (const id of answer.ids) {
    const item = candidates.find(candidate => candidate.id === id);
    if (!item) return yield* stopDraft(draftProblem(frame, 'draft-answer-invalid'));
    const fork = frame.choiceFork;
    const recheck = item.diagnostic?.status === '情報不足' && fork
      && frame.legend.clauseKey === fork.clause.clauseKey
      && frame.legend.choiceKey === fork.choice.choiceKey;
    if (item.diagnostic && !recheck) return yield* stopDraft(item.diagnostic);
    selected.push(rememberCandidate(frame, item));
  }
  return selected;
}

/** 値が一つに決まる操作の引数は、その値をそのまま記録する。 */
export function* pickOperand<T extends DraftCandidate>(frame: DraftFrame, kind: QuestionKind,
  candidates: readonly T[]): Walk<T> {
  if (candidates.length === 1 && !candidates[0].diagnostic) {
    return rememberCandidate(frame, candidates[0]);
  }
  return (yield* pick(frame, kind, candidates))[0];
}
