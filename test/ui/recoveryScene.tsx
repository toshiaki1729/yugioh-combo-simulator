import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect } from 'vitest';
import App from '../../src/App';
import { recordKey, type LibraryRemote } from '../../src/library';
import { BASELINE_BRANCH_ID } from '../../src/moves';
import { editorMessages as words } from '../../src/ui/editorMessages';
import { makeRecords, setupClient } from '../library/syncScene';

export const owner = 'A';
export const deck = recordKey('deck', 'small');
export const card = recordKey('card', 'route', '90001');
export const size = () => screen.getByRole('spinbutton', { name: 'メインデッキの枚数' });
export const button = (name: string) => screen.getByRole('button', { name });
export const chooseHand = '手札を指定する';
const loadCards = async () => ({ ok: true as const, value: {
  version: 1, generatedAt: 'test', cards: [],
} });
const loadAuthored = () => ({ ok: true as const, value: { cards: [], evidence: [] } });

export function pause() {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  return { wait, release: () => act(async () => release()) };
}

export async function prepareEditor() {
  const { store, client, remote, read } = setupClient();
  const { records } = makeRecords();
  function withSize(total: number) {
    const row = JSON.parse(records[deck]);
    row.value.draft.registration = 'partial';
    row.value.draft.partialMainSize = total;
    return { ...records, [deck]: JSON.stringify(row) };
  }
  await client.open(owner);
  const initial = await client.consent(true);
  const saved = await client.save(initial, withSize(40), initial.selection);
  expect(saved.refusal).toBeUndefined();
  await client.whenIdle();
  const base = await read();
  expect(base.pending.map(row => [row.id, row.error])).toEqual([]);
  expect(base.revisions[deck]).toBe('tab-1');
  async function publishWinner() {
    const result = await remote.publish(owner, { id: 'device', entries: [
      { key: deck, value: withSize(41)[deck], baseRevision: base.revisions[deck] },
    ] });
    expect(result.kind).toBe('acknowledged');
  }
  const user = userEvent.setup();
  async function reach(target: HTMLElement) {
    for (let i = 0; i < 30 && document.activeElement !== target; i++) await user.tab();
    expect(target).toHaveFocus();
  }
  async function confirmRecovery() {
    await reach(button(words.loadWinner));
    await user.keyboard('{Enter}');
    expect(screen.getByText(words.confirmRecovery)).toBeVisible();
    expect(document.activeElement).toHaveAccessibleName('やめる');
    await user.tab();
    expect(button(words.confirmWinner)).toHaveFocus();
    await user.keyboard('{Enter}');
  }
  function mount(adapter: LibraryRemote = remote) {
    client.close();
    return render(<App store={store} remote={adapter} owner={owner} clientId="tab"
      loadCards={loadCards} loadAuthored={loadAuthored} />);
  }
  const submitted = () => remote.requests.map(row => row.change.id);
  return { store, client, remote, base, read, user, reach, mount, submitted, withSize,
    publishWinner, confirmRecovery };
}

export async function prepareDamage(consent = true) {
  const editor = await prepareEditor();
  const { base, client, remote, reach, user } = editor;
  if (!consent) await client.consent(false);
  const selection = { deckId: 'small', routeId: 'route', branchId: BASELINE_BRANCH_ID };
  const damaged = { ...base.records, [card]: ' { ' };
  await client.save(base, damaged, selection);
  await client.whenIdle();
  const before = await editor.read();
  expect(before.pending.map(row => row.id)).toEqual(['tab-2']);
  // 公開済みのカードも読み取れず、公開版に戻った後は改めて削除を確認する。
  remote.records.set(JSON.stringify([owner, card]), '{?');
  async function deleteRoute() {
    await reach(button(words.removeRoute));
    await user.keyboard('{Enter}');
    const group = within(screen.getByRole('group', { name: words.removeRoute }));
    expect(group.getByRole('button', { name: 'やめる' })).toHaveFocus();
    await user.tab();
    expect(group.getByRole('button', { name: '削除する' })).toHaveFocus();
    await user.keyboard('{Enter}');
  }
  return { ...editor, before, deleteRoute };
}
