import { expect, it } from 'vitest';
import { applyNode, findEffectDefinition, queryResponseEligibility, type WindowId } from '../../src/core';
import {
  annotateBookBranch, answerMoveDraft, BASELINE_BRANCH_ID, commitBookAction, commitBookDraft,
  createRouteBook, deleteBookBranch, getBookRevision,
  listBookChoices, listBookResponsePoints, listWarnedResponsePoints, openBookBranch,
  previewActionEdit, publishActionEdit, readMoveDraft, recordBookLanding, replayBookRevision, startActionEdit,
  startBookFork, startChoiceForkDraft, startWindowForkDraft, undoBookAction, undoPlayerAction,
  type RouteSession,
} from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { buildZoodiacSuenRoute } from '../fixtures/routes/zoodiacSuen';
import { catalog, effects, rat, suen, wildbow } from '../fixtures/routes/zoodiacScenario';
import { inspectAction } from '../moves/chainScene';
import { definition, reference, select, withEffects } from '../moves/draftScene';
import { instance } from '../moves/routeChoices';
import { commitDraft, openFixtureBook } from '../moves/windowForkScene';
import { scene } from './basicAuditScene';
import { directActivation, fieldMonster, prepareCard } from './activationAuditScene';
import { auditCommit, auditRead, draftWith, finishManual } from './composerAuditScene';

const normal = { kind: 'procedure', procedure: 'normal' } as const;
const set = { kind: 'procedure', procedure: 'spellTrapSet' } as const;
const ash = 12950;

function editorFor(route: RouteSession) {
  const { deck, opening, catalog, getCard } = route;
  const book = valueOf(createRouteBook(deck, opening, catalog));
  return valueOf(openBookBranch(book, BASELINE_BRANCH_ID, catalog, getCard));
}

it('[C84.Question.TriggerOrder] [C84.Filter.TriggerSummonEvent] [C84.Filter.PendingTrigger] [C84.Complete.TriggerOrder] offers the summoned Ratpier, excludes a Set, and requires it before another activation', () => {
  const editor = openFixtureBook(buildZoodiacSuenRoute(), catalog);
  const opening = editorFor(editor.session).session;
  const source = instance(opening, rat);
  const other = instance(opening, rat, 2);
  const route = prepareCard(opening, other, fieldMonster(1));
  const draft = draftWith(normal, select(source), select('monster/self/0'));
  const ordinary = readMoveDraft(route, draft);
  if (ordinary.kind !== 'complete') throw Error(JSON.stringify(ordinary));
  const order = ordinary.optionalQuestion!;
  expect(order.candidates.map(row => row.card?.instanceId)).toEqual([source]);
  const setDraft = draftWith({ ...normal, procedure: 'monsterSet' }, ...draft.answers);
  const setting = readMoveDraft(route, setDraft);
  expect(setting.kind).toBe('complete');
  if (setting.kind === 'complete') expect(setting.optionalQuestion).toBeUndefined();

  const queued = auditCommit(route, answerMoveDraft(draft, select(order.candidates[0].id)));
  expect(queued.state.pendingTriggers.map(row => row.source.instanceId)).toEqual([source]);
  const activation = inspectAction(queued, { kind: 'activation', source });
  const active = auditCommit(queued, activation.draft);
  expect(active.state.pendingTriggers).toEqual([]);
  expect(inspectAction(queued, { kind: 'activation', source: other }).read)
    .toMatchObject({ kind: 'refusal', diagnostic: { code: 'trigger-pending' } });
  const trigger = findEffectDefinition(route.catalog, effects.send)!;
  expect(applyNode(queued.state, directActivation(queued.state, other, trigger),
    route.catalog)).toMatchObject({ ok: false, diagnostic: { code: 'trigger-order-invalid' } });
});

it('[C84.Request.WindowResponse] [C84.Filter.WindowAnchor] [C84.Filter.ResponsePoint] [C84.Filter.ResponseGroups] [C84.Filter.WarnedEligibility] [C84.Filter.ResponseDefinition] [C84.Complete.WindowFork] commits a proven Ash response at the original window and leaves the baseline intact', () => {
  const parent = openFixtureBook(buildZoodiacSuenRoute(), catalog);
  const points = valueOf(listBookResponsePoints(parent));
  const point = points.find(row => row.windowId === 'window:send')!;
  expect(points.map(row => row.windowId)).not.toContain('window:normal-rat');
  const pendingWindow = { ...point, nodeId: 'node:normal-rat', windowId: 'window:normal-rat' } as const;
  expect(startWindowForkDraft(parent, pendingWindow, [ash])).toMatchObject({
    ok: false, diagnostic: { code: 'trigger-order-invalid' },
  });
  const flags = valueOf(listWarnedResponsePoints(parent.book, parent.ref, [ash], catalog));
  expect(flags.find(row => row.windowId === point.windowId)).toMatchObject({ marked: true,
    cards: [{ konamiId: ash, kind: 'can' }] });
  const other = flags.find(row => row.cards[0].kind === 'cannot')!;
  expect(other).toMatchObject({ marked: false });
  const fork = valueOf(startWindowForkDraft(parent, point, []));
  expect(auditRead(fork.editor.session, fork.draft).cardGroups?.[0].candidates
    .map(row => row.konamiId)).toContain(ash);
  const ineligible = valueOf(startWindowForkDraft(parent, other, []));
  expect(auditRead(ineligible.editor.session, ineligible.draft).cardGroups
    ?.flatMap(group => group.candidates.map(row => row.konamiId))).not.toContain(ash);
  const picked = answerMoveDraft(fork.draft, { kind: 'name', konamiId: ash });
  const effect = auditRead(fork.editor.session, picked).candidates
    .find(row => row.effect?.konamiId === ash)!;
  const route = fork.editor.session;
  const saved = JSON.stringify(parent.book);
  const draft = answerMoveDraft(picked, select(effect.id));
  const child = commitDraft(fork.editor, draft);
  const { executable, historical } = child.session.nodes.at(-1)!;
  expect(historical.judgment.status).toBe('合法');
  expect(executable.lifecycle).toMatchObject({ kind: 'activate', respondsTo: { id: point.windowId },
    link: { number: 2, actor: 'opponent' } });
  expect(executable.premises.filter(row => row.kind === 'introduce')).toHaveLength(1);
  expect(valueOf(applyNode(route.state, executable, route.catalog, 'commit'))).toEqual(child.session.state);
  expect(JSON.stringify(parent.book)).toBe(saved);
  expect(valueOf(getBookRevision(child.book, child.ref)).parent).toEqual(parent.ref);
  expect(valueOf(openBookBranch(child.book, parent.ref.id, catalog, route.getCard)).session.state)
    .toEqual(parent.session.state);

  const request = fork.draft.request;
  const lifecycle = executable.lifecycle;
  if (request.kind !== 'windowResponse' || lifecycle.kind !== 'activate') throw Error('Expected response');
  const windowId: WindowId = 'window:unrelated';
  expect(commitBookDraft(fork.editor, { ...draft, request: { ...request, windowId } }))
    .toMatchObject({ kind: 'refusal', diagnostic: { code: 'draft-answer-invalid' } });
  expect(applyNode(route.state, { ...executable, lifecycle: { ...lifecycle,
    respondsTo: { ...route.state.window!, id: windowId } } }, route.catalog))
    .toMatchObject({ ok: false, diagnostic: { code: 'window-mismatch' } });
  const otherRoute = ineligible.editor.session;
  const otherPicked = answerMoveDraft(ineligible.draft, { kind: 'name', konamiId: ash });
  const [unavailable, manual] = auditRead(otherRoute, otherPicked).candidates;
  expect(manual.id).toBe('manual');
  expect(commitBookDraft(ineligible.editor, answerMoveDraft(otherPicked, select(unavailable.id))))
    .toMatchObject({ kind: 'refusal', diagnostic: { code: 'effect-timing-invalid' } });
  const state = otherRoute.state;
  const chainId = state.chain?.id ?? 'chain:audit-ineligible-response';
  const direct = { ...executable, parentId: state.history!.at(-1)!.nodeId,
    lifecycle: { ...lifecycle, respondsTo: state.window!,
      link: { ...lifecycle.link, chainId, number: (state.chain?.links.length ?? 0) + 1 },
      opens: { ...lifecycle.opens, chainId },
    },
  };
  expect(applyNode(state, direct, otherRoute.catalog)).toMatchObject({
    ok: false, diagnostic: { code: 'effect-timing-invalid' },
  });
});

it('[C84.Filter.ResponseGroups] places an unconfirmed reply in the undecidable group', () => {
  const first = definition([]);
  const reply = definition([], { konamiId: 90006,
    timing: { opportunity: 'linkResponse', phases: ['main1'] },
    conditions: [{ kind: 'unsupported', evidenceId: 'evidence', sourceText: '未確認の発動条件' }],
  });
  const editor = editorFor(withEffects(scene(), first, reply));
  const source = editor.session.state.cards[0].instanceId;
  const parent = commitDraft(editor, inspectAction(editor.session, { kind: 'activation', source }).draft);
  const point = valueOf(listBookResponsePoints(parent))[0];
  const fork = valueOf(startWindowForkDraft(parent, point, []));
  const route = fork.editor.session;
  const groups = auditRead(route, fork.draft).cardGroups!;
  expect(groups.map(group => group.label)).toContain('確かめられない誘発');
  expect(groups.find(group => group.label === '確かめられない誘発')?.candidates
    .map(row => row.konamiId)).toContain(reply.konamiId);
  expect(groups.find(group => group.label === '定義のある誘発')?.candidates
    .map(row => row.konamiId) ?? []).not.toContain(reply.konamiId);
  expect(queryResponseEligibility(route.state, route.state.window!, reference(reply),
    route.catalog, { player: 'opponent' })).toMatchObject({ kind: 'undecidable' });
  const picked = answerMoveDraft(fork.draft, { kind: 'name', konamiId: reply.konamiId });
  const effect = auditRead(route, picked).candidates.find(row => row.effect?.konamiId === reply.konamiId)!;
  const draft = answerMoveDraft(picked, select(effect.id));
  const child = commitDraft(fork.editor, draft);
  const { executable, historical } = child.session.nodes.at(-1)!;
  const judgment = { status: '自動判定未対応', finding: { code: 'activation-not-evaluated' } };
  expect(historical.judgment).toMatchObject(judgment);
  expect(applyNode(route.state, executable, route.catalog)).toMatchObject({
    ok: true, value: child.session.state, judgment,
  });
});

it('[C84.Complete.BookAction] publishes one legal action from the current branch tip', () => {
  const editor = editorFor(scene());
  const { session } = editor;
  const draft = draftWith(normal, select(session.state.cards[0].instanceId), select('monster/self/0'));
  const next = auditCommit(session, draft);
  const compose = (current: RouteSession) => ({ ok: true, value: auditCommit(current, draft) }) as const;
  for (const committed of [valueOf(commitBookAction(editor, compose)), commitDraft(editor, draft)]) {
    expect(committed.session.state).toEqual(next.state);
    expect(valueOf(getBookRevision(committed.book, committed.ref))).toMatchObject({
      actions: next.actions.map(action => action.nodeIds),
      branch: { tip: next.nodes.at(-1)!.executable.id },
    });
  }
  const stoppedBook = valueOf(annotateBookBranch(editor.book, editor.ref.id, { kind: 'stop' }));
  const stopped = valueOf(openBookBranch(stoppedBook, editor.ref.id, session.catalog, session.getCard));
  const bookSnapshots = [structuredClone(editor.book), structuredClone(stopped.book)];
  expect(commitBookAction(stopped, compose)).toMatchObject({
    ok: false, diagnostic: { code: 'branch-stopped' },
  });
  const forkProblem = { code: 'repair-before-fork', path: ['fork'], reason: '分岐点の前に直す手があります。' };
  const repairing = { ...editor, repair: { firstActionIndex: 0, suffix: [],
    suffixProblems: [], label: '確かめ直しが必要', forkProblem } };
  expect(commitBookAction(repairing, compose)).toEqual({ ok: false, diagnostic: forkProblem });
  for (const actions of [session.actions, [{ ...next.actions[0], before: structuredClone(session.state) }],
    [{ ...next.actions[0], nodeIds: [] }]]) {
    expect(commitBookAction(editor, () => ({ ok: true, value: { ...next, actions } })))
      .toMatchObject({ ok: false, diagnostic: { code: 'node-id-mismatch' } });
  }
  expect([editor.book, stopped.book]).toEqual(bookSnapshots);
});

it('[C84.Complete.UndoBook] [C84.Complete.UndoSession] [C84.Complete.DeleteBranch] keeps a forked action and protects the baseline from deletion', () => {
  const editor = editorFor(scene());
  const prefix = commitDraft(editor, draftWith(normal, select(editor.session.state.cards[0].instanceId),
    select('monster/self/0')));
  const { session } = prefix;
  const active = commitDraft(prefix, draftWith(set, select(session.state.cards[2].instanceId),
    select('spellTrap/self/0')));
  const undoneSession = undoPlayerAction(active.session);
  expect(undoneSession.state).toEqual(session.state);
  expect(undoneSession.nodes).toEqual(session.nodes);
  expect(undoneSession.actions).toEqual(session.actions);
  const undoneEditor = valueOf(undoBookAction(active));
  const reopened = valueOf(openBookBranch(undoneEditor.book, undoneEditor.ref.id,
    session.catalog, session.getCard));
  expect(valueOf(getBookRevision(reopened.book, reopened.ref))).toMatchObject({
    actions: session.actions.map(action => action.nodeIds),
    branch: { tip: session.nodes.at(-1)!.executable.id },
  });
  expect(reopened.session.nodes).toEqual(session.nodes);
  expect(reopened.session.state).toEqual(session.state);
  const fork = valueOf(startBookFork(active.book, active.ref.id, {
    kind: 'window', nodeId: active.session.nodes.at(-1)!.executable.id,
    windowId: active.session.state.window!.id,
  }, session.catalog, session.getCard));
  const parent = valueOf(openBookBranch(fork.book, active.ref.id, session.catalog, session.getCard));
  expect(undoBookAction(parent)).toMatchObject({ ok: false, diagnostic: { code: 'undo-shared-action' } });
  expect(undoBookAction(fork)).toMatchObject({ ok: false, diagnostic: { code: 'undo-at-fork' } });
  expect(deleteBookBranch(fork.book, parent.ref.id))
    .toMatchObject({ ok: false, diagnostic: { code: 'delete-baseline' } });
  const deleted = valueOf(deleteBookBranch(fork.book, fork.ref.id));
  expect(valueOf(openBookBranch(deleted, parent.ref.id, session.catalog, session.getCard)).session.state)
    .toEqual(active.session.state);
  expect(deleted.heads[fork.ref.id]).toBeUndefined();
});

it('[C84.Filter.GrantSource] offers Ratpier’s granted effect only through the host that has it as material', () => {
  const baseline = openFixtureBook(buildZoodiacSuenRoute(), catalog);
  const route = valueOf(replayBookRevision(baseline.book, baseline.ref, catalog,
    baseline.session.getCard, undefined, 'node:grant'));
  const source = instance(route, wildbow);
  const material = instance(route, rat);
  const request = { kind: 'activation', source } as const;
  const choose = readMoveDraft(route, draftWith(request));
  expect(choose).toMatchObject({ kind: 'question', question: { candidates: expect.arrayContaining([
    expect.objectContaining({ effect: expect.objectContaining({ effectKey: effects.grant.effectKey }),
      grantSource: expect.objectContaining({ instanceId: material }) }),
  ]) } });
  const chosen = inspectAction(route, request, question => {
    if (question.kind === 'effect') {
      return select(question.candidates.find(row => row.effect?.effectKey === effects.grant.effectKey)!.id);
    }
    if (question.kind === 'manualClause') return finishManual[0];
    if (question.kind === 'manualNotes') return finishManual[1];
    if (question.kind === 'cards') return select(material);
  });
  const after = auditCommit(route, chosen.draft);
  const { executable } = after.nodes.at(-1)!;
  const lifecycle = executable.lifecycle;
  if (lifecycle.kind !== 'activate') throw Error('Expected granted activation');
  const loose = prepareCard(route, material, { zone: 'graveyard', player: 'self' });
  const refused = readMoveDraft(loose, draftWith(request));
  if (refused.kind === 'question') {
    expect(refused.question.candidates.some(row => row.effect?.effectKey === effects.grant.effectKey))
      .toBe(false);
  } else expect(refused).toMatchObject({ kind: 'refusal', diagnostic: { code: 'draft-no-candidate' } });
  const replacement = loose.state.cards.find(row => row.instanceId === material)!;
  const added = after.nodes.slice(route.nodes.length);
  const beforeActivation = added.length === 1 ? loose.state
    : valueOf(applyNode(loose.state, added[0].executable, catalog));
  expect(applyNode(beforeActivation, { ...executable, lifecycle: { ...lifecycle,
    link: { ...lifecycle.link, grantSource: { instanceId: material, location: replacement.location } },
  } }, catalog)).toMatchObject({ ok: false, diagnostic: { code: 'selector-mismatch' } });
});

it('[C84.Filter.ResponseDefinition] excludes a link-only reply from a summon window when its other conditions are met', () => {
  const opener = definition([]);
  const reply = definition([], { konamiId: 90006, timing: {
    opportunity: 'linkResponse', phases: ['main1'],
  } });
  const initial = editorFor(withEffects(scene(), opener, reply));
  const source = initial.session.state.cards[0].instanceId;
  const summoned = commitDraft(initial, draftWith(normal, select(source), select('monster/self/0')));
  const opening = inspectAction(summoned.session, { kind: 'activation', source });
  const activated = commitDraft(summoned, opening.draft);
  const points = valueOf(listBookResponsePoints(activated));
  const summonWindow = valueOf(startWindowForkDraft(activated, points[0], []));
  const linkWindow = valueOf(startWindowForkDraft(activated, points[1], []));
  const picked = { kind: 'name', konamiId: reply.konamiId } as const;
  const negative = answerMoveDraft(summonWindow.draft, picked);
  const choices = auditRead(summonWindow.editor.session, negative).candidates;
  expect(choices.filter(row => !row.diagnostic)).toMatchObject([{ id: 'manual' }]);
  expect(choices.find(row => row.effect)?.diagnostic?.code).toBe('effect-timing-invalid');
  const positive = answerMoveDraft(linkWindow.draft, picked);
  const candidate = auditRead(linkWindow.editor.session, positive).candidates.find(row => row.effect)!;
  const child = commitDraft(linkWindow.editor, answerMoveDraft(positive, select(candidate.id)));
  const { executable } = child.session.nodes.at(-1)!;
  const { lifecycle } = executable;
  if (lifecycle.kind !== 'activate') throw Error('Expected activation');
  const before = summonWindow.editor.session;
  const chainId = 'chain:test-summon-window';
  expect(applyNode(before.state, { ...executable, parentId: before.nodes.at(-1)!.executable.id,
    lifecycle: { ...lifecycle, respondsTo: before.state.window!,
      link: { ...lifecycle.link, chainId, number: 1 }, opens: { ...lifecycle.opens, chainId },
    },
  }, before.catalog)).toMatchObject({ ok: false, diagnostic: { code: 'effect-timing-invalid' } });
});

it('[C84.Filter.TriggerFirstCondition] delays a trigger that requires an earlier monster link', () => {
  const timing = { phases: ['main1'], opportunity: 'trigger' } as const;
  const first = definition([], { timing });
  const second = definition([], { timing, effectKey: 'after-first', conditions: [{
    kind: 'present', minimum: 1, selector: { zones: ['monster'], side: 'actor',
      relation: 'triggerSource' },
  }] });
  const start = withEffects(scene(), first, second);
  const source = start.state.cards[0].instanceId;
  const summon = draftWith(normal, select(source), select('monster/self/0'));
  const read = readMoveDraft(start, summon);
  if (read.kind !== 'complete' || !read.optionalQuestion) throw Error('Expected triggers');
  const byKey = (key: string) => read.optionalQuestion!.candidates
    .find(row => row.effect?.effectKey === key)!;
  const earlier = byKey(first.effectKey);
  const later = byKey(second.effectKey);
  expect(later.finding).toMatchObject({ status: '情報不足' });
  expect(readMoveDraft(start, answerMoveDraft(summon, select(later.id))))
    .toMatchObject({ kind: 'refusal', diagnostic: { code: 'activation-condition-unmet' } });
  const ordered = auditCommit(start, answerMoveDraft(summon, select(earlier.id, later.id)));
  const firstLink = auditCommit(ordered, inspectAction(ordered, { kind: 'activation' }).draft);
  const secondLink = auditCommit(firstLink, inspectAction(firstLink, { kind: 'activation' }).draft);
  expect(secondLink.state.chain?.links.map(row => row.link.effect.effectKey))
    .toEqual([first.effectKey, second.effectKey]);
  const plain = auditCommit(start, summon);
  expect(applyNode(plain.state, directActivation(plain.state, source, second), start.catalog))
    .toMatchObject({ ok: false, diagnostic: { code: 'activation-condition-unmet' } });
});

it('[C84.Filter.ChoiceAlternative] [C84.Filter.ChoicePrefix] [C84.Complete.ChoiceFork] chooses another search copy at the original link without changing the baseline', () => {
  const baseline = openFixtureBook(buildZoodiacSuenRoute(), catalog);
  const [point] = valueOf(listBookChoices(baseline, 'node:resolve-search'));
  const fork = valueOf(startChoiceForkDraft(baseline, point));
  const original = instance(baseline.session, suen);
  const replacement = instance(baseline.session, rat, 3);
  const choices = auditRead(fork.editor.session, fork.draft);
  expect(choices.candidates.map(row => row.id)).toContain(replacement);
  expect(choices.candidates.map(row => row.id)).not.toContain(original);
  expect(commitBookDraft(fork.editor, answerMoveDraft(fork.draft, select(original))))
    .toMatchObject({ kind: 'refusal', diagnostic: { code: 'choice-unchanged' } });
  const draft = answerMoveDraft(fork.draft, select(replacement));
  const child = commitDraft(fork.editor, draft);
  const record = child.session.nodes.find(row =>
    row.executable.choiceOrigin?.nodeId === point.nodeId)!.executable;
  const originalNode = baseline.book.nodes[point.nodeId].executable;
  expect(record.parentId).toBe(originalNode.parentId);
  expect(record.choiceOrigin).toMatchObject({ nodeId: point.nodeId, choiceKey: point.choiceKey });
  expect(child.session.state.cards.find(row => row.instanceId === replacement)?.location.zone)
    .toBe('hand');
  expect(baseline.session.state.cards.find(row => row.instanceId === original)?.location.zone)
    .toBe('hand');
  const direct = applyNode(fork.editor.session.state, record, catalog);
  expect(direct).toMatchObject({ ok: true, value: { cards: expect.arrayContaining([
    expect.objectContaining({ instanceId: replacement, location: { zone: 'hand', player: 'self' } }),
  ]) } });
});

it('[C84.Complete.Replace] [C84.Complete.Insert] [C84.Filter.EditPrefix] [C84.Filter.EditPublish] replays the edited action, rechecks its suffix, and rejects a stale publication', () => {
  const initial = editorFor(scene());
  const [source, replacement, spell] = initial.session.state.cards;
  const baseline = commitDraft(initial, draftWith(normal, select(source.instanceId),
    select('monster/self/0')));
  const edit = valueOf(startActionEdit(baseline, 0, 'replace'));
  const change = draftWith(normal, select(replacement.instanceId), select('monster/self/1'));
  const direct = auditCommit(edit.session, change);
  const result = previewActionEdit(edit, change);
  if (result.kind !== 'preview') throw Error(JSON.stringify(result));
  const replaced = valueOf(publishActionEdit(baseline.book, result.preview));
  const open = (book: typeof replaced) => valueOf(openBookBranch(book, baseline.ref.id,
    baseline.session.catalog, baseline.session.getCard));
  expect(open(replaced).session.state).toEqual(direct.state);
  expect(publishActionEdit(replaced, result.preview)).toMatchObject({ ok: false,
    diagnostic: { code: 'edit-preview-stale' } });
  expect(baseline.session.state.cards.find(row => row.instanceId === source.instanceId)?.location)
    .toMatchObject({ zone: 'monster', slot: 0 });

  const insertion = valueOf(startActionEdit(open(replaced), 0, 'insertBefore'));
  const setSpell = draftWith(set, select(spell.instanceId), select('spellTrap/self/0'));
  const inserted = previewActionEdit(insertion, setSpell);
  if (inserted.kind !== 'preview') throw Error(JSON.stringify(inserted));
  const revised = open(valueOf(publishActionEdit(replaced, inserted.preview)));
  expect(revised.session.nodes.map(row => row.executable.lifecycle.kind))
    .toEqual(['procedure', 'pass', 'procedure']);
  expect(revised.session.state.cards.find(row => row.instanceId === spell.instanceId)?.location)
    .toMatchObject({ zone: 'spellTrap', face: 'down' });
  expect(previewActionEdit(insertion, draftWith(set, select(source.instanceId))))
    .toMatchObject({ kind: 'refusal', diagnostic: { code: 'draft-answer-invalid' } });
});

it('[C84.Complete.Landing] [C84.Filter.LandingPhase] [C84.Filter.LandingEffects] separates an executable window response from an unused effect and an open chain', () => {
  const can = definition([], { timing: { opportunity: 'response', phases: ['main1'] } });
  const unused = definition([], { effectKey: 'open-only' });
  const continuous = definition([], { effectKey: 'continuous',
    timing: { opportunity: 'continuous', phases: ['main1'] } });
  const initial = editorFor(withEffects(scene(undefined, undefined, [1]), can, unused, continuous));
  const source = initial.session.state.cards[0];
  expect(recordBookLanding(initial)).toMatchObject({ ok: false, diagnostic: { code: 'empty-route' } });
  const setup = commitDraft(initial, draftWith(normal, select(source.instanceId), select('monster/self/0')));
  const landed = valueOf(recordBookLanding(setup));
  const revision = valueOf(getBookRevision(landed.book, landed.ref));
  expect(landed.session.nodes.map(row => row.executable))
    .toEqual(setup.session.nodes.map(row => row.executable));
  expect(revision.landingFacts?.effects.map(row => [row.source.instanceId, row.effect.effectKey, row.status]))
    .toEqual([[source.instanceId, can.effectKey, 'proven-at-window'],
      [source.instanceId, unused.effectKey, 'unused-in-record']]);
  const state = setup.session.state;
  const premise = { player: 'self', source: { instanceId: source.instanceId,
    location: state.cards.find(row => row.instanceId === source.instanceId)!.location } } as const;
  expect(queryResponseEligibility(state, state.window!, reference(can), initial.session.catalog, premise).kind)
    .toBe('can');
  const active = commitDraft(setup, draftWith({ kind: 'manualActivation', source: source.instanceId,
    description: { domain: 'monster' } }, select('respond'), ...finishManual));
  expect(recordBookLanding(active)).toMatchObject({ ok: false, diagnostic: { code: 'chain-open' } });
});

it('[C84.Question.WindowTiming] [C84.Filter.ActivationWindow] commits either a response at the fixed window or an open activation after a pass', () => {
  const base = scene();
  const origin = base.state.cards[0].instanceId;
  const route = auditCommit(base, draftWith(normal, select(origin), select('monster/self/0')));
  const draft = draftWith({ kind: 'manualActivation', source: origin,
    description: { domain: 'monster' } });
  expect(auditRead(route, draft)).toMatchObject({ kind: 'windowTiming',
    candidates: [{ id: 'respond' }, { id: 'pass' }] });
  const response = auditCommit(route, [select('respond'), ...finishManual].reduce(answerMoveDraft, draft));
  const open = auditCommit(route, [select('pass'), ...finishManual].reduce(answerMoveDraft, draft));
  expect(response.nodes.at(-1)?.executable.lifecycle).toMatchObject({
    kind: 'activate', respondsTo: route.state.window,
  });
  expect(open.nodes.slice(-2).map(row => row.executable.lifecycle.kind)).toEqual(['pass', 'activate']);
  const node = open.nodes.at(-1)!.executable;
  expect(node.lifecycle).not.toHaveProperty('respondsTo');
  expect(applyNode(route.state, { ...node, parentId: route.nodes[0].executable.id }, route.catalog))
    .toMatchObject({ ok: false, diagnostic: { code: 'window-mismatch' } });
});
