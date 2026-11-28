import type { Diagnostic, GameState, LocatedCard } from '../core';
import { getBoardCardName } from './board';
import { moveMessages } from './moveMessages';
import type { DraftCandidate, DraftDiagnostic, DraftFrame, QuestionKind, Walk } from './draftTypes';

type Problem = keyof typeof moveMessages.draftProblems;

/** 診断が出た位置で回答の消費を止める。再開時は初手側から回答を読み直す。 */
export function* stopDraft(diagnostic: DraftDiagnostic): Walk<never> {
  while (true) yield diagnostic;
}

/** フォームの理由と、定義のどの節に戻るかをまとめる。 */
export function draftProblem(frame: DraftFrame, code: Problem): Diagnostic {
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

/** デッキ外の宣言名も、入力と履歴の表示で同じ出典から引く。 */
export function findDraftCardName(session: DraftFrame['session'], konamiId: number) {
  const name = session.getCard(konamiId)?.name
    ?? session.catalog.cards.find(card => card.konamiId === konamiId)?.name;
  return name === String(konamiId) ? getBoardCardName(session, { kind: 'known', konamiId }) : name;
}

/** 宣言名はデッキ外のカードも検索できる。採用する値は共通のカード ID で照合する。 */
export function* pickCardName(frame: DraftFrame): Walk<number> {
  const named = ({ konamiId, name }: { konamiId: number; name: string }) =>
    ({ id: String(konamiId), konamiId, label: name });
  const search = frame.searchCards;
  const candidates = frame.session.catalog.cards.map(named);
  const answer = yield { ...frame.legend, kind: 'declareName', minimum: 1, maximum: 1, candidates,
    ...(search && { search: (text: string) => search(text).map(named) }) };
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
    if (item.diagnostic) return yield* stopDraft(item.diagnostic);
    selected.push(item);
  }
  return selected;
}

/** 値が一つに決まる操作の引数は、その値をそのまま記録する。 */
export function* pickOperand<T extends DraftCandidate>(frame: DraftFrame, kind: QuestionKind,
  candidates: readonly T[]): Walk<T> {
  if (candidates.length === 1 && !candidates[0].diagnostic) return candidates[0];
  return (yield* pick(frame, kind, candidates))[0];
}
