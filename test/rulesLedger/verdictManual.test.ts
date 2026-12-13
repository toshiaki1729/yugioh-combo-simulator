import { expect, it } from 'vitest';
import { applyNode, recheckManualCommitment, recheckManualNode, type ExecutableNode } from '../../src/core';
import { answerMoveDraft, startMoveDraft, type DraftAnswer } from '../../src/moves';
import { confirm } from '../moves/chainScene';
import { select } from '../moves/draftScene';
import { prepareVerdictProcedures } from './verdictProcedureScene';

const { route, normal } = prepareVerdictProcedures();
const source = route.opening.hand[0].card.instanceId;
const request = startMoveDraft({ kind: 'manualActivation', source, description: { domain: 'monster' } });
const answers: DraftAnswer[] = [select('move'), select('discard'), select('cost'), select(source),
  select('finish'), { kind: 'notes', notes: { playerChoice: '手札から捨てます。',
    evidenceNote: '手元のカードの記載を参照しました。' } }];

function recordActivation() {
  return confirm(route, answers.reduce(answerMoveDraft, request)).nodes[0];
}

it('[V83.recordManualProcessing.recordManualProcessing.describePlayerProcessing.1] keeps the undefined effect unverified after recording a valid cost', () => {
  const { state, catalog } = route;
  const before = structuredClone(state);
  const record = recordActivation();
  expect(record.historical.judgment).toMatchObject({
    status: '自動判定未対応', origin: 'manual', finding: { code: 'description-processed' },
  });
  const direct = applyNode(state, record.executable, catalog);
  expect(direct).toMatchObject({
    ok: true, judgment: { status: '自動判定未対応', origin: 'manual',
      finding: { code: 'description-processed', path: ['processing'] } },
    value: { cards: expect.arrayContaining([expect.objectContaining({
      instanceId: source, location: { zone: 'graveyard', player: 'self' },
    })]) },
  });
  expect(state).toEqual(before);
});

it('[V83.playerDescribed.checkPlayerDescription.failNode.2] refuses a description submitted as automatic', () => {
  const { executable } = recordActivation();
  const { state, catalog } = route;
  const before = structuredClone(state);
  const automatic = { ...executable, processing: { mode: 'automatic' as const } };
  expect(applyNode(state, automatic, catalog)).toMatchObject({
    ok: false, status: '自動判定未対応', diagnostic: { code: 'description-needs-manual', path: ['processing'] },
  });
  expect(state).toEqual(before);
});

it('[V83.recordManualProcessing.recordManualProcessing.failNode.2] validates the manual commitment owner [V83.recordManualProcessing.recordManualProcessing.failNode.3] [V83.recordManualProcessing.recordManualProcessing.failNode.4]', () => {
  const { executable } = recordActivation();
  const { state, catalog } = route;
  const { processing } = executable;
  if (processing.mode !== 'manual') throw new Error('Expected manual processing');
  const before = structuredClone(state);
  const rows: [Partial<Extract<ExecutableNode['processing'], { mode: 'manual' }>>, (string | number)[]][] = [
    [{ committedAt: 'node:other' }, ['committedAt']],
    [{ playerChoice: ' ' }, ['playerChoice']],
    [{ evidenceNote: ' ' }, ['evidenceNote']],
    [{ evidenceIds: ['missing'] }, ['evidenceIds', 0]],
  ];
  for (const [changes, suffix] of rows) {
    const candidate = { ...executable, processing: { ...processing, ...changes } };
    expect(applyNode(state, candidate, catalog)).toMatchObject({
      ok: false, status: 'ルール上不可能', diagnostic: {
        code: 'manual-record-invalid', path: ['processing', ...suffix],
      },
    });
    expect(state).toEqual(before);
  }
});

it('[V83.recheckManualNode.recheckManualNode.object.1] distinguishes automatic, described and missing manual records [V83.recheckManualNode.recheckManualNode.object.2] [V83.recheckManualNode.recheckManualCommitment.object.1]', () => {
  const { executable } = recordActivation();
  expect(recheckManualNode(normal, route.catalog)).toMatchObject({ status: 'automatic', nodeId: normal.id });
  expect(recheckManualNode(executable, route.catalog)).toMatchObject({
    status: 'not-verifiable', nodeId: executable.id,
  });
  expect(recheckManualCommitment([executable], 'node:other', route.catalog))
    .toEqual({ committedAt: 'node:other', status: 'unrecorded', nodes: [] });
});
