import { useId, type RefObject } from 'react';
import type { Landing } from '../../core';
import { getLandingProblem, getRouteStatus, type RouteSession } from '../../moves';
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

function TextZone({ heading, lines }: { heading: string; lines: readonly string[] }) {
  return (
    <div className="ZoneList-zone">
      <h4 className="ZoneList-heading">{heading}</h4>
      {lines.length > 0 ? (
        <ul className="ZoneList-rows">
          {lines.map((line, index) => <li className="ZoneList-row" key={index}>{line}</li>)}
        </ul>
      ) : <p className="ZoneList-empty">{messages.empty}</p>}
    </div>
  );
}

function LandingView({ session, landing, headingRef }: {
  session: RouteSession; landing: Landing; headingRef: RefObject<HTMLHeadingElement>;
}) {
  const unresolved = listUnresolved(landing);
  return (
    <div className="RouteLanding-view">
      <h3 className="RouteSection-subheading" ref={headingRef} tabIndex={-1}>
        {messages.landingHeading}
      </h3>
      {landing.manualNodeIds.length > 0 && (
        <p className="MoveNodes-labels">{messages.manualLanding}</p>
      )}
      <ZoneList zones={listLandingZones(session, landing)} />
      <TextZone heading={messages.usagesHeading}
        lines={landing.usages.map(usage => describeUsage(session, usage))} />
      <TextZone heading={messages.restrictionsHeading}
        lines={landing.restrictions.map(entry => describeRestriction(session, entry))} />
      {unresolved.length > 0 && (
        <TextZone heading={messages.unresolvedHeading} lines={unresolved} />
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
