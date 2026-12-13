import type { GameState, ClauseOutcome, InstanceId } from '../core';
import { getBoardCardName } from './board';
import { moveMessages } from './moveMessages';
import { findDraftCardName } from './draftQuestions';
import type { DraftFrame } from './draftTypes';
import { manualMessages as messages } from './manualMessages';

/** 操作・発動・解決の記録では、不明な相手のカードと自分の無名枠を区別する。 */
export function getManualCardName(frame: DraftFrame,
  card: Pick<GameState['cards'][number], 'identity' | 'owner'>) {
  if (card.owner === 'opponent' && card.identity.kind !== 'known') {
    return messages.unknownOpponentCard;
  }
  return getBoardCardName(frame.session, card.identity);
}

/** 実際の個体・処理順で履歴を作り、プレイヤーの説明は記録の別項目に保つ。 */
export function summarizeManual(frame: DraftFrame, clauses: ClauseOutcome[], fallback: string) {
  const cards = [...frame.state.cards, ...frame.session.state.cards,
    ...(frame.state.identitySources ?? [])];
  const name = (id: InstanceId) => {
    const card = cards.find(row => row.instanceId === id);
    return card ? getManualCardName(frame, card) : moveMessages.unknown;
  };
  const summaries = clauses.flatMap(row => row.operations).map(op => {
    switch (op.kind) {
      case 'move': {
        const subject = name(op.card.instanceId);
        const zone = messages.zones[op.to.zone];
        if (op.to.zone === 'banished' && 'occurrenceId' in op.card.location
          && op.reason !== 'destroy' && op.reason !== 'release') {
          return subject + messages.moved.banish;
        }
        if (op.reason in messages.moved) {
          return subject + messages.moved[op.reason as keyof typeof messages.moved];
        }
        if (op.reason === 'place') return messages.place(subject, zone);
        if (op.reason === 'return') return messages.return(subject, zone);
        return messages.send(subject, zone);
      }
      case 'summon': {
        const card = name(op.card.instanceId);
        if (op.method === 'normal' && op.to.face === 'down') return moveMessages.monsterSet(card);
        return messages.summon(card, messages.methods[op.method]);
      }
      case 'attach': return messages.attach(name(op.card.instanceId), name(op.host.instanceId));
      case 'detach': return messages.detach(name(op.host.instanceId), name(op.material));
      case 'draw': return op.player === 'opponent' ? messages.opponentDraw(op.results.length)
        : messages.draw(op.results.length);
      case 'banishTop': return messages.banishTop(op.results.length);
      case 'reveal': return messages.reveal(name(op.card.instanceId));
      case 'shuffle': return messages.shuffle;
      case 'payLifePoints': return messages.payLifePoints(op.amount);
      case 'negateActivation': case 'negateEffect':
      case 'applyRestriction': case 'expireRestriction':
        return messages[op.kind];
      case 'negateInstance': return messages.negateInstance(name(op.occurrence.instanceId));
      case 'declareName': {
        const card = findDraftCardName(frame.session, op.konamiId);
        return messages.declareName(card ?? moveMessages.unknown);
      }
    }
  });
  return summaries.join('') || fallback;
}
