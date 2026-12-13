import { expect, it } from 'vitest';
import { queryResponseEligibility } from '../../src/core';
import { listBookResponsePoints, startWindowForkDraft, type BookEditor, type DraftRequest,
  type RouteSession } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { respond } from '../core/helpers/handTrapScene';
import { diactorus, fineMelt, graflare, litera } from '../fixtures/routes/artmageScenario';
import { runMedius } from '../fixtures/trials/medius';
import { impermanence, resolution } from '../fixtures/trials/trialBook';
import { expectDraftRefusal, prepareCard } from '../rulesLedger/activationAuditScene';
import { inspectAction } from './chainScene';
import { select } from './draftScene';
import { instance } from './routeChoices';
import { commitDraft, playBook } from './windowForkScene';

function forkAtLanding(editor: BookEditor) {
  const point = valueOf(listBookResponsePoints(editor)).at(-1)!;
  expect(point.nodeId).toBe(editor.session.nodes.at(-1)!.executable.id);
  return valueOf(startWindowForkDraft(editor, point, [impermanence]));
}

function target(route: RouteSession, request: DraftRequest, cid: number, code?: string) {
  const { state, catalog } = route;
  const effect = catalog.cards.find(row => row.konamiId === impermanence)!.effects[0];
  const card = state.cards.find(row => row.instanceId === instance(route, cid))!;
  const before = structuredClone(state);
  const direct = respond(state, effect, catalog, card);
  const attempt = inspectAction(route, request, question => {
    if (question.kind === 'declareName') return { kind: 'name', konamiId: impermanence };
    if (question.kind === 'slot') return select(question.candidates[0].id);
    if (question.kind === 'targets') return select(card.instanceId);
  });
  if (code) {
    expect(direct).toMatchObject({ ok: false, diagnostic: { code } });
    expectDraftRefusal(route, attempt.draft, code);
  } else {
    expect(direct).toMatchObject({ ok: true, judgment: { status: '合法' } });
    expect(attempt.read.kind).toBe('complete');
  }
  expect(state).toEqual(before);
  return attempt.draft;
}

it('T1-S23/S62 protects only Level 6 or lower Artmage targets of the opponent while Fine Melt is active', () => {
  const { baseline, ogre } = runMedius();
  for (const editor of [baseline, ogre]) {
    const fork = forkAtLanding(editor);
    const { session } = fork.editor;
    const { request } = fork.draft;
    const issuer = instance(session, fineMelt);
    const protection = session.state.restrictions.find(row => row.source.instanceId === issuer)!;
    expect(protection).toMatchObject({ player: 'opponent', definition: {
      action: 'activate', appliesTo: 'target', starts: 'fieldEntry', duration: 'whileFaceUp',
    } });
    for (const cid of [graflare, litera]) target(session, request, cid, 'restriction-violated');
    const legal = commitDraft(fork.editor, target(session, request, diactorus));
    expect(legal.session.nodes.at(-1)!.historical.judgment.checkedStates).toContainEqual({
      kind: 'restriction', id: protection.id, startsAt: protection.startsAt,
    });
    const { location } = protection.source;
    if (location.zone !== 'monster') throw Error('Expected Fine Melt in the Monster Zone');
    const faceDown = prepareCard(session, issuer, { ...location, face: 'down', position: 'defense' });
    target(faceDown, request, graflare);
    const reply = commitDraft(fork.editor, target(session, request, fineMelt));
    const negated = forkAtLanding(playBook(reply, resolution));
    const follow = target(negated.editor.session, negated.draft.request, graflare);
    expect(commitDraft(negated.editor, follow).session.nodes.at(-1)!.historical.judgment.status).toBe('合法');

    const onlyProtected = prepareCard(session, instance(session, diactorus),
      { zone: 'extra', player: 'self', face: 'down' });
    const catalog = { ...session.catalog, cards: session.catalog.cards.map(card =>
      card.konamiId === fineMelt ? { ...card, attributes: { ...card.attributes, level: 6 } } : card) };
    const effect = catalog.cards.find(row => row.konamiId === impermanence)!.effects[0];
    const { state } = onlyProtected;
    expect(queryResponseEligibility(state, state.window!, effect, catalog, { player: 'opponent' }))
      .toMatchObject({ kind: 'cannot' });
    target({ ...onlyProtected, catalog }, request, graflare, 'activation-condition-unmet');
  }
}, 15000);
