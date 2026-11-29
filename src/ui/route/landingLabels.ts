import type { ActiveRestriction, InstanceId, Landing } from '../../core';
import { getBoardCardName, type RouteSession } from '../../moves';
import { nameRouteCard } from './cardNames';
import { routeScreenMessages as messages } from './routeScreenMessages';

type Usage = Landing['usages'][number];

function nameInstance(session: RouteSession, instanceId: InstanceId) {
  const card = session.state.cards.find(entry => entry.instanceId === instanceId);
  return card ? nameRouteCard(session, card) : undefined;
}

function nameSubject(session: RouteSession, subject: Usage['subject']) {
  if (subject.scope === 'cardName') {
    return getBoardCardName(session, { kind: 'known', konamiId: subject.konamiId });
  }
  if (subject.scope === 'instance') return nameInstance(session, subject.instanceId);
  if (subject.scope === 'occurrence') return nameInstance(session, subject.occurrence.instanceId);
}

/** 回数を使った効果を、その回数を変えた記録の効果から名前付きで示す。 */
export function describeUsage(session: RouteSession, usage: Usage) {
  const key = JSON.stringify(usage.subject);
  const transition = session.nodes.flatMap(node => node.executable.usageTransitions)
    .find(entry => JSON.stringify(entry.subject) === key);
  let label: string;
  if (transition) {
    const { konamiId, printedLabel } = transition.effect;
    label = messages.effectOf(getBoardCardName(session, { kind: 'known', konamiId }), printedLabel);
  } else {
    label = messages.effectOf(nameSubject(session, usage.subject) ?? '', undefined);
  }
  return messages.usage(label, usage.consumed);
}

/** 制約を、発生元のカードと、制限する操作の種類で示す。 */
export function describeRestriction(session: RouteSession, restriction: ActiveRestriction) {
  const name = nameInstance(session, restriction.source.instanceId) ?? '';
  return messages.restriction(messages.effectOf(name, undefined), restriction.definition.action);
}

/** 着地点で確かめきれなかった事項と、記録を止めた理由。 */
export function listUnresolved(landing: Landing): readonly string[] {
  return landing.stopReason ? [...landing.unresolved, landing.stopReason] : landing.unresolved;
}

