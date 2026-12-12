import { expect } from 'vitest';
import { createCardDb, type CardData } from '../../../src/carddb';
import { assembleCatalog } from '../../../src/catalog/assembleCatalog';
import { addCard, convertDeckDraft, createDeckDraft, setRegistration } from '../../../src/deck';
import { createSpecifiedPicks, makeSpecifiedOpening, pickOpeningCard } from '../../../src/opening';
import { annotateBookBranch, BASELINE_BRANCH_ID, createRouteBook, openBookBranch,
  listWarnedResponsePoints, startWindowForkDraft, type BookEditor, type DraftRequest } from '../../../src/moves';
import { catalog } from '../../core/helpers/artmageScene';
import { valueOf } from '../../core/helpers/branchRoute';
import { unwrap } from '../../opening/fixtures';
import { inspectAction } from '../../moves/chainScene';
import { select } from '../../moves/draftScene';
import { instance } from '../../moves/routeChoices';
import { checkLanding, commitDraft, playBook } from '../../moves/windowForkScene';
import { academy, beast, burnish, diactorus, fineMelt, graflare, litera, maecenas, medius } from '../routes/artmageScenario';

export const nervedo = 22520, maiden = 22138, terminus = 22565, vidrium = 22519;
export const ash = 12950, impermanence = 13631, ogre = 11708, veiler = 8933, droll = 9279;
export const resolution = { kind: 'resolution' } as const;
const main = [medius, beast, academy, graflare, burnish, maecenas, litera, fineMelt, nervedo, terminus, vidrium];
const extra = [diactorus, maiden];
export const ordinary = 90001, prohibiting = 90002;
const cards: CardData[] = [
  { konamiId: ordinary, name: 'Ordinary', kinds: ['spell'], property: 'quickPlay' },
  { konamiId: prohibiting, name: 'Prohibiting', kinds: ['spell'], property: 'quickPlay' },
  ...catalog.cards.map(({ konamiId, name, attributes }): CardData => ({
    konamiId, name, kinds: [attributes.kinds![0]], monsterTypes: attributes.monsterTypes as CardData['monsterTypes'],
    level: attributes.level, property: konamiId === academy ? 'field' : undefined,
  })),
  { konamiId: terminus, name: '絶解なる獄神門－テルミナス', kinds: ['spell'], property: 'normal' },
  { konamiId: vidrium, name: '混絶獄神ヴィードリウム', kinds: ['monster'], level: 12,
    monsterTypes: ['special', 'pendulum', 'effect'], race: '天使族', attribute: 'dark' },
  { konamiId: veiler, name: 'エフェクト・ヴェーラー', kinds: ['monster'], monsterTypes: ['effect', 'tuner'] },
  { konamiId: droll, name: 'ドロール＆ロックバード', kinds: ['monster'], monsterTypes: ['effect'] },
];
const database = createCardDb({ version: 1, generatedAt: '2026-12-12T00:00:00Z', cards });
const trialCatalog = assembleCatalog([...main, ...extra, veiler, droll, ordinary, prohibiting], database, catalog).catalog;

export function openTrial(available: number[], reserved: number[]) {
  let draft = setRegistration(createDeckDraft('artmage-terminus-vidrium'), 'partial');
  const controls = available.filter(id => id === ordinary || id === prohibiting);
  for (const id of [...main, ...extra, ...controls]) {
    draft = addCard(draft, extra.includes(id) ? 'extra' : 'main', database.getCard(id)!);
  }
  const converted = convertDeckDraft(draft, database.getCard);
  if (!converted.ok) throw Error(JSON.stringify(converted.problems));
  const deck = converted.value;
  let picks = createSpecifiedPicks(deck);
  for (const konamiId of [...available, ...reserved]) {
    picks = unwrap(pickOpeningCard(deck, picks, { kind: 'card', konamiId }, database.getCard,
      available.includes(konamiId) ? 'available' : 'reserved'));
  }
  const { opening } = unwrap(makeSpecifiedOpening(deck, picks, 'trial-' + available[0]));
  const book = valueOf(createRouteBook(deck, opening, trialCatalog));
  return valueOf(openBookBranch(book, BASELINE_BRANCH_ID, trialCatalog, database.getCard));
}

export function land(editor: BookEditor, text: string) {
  const landed = checkLanding(editor);
  const book = valueOf(annotateBookBranch(landed.book, landed.ref.id, { kind: 'breakdown', text }));
  return valueOf(openBookBranch(book, landed.ref.id, editor.session.catalog, editor.session.getCard));
}

export function findCard(editor: BookEditor, cid: number) {
  return editor.session.state.cards.find(card => card.instanceId === instance(editor.session, cid))!;
}

export function activate(editor: BookEditor, cid: number, effect: string, timing: 'respond' | 'pass' = 'pass') {
  return playBook(editor, { kind: 'activation', source: instance(editor.session, cid) }, { effect, timing });
}

export function describe(editor: BookEditor, request: DraftRequest, reason: string, timing: 'pass' | 'respond' = 'pass') {
  const notes = { playerChoice: reason, evidenceNote: reason };
  const action = inspectAction(editor.session, request, question => {
    if (question.kind === 'manualNotes') return { kind: 'notes', notes };
    if (question.kind === 'windowTiming') return select(timing);
    if (question.kind === 'slot') return select(question.candidates[0].id);
    if (question.kind === 'position') return select('pendulum');
    if (question.kind === 'manualClause') return select('finish');
  });
  const next = commitDraft(editor, action.draft);
  const step = next.session.nodes.slice(editor.session.nodes.length).find(row => row.executable.processing.mode === 'manual');
  expect(step?.historical.labels).toContain('手動処理');
  return next;
}

export function forkUnmarked(editor: BookEditor, index: number, cid: number, reason: string, shouldUseDefinition = false) {
  const { session } = editor;
  const point = valueOf(listWarnedResponsePoints(editor.book, editor.ref, [cid], session.catalog, session.getCard))[index];
  expect(point.marked).toBe(false);
  const fork = valueOf(startWindowForkDraft(editor, point, [cid]));
  if (shouldUseDefinition) {
    const defined = inspectAction(fork.editor.session, fork.draft.request, question => {
      if (question.kind === 'declareName') return { kind: 'name', konamiId: cid };
      if (question.kind === 'effect') return select(question.candidates[0].id);
    });
    return playBook(commitDraft(fork.editor, defined.draft), resolution);
  }
  const notes = { playerChoice: reason, evidenceNote: reason };
  const action = inspectAction(fork.editor.session, fork.draft.request, question => {
    if (question.kind === 'declareName') return { kind: 'name', konamiId: cid };
    if (question.kind === 'effect') return select('manual');
    if (question.kind === 'manualNotes') return { kind: 'notes', notes };
    if (question.kind === 'manualClause') return select(question.candidates.some(c => c.id === 'remove') ? 'finish' : 'move');
    if (question.kind === 'destination') return select('graveyard');
    if (question.kind === 'operand') return select(question.candidates.find(c => c.card?.instanceId === question.source?.instanceId)!.id);
    if (question.kind === 'moveCause') return select('cost');
    if (question.kind === 'moveReason') return select(cid === ash ? 'discard' : 'send');
  });
  const paid = commitDraft(fork.editor, action.draft);
  expect(paid.session.nodes.at(-1)?.executable).toMatchObject({ actor: 'opponent', processing: { mode: 'manual', playerChoice: cid === veiler ? '8933 / 22138' : reason },
    clauses: [{ operations: [{ kind: 'move', cause: 'cost', reason: cid === ash ? 'discard' : 'send',
      to: { zone: 'graveyard', player: 'opponent' } }] }] });
  return describe(paid, resolution, reason);
}
