import { expect, it } from 'vitest';
import ledger from './ledger.json';
import { loadAuthoredCatalog } from '../../src/catalog/loadAuthoredCatalog';
import { applyNode, decodeExecutableNode, type EffectDefinition, type ExecutableNode,
  type InstanceId, type Location, type Player } from '../../src/core';
import { readMoveDraft, type RouteSession } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { confirm, inspectAction } from '../moves/chainScene';
import { at, clause, definition, reference, select } from '../moves/draftScene';
import { activationDraft, fieldMonster, fieldSpellTrap, prepareCard, prepareTriggerEvent }
  from './activationAuditScene';
import { scene } from './basicAuditScene';

const authored = valueOf(loadAuthoredCatalog());
const replayRows = new Set(ledger.rows.filter(row => /^C87\..+\.Replay$/u.test(row.id)).map(row => row.id));
const oldEffects = authored.cards.flatMap(card => (card.previousEffects ?? []).filter(effect =>
  replayRows.has('C87.' + card.konamiId + '.' + effect.effectKey + '.r' + effect.revision + '.Replay')));

const graveyard = { zone: 'graveyard', player: 'self' } as const;
const extras = { zone: 'extra', player: 'self', face: 'up' } as const;
const fieldZone = { zone: 'fieldSpell', player: 'self', controller: 'self', position: 'spellTrap',
  face: 'up', occurrenceId: 'occurrence:historical-field-spell' } as const;
const sourceZones: Record<number, Location> = {
  21423: fieldMonster(0), 21443: graveyard, 21465: fieldZone, 21486: fieldSpellTrap(0, 'down'),
  22520: extras, 22138: fieldMonster(0),
};

function putCard(route: RouteSession, instanceId: InstanceId, konamiId: number,
  location?: Location): RouteSession {
  const state = location ? prepareCard(route, instanceId, location, 0).state : route.state;
  return { ...route, state: { ...state, cards: state.cards.map(card => {
    if (card.instanceId !== instanceId) return card;
    const { possibleInstances: _, ...prepared } = card;
    return { ...prepared, identity: { kind: 'known' as const, konamiId } };
  }) } };
}

function prepareHistoricalActivation(effect: EffectDefinition) {
  const initial = scene();
  const [source, cost, target, academy, initiator] = initial.opening.hand
    .map(entry => entry.card.instanceId);
  const actor: Player = effect.konamiId === 12950 || effect.konamiId === 11708 ? 'opponent' : 'self';
  const sourceLocation = ['search-spell-trap', 'return-and-destroy'].includes(effect.effectKey)
    ? graveyard
    : effect.konamiId === 13631 ? fieldSpellTrap(0, 'down') : sourceZones[effect.konamiId];
  let route = putCard(initial, source, effect.konamiId, actor === 'opponent'
    ? { zone: 'hand', player: actor } : sourceLocation
      ?? (effect.konamiId === 21419 ? fieldMonster(0) : undefined));
  route = putCard(route, cost, 21469);
  route = putCard(route, target, 21421, fieldMonster(1, effect.effectKey === 'return-and-destroy' ? 'self' : 'opponent'));
  if (effect.konamiId === 21421) route = putCard(route, academy, 21465, fieldZone);
  const needsLink = actor === 'opponent';
  if (effect.effectKey === 'declare-and-search') {
    const remaining = route.state.cards.find(card => card.location.zone === 'deck')!;
    route = putCard(route, remaining.instanceId, 21422);
  }
  const previous = definition([clause('draw', { kind: 'draw', count: 1 },
    { phase: 'resolution' })], { konamiId: 21421 });
  const base = { ...initial.catalog, cards: initial.catalog.cards
    .filter(card => !authored.cards.some(official => official.konamiId === card.konamiId)) };
  const historical = { ...authored, cards: [...base.cards, ...authored.cards.map(card => {
    const effects = card.effects.filter(entry => entry.effectKey !== effect.effectKey);
    if (card.konamiId === effect.konamiId) return { ...card, effects: [effect, ...effects],
      previousEffects: undefined };
    return needsLink && card.konamiId === previous.konamiId ? { ...card, effects: [previous] } : card;
  })] };
  route = { ...route, catalog: historical };
  const opportunity = effect.timing.opportunity;
  if (needsLink) {
    route = putCard(route, initiator, previous.konamiId, fieldMonster(2));
    route = confirm(route, activationDraft(route, initiator));
  } else if (opportunity === 'trigger' || opportunity === 'response') {
    const window = { kind: 'afterProcedure', id: 'window:historical-procedure' } as const;
    const pendingTriggers = opportunity === 'trigger'
      ? [{ source: at(route.state.cards.find(card => card.instanceId === source)!), effect: reference(effect) }]
      : [];
    const windowEvents = effect.conditions.some(condition => condition.kind === 'summoned')
      ? [prepareTriggerEvent(window, pendingTriggers[0].source, effect.konamiId === 21419 ? 'normal' : 'special')]
      : [];
    route = { ...route, state: { ...route.state, window, pendingTriggers, windowEvents } };
  }
  return { route, source, cost, target, actor };
}

function recordHistoricalActivation(effect: EffectDefinition) {
  const { route, source, cost, target, actor } = prepareHistoricalActivation(effect);
  const draft = activationDraft(route, source, actor, question => {
    if (question.kind === 'effect') return select(question.candidates.find(candidate =>
      candidate.effect?.effectKey === effect.effectKey && candidate.effect.revision === effect.revision)!.id);
    if (question.kind === 'declareName') return { kind: 'name', konamiId: 21422 };
    if (question.kind === 'manualClause') return select('finish');
    if (question.kind === 'manualNotes') return { kind: 'notes', notes: {
      playerChoice: 'セットした枠とターンを確認しました。', evidenceNote: '保存した手順です。',
    } };
    if (question.kind === 'cards' || question.kind === 'targets') return select(target);
    if (question.kind === 'option') return select(question.candidates.find(candidate =>
      candidate.id === (effect.konamiId === 13631 ? 'set' : 'hand'))?.id
      ?? question.candidates[0].id);
    if (question.kind === 'face') return select('up');
    if (question.kind === 'operand') {
      return select(question.candidates.find(candidate => candidate.id === cost)?.id
        ?? question.candidates[0].id);
    }
  });
  const preview = readMoveDraft(route, draft);
  expect(preview.kind, preview.kind === 'refusal' ? JSON.stringify(preview.diagnostic) : undefined)
    .toBe('complete');
  return { before: route, after: confirm(route, draft) };
}

function recordHistoricalEntry(effect: EffectDefinition) {
  const initial = scene();
  const source = initial.opening.hand[0].card.instanceId;
  let before = putCard({ ...initial, catalog: { ...authored, cards: authored.cards.map(card =>
    card.konamiId === effect.konamiId ? { ...card,
      effects: [effect, ...card.effects.filter(entry => entry.effectKey !== effect.effectKey)],
      previousEffects: undefined } : card) } }, source, effect.konamiId);
  const tributes = initial.opening.hand.slice(1, 3).map(row => row.card.instanceId);
  for (const [slot, tribute] of tributes.entries()) {
    before = putCard(before, tribute, 12753, fieldMonster(slot));
  }
  if (effect.konamiId === 21465) return { before,
    after: confirm(before, activationDraft(before, source, 'self', question => {
      if (question.kind === 'effect') return select(question.candidates.find(candidate =>
        candidate.effect?.effectKey === 'activate-field-spell')!.id);
      if (question.kind === 'option') return select(question.candidates[0].id);
      if (question.kind === 'operand') return select(source);
    })) };
  const action = inspectAction(before, { kind: 'procedure', procedure: 'normal' }, question => {
    if (question.kind === 'source') return select(source);
    if (question.kind === 'materials') return select(...tributes.slice(0, question.minimum));
    if (question.kind === 'slot') return select(question.candidates[0].id);
    if (question.kind === 'position') return select('attack');
  });
  return { before, after: confirm(before, action.draft) };
}

function withRecordedVersion(node: ExecutableNode, effect: EffectDefinition) {
  const fieldEntryDefinitions = node.fieldEntryDefinitions ?? [];
  // 初期版の未対応節には登場ゾーンがなく、保存時に版の照合だけを行う。
  const pinOnEntry = effect.timing.opportunity === 'continuous'
    && !fieldEntryDefinitions.some(pin => pin.effectKey === effect.effectKey);
  const { fieldEntryOccurrences, ...rest } = node;
  return valueOf(decodeExecutableNode(JSON.parse(JSON.stringify({ ...rest,
    versions: { ...node.versions, evaluator: '6' },
    ...(!pinOnEntry && fieldEntryOccurrences && { fieldEntryOccurrences }),
    fieldEntryDefinitions: pinOnEntry ? [...fieldEntryDefinitions, reference(effect)]
      : fieldEntryDefinitions,
  }))));
}

function replayRevision(effect: EffectDefinition) {
  const { before, after } = effect.timing.opportunity === 'continuous'
    ? recordHistoricalEntry(effect) : recordHistoricalActivation(effect);
  const replayCatalog = { ...before.catalog, cards: before.catalog.cards.map(card =>
    card.konamiId === effect.konamiId
      ? authored.cards.find(entry => entry.konamiId === effect.konamiId)! : card) };
  const removedCatalog = { ...replayCatalog, cards: replayCatalog.cards.map(card =>
    card.konamiId === effect.konamiId ? { ...card, previousEffects: card.previousEffects?.filter(
      entry => entry.effectKey !== effect.effectKey || entry.revision !== effect.revision) } : card) };
  let state = before.state;
  for (const [index, { executable }] of after.nodes.slice(before.nodes.length).entries()) {
    const recorded = index === after.nodes.length - before.nodes.length - 1
      ? withRecordedVersion(executable, effect) : executable;
    const result = applyNode(state, recorded, replayCatalog, 'replay');
    expect(result.ok, JSON.stringify(result.ok ? result.judgment : result.diagnostic)).toBe(true);
    if (recorded !== executable) {
      const withoutPin = applyNode(state, recorded, removedCatalog, 'replay');
      expect(withoutPin).toMatchObject({ judgment: { finding: { code: 'definition-missing' } } });
      expect(result.judgment?.finding.code).not.toBe('definition-missing');
    }
    state = valueOf(result);
  }
  const history = after.state.history?.map((step, index, steps) => {
    if (index !== steps.length - 1) return step;
    const { recordsDeckActions: _, ...legacy } = step;
    return legacy;
  });
  // 判定 6 の手順では判定 7 の移動履歴は増えない。
  const { windowEvents, chainEvents } = before.state;
  expect(state).toEqual({ ...after.state, history, windowEvents, chainEvents });
}

for (const effect of oldEffects) {
  const { konamiId, effectKey, revision } = effect;
  it(`[C87.${konamiId}.${effectKey}.r${revision}.Replay] decodes and replays the pinned revision`,
    () => replayRevision(effect));
}
