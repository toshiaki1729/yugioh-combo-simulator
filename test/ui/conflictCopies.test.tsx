import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import App from '../../src/App';
import { createMemoryStore, parseLibraryExport } from '../../src/library';
import { valueOf } from '../core/helpers/branchRoute';
import { makeRecords } from '../library/syncScene';
import { editorMessages as words } from '../../src/ui/editorMessages';

const loadCards = async () => ({ ok: true as const, value: {
  version: 1, generatedAt: 'test', cards: [],
} });
const loadAuthored = () => ({ ok: true as const, value: { cards: [], evidence: [] } });

it('exports a closed tab’s losing change by keyboard and removes only the confirmed copy', async () => {
  const user = userEvent.setup();
  const store = createMemoryStore();
  const { records, edit } = makeRecords();
  const empty = await store.read(null, 'winner');
  const selection = { ...empty.selection, deckId: 'small' };
  const base = await store.commit(null, 'winner', empty, records, selection, 'seed');
  await store.commit(null, 'winner', base, edit('deck', 'winner'), selection, 'win');
  await store.commit(null, 'lost', base, edit('deck', 'lost'), selection, 'loss');
  await store.commit(null, 'another', base, edit('deck', 'another'), selection, 'another');
  let blob: Blob | undefined;
  const url = vi.spyOn(URL, 'createObjectURL').mockImplementation(value => {
    blob = value as Blob;
    return 'blob:test';
  });
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  try {
    render(<App store={store} clientId="fresh" loadCards={loadCards} loadAuthored={loadAuthored} />);
    expect(await screen.findByText(words.conflictCopies)).toBeVisible();
    // 最初のタブ位置は、ヘッダーの「閲覧」。
    await user.tab();
    await user.tab();
    expect(screen.getByRole('button', { name: words.exportCopy(1) })).toHaveFocus();
    expect(screen.queryByRole('button', { name: words.removeCopy(1) })).toBeNull();
    await user.keyboard('{Enter}');
    expect(click).toHaveBeenCalledOnce();
    expect(valueOf(parseLibraryExport(await blob!.text())).records).toEqual(edit('deck', 'lost'));
    await user.tab();
    const remove = screen.getByRole('button', { name: words.removeCopy(1) });
    expect(remove).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('button', { name: 'やめる' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(remove).toHaveFocus();
    expect(await store.listConflicts(null)).toHaveLength(2);
    await user.keyboard('{Enter}{Tab}{Enter}');
    expect(await screen.findByText(words.copyRemoved)).toHaveFocus();
    expect((await store.listConflicts(null)).map(row => row.id)).toEqual(['another']);
    expect((await store.readShared(null)).records).toEqual(edit('deck', 'winner'));
    await user.tab();
    expect(screen.getByRole('button', { name: words.exportCopy(1) })).toHaveFocus();
  } finally {
    url.mockRestore();
    click.mockRestore();
  }
});
