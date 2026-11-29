import { useId, type RefObject } from 'react';
import type { Landing } from '../../core';
import { getLandingProblem, getRouteStatus, type RouteSession } from '../../moves';
import { editScreenMessages as editWords } from './editScreenMessages';
import { describeRestriction, describeUsage, listUnresolved } from './landingLabels';
import { routeScreenMessages as messages } from './routeScreenMessages';
import type { RouteAction } from './routeWorkspace';
import { ZoneList } from './ZoneList';
import { listLandingZones } from './zoneRows';

/** 着地点の欄が受け取るもの。problem は記録できなかった理由。 */
export interface RouteLandingProps {
  session: RouteSession;
  problem: string;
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

/** 記録した着地点の表示が受け取るもの。level は見出しの段（前の版の表示の中では 1 段下げる）。 */
export interface LandingViewProps {
  session: RouteSession;
  landing: Landing;
  headingRef?: RefObject<HTMLHeadingElement>;
  level?: 3 | 4;
}

/** 着地点の盤面・使用回数・制約・相手に与えたドロー・未解決の事項。 */
export function LandingView({ session, landing, headingRef, level = 3 }: LandingViewProps) {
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
      <ZoneList zones={listLandingZones(session, landing)} level={zoneLevel} />
      <TextZone heading={messages.usagesHeading} level={zoneLevel}
        lines={landing.usages.map(usage => describeUsage(session, usage))} />
      <TextZone heading={messages.restrictionsHeading} level={zoneLevel}
        lines={landing.restrictions.map(entry => describeRestriction(session, entry))} />
      {draws > 0 && (
        <TextZone heading={editWords.opponentDrawHeading} level={zoneLevel}
          lines={[editWords.opponentDrawCount(draws)]} />
      )}
      {unresolved.length > 0 && (
        <TextZone heading={messages.unresolvedHeading} level={zoneLevel} lines={unresolved} />
      )}
    </div>
  );
}

/** 「着地点を記録する」と、記録した着地点。記録できないときは短い理由を添える。 */
export function RouteLanding({ session, problem, dispatch, headingRef }: RouteLandingProps) {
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
      {landing && <LandingView session={session} landing={landing} headingRef={headingRef} />}
    </div>
  );
}
