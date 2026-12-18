import { getKnownCardName, matchesRecord, type ActiveRestriction, type Catalog, type InstanceId,
  type Landing }
  from '../../core';
import { getBoardCardName, labelLandingUsage, type RouteSession } from '../../moves';
import { comparisonScreenMessages as words } from '../goals/comparisonScreenMessages';
import type { BookOutcome } from '../goals/goalRows';
import { nameRouteCard } from './cardNames';
import { routeScreenMessages as messages, type RestrictedAction } from './routeScreenMessages';

type Usage = Landing['usages'][number];

/** 着地点を記録した版の手順から、比較のモデルで確認できたもの。 */
export type RecordedLabels = Pick<BookOutcome, 'usages' | 'restrictionSources'>;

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
  return formatUsage(label, labelLandingUsage(usage));
}

function formatUsage(label: string, usage: ReturnType<typeof labelLandingUsage>) {
  const { player, playerLabel } = usage;
  if (player === 'opponent') label = messages.usageOwner(label, playerLabel);
  return messages.usage(label, usage.consumed);
}

/** 回数の消費と効果の対応が分からなくても、記録された側と回数は残す。 */
export function describeRecordedUsage(catalog: Catalog,
  usage: NonNullable<RecordedLabels['usages']>[number]) {
  const { effect, subject, effectAvailability } = usage;
  if (effectAvailability === 'absent' && subject.scope === 'cardName') {
    return formatUsage(getKnownCardName(catalog, subject.konamiId) ?? words.unavailable, usage);
  }
  const name = effect && getKnownCardName(catalog, effect.konamiId);
  return formatUsage(name ? messages.effectOf(name, effect?.printedLabel) : words.unknownEffect,
    usage);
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

/** その側の着地点から特定できた発生元だけに名前を付ける。 */
export function describeRecordedRestriction(labels: RecordedLabels, entry: ActiveRestriction) {
  const source = labels.restrictionSources?.find(row => row.id === entry.id);
  const label = source?.name ? messages.effectOf(source.name, undefined) : words.unknownSource;
  return messages.restriction(label, readRestrictedAction(entry), entry.player);
}

/** 着地点で確かめきれなかった事項と、記録を止めた理由。 */
export function listUnresolved(landing: Landing): readonly string[] {
  return landing.stopReason ? [...landing.unresolved, landing.stopReason] : landing.unresolved;
}

