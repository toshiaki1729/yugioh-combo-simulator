import { expect, it, vi } from 'vitest';
import * as core from '../../src/core';
import { answerMoveDraft, listBookResponsePoints, openBookBranch, readMoveDraft,
  queryUnwarnedResponses, startWindowForkDraft } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { buildMediusBaselineRoute } from '../fixtures/routes/mediusBaseline';
import { buildZoodiacSuenRoute } from '../fixtures/routes/zoodiacSuen';
import { catalog } from '../fixtures/routes/zoodiacScenario';
import { fixtureCatalog } from './bookMedius';
import { activateResponse, openFixtureBook, question } from './windowForkScene';
import { select } from './draftScene';

const zoodiac = openFixtureBook(buildZoodiacSuenRoute(), catalog);
const medius = openFixtureBook(buildMediusBaselineRoute(), fixtureCatalog);

it('queries the full unwarned list only for the card question, then checks only the selected source', () => {
  const query = vi.spyOn(core, 'queryResponseEligibility');
  try {
    const point = valueOf(listBookResponsePoints(zoodiac))[0];
    const fork = valueOf(startWindowForkDraft(zoodiac, point, []));
    expect(query).toHaveBeenCalledTimes(0);
    question(fork.editor, fork.draft);
    expect(query).toHaveBeenCalledTimes(11);
    const chosen = answerMoveDraft(fork.draft, { kind: 'name', konamiId: 12950 });
    const effects = question(fork.editor, chosen);
    expect(query).toHaveBeenCalledTimes(12);
    const continued = answerMoveDraft(chosen, select(effects.candidates[0].id));
    expect(readMoveDraft(fork.editor.session, continued).kind).toBe('complete');
    expect(query).toHaveBeenCalledTimes(13);
    for (const call of query.mock.calls.slice(11)) {
      expect(call[2].konamiId).toBe(12950);
      expect(call[4].source?.location).toEqual({ zone: 'hand', player: 'opponent' });
    }
  } finally {
    query.mockRestore();
  }
});

it.each([
  { base: zoodiac, window: 'window:send', defined: ['灰流うらら', '無限泡影', '幽鬼うさぎ'] },
  { base: medius, window: 'window:normal-medius', defined: ['無限泡影'] },
])('lists the proven hand responses and checks both Mesena revisions at $window', ({ base, window, defined }) => {
  const point = valueOf(listBookResponsePoints(base)).find(row => row.windowId === window)!;
  const fork = valueOf(startWindowForkDraft(base, point, []));
  const { state, catalog } = fork.editor.session;
  const responses = queryUnwarnedResponses(state, state.window!, catalog, []);
  const mesena = responses.find(row => row.konamiId === 21486)!;
  expect.soft(mesena.effects.map(row => [row.facts.effect.printedLabel, row.facts.effect.revision, row.kind]))
    .toEqual([['①', '4', 'cannot'], ['②', '4', 'cannot']]);
  expect.soft(mesena.kind).toBe('cannot');
  expect(question(fork.editor, fork.draft).cardGroups!.map(group =>
    [group.label, group.candidates.map(row => row.label)]))
    .toEqual([['定義のある誘発', defined], ['名前で探す', []]]);
});

it('groups mixed effects once and replays a remapped hand-or-Set Trap after the Set trial fails', () => {
  const original = catalog.cards.find(row => row.konamiId === 13631)!;
  const keys = new Map<string, string>();
  const effect = original.effects[0];
  for (const key of [effect.effectKey, ...effect.clauses.flatMap(row => [row.key,
    ...row.choices.flatMap(choice => [choice.key, ...(choice.kind === 'option' ? choice.optionKeys : [])])])]) {
    keys.set(key, 'key-' + keys.size);
  }
  const konamiId = 99201;
  const copy = JSON.parse(JSON.stringify(effect, (key, value) => {
    if (key === 'konamiId') return konamiId;
    if (key === 'optionKeys') return [...value].reverse().map(name => keys.get(name));
    // 語彙（hand など）はそのまま保ち、参照と定義のキーだけを差し替える。
    return ['key', 'effectKey', 'choiceKey', 'optionKey', 'clauseKey', 'subjectChoice', 'requiresApplied']
      .includes(key) ? keys.get(value) ?? value : value;
  }));
  const incomplete = { ...copy, effectKey: 'partial', clauses: [], conditions: [], activationContract: undefined };
  const card = { ...original, konamiId, name: '別の罠', effects: [incomplete, copy], previousEffects: [] };
  const partial = { ...card, konamiId: 99202, name: '未確認の罠',
    effects: [{ ...incomplete, konamiId: 99202 }] };
  const extended = valueOf(core.decodeCatalog({ ...catalog, cards: [...catalog.cards, card, partial] }));
  const base = openFixtureBook(buildZoodiacSuenRoute(), extended);
  const point = valueOf(listBookResponsePoints(base))[0];
  const warnings = [21486, 12950, 21486];
  const fork = valueOf(startWindowForkDraft(base, point, warnings));
  const groups = question(fork.editor, fork.draft).cardGroups!;
  expect(groups.map(row => [row.label, row.candidates.map(card => card.konamiId)]))
    .toEqual([['警戒している誘発', [21486, 12950]], ['定義のある誘発', [13631, 11708, konamiId]],
      ['確かめられない誘発', [partial.konamiId]], ['名前で探す', []]]);
  const unresolved = question(fork.editor, answerMoveDraft(fork.draft, { kind: 'name', konamiId: partial.konamiId }));
  expect(unresolved.candidates.map(row => row.id)).toContain('manual');
  expect(unresolved.candidates.find(row => row.id !== 'manual')).toBeDefined();
  const warned = valueOf(startWindowForkDraft(base, point, [partial.konamiId]));
  expect(question(warned.editor, warned.draft).cardGroups!.map(row => row.label))
    .toEqual(['警戒している誘発', '定義のある誘発', '名前で探す']);
  const branch = activateResponse(base, point.nodeId, konamiId, q => {
    if (q.kind === 'effect') return select(q.candidates.find(row => row.id.includes(copy.effectKey))!.id);
    if (q.kind === 'targets') return select(q.candidates[0].id);
  });
  const activation = branch.session.nodes.at(-1)!;
  expect(activation.historical.judgment.status).toBe('合法');
  expect(activation.executable.versions.definitions[0]).toMatchObject({ konamiId, effectKey: copy.effectKey });
  const opened = valueOf(openBookBranch(JSON.parse(JSON.stringify(branch.book)), branch.ref.id,
    extended, () => undefined));
  expect(opened.session.state).toEqual(branch.session.state);
});
