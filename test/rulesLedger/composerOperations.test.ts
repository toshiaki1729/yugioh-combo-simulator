import { expect, it } from 'vitest';
import { applyNode, startOpening, type DeckVersion } from '../../src/core';
import { answerMoveDraft, commitMoveDraft, readMoveDraft, startMoveDraft, startRouteSession }
  from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { inspectAction } from '../moves/chainScene';
import { activating, clause, deck, definition, select, selectorChoice, withEffects }
  from '../moves/draftScene';
import { db, findCards } from '../moves/scene';
import { scene } from './basicAuditScene';
import { fieldMonster, prepareCard } from './activationAuditScene';
import { auditCommit, auditNotes, auditRead, auditRefusal, draftWith,
  finishManual } from './composerAuditScene';

it('[C84.Question.DrawMode] [C84.Question.DrawCard] [C84.Question.ObservedCard] [C84.Question.Recipient] [C84.Filter.TopCandidate] [C84.Filter.Observation] records a specified draw or observes a candidate of an unknown draw without inventing a card', () => {
  const route = scene(undefined, [90006, 90008]);
  const [source, wrong] = route.state.cards;
  const [first, second] = route.opening.remaining.main.map(row => row.instanceId);
  const request = { kind: 'manualActivation', source: source.instanceId,
    description: { domain: 'monster' } } as const;
  const drawing = draftWith(request, select('draw'));
  expect(auditRead(route, drawing)).toMatchObject({ kind: 'drawMode',
    candidates: [{ id: 'specified' }, { id: 'unknown' }] });
  const specified = answerMoveDraft(drawing, select('specified'));
  expect(auditRead(route, specified)).toMatchObject({ kind: 'drawCard',
    candidates: expect.arrayContaining([{ id: first, label: '上級' }, { id: second, label: '振り子' }]),
  });
  const exact = auditCommit(route, [select(first), ...finishManual].reduce(answerMoveDraft, specified));
  const { executable } = exact.nodes[0];
  const entry = executable.clauses[0];
  auditRefusal(route, answerMoveDraft(specified, select(wrong.instanceId)), 'draft-answer-invalid',
    { ...executable, clauses: [{ ...entry, operations: [{ kind: 'draw', player: 'self',
      results: [{ kind: 'specified', instanceId: wrong.instanceId }] }] }] },
    'deck-outcome-invalid');

  const unknown = answerMoveDraft(drawing, select('unknown'));
  const drawn = auditRead(route, unknown);
  expect(drawn.kind).toBe('manualClause');
  const preview = auditCommit(route, finishManual.reduce(answerMoveDraft, unknown));
  const draw = preview.nodes[0].executable.clauses[0].operations[0];
  if (draw.kind !== 'draw' || draw.results[0].kind !== 'unknown') throw Error('Expected unknown draw');
  const slot = draw.results[0].resultId;
  const reveal = [select('reveal'), select(slot)].reduce(answerMoveDraft, unknown);
  expect(auditRead(route, reveal).kind).toBe('recipient');
  const observing = answerMoveDraft(reveal, select('opponent'));
  expect(auditRead(route, observing)).toMatchObject({ kind: 'observedCard',
    candidates: expect.arrayContaining([{ id: first, label: '上級' }, { id: second, label: '振り子' }]),
  });
  const verified = auditCommit(route,
    [select(first), ...finishManual].reduce(answerMoveDraft, observing));
  const node = verified.nodes[0].executable;
  expect(node.clauses[0].operations[1]).toMatchObject({ kind: 'reveal',
    card: { instanceId: slot }, observedInstanceId: first, toPlayer: 'opponent' });
  const [unknownDraw, observation] = node.clauses[0].operations;
  if (observation.kind !== 'reveal') throw Error('Expected reveal');
  auditRefusal(route, answerMoveDraft(observing, select(wrong.instanceId)), 'draft-answer-invalid',
    { ...node, clauses: [{ ...node.clauses[0], operations: [
      unknownDraw, { ...observation, observedInstanceId: wrong.instanceId },
    ] }] }, 'observation-invalid');
});

it('[C84.Question.Face] [C84.Question.Operand] records the selected face on effect banishment and rejects a same-origin invalid destination', () => {
  const route = scene();
  const [source, target] = route.state.cards;
  const request = { kind: 'manualActivation', source: source.instanceId,
    description: { domain: 'monster' } } as const;
  const selecting = draftWith(request, select('move'), select('banish'), select('effect'));
  expect(auditRead(route, selecting).kind).toBe('operand');
  const draft = answerMoveDraft(selecting, select(target.instanceId));
  expect(auditRead(route, draft)).toMatchObject({ kind: 'face',
    candidates: [{ id: 'up' }, { id: 'down' }] });
  const result = auditCommit(route, [select('down'), ...finishManual].reduce(answerMoveDraft, draft));
  const node = result.nodes[0].executable;
  expect(node.clauses[0].operations[0]).toMatchObject({ kind: 'move', reason: 'banish',
    to: { zone: 'banished', face: 'down' } });
  const operation = node.clauses[0].operations[0];
  if (operation.kind !== 'move' || operation.replacedBy) throw Error('Expected move');
  expect(applyNode(route.state, { ...node, clauses: [{ ...node.clauses[0],
    operations: [{ kind: 'move', card: operation.card, cause: operation.cause,
      reason: operation.reason, to: { zone: 'graveyard', player: 'self' } }] }],
  }, route.catalog)).toMatchObject({ ok: false, diagnostic: { code: 'move-action-invalid' } });
});

it('[C84.Question.DeclareName] [C84.Filter.NameDeclaration] binds an allowed declared name and refuses an excluded one', () => {
  const effect = definition([clause('declare', { kind: 'declareName' }, { choices: [
    { kind: 'declareName', key: 'name', selector: { konamiIds: [90006] } },
  ] })]);
  const route = withEffects(scene(), effect);
  const draft = startMoveDraft({ kind: 'activation', source: route.state.cards[0].instanceId });
  const picked = answerMoveDraft(draft, select(auditRead(route, draft).candidates[0].id));
  expect(auditRead(route, picked).kind).toBe('declareName');
  const valid = answerMoveDraft(picked, { kind: 'name', konamiId: 90006 });
  const after = auditCommit(route, valid);
  const node = after.nodes[0].executable;
  expect(after.state.declarations).toMatchObject([{ player: 'self', konamiId: 90006 }]);
  auditRefusal(route, answerMoveDraft(picked, { kind: 'name', konamiId: 90008 }),
    'selector-mismatch', { ...node, clauses: [{ ...node.clauses[0],
      choices: [{ kind: 'declareName', choiceKey: 'name', konamiId: 90008 }],
      operations: [{ kind: 'declareName', player: 'self', historyKey: 'name', konamiId: 90008 }],
    }] }, 'selector-mismatch');
});

it('[C84.Question.Host] [C84.Filter.Host] binds material attachment to the selected live Xyz occurrence', () => {
  const effect = definition([clause('attach', { kind: 'attach',
    selector: { side: 'actor', zones: ['hand'], konamiIds: [90006] },
  })]);
  const start = withEffects(scene([90001, 90006, 90002, 90003, 90004]), effect);
  const [source, operand, spell] = start.state.cards;
  const [first, second] = findCards(start, 90103, 'extra');
  const route = prepareCard(prepareCard(start, first.instanceId, fieldMonster(0)),
    second.instanceId, fieldMonster(1));
  const { draft, questions } = inspectAction(route,
    { kind: 'activation', source: source.instanceId }, prompt => {
      if (prompt.kind === 'operand') return select(operand.instanceId);
      if (prompt.kind === 'host') return select(second.instanceId);
    });
  expect(questions.find(row => row.kind === 'host')?.candidates.map(row => row.id))
    .toEqual([first.instanceId, second.instanceId]);
  const after = auditCommit(route, draft);
  const node = after.nodes[0].executable;
  const entry = node.clauses[0];
  const attach = entry.operations[0];
  if (attach.kind !== 'attach') throw Error('Expected attachment');
  expect(attach.host).toEqual({ instanceId: second.instanceId,
    occurrenceId: fieldMonster(1).occurrenceId });
  auditRefusal(route, { ...draft, answers: [...draft.answers.slice(0, -1), select(spell.instanceId)] },
    'draft-answer-invalid', { ...node, clauses: [{ ...entry, operations: [
      { ...attach, host: { ...attach.host, instanceId: spell.instanceId } },
    ] }] }, 'material-host-invalid');
});

it('[C84.Filter.NegationLink] binds a defined negation to the pending link it answered', () => {
  const normal = definition([]);
  const negate = definition([clause('negate', { kind: 'negateEffect', link: 'respondedLink' },
    { phase: 'resolution' })], { konamiId: 90006,
    timing: { opportunity: 'linkResponse', phases: ['main1'] } });
  const start = withEffects(scene([90001, 90006, 90002, 90003, 90004]), normal, negate);
  const [source, reply] = start.state.cards;
  const route = prepareCard(start, reply.instanceId, fieldMonster(0, 'opponent'));
  const active = auditCommit(route, inspectAction(route,
    { kind: 'activation', source: source.instanceId }).draft);
  const chain = auditCommit(active, inspectAction(active,
    { kind: 'activation', actor: 'opponent', source: reply.instanceId }).draft);
  const links = chain.state.chain!.links;
  const resolution = { kind: 'resolution' } as const;
  const attempted = inspectAction(chain, resolution);
  const after = auditCommit(chain, attempted.draft);
  const [pass, node] = after.nodes.slice(-2).map(row => row.executable);
  expect(node.clauses[0].operations).toEqual([{ kind: 'negateEffect', linkId: links[0].link.id }]);
  const passed = valueOf(applyNode(chain.state, pass, route.catalog));
  expect(applyNode(passed, { ...node, clauses: [{ ...node.clauses[0], operations: [
    { kind: 'negateEffect', linkId: links[1].link.id },
  ] }] }, route.catalog)).toMatchObject({ ok: false, diagnostic: { code: 'clause-operation-invalid' } });
});

it('[C84.Question.Link] excludes the resolving link from a multi-link operand question', () => {
  const chainable = { opportunity: ['open', 'linkResponse'], phases: ['main1'] } as const;
  const effect = definition([], { timing: chainable });
  const reply = definition([], { konamiId: 90006, timing: chainable });
  const negate = definition([clause('negate', { kind: 'negateEffect' },
    { phase: 'resolution' })], { konamiId: 90008, timing: chainable });
  const base = withEffects(scene([90001, 90006, 90008, 90003, 90004]), effect, reply, negate);
  const [first, second, third] = base.state.cards;
  const route = prepareCard(base, second.instanceId, fieldMonster(0, 'opponent'));
  const one = auditCommit(route, inspectAction(route, { kind: 'activation', source: first.instanceId }).draft);
  const two = auditCommit(one, inspectAction(one, { kind: 'activation', actor: 'opponent',
    source: second.instanceId }).draft);
  const three = auditCommit(two, inspectAction(two, { kind: 'activation', source: third.instanceId }).draft);
  const [older, newer, resolving] = three.state.chain!.links.map(row => row.link.id);
  const draft = draftWith({ kind: 'resolution' }, select('apply'));
  expect(auditRead(three, draft)).toMatchObject({ kind: 'link',
    candidates: [{ id: older }, { id: newer }] });
  const after = auditCommit(three, answerMoveDraft(draft, select(newer)));
  expect(after.state.chain?.links.map(row => [row.link.id, row.status]))
    .toEqual([[older, 'pending'], [newer, 'effectNegated'], [resolving, 'resolved']]);
  const [pass, node] = after.nodes.slice(-2).map(row => row.executable);
  const passed = valueOf(applyNode(three.state, pass, three.catalog));
  const before = structuredClone(three.state);
  const snapshot = structuredClone(passed);
  expect(commitMoveDraft(three, answerMoveDraft(draft, select(resolving))))
    .toMatchObject({ kind: 'refusal', diagnostic: { code: 'draft-answer-invalid' } });
  expect(applyNode(passed, { ...node, clauses: [{ ...node.clauses[0], operations: [
    { kind: 'negateEffect', linkId: resolving },
  ] }] }, three.catalog)).toMatchObject({ ok: false, diagnostic: { code: 'pending-link-missing' } });
  expect(three.state).toEqual(before);
  expect(passed).toEqual(snapshot);
});

it('[C84.Question.SearchName] [C84.Filter.DeckOrigins] [C84.Filter.NamedDeckCopies] [C84.Filter.DirectDeckChoice] records a name-backed deck choice and rejects a hand instance', () => {
  const selector = { ...deck, konamiIds: [90006] };
  const effect = definition([clause('search', { kind: 'move', cause: 'effect',
    reason: 'addToHand', selector, to: 'hand' }, {
    phase: 'resolution', choices: [selectorChoice('card', selector)],
  })]);
  const route = withEffects(scene([90001, 90006, 90002, 90003, 90004], [90006, 90008]), effect);
  const drawn = route.state.cards[1];
  const copy = findCards(route, 90006, 'deck')[0];
  const active = auditCommit(route, inspectAction(route, activating(route).request).draft);
  const search = draftWith({ kind: 'resolution' }, select('apply'));
  const prompt = auditRead(active, search, db.search);
  expect(prompt).toMatchObject({ kind: 'searchName', names: [{ konamiId: 90006 }] });
  expect(prompt.candidates.map(row => row.id)).not.toContain(drawn.instanceId);
  const picked = answerMoveDraft(search, { kind: 'name', konamiId: 90006 });
  const after = auditCommit(active, picked, db.search);
  const [pass, node] = after.nodes.slice(-3, -1).map(row => row.executable);
  const ready = valueOf(applyNode(active.state, pass, active.catalog));
  const entry = node.clauses[0];
  expect(entry.choices).toMatchObject([{ kind: 'cards', cards: [copy.instanceId], fromDeck: 'self' }]);
  expect(after.state.cards.find(row => row.instanceId === copy.instanceId)?.location.zone)
    .toBe('hand');
  const operation = entry.operations[0];
  if (operation.kind !== 'move') throw Error('Expected search movement');
  expect(applyNode(ready, { ...node, clauses: [{ ...entry,
    choices: [{ kind: 'cards', choiceKey: 'card', cards: [drawn.instanceId], fromDeck: 'self' }],
    operations: [{ ...operation, card: { instanceId: drawn.instanceId, location: operation.card.location } }],
  }] }, active.catalog)).toMatchObject({ ok: false, diagnostic: { code: 'instance-not-in-origin' } });
});

function partialComposerScene() {
  const sample = scene();
  const deck: DeckVersion = { ...sample.deck, registration: 'partial', mainTotal: 9,
    entries: { main: [{ konamiId: 90001, copies: 1, certainty: 'exact' }], extra: [], side: [] } };
  const { opening } = valueOf(startOpening(deck, { id: 'partial', method: 'specified', hand: [
    { card: { kind: 'card', konamiId: 90001 }, use: 'available' },
    ...Array.from({ length: 4 }, () => ({ card: { kind: 'unregistered' }, use: 'reserved' } as const)),
  ] }));
  return valueOf(startRouteSession(deck, opening, sample.catalog, db.getCard));
}

it('[C84.Filter.GroupedCopies] groups interchangeable top-deck rows while preserving each valid recorded copy', () => {
  const route = partialComposerScene();
  const source = route.state.cards[0];
  const copies = route.opening.remaining.main.map(card => card.instanceId);
  const draft = draftWith({ kind: 'manualActivation', source: source.instanceId,
    description: { domain: 'monster' } }, select('draw'), select('specified'));
  const prompt = auditRead(route, draft);
  expect(prompt.groupedCandidates).toEqual(expect.arrayContaining([
    expect.objectContaining({ count: 4, memberIds: copies }),
  ]));
  for (const instanceId of copies) {
    const result = auditCommit(route, [select(instanceId), ...finishManual].reduce(answerMoveDraft, draft));
    expect(result.nodes[0].executable.clauses[0].operations).toMatchObject([
      { kind: 'draw', results: [{ kind: 'specified', instanceId }] },
    ]);
  }
});

it('[C84.Filter.DeckIdentity] requires an explicit identity premise for an unregistered deck search', () => {
  const route = partialComposerScene();
  const source = route.state.cards[0].instanceId;
  const draft = draftWith({ kind: 'manualActivation', source, description: { domain: 'monster' } },
    select('move'), select('addToHand'), select('effect'), { kind: 'name', konamiId: 90006 });
  expect(readMoveDraft(route, draft, db.search)).toMatchObject({ kind: 'refusal',
    diagnostic: { code: 'deck-presence-unknown' },
    continuation: { kind: 'option', candidates: [{ id: 'assumeDeckIdentity' }] } });
  const confirmed = [select('assumeDeckIdentity'), ...finishManual].reduce(answerMoveDraft, draft);
  const after = auditCommit(route, confirmed, db.search);
  const { executable } = after.nodes[0];
  const [premise] = executable.premises;
  expect(premise).toMatchObject({ kind: 'assumeDeckIdentity', konamiId: 90006 });
  if (premise.kind !== 'assumeDeckIdentity') throw Error('Expected declared premise');
  expect(after.state.cards.find(row => row.instanceId === premise.instanceId))
    .toMatchObject({ identity: { kind: 'known', konamiId: 90006 }, location: { zone: 'hand' } });
  expect(applyNode(route.state, { ...executable, premises: [{ ...premise, instanceId: source }] },
    route.catalog)).toMatchObject({ ok: false, diagnostic: { code: 'deck-identity-invalid' } });
});

it('[C84.Filter.ManualDetach] requires a current material and its exact host occurrence', () => {
  const base = scene();
  const [source, material, other] = base.state.cards;
  const xyz = findCards(base, 90103, 'extra')[0];
  const field = prepareCard(base, xyz.instanceId, fieldMonster(0));
  const host = { instanceId: xyz.instanceId, occurrenceId: fieldMonster(0).occurrenceId };
  const route = prepareCard(field, material.instanceId, { zone: 'material', host });
  const request = { kind: 'manualActivation', source: source.instanceId,
    description: { domain: 'monster' } } as const;
  const draft = draftWith(request, select('detach'));
  expect(auditRead(route, draft).kind).toBe('destination');
  const after = auditCommit(route, [select('graveyard'), ...finishManual].reduce(answerMoveDraft, draft));
  const node = after.nodes[0].executable;
  expect(node.clauses[0].operations).toMatchObject([{ kind: 'detach', material: material.instanceId,
    host, to: { zone: 'graveyard', player: 'self' } }]);
  const operation = { kind: 'detach', material: other.instanceId, host,
    to: { zone: 'graveyard', player: 'self' } } as const;
  auditRefusal(route, draftWith(request, { kind: 'manual', status: 'applied',
    operations: [operation], notes: auditNotes }), 'material-not-attached', {
    ...node, clauses: [{ ...node.clauses[0], operations: [operation] }],
  }, 'material-not-attached');
});

it('[C84.Filter.UnknownOpponentDraw] records an unknown opponent draw without a registered deck', () => {
  const route = scene();
  const source = route.state.cards[0].instanceId;
  const request = { kind: 'manualActivation', source, description: { domain: 'monster' } } as const;
  const draft = draftWith(request, select('opponentDraw'), ...finishManual);
  const after = auditCommit(route, draft);
  const node = after.nodes[0].executable;
  expect(node.clauses[0].operations).toMatchObject([{ kind: 'draw', player: 'opponent',
    results: [{ kind: 'unknown', candidates: [] }] }]);
  expect(after.state.cards.filter(row => row.location.zone === 'hand'
    && row.location.player === 'opponent')).toHaveLength(1);
  const operation = { kind: 'draw', player: 'opponent', results: [{ kind: 'specified',
    instanceId: route.opening.remaining.main[0].instanceId }] } as const;
  auditRefusal(route, draftWith(request, { kind: 'manual', status: 'applied',
    operations: [operation], notes: auditNotes }), 'deck-size-unknown', {
    ...node, clauses: [{ ...node.clauses[0], operations: [operation] }],
  }, 'deck-size-unknown');
});
