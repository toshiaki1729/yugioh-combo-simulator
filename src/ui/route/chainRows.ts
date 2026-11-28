import type { ChainLink, LocatedCard } from '../../core';
import { getBoardCardName, type RouteSession } from '../../moves';
import { routeScreenMessages as messages } from './routeScreenMessages';

/** チェーンの 1 行。status は解決済みなどの状態で、まだ解決していなければ空。 */
export interface ChainRow {
  id: string;
  text: string;
  status: string;
}

function getSourceName(session: RouteSession, source: LocatedCard) {
  const card = session.state.cards.find(row => row.instanceId === source.instanceId);
  return card ? getBoardCardName(session, card.identity) : '';
}

/** リンクの効果を「〈カード名〉の〈①〉の効果」の形で示す。付与された効果は付与されたことを書く。 */
export function describeLinkEffect(session: RouteSession, link: ChainLink) {
  const name = getSourceName(session, link.source);
  const label = link.effect.printedLabel;
  if (link.grantSource && !label) return messages.grantedEffectOf(name);
  return messages.effectOf(name, label);
}

/** 今のチェーンのリンクを、チェーン 1 から順に並べる。 */
export function listChainRows(session: RouteSession): ChainRow[] {
  return (session.state.chain?.links ?? []).map(({ link, status }) => ({ id: link.id,
    text: messages.chainLink(link.number, describeLinkEffect(session, link)),
    status: messages.linkStatuses[status] ?? '' }));
}

/** 発動順を指定した誘発効果のうち、まだ発動していないものを、その順に並べる。 */
export function listTriggerRows(session: RouteSession) {
  return session.state.pendingTriggers.map(({ source, effect }) => ({
    id: JSON.stringify([source.instanceId, effect]),
    text: messages.effectOf(getSourceName(session, source), effect.printedLabel) }));
}

/** 次に解決するリンク（まだ解決していない中で最も新しいもの）。 */
export function describeResolvingLink(session: RouteSession) {
  const row = session.state.chain?.links.filter(item => item.status !== 'resolved').at(-1);
  if (!row) return '';
  return messages.resolving(messages.chainLink(row.link.number,
    describeLinkEffect(session, row.link)));
}
