import { expect, it } from 'vitest';
import { createCardDb } from '../../src/carddb';
import { assembleCatalog } from '../../src/catalog/assembleCatalog';
import { applyNode, CURRENT_EVALUATOR_VERSION, type CardDefinition, type EffectDefinition, type SummonMethod } from '../../src/core';
import { answerMoveDraft, commitBookDraft, getBookBranchName, getBookRevision, listBookIntroducedCardIds,
  listBookResponsePoints, openBookBranch, queryUnwarnedResponses, recordBookLanding, rejudgeBookRevision, renameBookBranch, startWindowForkDraft,
  undoBookAction, type BookEditor } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { describeResponsePoint } from '../../src/moves/responsePoints';
import { buildZoodiacSuenRoute } from '../fixtures/routes/zoodiacSuen';
import { catalog, ram } from '../fixtures/routes/zoodiacScenario';
import { inspectAction } from './chainScene';
import { select } from './draftScene';
import { instance } from './routeChoices';
import { activateResponse, checkLanding, openFixtureBook, playBook, question } from './windowForkScene';

const fixture = buildZoodiacSuenRoute();
const trap = 99778, spell = 99777, mesena = 21486;
const cardDb = createCardDb({ version: 1, generatedAt: 'test', cards: [
  { konamiId: trap, name: '検証用の罠', kinds: ['trap'], property: 'normal' },
  { konamiId: spell, name: '検証用の魔法', kinds: ['spell'], property: 'normal' },
  { konamiId: mesena, name: 'アルトメギア・メセナ－覚醒－', kinds: ['trap'], property: 'normal' },
] });
const empty = { cards: [], evidence: [] };
const getBaseDefinition = (cid: number) => assembleCatalog([cid], cardDb, empty).catalog.cards[0];

function manualCardActivation(cid: number, initial = openFixtureBook(fixture, catalog, cardDb.getCard),
  resolveBase = getBaseDefinition, windowId = 'window:wildbow') {
  const point = valueOf(listBookResponsePoints(initial)).find(row => row.windowId === windowId)!;
  const fork = valueOf(startWindowForkDraft(initial, point, [], resolveBase));
  const selection = question(fork.editor, fork.draft, cardDb.search).search!(cardDb.getCard(cid)!.name)[0];
  const action = inspectAction(fork.editor.session, fork.draft.request, q => {
    switch (q.kind) {
      case 'declareName': return { kind: 'name', konamiId: selection.konamiId! };
      case 'effect': return select('manual');
      case 'option': return select('sendToGraveyard');
      case 'slot': return select(q.candidates[0].id);
      case 'position': return select('spellTrap');
      case 'manualClause': return select('finish');
      case 'manualNotes': return { kind: 'notes', notes: { playerChoice: '確認しました。', evidenceNote: '本文を確認しました。' } };
    }
  });
  return { read: action.read, result: commitBookDraft(fork.editor, action.draft) };
}

it('resolves a searched Trap, cleans it up, and reopens the landed branch from the book CIDs', () => {
  const { result } = manualCardActivation(trap);
  if (result.kind !== 'complete') throw Error(JSON.stringify(result));
  expect(result.editor.session.nodes.at(-1)).toMatchObject({
    executable: { processing: { mode: 'manual', evidenceNote: '本文を確認しました。' } },
    historical: { judgment: { status: '自動判定未対応' } },
  });
  const ended = checkLanding(playBook(result.editor, { kind: 'resolution' }));
  const card = ended.session.state.cards.find(c => c.identity.kind === 'known' && c.identity.konamiId === trap)!;
  expect(card.location).toEqual({ zone: 'graveyard', player: 'opponent' });
  const book = JSON.parse(JSON.stringify(ended.book));
  const cids = listBookIntroducedCardIds(book);
  expect(cids).toEqual([trap]);
  const assembled = assembleCatalog(cids, cardDb, catalog).catalog;
  const reopened = valueOf(openBookBranch(book, ended.ref.id, assembled, cardDb.getCard));
  expect(reopened.session.state).toEqual(ended.session.state);
  expect(reopened.session.nodes.at(-1)?.historical.landing).toEqual(ended.session.nodes.at(-1)?.historical.landing);
});

it('refuses a searched Set-only Trap without publishing and preserves the prior replay judgment', () => {
  const editor = openFixtureBook(fixture, catalog, cardDb.getCard);
  const original = JSON.stringify(editor.book);
  expect(manualCardActivation(mesena, editor).result).toMatchObject({
    kind: 'refusal', diagnostic: { code: 'trap-hand-method-excluded' },
  });
  expect(JSON.stringify(editor.book)).toBe(original);
  const partial = { ...catalog, cards: catalog.cards.filter(row => row.konamiId !== mesena) };
  const recorded = manualCardActivation(mesena, openFixtureBook(fixture, partial, cardDb.getCard)).result;
  if (recorded.kind !== 'complete') throw Error(JSON.stringify(recorded));
  const session = recorded.editor.session;
  const before = session.actions.at(-1)!.before;
  const node = session.nodes.at(-1)!.executable;
  for (const evaluator of ['3', '4', '5']) {
    const legacy = { ...node, versions: { ...node.versions, evaluator } };
    expect(applyNode(before, legacy, catalog, 'replay')).toMatchObject({
      ok: true, judgment: { status: '自動判定未対応', finding: { code: 'description-processed' } },
    });
    expect(applyNode(before, legacy, catalog)).toMatchObject({
      ok: false, diagnostic: { code: 'trap-hand-method-excluded' },
    });
  }
});

it('reopens a landed manual Trap recorded with the current evaluator after it gains a Set-only definition', () => {
  const partial = { ...catalog, cards: catalog.cards.filter(card => card.konamiId !== mesena) };
  const recorded = manualCardActivation(mesena, openFixtureBook(fixture, partial, cardDb.getCard)).result;
  if (recorded.kind !== 'complete') throw Error(JSON.stringify(recorded));
  const session = recorded.editor.session;
  const { executable, historical } = session.nodes.at(-1)!;
  expect(executable.versions).toMatchObject({ evaluator: CURRENT_EVALUATOR_VERSION, definitions: [] });
  expect(historical.judgment.status).toBe('自動判定未対応');
  const landed = checkLanding(playBook(recorded.editor, { kind: 'resolution' }));
  const book = JSON.parse(JSON.stringify(landed.book));
  const reopened = valueOf(openBookBranch(book, landed.ref.id, catalog, cardDb.getCard));
  expect(reopened.session.nodes).toEqual(landed.session.nodes);
  expect(reopened.session.state).toEqual(landed.session.state);
  const before = session.actions.at(-1)!.before;
  expect(applyNode(before, executable, catalog, 'replay')).toMatchObject({
    ok: true, judgment: { status: historical.judgment.status, finding: { code: 'description-processed' } },
  });
  expect(applyNode(before, executable, catalog)).toMatchObject({
    ok: false, diagnostic: { code: 'trap-hand-method-excluded' },
  });
  expect(valueOf(rejudgeBookRevision(book, landed.ref, catalog)).manual).toContainEqual({
    nodeId: executable.id, status: 'not-verifiable',
  });
});

it('accepts manual evidence only while an off-field continuous permission remains possible', () => {
  for (const zone of ['graveyard', 'monster'] as const) {
    const provider: EffectDefinition = { konamiId: ram, effectKey: 'permission', domain: 'monster',
      revision: '1', printedLabel: null, usage: [], evidenceIds: [], clauses: [],
      timing: { phases: ['main1'], opportunity: 'continuous' },
      conditions: [{ kind: 'present', minimum: 1, selector: { side: 'actor', zones: [zone], relation: 'effectSource' } }] };
    const cards = catalog.cards.map(card => card.konamiId === ram ? { ...card, effects: [...card.effects, provider] } : card);
    const configured = { ...catalog, cards };
    const editor = openFixtureBook(fixture, configured, cardDb.getCard);
    const point = valueOf(listBookResponsePoints(editor)).find(point => point.windowId === 'window:wildbow')!;
    const { state } = valueOf(startWindowForkDraft(editor, point, [])).editor.session;
    expect(state.cards.find(card => card.identity.kind === 'known' && card.identity.konamiId === ram)?.location.zone).toBe('graveyard');
    const answer = queryUnwarnedResponses(state, state.window!, configured, []).find(card => card.konamiId === mesena);
    const { result } = manualCardActivation(mesena, editor);
    if (zone === 'graveyard') {
      expect(answer?.kind).toBe('undecidable');
      if (result.kind !== 'complete') throw Error(result.kind === 'refusal' ? result.diagnostic.code : result.kind);
      expect(result.editor.session.nodes.at(-1)).toMatchObject({
        executable: { processing: { mode: 'manual', evidenceNote: '本文を確認しました。' } },
        historical: { judgment: { status: '自動判定未対応' } },
      });
    } else {
      expect(answer?.kind).toBe('cannot');
      expect(result).toMatchObject({ kind: 'refusal', diagnostic: { code: 'trap-hand-method-excluded' } });
    }
  }
});

it('keeps an external permission undecidable after a manually resolved source has left the field', () => {
  const prior = manualCardActivation(trap).result;
  if (prior.kind !== 'complete') throw Error(JSON.stringify(prior));
  const resolved = playBook(prior.editor, { kind: 'resolution' });
  const state = resolved.session.state;
  expect(state.cards.filter(card => card.owner === 'opponent').map(card => card.location.zone)).toEqual(['graveyard']);
  expect(queryUnwarnedResponses(state, state.window!, catalog, []).find(row => row.konamiId === mesena))
    .toMatchObject({ kind: 'undecidable', effects: [
      { kind: 'undecidable', code: 'trap-hand-method-unknown' }, { kind: 'cannot' },
    ] });
  const manual = manualCardActivation(mesena, resolved, getBaseDefinition, state.window!.id).result;
  if (manual.kind !== 'complete') throw Error(JSON.stringify(manual));
  expect(manual.editor.session.nodes.at(-1)?.historical.judgment.status).toBe('自動判定未対応');
});

it('refuses the searched Normal Spell at preview and commit both before and after reopening', () => {
  const editor = openFixtureBook(fixture, catalog, cardDb.getCard);
  const spellCatalog = assembleCatalog([spell], cardDb, catalog).catalog;
  for (const baseline of [editor, valueOf(openBookBranch(JSON.parse(JSON.stringify(editor.book)),
    editor.ref.id, spellCatalog, cardDb.getCard))]) {
    const original = JSON.stringify(baseline.book);
    const { read, result } = manualCardActivation(spell, baseline);
    expect(read).toMatchObject({ kind: 'refusal', diagnostic: { code: 'effect-timing-invalid' } });
    expect(result).toMatchObject({ kind: 'refusal', diagnostic: { code: 'effect-timing-invalid' } });
    expect(JSON.stringify(baseline.book)).toBe(original);
  }
  // 基礎情報がなかった旧下書きと同じ、通常魔法を相手の手札から発動した記録を作る。
  const old = manualCardActivation(spell, editor, cid => ({ ...getBaseDefinition(cid), attributes: {} }));
  if (old.result.kind !== 'complete') throw Error(JSON.stringify(old.result));
  const stored = JSON.parse(JSON.stringify(old.result.editor.book));
  expect(listBookIntroducedCardIds(stored)).toEqual([spell]);
  expect(openBookBranch(stored, old.result.editor.ref.id, spellCatalog, cardDb.getCard))
    .toMatchObject({ ok: false, diagnostic: { code: 'effect-timing-invalid' } });
  expect(openBookBranch(stored, editor.ref.id, spellCatalog, cardDb.getCard).ok).toBe(true);
});

it('refuses a searched card when its base definition is unavailable', () => {
  const editor = openFixtureBook(fixture, catalog, cardDb.getCard);
  const original = JSON.stringify(editor.book);
  const point = valueOf(listBookResponsePoints(editor))[0];
  for (const lookup of [undefined, () => getBaseDefinition(spell)]) {
    const fork = valueOf(startWindowForkDraft(editor, point, [], lookup));
    const draft = answerMoveDraft(fork.draft, { kind: 'name', konamiId: trap });
    expect(commitBookDraft(fork.editor, draft)).toMatchObject({
      kind: 'refusal', diagnostic: { code: 'response-card-data-missing' },
    });
    expect(JSON.stringify(editor.book)).toBe(original);
  }
});

it.each([false, true])('drops the undone response name through continuation and landing (renamed %s)', renamed => {
  const base = openFixtureBook(fixture, catalog);
  let child = activateResponse(base, 'node:send', 12950);
  if (renamed) child = valueOf(openBookBranch(valueOf(renameBookBranch(child.book, child.ref.id, '別の応手')),
    child.ref.id, catalog, child.session.getCard));
  function checkName(editor: BookEditor) {
    const revision = valueOf(getBookRevision(editor.book, editor.ref));
    expect(revision.derivedName).toBeUndefined();
    expect(getBookBranchName(revision)).toBe(renamed ? '別の応手' : '枝');
  }
  const undone = valueOf(undoBookAction(child));
  checkName(undone);
  const continued = playBook(undone, { kind: 'resolution' }, { cards: { send: instance(undone.session, ram) } });
  checkName(continued);
  expect(continued.session.state.cards.find(card => card.instanceId === instance(undone.session, ram))?.location.zone)
    .toBe('graveyard');
  checkName(valueOf(recordBookLanding(continued)));
});

it.each(([undefined, [], ['monster'], ['spell'], ['trap']] as const).map(kinds => ({ kinds })))(
  'offers manual descriptions consistent with catalog kinds $kinds', ({ kinds }) => {
    const card: CardDefinition = { konamiId: 99123, name: '検証用', attributes: kinds ? { kinds } : {},
      revision: '1', effects: [], evidenceIds: [], aliases: [] };
    const base = openFixtureBook(fixture, { ...catalog, cards: [...catalog.cards, card] });
    const fork = valueOf(startWindowForkDraft(base, valueOf(listBookResponsePoints(base))[0], []));
    const named = answerMoveDraft(fork.draft, { kind: 'name', konamiId: card.konamiId });
    const q = question(fork.editor, answerMoveDraft(named, select('manual')));
    if (kinds?.[0] === 'monster') expect(q.kind).toBe('manualClause');
    else {
      expect(q.kind).toBe('option');
      const expected = ['sendToGraveyard', 'stayOnField', 'effect'];
      if (!kinds?.length) expected.push('monster');
      expect(q.candidates.map(row => row.id)).toEqual(expected);
    }
  });

it('names each of the eight recorded summon methods in the response point and branch timing', () => {
  const editor = openFixtureBook(fixture, catalog);
  const node = editor.book.nodes['node:wildbow'];
  const names: Record<SummonMethod, string> = {
    normal: '通常召喚', special: '特殊召喚', fusion: '融合召喚', synchro: 'シンクロ召喚',
    xyz: 'エクシーズ召喚', link: 'リンク召喚', pendulum: 'ペンデュラム召喚', ritual: '儀式召喚',
  };
  for (const method of Object.keys(names) as SummonMethod[]) {
    const clauses = node.executable.clauses.map(clause => ({ ...clause,
      operations: clause.operations.map(op => op.kind === 'summon'
        ? { kind: op.kind, card: op.card, to: op.to, materials: op.materials, method } : op) }));
    const description = `十二獣ワイルドボウの${names[method]}後に`;
    expect(describeResponsePoint(editor.session, { ...node, executable: { ...node.executable, clauses } },
      editor.session.state)).toEqual({ description, branchTiming: description });
  }
});
