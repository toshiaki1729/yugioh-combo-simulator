import { useId, type RefObject } from 'react';
import type { Catalog, Landing } from '../../core';
import { getLandingProblem, getRouteStatus, type GoalEvaluation, type RouteSession }
  from '../../moves';
import { GoalResult } from '../goals/GoalResult';
import { goalScreenMessages as goalWords } from '../goals/goalScreenMessages';
import { editScreenMessages as editWords } from './editScreenMessages';
import { describeRecordedRestriction, describeRecordedUsage, describeRestriction, describeUsage,
  listUnresolved, type RecordedLabels } from './landingLabels';
import { routeScreenMessages as messages } from './routeScreenMessages';
import type { RouteAction } from './routeWorkspace';
import { ZoneList } from './ZoneList';
import { listLandingZones } from './zoneRows';

/** 着地点の欄が受け取るもの。problem は記録できなかった理由、evaluation は目標の結果。 */
export interface RouteLandingProps {
  session: RouteSession;
  problem: string;
  evaluation?: GoalEvaluation;
  dispatch: (action: RouteAction) => void;
  headingRef: RefObject<HTMLHeadingElement>;
}

function TextZone({ heading, lines, level }: {
  heading: string; lines: readonly string[]; level: 4 | 5;
}) {
  const Heading = level === 5 ? 'h5' : 'h4';
  return (
    <div className="ZoneList-zone">
      <Heading className="ZoneList-heading">{heading}</Heading>
      {lines.length > 0 ? (
        <ul className="ZoneList-rows">
          {lines.map((line, index) => <li className="ZoneList-row" key={index}>{line}</li>)}
        </ul>
      ) : <p className="ZoneList-empty">{messages.empty}</p>}
    </div>
  );
}

// 妨害の内訳は、改行と前後の空白を含めて書いたとおりに出す。
function BreakdownText({ text, level }: { text: string; level: 4 | 5 }) {
  const Heading = level === 5 ? 'h5' : 'h4';
  return (
    <div className="ZoneList-zone">
      <Heading className="ZoneList-heading">{goalWords.breakdown}</Heading>
      <p className="GoalNotes-text">{text}</p>
    </div>
  );
}

/**
 * 記録した着地点の表示が受け取るもの。level は見出しの段（前の版の表示の中では 1 段下げる）。
 * evaluation は目標の結果、breakdown は書いたとおりに出す妨害の内訳（入力欄で書く枝では渡さない）。
 */
export type LandingViewProps = {
  landing: Landing;
  headingRef?: RefObject<HTMLHeadingElement>;
  level?: 3 | 4;
  evaluation?: GoalEvaluation;
  breakdown?: string;
} & ({ session: RouteSession } | { recorded: RecordedLabels; catalog: Catalog });

/** 着地点の盤面・使用回数・制約・相手に与えたドロー・未解決の事項。 */
export function LandingView(props: LandingViewProps) {
  const { landing, headingRef, level = 3, evaluation, breakdown } = props;
  const names = 'session' in props ? props.session : { catalog: props.catalog,
    getCard: () => undefined };
  const usages = 'session' in props
    ? landing.usages.map(usage => describeUsage(props.session, usage))
    : props.recorded.usages?.map(usage => describeRecordedUsage(props.catalog, usage));
  const restrictions = landing.restrictions.map(entry => 'session' in props
    ? describeRestriction(props.session, entry)
    : describeRecordedRestriction(props.recorded, entry));
  const unresolved = listUnresolved(landing);
  const Heading = level === 4 ? 'h4' : 'h3';
  const zoneLevel = level === 4 ? 5 : 4;
  const draws = landing.opponentDrawCount ?? 0;
  return (
    <div className="RouteLanding-view">
      <Heading className="RouteSection-subheading" ref={headingRef} tabIndex={-1}>
        {messages.landingHeading}
      </Heading>
      {landing.manualNodeIds.length > 0 && (
        <p className="MoveNodes-labels">{messages.manualLanding}</p>
      )}
      {evaluation && <GoalResult evaluation={evaluation} />}
      <ZoneList zones={listLandingZones(names, landing)} level={zoneLevel} />
      {usages && <TextZone heading={messages.usagesHeading} level={zoneLevel} lines={usages} />}
      <TextZone heading={messages.restrictionsHeading} level={zoneLevel} lines={restrictions} />
      {draws > 0 && (
        <TextZone heading={editWords.opponentDrawHeading} level={zoneLevel}
          lines={[editWords.opponentDrawCount(draws)]} />
      )}
      {unresolved.length > 0 && (
        <TextZone heading={messages.unresolvedHeading} level={zoneLevel} lines={unresolved} />
      )}
      {breakdown && <BreakdownText text={breakdown} level={zoneLevel} />}
    </div>
  );
}

/** 「着地点を記録する」と、記録した着地点。記録できないときは短い理由を添える。 */
export function RouteLanding({ session, problem, evaluation, dispatch, headingRef }:
  RouteLandingProps) {
  const reasonId = useId();
  const unavailable = getLandingProblem(session);
  const { landing } = getRouteStatus(session);
  return (
    <div className="RouteLanding">
      <div className="RouteLanding-record">
        <button type="button" disabled={unavailable !== undefined}
          aria-describedby={unavailable ? reasonId : undefined}
          onClick={() => dispatch({ type: 'recordLanding' })}>
          {messages.recordLanding}
        </button>
        {unavailable && <p className="RouteLanding-reason" id={reasonId}>{unavailable.reason}</p>}
      </div>
      <p className="MoveForm-problem" aria-live="polite">{problem}</p>
      {landing && <LandingView session={session} landing={landing} headingRef={headingRef}
        evaluation={evaluation} />}
    </div>
  );
}
