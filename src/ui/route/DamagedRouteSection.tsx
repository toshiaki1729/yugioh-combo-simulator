import { useId, useLayoutEffect, useRef } from 'react';
import { branchKey, type BranchId, type NodeId } from '../../core';
import {
  libraryMessages, openSavedBranch, viewSavedRevision, type LibraryRoute,
} from '../../library';
import {
  BASELINE_BRANCH_ID, getBookReply, listWarnedResponsePoints, refuseDamagedRoute,
  type BookRevision,
} from '../../moves';
import type { CardDb } from '../cards/useCardDb';
import { ReadOnlyGoalSection } from '../goals/GoalSection';
import { listMarkedPoints, readHeadOutcome } from '../goals/goalRows';
import { goalScreenMessages as goalWords } from '../goals/goalScreenMessages';
import { getPointKey } from './bookWorkspace';
import { getBranchName, listBranchNames } from './branchRows';
import { branchScreenMessages as words } from './branchScreenMessages';
import { BranchTreeView } from './BranchTree';
import { ChainView } from './ChainView';
import { editScreenMessages as editWords } from './editScreenMessages';
import { HistoricalMoves } from './MoveNodes';
import { ResponsePointRow } from './ResponsePointRow';
import { RouteBoard } from './RouteBoard';
import { LandingView } from './RouteLanding';
import { routeScreenMessages as messages } from './routeScreenMessages';
import './RouteSection.css';

interface DamagedRouteProps {
  route: LibraryRoute;
  branchId: string | null;
  onSelectBranch: (id: BranchId) => void;
  cardDb: CardDb;
  warned: readonly number[];
}

type BranchProps = Pick<DamagedRouteProps, 'route' | 'cardDb' | 'warned'> & { id: BranchId };

// 手順を再生できなければ、応答可能とは言わず、記録された印だけを残す。
function readResponses({ route, warned, cardDb }: BranchProps, revision: BookRevision) {
  const { book, catalog } = route;
  const points = listWarnedResponsePoints(book, revision.branch, warned, catalog, cardDb.getCard);
  const names = listBranchNames(book);
  if (points.ok) {
    const marks = listMarkedPoints(book, names);
    const session = { catalog, getCard: cardDb.getCard };
    const rows = new Map(points.value.map(point => [point.nodeId, (
      <ResponsePointRow key={getPointKey(point)} point={point} session={session} problem=""
        marks={marks.get(`${point.nodeId}:${point.windowId}`)} canFork={false} />
    )]));
    return { rows };
  }
  const recorded = new Map<NodeId, string[]>();
  for (const [id, name] of names) {
    const row = book.revisions[branchKey({ id, revision: book.heads[id] })];
    const reply = row && getBookReply(book, row);
    if (!reply?.marked) continue;
    recorded.set(reply.nodeId, [...recorded.get(reply.nodeId) ?? [], name]);
  }
  const rows = new Map([...recorded].map(([id, labels]) => [id, (
    <p className="ResponsePoint-mark">{goalWords.markedPoint(labels)}</p>
  )]));
  return { rows, problem: points.diagnostic.reason };
}

/**
 * 記録した手順を、応答できる時点と一緒に読むだけで並べる。firstReview を渡すと、その操作から後に
 * 「確かめ直しが必要」を付ける（省くと、保留した手から後）。
 */
export function SavedMoves(props: BranchProps & { revision: BookRevision; replayProblem?: string;
  firstReview?: number }) {
  const { route, id, revision } = props;
  const history = viewSavedRevision(route, id);
  if (!history.ok) return <p className="MoveForm-problem">{history.diagnostic.reason}</p>;
  const { actions } = history.value;
  const { rows, problem } = readResponses(props, revision);
  const held = route.book.damage?.held;
  const first = props.firstReview
    ?? revision.actions.findIndex(group => group.some(nodeId => held?.has(nodeId)));
  return (
    <div className="MoveList">
      <h3 className="RouteSection-subheading">{messages.movesHeading}</h3>
      {problem && problem !== props.replayProblem && (
        <p className="MoveForm-problem">{words.pointsProblem(problem)}</p>
      )}
      {actions.length === 0 ? <p className="MoveList-empty">{messages.noMoves}</p> : (
        <ol className="MoveList-actions">
          {actions.map((group, index) => (
            <li className="MoveList-action" key={index}>
              {first >= 0 && index >= first && (
                <p className="MoveList-review">{editWords.review}</p>
              )}
              {group.map((part, offset) => {
                const nodeId = revision.actions[index][offset];
                return (
                  <div key={nodeId}>
                    {part.ok ? <HistoricalMoves views={[part.value]} />
                      : <p className="MoveForm-problem">{part.diagnostic.reason}</p>}
                    {rows.get(nodeId)}
                  </div>
                );
              })}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function SavedBranch(props: BranchProps) {
  const { route, id, cardDb } = props;
  const opened = openSavedBranch(route, id, cardDb.getCard);
  const outcome = readHeadOutcome(route.book, id);
  if (!outcome) return <p className="MoveForm-problem">{libraryMessages['branch-unavailable']}</p>;
  const revision = route.book.revisions[branchKey(outcome.ref)];
  const repair = opened.ok && opened.value.repair;
  return (
    <>
      {repair && <p className="MoveList-review">{editWords.repair(repair.firstActionIndex + 1)}</p>}
      {repair && repair.diagnostic && <p>{repair.diagnostic.reason}</p>}
      {opened.ok ? (
        <>
          <RouteBoard session={opened.value.session} />
          <ChainView session={opened.value.session} />
        </>
      ) : <p className="MoveForm-problem">{opened.diagnostic.reason}</p>}
      <SavedMoves {...props} revision={revision}
        replayProblem={opened.ok ? undefined : opened.diagnostic.reason} />
      {outcome.landing && <LandingView recorded={outcome} catalog={route.catalog}
        landing={outcome.landing} breakdown={outcome.breakdown} evaluation={outcome.evaluation} />}
      {outcome.stop && <p>{outcome.stop.label}</p>}
      {outcome.stop?.reason && <p>{outcome.stop.reason}</p>}
    </>
  );
}

/** 枝の表示や比較に編集用の盤面を要求しない。読めた記録だけを独立に表示する。 */
export function DamagedRouteSection({ route, branchId, onSelectBranch, cardDb, warned }:
  DamagedRouteProps) {
  const heading = useId();
  const branch = useRef<HTMLHeadingElement>(null);
  const { book, catalog } = route;
  const id = (Object.keys(book.heads) as BranchId[]).find(key =>
    key === (branchId ?? BASELINE_BRANCH_ID));
  const previous = useRef(id);
  useLayoutEffect(() => {
    if (previous.current !== id) branch.current?.focus();
    previous.current = id;
  }, [id]);
  return (
    <>
      <section className="RouteSection" aria-labelledby={heading}>
        <h2 id={heading}>{messages.heading}</h2>
        <p className="MoveForm-problem">{refuseDamagedRoute(book)?.diagnostic.reason}</p>
        <BranchTreeView book={book} openId={id} onSelectBranch={onSelectBranch} />
        {id ? (
          <h3 className="RouteSection-subheading RouteSection-branch" ref={branch} tabIndex={-1}>
            {getBranchName(book, id)}
          </h3>
        ) : <p className="MoveForm-problem">{libraryMessages['branch-unavailable']}</p>}
        {id && <SavedBranch route={route} id={id} cardDb={cardDb} warned={warned} />}
      </section>
      <ReadOnlyGoalSection book={book} catalog={catalog} />
    </>
  );
}
