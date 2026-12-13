import { matchesRecord, type ActiveRestriction, type InstanceId, type Landing }
  from '../../core';
import { getBoardCardName, labelLandingUsage, type RouteSession } from '../../moves';
import { nameRouteCard } from './cardNames';
import { routeScreenMessages as messages, type RestrictedAction } from './routeScreenMessages';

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

/**
 * 回数を使った効果を、その回数を変えた記録の効果から名前付きで示す。相手が使った回数（枝で相手が
 * 発動した誘発など）には、着地点の記録が持つ使った側（labelLandingUsage）を添える。
 */
export function describeUsage(session: RouteSession, usage: Usage) {
  // 記録した手順と着地点とで、主体のキーの並び順が違うことがあるため、値で照合する。
  const transition = session.nodes.flatMap(node => node.executable.usageTransitions)
    .find(entry => matchesRecord(entry.subject, usage.subject));
  let label: string;
  if (transition) {
    const { konamiId, printedLabel } = transition.effect;
    label = messages.effectOf(getBoardCardName(session, { kind: 'known', konamiId }), printedLabel);
  } else {
    label = messages.effectOf(nameSubject(session, usage.subject) ?? '', undefined);
  }
  const { player, playerLabel } = labelLandingUsage(usage);
  if (player === 'opponent') label = messages.usageOwner(label, playerLabel);
  return messages.usage(label, usage.consumed);
}

function readRestrictedAction({ definition }: ActiveRestriction): RestrictedAction {
  if (definition.action === 'activate' && definition.appliesTo === 'target') return 'target';
  if (definition.action === 'move' && definition.to === 'hand') return 'addToHand';
  return definition.action;
}

/** 制約を、発生元のカード、制限する操作の種類、制限を受ける側で示す。 */
export function describeRestriction(session: RouteSession, restriction: ActiveRestriction) {
  const name = nameInstance(session, restriction.source.instanceId) ?? '';
  return messages.restriction(messages.effectOf(name, undefined),
    readRestrictedAction(restriction), restriction.player);
}

/** 着地点で確かめきれなかった事項と、記録を止めた理由。 */
export function listUnresolved(landing: Landing): readonly string[] {
  return landing.stopReason ? [...landing.unresolved, landing.stopReason] : landing.unresolved;
}

