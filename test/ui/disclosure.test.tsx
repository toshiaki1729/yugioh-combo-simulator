import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import App from '../../src/App';
import { createMemoryStore, readLibrary } from '../../src/library';
import type { FirebaseAccess } from '../../src/storage/firebaseAccess';
import { accountMessages as words } from '../../src/ui/save/accountMessages';
import { editorMessages } from '../../src/ui/editorMessages';
import { FakeRemote, makeRecords, setupClient } from '../library/syncScene';
import { tabUntil } from '../routeScreen';

async function setup() {
  const user = userEvent.setup();
  const remote = new FakeRemote();
  const store = createMemoryStore();
  const { records, edit } = makeRecords();
  const empty = await store.read(null, 'tab');
  const guest = await store.commit(null, 'tab', empty, records, empty.selection, 'guest');
  const state = { kind: 'account', owner: 'A', remote } as const;
  const auth: FirebaseAccess = {
    getSnapshot: () => state, subscribe: () => () => {},
    signIn: vi.fn(), signOut: vi.fn(async () => 'failed' as const),
  };
  const mount = () => render(<App auth={auth} store={store} clientId="tab"
    loadCards={async () => ({ ok: true, value: { version: 1, generatedAt: 'test', cards: [] } })}
    loadAuthored={() => ({ ok: true, value: { cards: [], evidence: [] } })} />);
  async function press(name: string) {
    const target = await screen.findByRole('button', { name });
    await tabUntil(user, name);
    expect(target).toHaveFocus();
    await user.keyboard('{Enter}');
  }
  return { store, remote, mount, press, guest, edit };
}

it('declines, reloads and reopens the disclosure without uploading, then leaves guest data local',
  async () => {
    const { store, remote, mount, press, guest } = await setup();
    const read = vi.spyOn(remote, 'read');
    const page = mount();
    await press(words.decline);
    expect(screen.getByRole('button', { name: words.reopen })).toHaveFocus();
    const user = userEvent.setup();
    await press('デッキの名前を変える');
    await user.keyboard('{Control>}a{/Control}Local{Enter}');
    const local = await store.readShared('A');
    expect(local.consent).toBe(false);
    expect(readLibrary(local.records).decks[0].name).toBe('Local');
    page.unmount();
    mount();
    await press(words.decline);
    await press(words.reopen);
    expect(screen.getByRole('button', { name: words.start })).toHaveFocus();
    expect(read).not.toHaveBeenCalled();
    expect(remote.requests).toHaveLength(0);
    await press(words.start);
    await press(words.leave);
    expect(screen.getByText(words.left)).toHaveFocus();
    await screen.findByText(editorMessages.saved);
    expect((await remote.read('A')).image.records).toEqual(local.records);
    expect((await store.readShared(null)).records).toEqual(guest.records);
    await press(words.signOut);
    expect(await screen.findByRole('alert')).toHaveTextContent(words.signOutFailed);
  });

it('loads a previously saved account before adopting a conflicting guest library as copies',
  async () => {
    const { store, remote, mount, press, guest, edit } = await setup();
    const original = edit('deck', 'クラウド');
    const { client } = setupClient(createMemoryStore(), remote, 'device');
    await client.open('A');
    const base = await client.consent(true);
    await client.save(base, original, base.selection);
    await client.whenIdle();
    client.close();
    mount();
    await press(words.start);
    expect(await screen.findByRole('button', { name: words.move })).toHaveFocus();
    expect((await store.readShared('A')).records).toEqual(original);
    await press(words.move);
    await screen.findByText(words.moved);
    await waitFor(() => expect(screen.getByText(editorMessages.saved)).toBeVisible());
    const moved = (await remote.read('A')).image.records;
    expect(moved).toMatchObject(original);
    const library = readLibrary(moved);
    expect(library.decks.map(deck => deck.name)).toEqual([
      'クラウド', readLibrary(guest.records).decks[0].name,
    ]);
    expect(new Set(library.routes.map(route => route.book.deck.deckId)).size).toBe(2);
    expect((await store.readShared(null)).records).toEqual({});
  });

it('refuses to move a guest snapshot another tab removed while the prompt was open', async () => {
  const { store, remote, mount, press, guest } = await setup();
  mount();
  await press(words.start);
  await screen.findByText(words.moveQuestion);
  await store.commit(null, 'other', guest, {}, guest.selection, 'remove');
  await press(words.move);
  expect(await screen.findByRole('alert')).toHaveTextContent(words.guestChanged);
  expect(remote.requests).toHaveLength(0);
  expect((await store.readShared('A')).records).toEqual({});
});

it('keeps the guest if another tab removed an identical account record before the move', async () => {
  const { store, remote, mount, press, guest } = await setup();
  const { client } = setupClient(store, remote, 'other');
  await client.open('A');
  const base = await client.consent(true);
  await client.save(base, guest.records, base.selection);
  await client.whenIdle();
  mount();
  await screen.findByText(words.moveQuestion);
  const saved = await store.readShared('A');
  await client.save(saved, {}, saved.selection);
  await client.whenIdle();
  await press(words.move);
  await screen.findByText(words.moveFailed);
  expect((await store.readShared(null)).records).toEqual(guest.records);
  client.close();
});

it('does not detach a losing tab when a clean tab signs in to a changed account', async () => {
  const { remote, store, mount, guest, edit } = await setup();
  const { client } = setupClient(store, remote, 'winner');
  await client.open('A');
  const empty = await client.consent(true);
  await client.save(empty, guest.records, empty.selection);
  await client.whenIdle();
  const original = await store.readShared('A');
  await client.save(original, edit('deck', '先着'), original.selection);
  await client.whenIdle();
  const losing = await store.commit('A', 'loser', original, edit('deck', '後着'),
    original.selection, 'loser');
  expect(losing.isLocalConflict).toBe(true);
  const device = setupClient(createMemoryStore(), remote, 'device').client;
  await device.open('A');
  await device.consent(true);
  const loaded = await device.loadWinner();
  if (loaded.kind !== 'loaded') throw new Error(loaded.code);
  await device.save(loaded.snapshot, edit('deck', '別の端末'), original.selection);
  await device.whenIdle();
  expect(readLibrary((await remote.read('A')).image.records).decks[0].name).toBe('別の端末');
  mount();
  await screen.findByText(words.readFailed);
  expect(await store.read('A', 'loser')).toMatchObject({
    isLocalConflict: true, records: losing.records,
  });
  device.close();
  client.close();
});
