import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it } from 'vitest';
import { branchKey, type BranchId } from '../../../src/core';
import { libraryMessages, readLibrary, recordKey } from '../../../src/library';
import {
  BASELINE_BRANCH_ID, annotateBookBranch, getBookRevision, restoreBookRevision,
} from '../../../src/moves';
import { DamagedRouteSection } from '../../../src/ui/route/DamagedRouteSection';
import { valueOf } from '../../core/helpers/branchRoute';
import { makeDrawHold } from '../../library/drawHold';
import { roundTrip } from '../../library/roundTrip';
import { db } from '../../moves/scene';
import { activateResponse } from '../../moves/windowForkScene';
import { ash, cardDb, openZoodiacBook } from '../../routeBranchScene';
import { getMoveSummaries, getRoute, tabUntil } from '../../routeScreen';

it('marks a restored held draw in the tree when its history and source revision are missing', () => {
  const { held, sent, session } = makeDrawHold({ shouldForkAfterPayment: true });
  const book = valueOf(restoreBookRevision(valueOf(restoreBookRevision(held.book, sent.ref)),
    held.ref));
  const { id, records } = roundTrip(book, session.catalog);
  const revision = valueOf(getBookRevision(book, held.ref.id));
  const key = recordKey('node', id, revision.branch.tip!);
  const row = JSON.parse(records[key]);
  row.value.historical = null;
  const damaged = { ...records, [key]: JSON.stringify(row) };
  delete damaged[recordKey('branch', id, branchKey(held.ref))];
  const [route] = readLibrary(damaged).routes;
  const { rerender } = render(<DamagedRouteSection route={route} branchId={BASELINE_BRANCH_ID}
    onSelectBranch={() => {}} cardDb={db} warned={[]} />);
  const branches = document.querySelectorAll('.BranchTree-row');
  expect(branches[0]).not.toHaveTextContent('確かめ直しが必要');
  expect(branches[1]).toHaveTextContent('確かめ直しが必要');
  expect(branches[1]).not.toHaveTextContent('着地点');
  rerender(<DamagedRouteSection route={route} branchId={held.ref.id}
    onSelectBranch={() => {}} cardDb={db} warned={[]} />);
  expect(getRoute().getByText(libraryMessages['view-unavailable'])).toBeVisible();
  expect(getRoute().getByText('4 手目以降の手順は、確かめ直しが必要です。')).toBeVisible();
  expect(getRoute().getByRole('heading', { name: '盤面' })).toBeVisible();
  expect(document.querySelectorAll('.ResponsePoint')).toHaveLength(3);
});

it('opens a locked branch with the keyboard and keeps recorded marks separate from eligibility', async () => {
  const user = userEvent.setup();
  const child = activateResponse(openZoodiacBook(), 'node:send', ash);
  const book = valueOf(annotateBookBranch(child.book, child.ref.id, { kind: 'mark', marked: true }));
  const { id, records } = roundTrip(book, child.session.catalog);
  const key = recordKey('node', id, child.session.nodes.at(-1)!.executable.id);
  const row = JSON.parse(records[key]);
  row.value.executable = null;
  const [route] = readLibrary({ ...records, [key]: JSON.stringify(row) }).routes;
  function Harness() {
    const [selected, setSelected] = useState<BranchId>(BASELINE_BRANCH_ID);
    return <DamagedRouteSection route={route} branchId={selected}
      onSelectBranch={setSelected} cardDb={cardDb} warned={[ash]} />;
  }
  render(<Harness />);
  const name = '灰流うらら（十二獣モルモラットの①の効果に）';
  const label = `開く（${name}）`;
  expect(getRoute().getByText('このルートには読み取れない記録があるため、この操作はできません。'))
    .toBeVisible();
  expect(getRoute().getByRole('heading', { name: '盤面' })).toBeVisible();
  expect(getRoute().getAllByRole('button')).toEqual([getRoute().getByRole('button', { name: label })]);
  expect(getRoute().getAllByText('この時点で撃てる誘発: 灰流うらら').length).toBeGreaterThan(0);
  await tabUntil(user, label);
  expect(screen.getByRole('button', { name: label })).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(getRoute().getByRole('heading', { name })).toHaveFocus();
  expect(getRoute().getByText(libraryMessages['replay-unavailable'])).toBeVisible();
  expect(getRoute().queryByRole('heading', { name: '盤面' })).toBeNull();
  expect(getMoveSummaries().at(-1)).toBe('灰流うららの①の効果を発動しました。');
  expect(document.querySelector('.ResponsePoint-mark')).toHaveTextContent('マスカン候補');
  expect(getRoute().queryByText(/この時点で撃てる誘発/)).toBeNull();
  expect(getRoute().getAllByRole('button')).toEqual([
    getRoute().getByRole('button', { name: '開く（無誘発ルート）' }),
  ]);
  await tabUntil(user, '開く（無誘発ルート）', true);
  await user.keyboard('{Enter}');
  expect(getRoute().getByRole('heading', { name: '無誘発ルート' })).toHaveFocus();
  expect(getRoute().getByRole('heading', { name: '盤面' })).toBeVisible();
});
