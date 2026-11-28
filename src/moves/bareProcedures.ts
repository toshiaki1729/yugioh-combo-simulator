import {
  readCardProperties, type ClauseOutcome, type FieldPlacement, type FieldSlot, type GameState,
  type InstanceId, type LocatedCard, type Location,
} from '../core';
import { getBoardCardName } from './board';
import { moveMessages, refuseMove } from './moveMessages';
import {
  getSetZone, getTributeCount, isProcedureMaterial, listProcedurePositions, matchesProcedureSource,
} from './procedureChoices';
import {
  commitPlayerAction, getRouteStatus, type ActionStep, type RouteSession,
} from './routeSession';

type MonsterSlot = Extract<FieldSlot, { zone: 'monster' | 'extraMonster' }>;
type SetSlot = Extract<FieldSlot, { zone: 'spellTrap' | 'fieldSpell' }>;
type Card = GameState['cards'][number];
type Operations = ClauseOutcome['operations'];

/** 一意に決まる表示形式は手順の種類で指定し、選択できる値はすべて記録する。 */
export type BareProcedure = { card: InstanceId } & (
  | { kind: 'normal' | 'monsterSet'; materials: readonly InstanceId[];
      destination: Extract<MonsterSlot, { zone: 'monster' }> }
  | { kind: 'spellTrapSet'; destination: SetSlot }
  | { kind: 'synchro' | 'xyz' | 'link'; materials: readonly InstanceId[];
      destination: MonsterSlot; position: 'attack' | 'defense' }
);

function locateCard({ instanceId, location }: Card): LocatedCard {
  return { instanceId, location };
}

function summonOperations(session: RouteSession, answer: Exclude<BareProcedure,
  { kind: 'spellTrapSet' }>, card: Card, materials: readonly Card[], to: FieldPlacement):
  Operations {
  const method = answer.kind === 'monsterSet' ? 'normal' : answer.kind;
  const attached = session.state.cards.filter(({ location }) => location.zone === 'material'
    && materials.some(entry => entry.instanceId === location.host.instanceId
      && 'occurrenceId' in entry.location
      && entry.location.occurrenceId === location.host.occurrenceId));
  const host = { instanceId: card.instanceId, occurrenceId: to.occurrenceId };
  const selected = method === 'xyz' ? [...materials, ...attached] : materials;
  const destinations = selected.map(material => {
    const source = locateCard(material);
    const player = material.owner!;
    let destination: Location = { zone: 'graveyard', player };
    if (method === 'xyz') destination = { zone: 'material', host };
    else if (readCardProperties(material.identity, session.catalog).hasType('pendulum')) {
      destination = { zone: 'extra', player, face: 'up' };
    }
    return { card: source, to: destination };
  });
  const cleanup: Operations = method === 'xyz' ? [] : attached.map(material => ({
    kind: 'move', card: locateCard(material), cause: 'rule', reason: 'send',
    to: { zone: 'graveyard', player: material.owner! },
  }));
  return [...cleanup, { kind: 'summon', card: locateCard(card), method, to,
    materials: destinations }];
}

function buildProcedure(session: RouteSession, answer: BareProcedure, card: Card,
  materials: readonly Card[], name: string): ActionStep {
  return ({ enterField, nextId }) => {
    const field = { controller: 'self', occurrenceId: enterField(card.instanceId) } as const;
    const lifecycle = { kind: 'procedure',
      opens: { kind: 'afterProcedure', id: nextId('window') } } as const;
    let operations: Operations;
    let checked: string;
    let clauseKey: string;
    if (answer.kind === 'spellTrapSet') {
      const { zone, player } = answer.destination;
      const slot = zone === 'fieldSpell' ? { zone, player }
        : { zone, player, slot: answer.destination.slot };
      const to = { ...slot, ...field, face: 'down', position: 'spellTrap' } as const;
      operations = [{ kind: 'move', cause: 'rule', reason: 'place', card: locateCard(card), to }];
      checked = moveMessages.checked.spellTrapSet;
      clauseKey = 'spell-trap-set';
    } else {
      const isNormal = answer.kind === 'normal' || answer.kind === 'monsterSet';
      const position = 'position' in answer ? answer.position
        : listProcedurePositions(answer.kind)[0].position;
      const { zone, slot } = answer.destination;
      const coordinates = zone === 'extraMonster' ? { zone, slot }
        : { zone, slot, player: answer.destination.player };
      const to: FieldPlacement = { ...coordinates, ...field, position,
        face: answer.kind === 'monsterSet' ? 'down' : 'up' };
      operations = summonOperations(session, answer, card, materials, to);
      checked = isNormal ? moveMessages.checked.normal : moveMessages.checked.extra;
      clauseKey = isNormal ? 'normal-summon' : `${answer.kind}-summon`;
    }
    return { lifecycle, summary: moveMessages[answer.kind](name), checked, clauses: [
      { clauseKey, phase: 'procedure', status: 'applied', choices: [], operations },
    ] };
  };
}

/** 現在の応答機会を閉じる最後のパスを、そのリンクの発動者か非ターンプレイヤーに割り当てる。 */
export function buildWindowPass(state: GameState, window: NonNullable<GameState['window']>) {
  const actor = state.chain?.links.at(-1)?.link.actor
    ?? (state.turnPlayer === 'self' ? 'opponent' : 'self');
  return { actor, lifecycle: { kind: 'pass', window }, summary: moveMessages.pass,
    checked: moveMessages.checked.pass } as const;
}

/** 直前の応答機会を閉じるパスは次の操作に含めて取り消せるようにする。 */
export function commitOpenAction(session: RouteSession, step: ActionStep) {
  const { window, hasPendingTrigger } = getRouteStatus(session);
  if (hasPendingTrigger) {
    return refuseMove('trigger-pending', ['pendingTriggers']);
  }
  if (!window || window.kind === 'link') return commitPlayerAction(session, [step]);
  return commitPlayerAction(session, [() => buildWindowPass(session.state, window), step]);
}

/** 入力済みの個体・素材・枠を照合し、召喚・セットの操作を組み立てる。 */
export function prepareBareProcedure(session: RouteSession, answer: BareProcedure) {
  const card = session.state.cards.find(entry => entry.instanceId === answer.card);
  const name = card ? getBoardCardName(session, card.identity) : answer.card;
  if (!card || !matchesProcedureSource(session, answer.kind, card)) {
    return refuseMove('procedure-source', ['card'], name);
  }
  const materials: Card[] = [];
  if (answer.kind === 'spellTrapSet') {
    if (readCardProperties(card.identity, session.catalog).isMonster !== false) {
      return refuseMove('set-kind-unknown', ['card'], name);
    }
    if (answer.destination.zone !== getSetZone(session, card)) {
      return refuseMove('set-zone', ['destination'], name);
    }
  } else {
    for (const id of answer.materials) {
      const material = session.state.cards.find(entry => entry.instanceId === id);
      if (!material || !isProcedureMaterial(material)) {
        return refuseMove('material-source', ['materials']);
      }
      materials.push(material);
    }
    if (answer.kind === 'normal' || answer.kind === 'monsterSet') {
      const count = getTributeCount(session, card);
      if (count !== undefined && count !== materials.length) {
        return refuseMove('tribute-count', ['materials'], name);
      }
    }
    if (answer.kind === 'link' && answer.position !== 'attack') {
      return refuseMove('link-position', ['position']);
    }
  }
  return { ok: true, value: buildProcedure(session, answer, card, materials, name) } as const;
}

/** 選択した個体・素材・枠のまま、定義のない召喚・セットを一操作として確定する。 */
export function commitBareProcedure(session: RouteSession, answer: BareProcedure) {
  const step = prepareBareProcedure(session, answer);
  return step.ok ? commitOpenAction(session, step.value) : step;
}
