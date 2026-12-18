import type { BranchId } from '../../core';
import {
  listLibraryDecks, listLibraryRoutes, type LibraryRoute, type ReadLibrary,
} from '../../library';
import { readGoalRevision, refuseDamagedRoute } from '../../moves';
import type { CardDb } from '../cards/useCardDb';
import { describeCondition } from '../goals/goalRows';
import { goalScreenMessages as goalWords } from '../goals/goalScreenMessages';
import { distinguishNames, libraryScreenMessages as labels }
  from '../library/libraryScreenMessages';
import { BranchTreeView } from '../route/BranchTree';
import { branchScreenMessages as branchWords } from '../route/branchScreenMessages';
import { viewerMessages as words } from './viewerMessages';

/** デッキの一覧。デッキごとに「開く」を置く。 */
export function DeckList({ library, onOpen }: {
  library: ReadLibrary; onOpen: (deckId: string) => void;
}) {
  const decks = listLibraryDecks(library);
  const names = distinguishNames(decks.map(row => row.name));
  if (decks.length === 0) return <p className="MoveList-empty">{words.noDecks}</p>;
  return (
    <ul className="Viewer-list">
      {decks.map(({ id }, index) => (
        <li className="Viewer-item" key={id}>
          <div className="Viewer-line">
            <strong className="Viewer-name">{names[index]}</strong>
            <button type="button" aria-label={words.openDeckLabel(names[index])}
              onClick={() => onOpen(id)}>{branchWords.open}</button>
          </div>
        </li>
      ))}
    </ul>
  );
}

/** デッキのルートの一覧。ルートごとに初手と無誘発ルートの目標の結果を添える。 */
export function RouteList({ library, deckId, cardDb, onOpen }: {
  library: ReadLibrary; deckId: string; cardDb: CardDb; onOpen: (routeId: string) => void;
}) {
  const routes = listLibraryRoutes(library, deckId, cardDb.getCard);
  const names = distinguishNames(routes.map(route => route.title));
  return (
    <>
      <h3 className="RouteSection-subheading">{words.routesHeading}</h3>
      {routes.length === 0 ? <p className="MoveList-empty">{words.noRoutes}</p> : (
        <ul className="Viewer-list">
          {routes.map(({ id, opening, baseline, isLocked }, index) => (
            <li className="Viewer-item" key={id}>
              <div className="Viewer-line">
                <strong className="Viewer-name">{names[index]}</strong>
                <button type="button" aria-label={labels.openRoute(names[index])}
                  onClick={() => onOpen(id)}>{branchWords.open}</button>
              </div>
              <p>{labels.hand(opening.hand.map(({ label, use }) =>
                use === 'reserved' ? labels.reserved(label) : label))}</p>
              {baseline && <p>{labels.baseline(baseline.summary)}</p>}
              {isLocked && <p className="Viewer-note">{labels.locked}</p>}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function GoalList({ route }: { route: LibraryRoute }) {
  const tiers = readGoalRevision(route.book.goals)?.tiers ?? [];
  return (
    <div className="Viewer-block">
      <h3 className="RouteSection-subheading">{goalWords.goalsHeading}</h3>
      {tiers.length === 0 ? <p className="MoveList-empty">{goalWords.noGoals}</p> : (
        <ul className="Viewer-list">
          {tiers.map((tier, index) => (
            <li className="Viewer-item" key={index}>
              <p className="ZoneList-heading">{tier.name}</p>
              {tier.conditions.map((condition, number) =>
                <p key={number}>{describeCondition(condition.alternatives)}</p>)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** ルートの段。読み取り専用の理由、目標、枝の一覧（状態・目標の段階・マスカン候補）。 */
export function RouteOverview({ route, onOpen }: {
  route: LibraryRoute; onOpen: (branchId: BranchId) => void;
}) {
  const lockReason = refuseDamagedRoute(route.book)?.diagnostic.reason;
  return (
    <>
      {lockReason && <p className="MoveForm-problem">{lockReason}</p>}
      <GoalList route={route} />
      <BranchTreeView book={route.book} onSelectBranch={onOpen} />
    </>
  );
}
