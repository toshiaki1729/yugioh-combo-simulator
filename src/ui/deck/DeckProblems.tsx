import type { DeckProblem } from '../../deck';
import { deckScreenMessages as messages } from './deckScreenMessages';

/** 直す必要のある問題をすべて並べる。無ければ初手を作れることを伝える。 */
export function DeckProblems({ problems }: { problems: readonly DeckProblem[] }) {
  return (
    <div className="DeckProblems" aria-live="polite">
      {problems.length > 0 ? (
        <ul className="DeckProblems-list">
          {problems.map((problem, index) => (
            <li key={index}>{problem.reason}</li>
          ))}
        </ul>
      ) : (
        <p>{messages.ready}</p>
      )}
    </div>
  );
}
