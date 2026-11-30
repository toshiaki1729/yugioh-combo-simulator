import type { GoalEvaluation } from '../../moves';
import { listUnmetTiers } from './goalRows';
import { goalScreenMessages as words } from './goalScreenMessages';

/**
 * 着地点が届いた目標の段階（「理想に届きました」など）。届かなかった・確かめられない上の段階が
 * あれば、その足りない条件を「足りない条件」を開くと読めるようにする。
 */
export function GoalResult({ evaluation }: { evaluation: GoalEvaluation }) {
  const unmet = listUnmetTiers(evaluation);
  return (
    <div className="GoalResult">
      <p className="GoalResult-summary">{evaluation.summary}</p>
      {unmet.length > 0 && (
        <details className="GoalResult-unmet">
          <summary>{words.unmetHeading}</summary>
          <ul className="GoalResult-tiers">
            {unmet.map((tier, index) => (
              <li key={index}>
                {words.unmetTier(tier.name)}
                <ul className="GoalResult-conditions">
                  {tier.conditions.map((condition, row) => <li key={row}>{condition}</li>)}
                </ul>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
