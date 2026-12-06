import { judgeActivationConditions } from '../../src/core/history/activationConditions';
import { expect, it } from 'vitest';
import { applyNode, checkActivationConditions, decodeCatalog, type EffectDefinition } from '../../src/core';
import { commitMoveDraft } from '../../src/moves';
import { advance, catalog, enterRoute, finishChain, passWindow, valueOf } from '../core/helpers/branchRoute';
import { clause as outcome, step } from '../core/helpers/historyNodes';
import { at, clause, definition, drive, select, withEffects } from '../moves/draftScene';
import { scene } from '../moves/scene';
import { activationDraft, directActivation, fieldMonster, prepareCard } from './activationAuditScene';

it('[V83.bindClauses.judgeBinding.return.1] evaluates administrative steps without assigning a player-move judgment', () => {
  const { route } = enterRoute();
  const before = structuredClone(route.state);
  const pass = passWindow(route).path.at(-1)!;
  const passed = applyNode(route.state, pass, catalog);
  expect(passed).toMatchObject({ ok: true, value: { window: null } });
  expect(passed).not.toHaveProperty('judgment');
  const candidates = valueOf(passed).cards.filter(card => card.location.zone === 'deck')
    .map(card => card.instanceId);
  if (route.path[0].lifecycle.kind !== 'activate') throw new Error('Expected an activation');
  const { chainId, id: linkId } = route.path[0].lifecycle.link;
  const ready = advance({ ...route, state: valueOf(passed), path: [...route.path, pass] },
    step(valueOf(passed), 'node:audit-resolution', { kind: 'resolve', chainId, linkId }, { clauses: [
      outcome('draw', 'resolution', { kind: 'draw', player: 'self',
        results: [{ kind: 'unknown', resultId: 'instance:admin-draw', candidates }] }),
    ] }));
  const close = finishChain(ready).path.at(-1)!;
  const readyBefore = structuredClone(ready.state);
  const closed = applyNode(ready.state, close, catalog);
  expect(closed).toMatchObject({ ok: true, value: { chain: null, window: { kind: 'afterChain' } } });
  expect(closed).not.toHaveProperty('judgment');
  expect(ready.state).toEqual(readyBefore);
  expect(route.state).toEqual(before);
});

it('[V83.evaluateConditions.evaluate.object.Sef222d5bdb4acda4] reports a dangling target condition only after a caller bypasses catalog decoding', () => {
  const condition = { kind: 'targetAvailable', clauseKey: 'missing', choiceKey: 'target' } as const;
  const effect = definition([], { conditions: [condition] });
  const route = withEffects(scene(), effect);
  const source = at(route.state.cards[0]);
  const before = structuredClone(route.state);
  expect(decodeCatalog(route.catalog)).toMatchObject({ ok: false, diagnostic: { code: 'missing-entry' } });
  expect(checkActivationConditions(route.state, route.catalog, effect, 'self', source, null))
    .toMatchObject({ kind: 'undecidable', status: '自動判定未対応', finding: {
      code: 'activation-not-evaluated', path: ['lifecycle', 'link', 'effect', 'conditions'],
    } });
  expect(checkActivationConditions(route.state, route.catalog, { ...effect, conditions: [] },
    'self', source, null)).toEqual({ kind: 'satisfied' });
  expect(route.state).toEqual(before);
});

it('[V83.evaluateConditions.evaluate.object.S74abaa880a7a7194] preserves a named unread condition without treating the effect as proved [V83.activationConditions.checkActivationConditions.object.2]', () => {
  const effect = definition([], { conditions: [{
    kind: 'unsupported', sourceText: '発動条件の未確認箇所', evidenceId: 'unread-condition',
  }] });
  const route = withEffects(scene(), effect);
  const source = route.opening.hand[0].card.instanceId;
  const before = structuredClone(route.state);
  const direct = applyNode(route.state, directActivation(route.state, source, effect), route.catalog);
  const diagnostic = { status: '自動判定未対応', finding: { code: 'activation-not-evaluated' } };
  expect(direct).toMatchObject({ ok: true, judgment: diagnostic });
  const composed = commitMoveDraft(route, activationDraft(route, source));
  expect(composed).toMatchObject({ kind: 'complete', session: { nodes: [
    { historical: { judgment: diagnostic } },
  ] } });
  expect(route.state).toEqual(before);
});

it('establishes the face-down control only when the source flip is a required cost', () => {
  const base = scene();
  const source = base.opening.hand[0].card.instanceId;
  const position = { ...fieldMonster(0), face: 'down', position: 'defense' } as const;
  const field = prepareCard(base, source, position);
  const flip = clause('flip', { kind: 'move', reason: 'place', cause: 'cost', to: 'monster',
    destinationFace: 'up', selector: { side: 'actor', zones: ['monster'],
      relation: 'effectSource', face: 'down' } });
  const effect: EffectDefinition = definition([flip]);
  const route = withEffects(field, effect);
  const before = structuredClone(route.state);
  const node = directActivation(route.state, source, effect, 'self', [outcome('flip', 'activation', {
    kind: 'move', card: { instanceId: source, location: position }, cause: 'cost', reason: 'place',
    to: { ...position, face: 'up' },
  })]);
  expect(applyNode(route.state, node, route.catalog)).toMatchObject({ ok: true,
    judgment: { status: '合法' } });
  const { draft } = drive(route, { request: { kind: 'activation', source }, answers: [] }, question => {
    if (question.kind === 'slot') return select('monster/self/0');
    if (question.kind === 'position') return select('defense');
  });
  expect(commitMoveDraft(route, draft)).toMatchObject({ kind: 'complete',
    session: { nodes: [{ historical: { judgment: { status: '合法' } } }] },
  });
  expect(route.state).toEqual(before);
});

function unreadFlipScene() {
  const base = scene();
  const source = base.opening.hand[0].card.instanceId;
  const faceUp = fieldMonster(0);
  const faceDown = { ...faceUp, face: 'down', position: 'defense' } as const;
  const unread: EffectDefinition['clauses'][number] = {
    key: 'unread-cost', phase: 'activation', isMandatory: true, capability: 'unsupported',
    choices: [], evidenceId: 'unread-cost', sourceText: 'このカードを表側表示にして発動できます。',
  };
  const effect = definition([unread]);
  const down = withEffects(prepareCard(base, source, faceDown), effect);
  const up = withEffects(prepareCard(base, source, faceUp), effect);
  return { down, up, source, effect, faceUp, faceDown };
}

it('[V83.evaluateConditions.checkMonsterSourceFace.object.S737f5e3cd5ec58c6] isolates unread activation text as the only possible face-down permission', () => {
  const { down, up, source, effect, faceUp, faceDown } = unreadFlipScene();
  const before = structuredClone(down.state);
  expect(checkActivationConditions(down.state, down.catalog, { ...effect, clauses: [] },
    'self', { instanceId: source, location: faceDown }, null)).toMatchObject({
    kind: 'disproved', status: '条件を満たさない', finding: { code: 'activation-source-face-down' },
  });
  expect(checkActivationConditions(up.state, up.catalog, effect,
    'self', { instanceId: source, location: faceUp }, null)).toEqual({ kind: 'satisfied' });
  expect(checkActivationConditions(down.state, down.catalog, effect,
    'self', { instanceId: source, location: faceDown }, null)).toMatchObject({
    kind: 'undecidable', status: '自動判定未対応', finding: { code: 'activation-not-evaluated',
      reason: expect.stringMatching(/下級.*このカードを表側表示にして発動できます。/u) },
  });
  expect(down.state).toEqual(before);
});

it('[V83.evaluateConditions.checkMonsterSourceFace.object.S737f5e3cd5ec58c6] refuses a skipped flip cost and accepts the same activation with the flip', () => {
  const base = scene();
  const source = base.opening.hand[0].card.instanceId;
  const position = { ...fieldMonster(0), face: 'down', position: 'defense' } as const;
  const flip = clause('flip', { kind: 'move', reason: 'place', cause: 'cost', to: 'monster',
    destinationFace: 'up', selector: { side: 'actor', zones: ['monster'],
      relation: 'effectSource', face: 'down' } }, { isMandatory: false });
  const effect = definition([flip]);
  const route = withEffects(prepareCard(base, source, position), effect);
  const before = structuredClone(route.state);
  const applied = outcome('flip', 'activation', {
    kind: 'move', card: { instanceId: source, location: position }, cause: 'cost', reason: 'place',
    to: { ...position, face: 'up' },
  });
  const skipped = { ...applied, status: 'skipped' as const, operations: [],
    code: 'optional-declined', reason: '使わない。' };
  for (const entry of [applied, skipped]) {
    const use = entry === applied;
    const result = applyNode(route.state, directActivation(route.state, source, effect, 'self',
      [entry]), route.catalog);
    const draft = activationDraft(route, source, 'self', question => {
      if (question.kind === 'clauseStatus') return select(use ? 'apply' : 'skip');
      if (question.kind === 'slot') return select('monster/self/0');
      if (question.kind === 'position') return select('defense');
    });
    const composed = commitMoveDraft(route, draft);
    if (use) {
      expect(result).toMatchObject({ ok: true, judgment: { status: '合法' } });
      expect(composed).toMatchObject({ kind: 'complete' });
    } else {
      const diagnostic = { code: 'activation-source-face-down' };
      expect(result).toMatchObject({ ok: false, status: '条件を満たさない', diagnostic });
      expect(composed).toMatchObject({ kind: 'refusal', diagnostic });
    }
  }
  expect(route.state).toEqual(before);
});

it('[V83.activationConditions.checkActivationConditions.object.2] [V83.activationConditions.judgeActivationConditions.expression.S18fab83eac9ef08d] [V83.evaluateConditions.checkMonsterSourceFace.object.S737f5e3cd5ec58c6] retains the card and unread passage in the node judgment', () => {
  const { down, source, effect } = unreadFlipScene();
  const node = directActivation(down.state, source, effect);
  expect(judgeActivationConditions(down.state, down.catalog, node, effect)).toMatchObject({
    kind: 'undecidable', judgment: { status: '自動判定未対応', finding: { nodeId: node.id,
      reason: expect.stringMatching(/下級.*このカードを表側表示にして発動できます。/u) } },
  });
});
