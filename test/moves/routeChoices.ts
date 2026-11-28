import type { Catalog, InstanceId, RouteArchive } from '../../src/core';
import { answerMoveDraft, startRouteSession, type DraftRequest, type RouteSession } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { confirm, inspectAction } from './chainScene';
import { select } from './draftScene';

export function openFixture(archive: RouteArchive, catalog: Catalog) {
  return valueOf(startRouteSession(archive.decks[0], archive.openings[0], catalog, () => undefined));
}

export function instance(route: RouteSession, cid: number, copy = 1) {
  const cards = [...route.opening.hand.map(row => row.card), ...route.opening.remaining.main,
    ...route.opening.remaining.extra];
  const card = cards.find(row => row.identity.kind === 'known' && row.identity.konamiId === cid
    && row.instanceId.endsWith('-' + copy));
  if (!card) throw Error('Missing opening copy ' + cid + '/' + copy);
  return card.instanceId;
}

export interface Answers {
  source?: InstanceId;
  effect?: string;
  slot?: number;
  slots?: Record<string, number>;
  cards?: Record<string, InstanceId | InstanceId[]>;
  options?: Record<string, string>;
  name?: number;
  trigger?: { source: InstanceId; effect: string };
  auxiliary?: string;
  timing?: 'respond' | 'pass';
}

export function play(route: RouteSession, request: DraftRequest, answers: Answers = {}) {
  const action = inspectAction(route, request, q => {
    switch (q.kind) {
      case 'source': return select(answers.source!);
      case 'effect': case 'auxiliaryEffect': {
        const key = q.kind === 'effect' ? answers.effect : answers.auxiliary;
        const row = q.candidates.find(candidate => candidate.effect?.effectKey === key);
        if (!row) throw Error('Missing effect choice ' + key);
        return select(row.id);
      }
      case 'slot': return select(q.candidates.find(c => c.slot && 'slot' in c.slot
        && c.slot.slot === (answers.slots?.[q.clauseKey!] ?? answers.slot)
        && c.slot.zone !== 'extraMonster')!.id);
      case 'position': return select('attack');
      case 'face': return select(q.clauseKey === 'set-spell-trap' ? 'down' : 'up');
      case 'windowTiming': return select(answers.timing ?? 'pass');
      case 'option': return select(answers.options![q.choiceKey!]);
      case 'declareName': return { kind: 'name', konamiId: answers.name! };
      case 'drawMode': return select('unknown');
      case 'manualClause': return select('finish');
      case 'manualNotes': return { kind: 'notes', notes: {
        playerChoice: '確認しました。', evidenceNote: 'カードの本文を確認しました。' } };
      case 'recipient': return select('opponent');
      case 'cards': case 'operand': case 'observedCard': case 'searchName': {
        const ids = answers.cards?.[q.kind + '/' + q.clauseKey] ?? answers.cards?.[q.clauseKey!];
        if (!ids) throw Error('Missing card choice for ' + q.kind + '/' + q.clauseKey);
        const selected = Array.isArray(ids) ? ids : [ids];
        if (selected.length === 1 && !q.candidates.some(row => row.id === selected[0])) {
          const identity = route.state.cards.find(row => row.instanceId === selected[0])?.identity;
          if (identity?.kind === 'known' && q.names?.some(row => row.konamiId === identity.konamiId)) {
            return { kind: 'name', konamiId: identity.konamiId };
          }
        }
        return select(...selected);
      }
    }
  });
  let draft = action.draft;
  if (answers.trigger && action.read.kind === 'complete') {
    const { source, effect } = answers.trigger;
    const row = action.read.optionalQuestion?.candidates.find(candidate =>
      candidate.card?.instanceId === source && candidate.effect?.effectKey === effect);
    if (!row) throw Error('Missing requested trigger');
    draft = answerMoveDraft(draft, select(row.id));
  }
  return confirm(route, draft);
}
