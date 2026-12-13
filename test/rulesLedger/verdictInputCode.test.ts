import { expect, it } from 'vitest';
import {
  BASELINE_BRANCH_ID, commitBookAction, commitBookDraft, createRouteBook, getBookRevision,
  getRouteArchive, openBookBranch, recordBookLanding,
} from '../../src/moves';
import { bindBookEditor } from '../../src/moves/bookEditor';
import { inspectAction } from '../moves/chainScene';
import { select } from '../moves/draftScene';
import { valueOf } from '../core/helpers/branchRoute';
import { scene } from '../moves/scene';

// 公開入口に型どおりの診断を渡せる。表のコード一覧にない値を二つ使い、固定値との違いを確かめる。
it('exposes the input diagnostic code on the archive, action, completed draft and landing paths', () => {
  const { deck, opening, catalog, getCard } = scene();
  const book = valueOf(createRouteBook(deck, opening, catalog));
  const editor = valueOf(openBookBranch(book, BASELINE_BRANCH_ID, catalog, getCard));
  const ready = inspectAction(editor.session, { kind: 'procedure', procedure: 'spellTrapSet' }, q =>
    'candidates' in q ? select(q.candidates[0].id) : undefined);
  expect(commitBookDraft(editor, ready.draft).kind).toBe('complete');
  const revision = valueOf(getBookRevision(book, editor.ref));
  const before = structuredClone(book);
  const codes = ['external-a', 'external-b'];
  for (const code of codes) {
    const diagnostic = { code, reason: '分岐元を読み取れません。', path: ['fork'] };
    const repair = { firstActionIndex: 0, suffix: [], suffixProblems: [], label: '', forkProblem: diagnostic };
    const repairing = { ...editor, repair };
    let invoked = false;
    const action = commitBookAction(repairing, session => { invoked = true; return { ok: true, value: session }; });
    const bound = bindBookEditor(book, revision, editor.session, repair);
    expect(commitBookDraft(repairing, ready.draft)).toMatchObject({ kind: 'refusal', diagnostic });
    for (const result of [action, recordBookLanding(repairing), getRouteArchive(bound.session)]) {
      expect(result).toEqual({ ok: false, diagnostic });
      expect(result.ok || result.diagnostic.code).toBe(code);
    }
    expect(invoked).toBe(false);
  }
  expect(recordBookLanding(editor)).toMatchObject({ ok: false, diagnostic: { code: 'empty-route' } });
  expect(book).toEqual(before);
});
