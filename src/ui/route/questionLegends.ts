import type { DraftQuestion, ProcedureKind } from '../../moves';
import { describeCardQuestion, describeClauseAction, type QuestionContext } from './actionWords';
import { questionMessages, sourceLegends } from './questionMessages';

function readProcedure(action: DraftQuestion['action']): ProcedureKind | undefined {
  return action && Object.hasOwn(sourceLegends, action) ? action as ProcedureKind : undefined;
}

// 下書きが見出しの文を渡す問いは、その文をそのまま使う。
const noticeLegends: Partial<Record<DraftQuestion['kind'], string>> = {
  triggerOrder: questionMessages.triggerOrder, auxiliaryEffect: questionMessages.auxiliaryEffect,
};

/** 下書きの文を見出しにした問いでは、同じ文を注記として重ねて出さない。 */
export function isNoticeLegend(question: DraftQuestion) {
  return Object.hasOwn(noticeLegends, question.kind);
}

function describeRecipient(question: DraftQuestion) {
  const { recipient } = questionMessages;
  if (question.action === 'reveal' || question.action === 'shuffle') {
    return recipient[question.action];
  }
  return recipient.other;
}

function describeDeckTop(question: DraftQuestion, table: { draw: string; banishTop: string }) {
  return question.action === 'banishTop' ? table.banishTop : table.draw;
}

function describeProcedureQuestion(question: DraftQuestion, context: QuestionContext) {
  const { kind, minimum, maximum } = question;
  const procedure = readProcedure(question.action);
  if (kind === 'source') {
    if (procedure) return questionMessages.source[procedure];
    return context.phase === 'manualProcedure' ? questionMessages.manualSource
      : questionMessages.activationSource;
  }
  if (kind === 'materials') {
    const isTribute = procedure === 'normal' || procedure === 'monsterSet'
      || (question.byHand && question.method === 'normal');
    return isTribute ? questionMessages.tributes(minimum, maximum)
      : questionMessages.materials(minimum, maximum);
  }
  const name = context.getName((question.operand ?? question.source)?.instanceId);
  if (kind === 'slot') return name ? questionMessages.slotFor(name) : questionMessages.slot;
  if (kind === 'host') return name ? questionMessages.hostFor(name) : questionMessages.host;
  if (kind === 'destination') {
    const moved = question.operand && context.getName(question.operand.instanceId);
    return moved ? questionMessages.destinationFor(moved) : questionMessages.destination;
  }
}

/** 問いの見出しを返す。カードの名前は context から、処理の語は下書きの語彙と定義の節から得る。 */
export function describeQuestion(question: DraftQuestion, context: QuestionContext): string {
  // 下書きが名前入りの見出し（置く場所など）を渡したときは、その文を使う。
  if (question.legendText) return question.legendText;
  const { kind, minimum, maximum } = question;
  const procedure = describeProcedureQuestion(question, context);
  if (procedure) return procedure;
  switch (kind) {
    case 'cards': case 'operand': case 'searchName': case 'targets':
      return describeCardQuestion(question, context);
    case 'drawMode': return describeDeckTop(question, questionMessages.drawMode);
    case 'drawCard': return describeDeckTop(question, questionMessages.drawCard);
    case 'partialCards': return questionMessages.partialCards(minimum, maximum);
    case 'recipient': return describeRecipient(question);
    case 'triggerOrder': case 'auxiliaryEffect': return question.notice ?? noticeLegends[kind]!;
    case 'amount': return question.action === 'payLifePoints'
      ? questionMessages.amount.payLifePoints : questionMessages.amount.other;
    case 'position': case 'face': case 'effect': case 'option': case 'declareName':
    case 'clauseStatus': case 'observedCard': case 'link': case 'windowTiming':
    case 'manualClause': case 'moveReason': case 'moveCause': case 'summonMethod':
    case 'manualNotes':
      return questionMessages[kind];
  }
  return questionMessages.any(minimum, maximum);
}

/** 節の結果を選ぶ問いで、どの処理かを示す 1 行。定義の本文があればそれを使う。 */
export function describeClauseLine(question: DraftQuestion, context: QuestionContext) {
  return question.sourceText ?? describeClauseAction(question, context);
}
