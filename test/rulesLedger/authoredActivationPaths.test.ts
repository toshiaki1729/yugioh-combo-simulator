import { expect, it } from 'vitest';
import { applyNode, getExpectedUsageTransitions, type ClauseOutcome, type EffectDefinition,
  type InstanceId, type Location } from '../../src/core';
import { commitMoveDraft, type RouteSession } from '../../src/moves';
import { getEffect, reference, activateSpellTrap, catalog }
  from '../core/helpers/artmageScene';
import { inspectAction } from '../moves/chainScene';
import { select } from '../moves/draftScene';
import { directActivation, fieldMonster, fieldSpellTrap, prepareCard, prepareTriggerEvent } from './activationAuditScene';
import { scene } from './basicAuditScene';

it('[C86.21465.activate-field-spell.r1] [C86.21465.activate-field-spell.r1.clause:activate-card] [C86.21465.activate-field-spell.r1.clause:check-face-up-activation] [C86.21465.activate-field-spell.r1.activation] activates Academy with no search candidate and refuses the field effect from hand', () => {
  const academy = 21465;
  const ready = { ...scene([academy, 21469, 12749, 12753, 9807], [12753]), catalog };
  const [source, payment] = ready.state.cards;
  const before = structuredClone(ready.state);
  const to = { zone: 'fieldSpell', player: 'self', controller: 'self', face: 'up',
    position: 'spellTrap', occurrenceId: 'occurrence:academy-card-activation' } as const;
  const read = (effectKey: string) => inspectAction(ready, {
    kind: 'activation', source: source.instanceId,
  }, question => {
    if (question.kind === 'effect') {
      return select(question.candidates.find(candidate => candidate.effect?.effectKey === effectKey)!.id);
    }
    if (question.kind === 'slot') return select(question.candidates[0].id);
    if (question.clauseKey === 'check-face-up-activation') return select(source.instanceId);
  });

  const cardActivation = applyNode(ready.state, activateSpellTrap(ready.state, source,
    reference(academy, 'activate-field-spell'), 'academy-card-activation', to), catalog);
  const composed = commitMoveDraft(ready, read('activate-field-spell').draft);
  expect(cardActivation).toMatchObject({ ok: true, value: {
    cards: expect.arrayContaining([expect.objectContaining({ instanceId: source.instanceId,
      location: expect.objectContaining({ zone: 'fieldSpell', face: 'up' }) })]),
    chain: { links: [expect.objectContaining({
      link: expect.objectContaining({ effect: reference(academy, 'activate-field-spell') }),
    })] },
  } });
  const clauses = composed.kind === 'complete' ? composed.session.nodes.at(-1)?.executable.clauses : undefined;
  expect(clauses).toMatchObject([
    { clauseKey: 'activate-card', operations: [{ kind: 'move', card: { instanceId: source.instanceId },
      to: { zone: 'fieldSpell', face: 'up' } }] },
    { clauseKey: 'check-face-up-activation', choices: [
      { kind: 'cards', cards: [source.instanceId] },
    ] },
  ]);
  if (!cardActivation.ok) throw Error('Expected a committed Field Spell');
  const missingCheck = { ...cardActivation.executable,
    clauses: cardActivation.executable.clauses.filter(clause => clause.clauseKey !== 'check-face-up-activation') };
  expect(applyNode(ready.state, missingCheck, catalog)).toMatchObject({
    ok: false, diagnostic: { code: 'clause-missing', clauseKey: 'check-face-up-activation' },
  });
  expect(composed).toMatchObject({ kind: 'complete', session: {
    state: {
      chain: { links: [expect.objectContaining({
        link: expect.objectContaining({ effect: reference(academy, 'activate-field-spell') }),
      })] },
      cards: expect.arrayContaining([expect.objectContaining({
        instanceId: source.instanceId, location: expect.objectContaining({ zone: 'fieldSpell', face: 'up' }),
      })]),
    },
  } });
  const set = { ...to, face: 'down' as const, occurrenceId: 'occurrence:academy-set' as const };
  const afterSet = prepareCard(ready, source.instanceId, set, 1);
  const readSet = inspectAction(afterSet, { kind: 'activation', source: source.instanceId }, question => {
    if (question.kind === 'effect') return select(question.candidates.find(candidate =>
      candidate.effect?.effectKey === 'activate-field-spell')!.id);
    if (question.clauseKey === 'check-face-up-activation') return select(source.instanceId);
  });
  const setCard = afterSet.state.cards.find(card => card.instanceId === source.instanceId)!;
  const result = commitMoveDraft(afterSet, readSet.draft);
  const checked = applyNode(afterSet.state, activateSpellTrap(afterSet.state, setCard,
    reference(academy, 'activate-field-spell'), 'academy-from-set', { ...set, face: 'up' }), catalog);
  const fromSet = { chain: { links: [{ link: { source: { instanceId: source.instanceId, location: set } },
    activationPlacement: { ...set, face: 'up' } }] } };
  expect(result).toMatchObject({ kind: 'complete', session: { state: fromSet } });
  expect(checked).toMatchObject({ ok: true, value: fromSet });

  const denied = directActivation(ready.state, source.instanceId,
    getEffect(academy, 'declare-and-search'), 'self', [
      { clauseKey: 'discard', phase: 'activation', status: 'applied', choices: [],
        operations: [{ kind: 'move', card: { instanceId: payment.instanceId, location: payment.location },
          to: { zone: 'graveyard', player: 'self' }, cause: 'cost', reason: 'discard' }] },
      { clauseKey: 'declare', phase: 'activation', status: 'applied',
        choices: [{ kind: 'declareName', choiceKey: 'name', konamiId: 21421 }],
        operations: [{ kind: 'declareName', konamiId: 21421, player: 'self',
          historyKey: 'artmage-academy-declarations' }] },
    ]);
  const diagnostic = { code: 'activation-condition-unmet' };
  expect(applyNode(ready.state, denied, catalog)).toMatchObject({
    ok: false, status: '条件を満たさない', diagnostic,
  });
  expect(commitMoveDraft(ready, read('declare-and-search').draft)).toMatchObject({
    kind: 'refusal', diagnostic: { ...diagnostic, status: '条件を満たさない' },
  });
  expect(ready.state).toEqual(before);
});

it('[C86.21419.return-and-revive.r1.condition:1] limits Medius to activating from its graveyard', () => {
  const medius = 21419;
  const opening = { ...scene([medius, 12753, 21465, 9807, 12749], [12753]), catalog };
  const id = opening.state.cards[0].instanceId;
  const ability = getEffect(medius, 'return-and-revive');
  const graveyard = prepareCard(opening, id, { zone: 'graveyard', player: 'self' });
  const field = prepareCard(opening, id, fieldMonster(0));
  for (const route of [graveyard, field]) {
    const before = structuredClone(route.state);
    const direct = directActivation(route.state, id, ability);
    if (direct.lifecycle.kind !== 'activate') throw Error('Expected an activation');
    const { link } = direct.lifecycle;
    direct.usageTransitions = (['reserve', 'consume'] as const).map(transition => ({
      kind: 'usage', transition, effect: reference(medius, 'return-and-revive'),
      commitment: { linkId: link.id },
      subject: { scope: 'cardName', konamiId: medius, player: 'self', policyKey: 'return-and-revive' },
    }));
    const { draft } = inspectAction(route, { kind: 'activation', source: id }, question => {
      if (question.kind !== 'effect') return;
      return select(question.candidates.find(candidate =>
        candidate.effect?.effectKey === 'return-and-revive')!.id);
    });
    const committed = applyNode(route.state, direct, catalog);
    const composed = commitMoveDraft(route, draft);
    if (route === graveyard) {
      expect(committed).toMatchObject({ ok: true, value: { chain: { links: [{ link: {
        source: { instanceId: id, location: { zone: 'graveyard' } },
      } }] } } });
      expect(composed).toMatchObject({ kind: 'complete', session: { state: { chain: { links: [{ link: {
        source: { instanceId: id, location: { zone: 'graveyard' } },
      } }] } } } });
    } else {
      const diagnostic = { code: 'activation-condition-unmet' };
      expect(committed).toMatchObject({ ok: false, status: '条件を満たさない', diagnostic });
      expect(composed).toMatchObject({ kind: 'refusal', diagnostic });
    }
    expect(route.state).toEqual(before);
  }
});

function attemptOpen(route: RouteSession, id: InstanceId, ability: EffectDefinition,
  clauses: readonly ClauseOutcome[] = [],
  respond?: Parameters<typeof inspectAction>[2]) {
  const source = route.state.cards.find(card => card.instanceId === id)!;
  const node = directActivation(route.state, id, ability, 'self', clauses);
  if (node.lifecycle.kind !== 'activate') throw Error('Expected an activation');
  const { link } = node.lifecycle;
  node.usageTransitions = ability.usage.flatMap(policy =>
    getExpectedUsageTransitions(route.state, node, ability, policy, true, source, link) ?? []);
  const { draft } = inspectAction(route, { kind: 'activation', source: id }, prompt => {
    if (prompt.kind !== 'effect') return respond?.(prompt);
    return select(prompt.candidates.find(row => row.effect?.effectKey === ability.effectKey)!.id);
  });
  return { draft: commitMoveDraft(route, draft), direct: applyNode(route.state, node, route.catalog) };
}

function expectSourceRefusal(route: RouteSession, id: InstanceId, ability: EffectDefinition) {
  const before = structuredClone(route.state);
  const diagnostic = { code: 'activation-condition-unmet' };
  const { draft, direct } = attemptOpen(route, id, ability);
  expect(draft).toMatchObject({ kind: 'refusal', diagnostic });
  expect(direct).toMatchObject({ ok: false, status: '条件を満たさない', diagnostic });
  expect(route.state).toEqual(before);
}

const academyField: Location = { zone: 'fieldSpell', player: 'self', controller: 'self',
  face: 'up', position: 'spellTrap', occurrenceId: 'occurrence:T86-Academy' };
const ownGraveyard: Location = { zone: 'graveyard', player: 'self' };

it('[C86.22520.destroy-and-summon-nerva.r1.condition:1] requires Nerved as a face-up monster to announce its monster effect', () => {
  const nerved = 22520;
  const nerva = 21444;
  const start = { ...scene([nerved, 21422, 21465, 12749, 12753], [21419, 21421, 21423]), catalog };
  const [source] = start.state.cards;
  const extra = start.state.cards.find(row => row.location.zone === 'extra')!;
  const prepared = { ...start, state: { ...start.state, cards: start.state.cards.map(row =>
    row.instanceId === extra.instanceId ? { ...row, identity: { kind: 'known' as const, konamiId: nerva } }
      : row) } };
  const draft = (route: RouteSession) => inspectAction(route, {
    kind: 'activation', source: source.instanceId,
  }, question => {
    if (question.kind === 'effect') return select(question.candidates.find(candidate =>
      candidate.effect?.effectKey === 'destroy-and-summon-nerva')!.id);
    if (question.kind === 'face') return select('down');
    if (question.kind === 'drawMode') return select('unknown');
    if (question.kind === 'manualClause') return select('finish');
    if (question.kind === 'manualNotes') return { kind: 'notes', notes: {
      playerChoice: 'デッキの上から３枚を裏側で除外します。', evidenceNote: 'カードの本文を確認しました。',
    } };
  }).draft;
  const ready = prepareCard(prepared, source.instanceId, fieldMonster(0));
  const activated = commitMoveDraft(ready, draft(ready));
  if (activated.kind !== 'complete') throw Error(JSON.stringify(activated));
  const node = activated.session.nodes.at(-1)!.executable;
  const { lifecycle } = node;
  if (lifecycle.kind !== 'activate') throw Error('Expected monster effect');
  expect(applyNode(ready.state, node, catalog)).toMatchObject({ ok: true,
    value: { chain: { links: [{ link: { source: { instanceId: source.instanceId } } }] } },
  });
  for (const location of [ownGraveyard, fieldSpellTrap(0, 'up')]) {
    const wrong = prepareCard(prepared, source.instanceId, location);
    const direct = { ...node, lifecycle: { ...lifecycle,
      link: { ...lifecycle.link, source: { instanceId: source.instanceId, location } } } };
    const diagnostic = { code: 'activation-condition-unmet' };
    expect(commitMoveDraft(wrong, draft(wrong))).toMatchObject({ kind: 'refusal', diagnostic });
    expect(applyNode(wrong.state, direct, catalog)).toMatchObject({ ok: false, diagnostic });
  }
});

for (const [cid, key, revision, name] of [
  [21421, 'summon-and-set', 4, 'Graflare'],
  [21422, 'summon-and-recover', 1, 'Litera'],
  [21420, 'summon-and-draw', 1, 'Finemelt'],
] as const) {
  const row = `C86.${cid}.${key}.r${revision}`;
  it(`[${row}.condition:1] [${row}.condition:2] requires ${name} in hand and a face-up Artmage card on the actor's field`, () => {
    const route = { ...scene([cid, 21465, 12753, 21419, 12749], [12753]), catalog };
    const [source, academy] = route.state.cards;
    const ready = prepareCard(route, academy.instanceId, academyField);
    const ability = getEffect(cid, key);
    expect(attemptOpen(ready, source.instanceId, ability)).toMatchObject({
      draft: { kind: 'complete', session: { state: { chain: { links: [
        { link: { source: { instanceId: source.instanceId, location: { zone: 'hand' } } } },
      ] } } } },
      direct: { ok: true, judgment: { status: '合法' } },
    });
    expectSourceRefusal(prepareCard(ready, source.instanceId, ownGraveyard), source.instanceId, ability);
    expectSourceRefusal(prepareCard(ready, academy.instanceId, { ...academyField, face: 'down' }),
      source.instanceId, ability);
  });
}

it('[C86.21423.fusion-summon.r2.condition:1] requires the Beast itself in a face-up Monster Zone', () => {
  const beast = 21423;
  const diactorus = 21443;
  const opening = scene([beast, 21419, 12753, 21421, 12749], [12753]);
  const extra = opening.state.cards.find(card => card.location.zone === 'extra')!;
  const start = { ...opening, catalog, state: { ...opening.state,
    cards: opening.state.cards.map(card => card === extra
      ? { ...card, identity: { kind: 'known' as const, konamiId: diactorus } }
      : card),
  } };
  const source = start.state.cards[0].instanceId;
  const ability = getEffect(beast, 'fusion-summon');
  const ready = prepareCard(start, source, fieldMonster(0));
  expect(attemptOpen(ready, source, ability)).toMatchObject({
    draft: { kind: 'complete', session: { state: { chain: { links: [{ link: {
      source: { instanceId: source, location: { zone: 'monster', face: 'up' } },
    } }] } } } },
    direct: { ok: true },
  });
  expectSourceRefusal(prepareCard(ready, source, ownGraveyard), source, ability);
});

it('[C86.21465.declare-and-search.r3.condition:1] [C86.21465.declare-and-search.r3.condition:2] checks Academy at announcement and refuses a name already face-up on the actor’s field', () => {
  const academy = 21465, graflare = 21421, varnish = 21469;
  const start = { ...scene([academy, graflare, varnish, 12753, 12749], [graflare]), catalog };
  const [source, fieldCopy, cost] = start.state.cards;
  const ready = prepareCard(start, source.instanceId, academyField);
  const ability = getEffect(academy, 'declare-and-search');
  for (const [route, legal] of [
    [ready, true], [prepareCard(ready, fieldCopy.instanceId, fieldMonster(0)), false],
    [start, false],
  ] as const) {
    const clauses: ClauseOutcome[] = [
      { clauseKey: 'discard', phase: 'activation', status: 'applied', choices: [],
        operations: [{ kind: 'move', card: { instanceId: cost.instanceId, location: cost.location },
          to: ownGraveyard, reason: 'discard', cause: 'cost' }] },
      { clauseKey: 'declare', phase: 'activation', status: 'applied',
        choices: [{ kind: 'declareName', choiceKey: 'name', konamiId: graflare }],
        operations: [{ kind: 'declareName', player: 'self', konamiId: graflare,
          historyKey: 'artmage-academy-declarations' }] },
    ];
    const prior = structuredClone(route.state);
    const outcome = attemptOpen(route, source.instanceId, ability, clauses, prompt => {
      if (prompt.kind === 'operand') return select(cost.instanceId);
      if (prompt.kind === 'declareName') return { kind: 'name', konamiId: graflare };
    });
    if (legal) expect(outcome).toMatchObject({ direct: { ok: true }, draft: { kind: 'complete' } });
    else {
      const diagnostic = { code: 'activation-condition-unmet' };
      expect(outcome).toMatchObject({ direct: { ok: false, diagnostic },
        draft: { kind: 'refusal', diagnostic } });
    }
    expect(route.state).toEqual(prior);
  }
});

it('[C86.21443.change-position.r1.condition:1] refuses the ignition effect from the graveyard even with a valid target', () => {
  const diactorus = 21443;
  const start = { ...scene([diactorus, 21419, 21421, 9807, 12749], [12753]), catalog };
  const [source, target] = start.state.cards;
  const opponent = prepareCard(start, target.instanceId, fieldMonster(0, 'opponent'));
  for (const location of [fieldMonster(0), ownGraveyard]) {
    const route = prepareCard(opponent, source.instanceId, location);
    const outcome = attemptOpen(route, source.instanceId, getEffect(diactorus, 'change-position'), [{
      clauseKey: 'target', phase: 'activation', status: 'applied', operations: [],
      choices: [{ kind: 'targets', choiceKey: 'monster', cards: [target.instanceId] }],
    }], prompt => prompt.kind === 'targets' ? select(target.instanceId) : undefined);
    if (location.zone === 'monster') {
      expect(outcome).toMatchObject({ direct: { ok: true }, draft: { kind: 'complete' } });
    } else {
      const diagnostic = { code: 'activation-condition-unmet' };
      expect(outcome).toMatchObject({ direct: { ok: false, diagnostic },
        draft: { kind: 'refusal', diagnostic } });
    }
  }
});

it('[C86.21469.stop-attack.r1] [C86.21469.stop-attack.r1.condition:1] [C86.21469.stop-attack.r1.clause:banish] [C86.21469.stop-attack.r1.clause:summon] refuses the graveyard attack response in Main Phase 1 before banishing Varnish', () => {
  const cid = 21469;
  const start = { ...scene([cid, 21419, 21421, 9807, 12749], [12753]), catalog };
  const id = start.state.cards[0].instanceId;
  const ready = prepareCard(start, id, ownGraveyard);
  const ability = getEffect(cid, 'stop-attack');
  const record = directActivation(ready.state, id, ability, 'self', [{
    clauseKey: 'banish', phase: 'activation', status: 'applied', choices: [],
    operations: [{ kind: 'move', card: { instanceId: id, location: ownGraveyard },
      to: { zone: 'banished', player: 'self', face: 'up' }, reason: 'banish', cause: 'cost' }],
  }]);
  const snapshot = structuredClone(ready.state);
  const { draft } = inspectAction(ready, { kind: 'activation', source: id }, prompt =>
    prompt.kind === 'face' ? select('up') : prompt.kind === 'effect'
      ? select(prompt.candidates.find(row => row.effect?.effectKey === 'stop-attack')!.id)
      : undefined);
  const diagnostic = { code: 'effect-timing-invalid' };
  expect(commitMoveDraft(ready, draft)).toMatchObject({ kind: 'refusal', diagnostic });
  expect(applyNode(ready.state, record, catalog)).toMatchObject({ ok: false, diagnostic });
  expect(ready.state).toEqual(snapshot);
});

it('[C86.21486.recruit-and-protect.r2.clause:activate-card] [C86.21486.recruit-and-protect.r2.clause:check-face-up-activation] flips a previously Set Mesena at an eligible window and refuses a same-turn Set', () => {
  const cid = 21486;
  const start = { ...scene([cid, 21419, 21421, 9807, 12749], [21422]), catalog };
  const source = start.state.cards[0].instanceId;
  const set = fieldSpellTrap(0, 'down');
  const up = { ...set, face: 'up' as const };
  for (const setTurn of [1, 2]) {
    const ready = prepareCard({ ...start, state: { ...start.state, turn: 2,
      window: { kind: 'afterProcedure', id: 'window:prepared-summon' },
    } }, source, set, setTurn);
    const direct = applyNode(ready.state, activateSpellTrap(ready.state,
      ready.state.cards[0], reference(cid, 'recruit-and-protect'), 'mesena', up), catalog);
    const draft = inspectAction(ready, { kind: 'activation', source }, prompt => {
      if (prompt.kind === 'effect') return select(prompt.candidates.find(row =>
        row.effect?.effectKey === 'recruit-and-protect')!.id);
      if (prompt.kind === 'slot') return select(prompt.candidates[0].id);
      if (prompt.kind === 'windowTiming') return select('respond');
    }).draft;
    const composed = commitMoveDraft(ready, draft);
    if (setTurn === 1) {
      const placed = { chain: { links: [expect.objectContaining({ activationPlacement: up })] } };
      expect(direct).toMatchObject({ ok: true, value: placed });
      expect(composed).toMatchObject({ kind: 'complete', session: { state: placed } });
    } else {
      const diagnostic = { code: 'set-turn-invalid' };
      expect(direct).toMatchObject({ ok: false, diagnostic });
      expect(composed).toMatchObject({ kind: 'refusal', diagnostic });
    }
  }
});

it('[C86.21469.place-or-search.r3.clause:activation-origin] [C86.21469.place-or-search.r3.clause:activate-from-hand] [C86.21469.place-or-search.r3.clause:activate-from-set] [C86.21469.place-or-search.r3.clause:check-face-up-activation] activates Varnish from the recorded source and refuses a face-up copy', () => {
  const varnish = 21469;
  const opening = { ...scene([varnish, 12753, 21421, 9807, 12749], [21465]), catalog };
  const [source] = opening.state.cards;
  for (const from of ['hand', 'set', 'face-up'] as const) {
    const ready = from === 'hand' ? opening : prepareCard(opening, source.instanceId,
      fieldSpellTrap(0, from === 'set' ? 'down' : 'up'));
    const card = ready.state.cards[0];
    const spell = reference(varnish, 'place-or-search');
    const submitted = activateSpellTrap(ready.state, card, spell, 'varnish-origin', fieldSpellTrap(0, 'up'));
    const { draft } = inspectAction(ready, { kind: 'activation', source: card.instanceId }, prompt => {
      if (prompt.kind === 'effect') return select(prompt.candidates.find(row =>
        row.effect?.effectKey === 'place-or-search')!.id);
      if (prompt.kind === 'slot') return select(prompt.candidates.find(row =>
        row.slot && 'slot' in row.slot && row.slot.slot === 0)!.id);
    });
    const composed = commitMoveDraft(ready, draft);
    const direct = applyNode(ready.state, submitted, catalog);
    if (from === 'face-up') {
      expect(direct).toMatchObject({ ok: false, diagnostic: { code: 'card-activation-face-up' } });
      expect(composed).toMatchObject({ kind: 'refusal', diagnostic: { code: 'card-activation-face-up' } });
    } else {
      const clauses = expect.arrayContaining([
        expect.objectContaining({ clauseKey: 'activation-origin',
          choices: [{ kind: 'option', choiceKey: 'origin', optionKey: from }] }),
        expect.objectContaining({ clauseKey: 'activate-from-' + from, status: 'applied' }),
        expect.objectContaining({ clauseKey: 'check-face-up-activation', status: 'applied',
          choices: [expect.objectContaining({ kind: 'cards',
            choiceKey: 'check-face-up-activation-card', cards: [card.instanceId] })] }),
      ]);
      expect(direct).toMatchObject({ ok: true, executable: { clauses } });
      expect(composed).toMatchObject({ kind: 'complete', session: {
        nodes: [expect.objectContaining({ executable: expect.objectContaining({ clauses }) })],
      } });
      const resultingLocation = { zone: 'spellTrap', player: 'self', face: 'up', slot: 0,
        ...(card.location.zone === 'spellTrap' && { occurrenceId: card.location.occurrenceId }) };
      expect(direct).toMatchObject({ ok: true, value: { cards: expect.arrayContaining([
        expect.objectContaining({ instanceId: card.instanceId, location: expect.objectContaining(resultingLocation) }),
      ]) } });
      expect(composed).toMatchObject({ kind: 'complete', session: { state: { cards: expect.arrayContaining([
        expect.objectContaining({ instanceId: card.instanceId, location: expect.objectContaining(resultingLocation) }),
      ]) } } });
    }
  }
});

it('[C86.21423.search-spell-trap.r2.condition:1] requires the Beast trigger to be activated from the graveyard', () => {
  const beast = 21423, key = 'search-spell-trap';
  const base = { ...scene([beast, 21419, 21421, 9807, 12749], [21469]), catalog };
  const id = base.state.cards[0].instanceId;
  const ability = getEffect(beast, key);
  for (const location of [ownGraveyard, fieldMonster(0)]) {
    const ready = prepareCard(base, id, location);
    const window = { kind: 'afterChain', id: 'window:prepared-discard', chainId: 'chain:discard' } as const;
    const route = { ...ready, state: { ...ready.state, window,
      windowEvents: [prepareTriggerEvent(window, { instanceId: id, location: ownGraveyard }, 'discard')],
    } };
    const outcome = attemptOpen(route, id, ability);
    if (location.zone === 'graveyard') {
      expect(outcome).toMatchObject({ draft: { kind: 'complete' }, direct: { ok: true } });
    } else {
      expect(outcome).toMatchObject({ draft: { kind: 'refusal',
        diagnostic: { code: 'activation-condition-unmet' } }, direct: {
        ok: false, diagnostic: { code: 'activation-condition-unmet' },
      } });
    }
  }
});

for (const [cid, key, supportA, supportB, name] of [
  [21443, 'negate-and-destroy', 21421, 21422, 'Diactorus'],
  [21421, 'destroy-spell-trap', 21422, 21420, 'Graflare'],
  [21420, 'weaken-monsters', 21421, 21422, 'Finemelt'],
] as const) {
  it(`[C86.${cid}.${key}.r1.condition:1] allows ${name} to use its field response only from its Monster Zone`, () => {
    const idCyclone = 4909;
    const base = { ...scene([cid, supportA, supportB, idCyclone, 12753], [21465]), catalog };
    const [source, first, second, spell, opposingMonster, academy] = base.state.cards;
    const field = prepareCard(prepareCard(prepareCard(prepareCard(prepareCard({
      ...base, state: { ...base.state, turn: 2 },
    },
      academy.instanceId, academyField), first.instanceId, fieldMonster(0)),
      second.instanceId, fieldMonster(1)), spell.instanceId, fieldSpellTrap(0, 'up', 'opponent'), 1),
    opposingMonster.instanceId, fieldMonster(0, 'opponent'));
    for (const location of [fieldMonster(2), ownGraveyard]) {
      const ready = prepareCard(field, source.instanceId, location);
      const placed = ready.state.cards[3].location;
      if (placed.zone !== 'spellTrap') throw Error('Expected the previously Set Quick-Play Spell');
      const route: RouteSession = { ...ready, state: { ...ready.state,
        window: { kind: 'link', id: 'window:cyclone', linkId: 'link:cyclone', chainId: 'chain:cyclone' },
        chain: { id: 'chain:cyclone', links: [{ status: 'pending', activationPlacement: placed,
          link: { id: 'link:cyclone', chainId: 'chain:cyclone', number: 1, committedAt: 'node:cyclone',
            actor: 'opponent', source: { instanceId: spell.instanceId, location: { ...placed, face: 'down' } },
            effect: { kind: 'playerDescribed', konamiId: idCyclone, domain: 'spellTrap',
              activation: 'sendToGraveyard', effectKey: spell.instanceId,
              revision: 'node:cyclone', printedLabel: '①' } },
        }] },
      } };
      const targets = cid !== 21421 ? [] : [{
        clauseKey: 'target', phase: 'activation', status: 'applied', operations: [],
        choices: [{ kind: 'targets', choiceKey: 'spell-trap', cards: [spell.instanceId] }],
      }] satisfies ClauseOutcome[];
      const outcome = attemptOpen(route, source.instanceId, getEffect(cid, key), targets,
        prompt => prompt.kind === 'targets' ? select(spell.instanceId) : undefined);
      if (location.zone === 'monster') {
        expect(outcome).toMatchObject({ draft: { kind: 'complete' }, direct: { ok: true } });
      } else {
        const diagnostic = { code: 'activation-condition-unmet' };
        expect(outcome).toMatchObject({ draft: { kind: 'refusal', diagnostic },
          direct: { ok: false, diagnostic: cid === 21421 ? { code: 'effect-timing-invalid' } : diagnostic } });
      }
    }
  });
}

it('[C86.21486.return-and-destroy.r1.condition:1] [C86.21486.return-and-destroy.r1.clause:banish] [C86.21486.return-and-destroy.r1.clause:target] spends the graveyard Mesena and names only an eligible friendly target', () => {
  const mesena = 21486, graflare = 21421, diactorus = 21443, cyclone = 4909;
  const base = { ...scene([mesena, graflare, graflare, cyclone, 21465], [12753]), catalog };
  const [source, friendly, opposing, set] = base.state.cards;
  const extra = base.state.cards.find(card => card.location.zone === 'extra')!;
  const fusion = { ...extra, identity: { kind: 'known' as const, konamiId: diactorus } };
  const start = { ...base, state: { ...base.state,
    cards: base.state.cards.map(card => card === extra ? fusion : card),
  } };
  const prepared = prepareCard(prepareCard(prepareCard(prepareCard(start,
    friendly.instanceId, fieldMonster(0)), fusion.instanceId, fieldMonster(1)),
  opposing.instanceId, fieldMonster(0, 'opponent')), set.instanceId, fieldSpellTrap(0, 'down', 'opponent'), 1);
  const initial: RouteSession = { ...prepared, state: { ...prepared.state, turn: 2,
    window: { kind: 'afterProcedure', id: 'window:prepared-normal-summon' },
  } };
  const effect = getEffect(mesena, 'return-and-destroy');
  for (const [location, target] of [
    [ownGraveyard, friendly], [ownGraveyard, fusion], [ownGraveyard, opposing],
    [{ zone: 'hand', player: 'self' } as const, friendly],
  ] as const) {
    const ready = prepareCard(initial, source.instanceId, location);
    const before = structuredClone(ready.state);
    const outcome = attemptOpen(ready, source.instanceId, effect, [
      { clauseKey: 'banish', phase: 'activation', status: 'applied', choices: [],
        operations: [{ kind: 'move', card: { instanceId: source.instanceId, location },
          to: { zone: 'banished', player: 'self', face: 'up' }, reason: 'banish', cause: 'cost' }] },
      { clauseKey: 'target', phase: 'activation', status: 'applied', operations: [],
        choices: [{ kind: 'targets', choiceKey: 'monster', cards: [target.instanceId] }] },
    ], prompt => {
      if (prompt.kind === 'windowTiming') return select('respond');
      if (prompt.kind === 'face') return select('up');
      if (prompt.kind === 'targets') return select(target.instanceId);
    });
    if (location.zone === 'hand') {
      const diagnostic = { code: 'activation-condition-unmet' };
      expect(outcome).toMatchObject({ direct: { ok: false, diagnostic }, draft: { kind: 'refusal', diagnostic } });
    } else if (target === opposing) {
      const diagnostic = { code: 'selector-mismatch' };
      expect(outcome).toMatchObject({ direct: { ok: false, diagnostic }, draft: { kind: 'refusal', diagnostic } });
    } else {
      const links = [{ activationChoices: [{ clauseKey: 'target',
        choices: [{ kind: 'targets', cards: [target.instanceId] }] }] }];
      expect(outcome).toMatchObject({ direct: { ok: true, value: { chain: { links } } },
        draft: { kind: 'complete', session: { state: { chain: { links } } } } });
      if (!outcome.direct.ok || outcome.draft.kind !== 'complete') throw Error('Expected Mesena activation');
      for (const state of [outcome.direct.value, outcome.draft.session.state]) {
        expect(state.cards.find(card => card.instanceId === source.instanceId))
          .toMatchObject({ location: { zone: 'banished', face: 'up' } });
      }
    }
    expect(ready.state).toEqual(before);
  }
});
