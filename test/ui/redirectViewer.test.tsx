import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { createDeckDraft } from '../../src/deck';
import { encodeLibrary } from '../../src/library';
import { createFirebaseAccess } from '../../src/storage/firebaseAccess';
import { accountMessages } from '../../src/ui/save/accountMessages';
import { viewerMessages as words } from '../../src/ui/viewer/viewerMessages';
import { createDeckWarningSetting } from '../../src/warnings';
import { valueOf } from '../core/helpers/branchRoute';
import { makeAnnotatedMedius } from '../library/medius';
import { FakeRemote, makeRecords } from '../library/syncScene';
import { createGate } from '../library/adoptionScene';
import { button } from '../routeScreen';
import { changeUser, config, returnFromRedirect, sdk } from './firebaseScene';
import { expectHeading, mountApp, press, seedGuest, watchStore } from './viewerScene';

let remote: FakeRemote;
vi.mock('../../src/storage/firebaseRemote', () => ({ createFirestoreRemote: () => remote }));

afterEach(() => { vi.unstubAllGlobals(); });

function seedAccount() {
  const { book, catalog } = makeAnnotatedMedius();
  const records = valueOf(encodeLibrary({
    environments: [],
    decks: [{ name: '保存済み', draft: createDeckDraft(book.deck.deckId),
      warnings: createDeckWarningSetting(), revision: '1' }],
    routes: [{ id: 'server', title: '保存した展開', book, catalog }],
  }));
  for (const [key, value] of Object.entries(records)) {
    remote.records.set(JSON.stringify(['A', key]), value);
  }
  return catalog;
}

async function leaveGuestViewer() {
  vi.stubGlobal('innerWidth', 375);
  remote = new FakeRemote();
  const { store, calls } = watchStore();
  await seedGuest(store, makeRecords().edit('route', '端末のルート'));
  calls.mockClear();
  const user = userEvent.setup();
  const auth = createFirebaseAccess(config);
  const page = mountApp({ store, auth });
  await press(user, words.openDeckLabel('試験用'));
  await press(user, 'ルートを開く（端末のルート）');
  await expectHeading('端末のルート');
  await press(user, accountMessages.signIn);
  await waitFor(() => expect(sdk.redirect).toHaveBeenCalledOnce());
  expect(localStorage.getItem(`combo-firebase:${config.appId}`)).toBe('redirect');
  return { user, store, calls, auth, page };
}

it('T142: a fresh viewer with no redirect result reopens the guest route and can sign in again',
  async () => {
    const { user, store, calls, page } = await leaveGuestViewer();
    page.unmount();
    sdk.result.mockResolvedValueOnce(null);
    const auth = createFirebaseAccess(config);
    expect(auth.getSnapshot().kind).toBe('restoring');
    mountApp({ store, auth });
    await press(user, words.openDeckLabel('試験用'));
    await press(user, 'ルートを開く（端末のルート）');
    await expectHeading('端末のルート');
    expect(sdk.result).toHaveBeenCalledOnce();
    expect(auth.getSnapshot().kind).toBe('guest');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: words.openEditor })).toBeEnabled();
    await press(user, accountMessages.signIn);
    await waitFor(() => expect(sdk.redirect).toHaveBeenCalledTimes(2));
    expect(sdk.popup).not.toHaveBeenCalled();
    expect(calls).not.toHaveBeenCalled();
    expect(remote.requests).toEqual([]);
  }, 30_000);

it('T142: a successful redirect opens only the server route and comparison with zero viewer writes',
  async () => {
    const { user, store, calls, page } = await leaveGuestViewer();
    page.unmount();
    const catalog = seedAccount();
    const read = vi.spyOn(remote, 'read');
    sdk.auth.currentUser = { uid: 'A' };
    sdk.result.mockResolvedValueOnce({ user: sdk.auth.currentUser });
    const auth = createFirebaseAccess(config);
    expect(auth.getSnapshot().kind).toBe('restoring');
    mountApp({ store, auth, catalog });
    expect(await screen.findByText('サーバーに保存したデータを表示しています')).toBeVisible();
    expect(sdk.result).toHaveBeenCalledOnce();
    expect(read).toHaveBeenCalledWith('A');
    expect(screen.queryByText('試験用')).toBeNull();
    await press(user, words.openDeckLabel('保存済み'));
    expect(screen.queryByText('端末のルート')).toBeNull();
    await press(user, 'ルートを開く（保存した展開）');
    await expectHeading('保存した展開');
    await press(user, '開く（枝（1 本目））');
    await expectHeading('枝（1 本目）');
    await press(user, '無誘発ルートと比べる（枝（1 本目））');
    expect(screen.getByRole('heading', { name: '枝（1 本目）と無誘発ルートの比較' })).toHaveFocus();
    expect(calls).not.toHaveBeenCalled();
    expect(remote.requests).toEqual([]);
  }, 30_000);

it.each(['before', 'after', 'during retry after'])(
  'keeps the account notified %s Back and the subsequent sign-out error on late rejection',
  async order => {
    const first = createGate();
    sdk.redirect.mockImplementationOnce(async () => {
      await first.paused;
      throw new Error('old redirect');
    });
    const { user, auth, calls, store } = await leaveGuestViewer();
    seedAccount();
    if (order !== 'before') await returnFromRedirect();
    if (order === 'during retry after') {
      await press(user, accountMessages.signIn);
      expect(sdk.redirect).toHaveBeenCalledTimes(2);
    }
    // アカウントへの切り替え直後も、読み込みを始める時点で前の一覧を出さない。
    const read = store.read;
    const guestDeckAtRead: boolean[] = [];
    vi.spyOn(store, 'read').mockImplementation((owner, clientId) => {
      if (owner === 'A') guestDeckAtRead.push(!!screen.queryByText('試験用'));
      return read(owner, clientId);
    });
    await act(async () => changeUser({ uid: 'A' }));
    expect(guestDeckAtRead).toEqual([false]);
    if (order !== 'after') {
      expect(button(accountMessages.signOut)).toBeDisabled();
      await returnFromRedirect();
    }
    await screen.findByText(words.server);
    sdk.logout.mockRejectedValueOnce(new Error('sign-out failed'));
    await press(user, accountMessages.signOut);
    expect(await screen.findByText(accountMessages.signOutFailed)).toBeVisible();
    await act(async () => first.release());
    expect(auth.getSnapshot().owner).toBe('A');
    expect(localStorage.getItem(`combo-firebase:${config.appId}`)).toBe('account');
    expect(screen.getByRole('alert')).toHaveTextContent(accountMessages.signOutFailed);
    expect(screen.queryByText(accountMessages.signInFailed)).toBeNull();
    expect(button(accountMessages.signOut)).toBeEnabled();
    expect(screen.queryByText('試験用')).toBeNull();
    await press(user, words.openDeckLabel('保存済み'));
    await press(user, 'ルートを開く（保存した展開）');
    await expectHeading('保存した展開');
    expect(calls).not.toHaveBeenCalled();
    expect(remote.requests).toEqual([]);
  }, 15_000);
