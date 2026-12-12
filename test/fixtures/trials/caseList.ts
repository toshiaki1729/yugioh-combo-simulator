import { readFileSync } from 'node:fs';
import { expect } from 'vitest';
import { applyNode, createInitialState } from '../../../src/core';
import { listBookResponsePoints, listWarnedResponsePoints, recordBookLanding, type BookEditor } from '../../../src/moves';
import { valueOf } from '../../core/helpers/branchRoute';
import { checkClosedWindow } from '../../moves/trialResponses';
import { ash, describe, droll, forkUnmarked, impermanence, ogre, resolution, veiler } from './trialBook';

const report = readFileSync(new URL('./caseList.md', import.meta.url), 'utf8');
export const rows = report.split(/\r?\n/).filter(line => line.startsWith('| T')).map(line => {
  const [id, needs, owner, subject, expected, source, observed, ledger, evidence, screen, control, goal, needsSlices] =
    line.slice(2, -2).split(' | ');
  const trial = id.slice(0, 2);
  const prerequisites = needs === '—' ? [] : needs.split(' ').map(key => trial + '-' + key);
  return { id, trial, prerequisites, owner, subject, expected, source, observed, ledger,
    evidence, screen, control, goal, needsSlices };
});

const cases = new Map(rows.map(row => [row.id, row]));
const codes: Record<string, string> = {
  UC: 'unnamed-cards', RU: 'responded-resolution-unknown', NS: 'move-not-evaluated', TR: 'activation-not-evaluated', AC: 'activation-applicability-unsupported',
  FE: 'field-entry-unsupported', BU: 'binding-unsupported', PR: 'procedure-not-evaluated',
  PD: 'description-processed', OK: 'binding-complete',
};
const warnings: Record<string, number[]> = {
  T1: [ash, impermanence, ogre], T2: [ash, droll], T3: [ash, impermanence, veiler],
};
const symbols = { can: 'Y', cannot: 'N', undecidable: '?', 'manual-only': 'M' };

export function checkPath(editor: BookEditor, tip: string) {
  const { opening, nodes, catalog, getCard } = editor.session;
  const path = [];
  for (let step = cases.get(tip); step; step = cases.get(step.prerequisites[0])) {
    if (path.length >= rows.length) throw Error('Circular prerequisites at ' + step.id);
    path.unshift(step);
  }
  const warned = warnings[tip.slice(0, 2)];
  const points = valueOf(listWarnedResponsePoints(editor.book, editor.ref, warned, catalog, getCard));
  const actual = new Map(points.map(point => [point.nodeId, point]));
  let state = createInitialState(opening);
  let index = 0;
  for (const { executable, historical } of nodes) {
    const result = applyNode(state, executable, catalog, 'commit');
    if (!result.ok) throw Error(tip + JSON.stringify(result.diagnostic));
    state = result.value;
    const kind = executable.lifecycle.kind;
    if (kind === 'pass') continue;
    if (kind !== 'closeChain') {
      const step = path[index++];
      const token = step.observed.split(' ')[0];
      const manual = token.endsWith('*');
      const code = codes[token.replace('*', '')];
      expect(historical.judgment.finding.code, step.id).toBe(code);
      expect(result.judgment?.finding.code ?? codes.NS, step.id).toBe(code);
      const status = { OK: '合法', RU: '情報不足', UC: '情報不足' }[token] ?? '自動判定未対応';
      expect(historical.judgment.status, step.id).toBe(status);
      if (result.judgment) expect(result.judgment.status, step.id).toBe(status);
      if (step.owner === 'T134' && step.goal === 'A') {
        expect(manual, step.id).toBe(false);
        if (token === 'FE') {
          expect(result.judgment?.finding.clauseKey, step.id).toBe('additional-normal-summon');
          expect(executable.lifecycle, step.id).toMatchObject({
            kind: 'activate', link: { effect: { effectKey: 'activate-field-spell' } },
          });
        } else expect(status, step.id).toBe('合法');
      }
      expect(executable.processing.mode === 'manual', step.id).toBe(manual);
      expect(historical.labels.includes('手動処理'), step.id).toBe(manual);
      if (executable.lifecycle.kind === 'activate') {
        const { effect } = executable.lifecycle.link;
        expect(step.subject, step.id).toContain(String(effect.konamiId));
      }
      if (kind === 'resolve' && state.chain?.links.every(link => link.status === 'resolved')) continue;
    }
    const window = cases.get(path[index - 1].id.replace('-S', '-W'))!;
    const point = actual.get(executable.id);
    const vector = point ? point.cards.map(card => symbols[card.kind]).join('') : 'X';
    expect(vector, window.id).toBe(window.observed);
    expect(point?.marked ?? false, window.id).toBe(vector.includes('Y'));
    if (window.trial !== 'T1' && window.owner === 'T130' && window.expected === 'X') {
      const defined = warned.filter(id => catalog.cards.find(card => card.konamiId === id)?.effects.length);
      checkClosedWindow(editor, index - 1, defined, [points]);
    }
    actual.delete(executable.id);
  }
  expect(actual.size, tip).toBe(0);
  expect(index, tip).toBe(path.length);
  expect(state, tip).toEqual(editor.session.state);
}

export function checkBlockedAsh(editor: BookEditor, index: number, prefix: string, tip: string,
  continueAfterClose: (blocked: BookEditor) => BookEditor) {
  const answered = forkUnmarked(editor, index, ash, '12950', true);
  checkPath(answered, prefix);
  const blocked = describe(answered, resolution, '12950');
  const { session } = blocked;
  let state = answered.session.state;
  for (const { executable } of session.nodes.slice(answered.session.nodes.length)) {
    const direct = applyNode(state, executable, session.catalog, 'commit');
    if (!direct.ok) throw Error(JSON.stringify(direct.diagnostic));
    if (executable.lifecycle.kind === 'resolve') {
      expect(direct.judgment?.finding.code).toBe(codes[cases.get(tip)!.observed.split(' ')[0].replace('*', '')]);
      expect(executable.clauses).toMatchObject([{ status: 'skipped', operations: [], nodeId: executable.id }]);
    }
    state = direct.value;
  }
  expect(state).toEqual(session.state);
  expect(state.chain).toBeNull();
  const window = cases.get(tip.replace('-S', '-W'))!;
  expect(window.observed, window.id).toBe('archive blocked');
  const nodeIndex = Object.values(blocked.book.nodes).findIndex(row =>
    row.executable.id === session.nodes.at(-2)!.executable.id);
  expect(nodeIndex, window.id).toBeGreaterThanOrEqual(0);
  const failure = { ok: false, diagnostic: {
    code: 'unexpected-field', path: ['nodes', nodeIndex, 'executable', 'clauses', 0, 'nodeId'],
  } };
  expect(recordBookLanding(blocked), tip).toMatchObject(failure);
  expect(listBookResponsePoints(blocked), window.id).toMatchObject(failure);
  expect(listWarnedResponsePoints(blocked.book, blocked.ref, warnings[window.trial],
    session.catalog, session.getCard), window.id).toMatchObject(failure);
  expect(session.nodes.at(-1)?.historical.landing).toBeUndefined();
  // アーカイブを読む操作が止まっても、手元の盤面では次の操作を入力できる。
  const next = continueAfterClose(blocked);
  expect(next.session.actions.length, window.id).toBeGreaterThan(session.actions.length);
  for (const { executable } of next.session.nodes.slice(session.nodes.length)) {
    state = valueOf(applyNode(state, executable, session.catalog, 'commit'));
  }
  expect(state, window.id).toEqual(next.session.state);
  return blocked;
}
