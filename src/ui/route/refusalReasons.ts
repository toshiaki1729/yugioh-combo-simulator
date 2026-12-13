import type { Diagnostic, JudgmentStatus } from '../../core';
import type { RouteSession } from '../../moves';
import { describeDraftReason } from './candidateRows';
import { describeRestriction } from './landingLabels';
import { routeScreenMessages as messages } from './routeScreenMessages';

// 発動に必要な処理を行えないと断った理由は、どの制約によるかを含まないことがある。その時点で
// かかっている制約を添えて、利用者が理由をたどれるようにする（原因と断定はしない）。
const restrictionHintCodes: readonly string[] = ['activation-applicability-unmet'];

/** 下書きと記録を断った理由。発動に必要な処理を行えないときは、かかっている制約を添える。 */
export function describeRefusal(diagnostic: Pick<Diagnostic, 'code' | 'reason'>
  & { status?: JudgmentStatus }, session: RouteSession) {
  const reason = describeDraftReason(diagnostic);
  if (!restrictionHintCodes.includes(diagnostic.code)) return reason;
  const lines = [...new Set(session.state.restrictions.map(entry =>
    describeRestriction(session, entry)))];
  return lines.length ? `${reason}${messages.activeRestrictions(lines)}` : reason;
}
