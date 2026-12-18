import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { createMemoryStore, readLibrary, type LibraryStore } from '../../src/library';
import { createFirebaseAccess } from '../../src/storage/firebaseAccess';
import { editorMessages } from '../../src/ui/editorMessages';
import { accountMessages as account } from '../../src/ui/save/accountMessages';
import { viewerMessages } from '../../src/ui/viewer/viewerMessages';
import { createGate } from '../library/adoptionScene';
import { makeRecords } from '../library/syncScene';
import { button } from '../routeScreen';
import { changeUser, config, returnFromRedirect, sdk, showPage } from './firebaseScene';
import { mountApp, press } from './viewerScene';

afterEach(() => { vi.unstubAllGlobals(); });

async function startRedirect(store: LibraryStore) {
  vi.stubGlobal('innerWidth', 375);
  const auth = createFirebaseAccess(config);
  mountApp({ store, auth, mode: 'editor' });
  const partial = await screen.findByRole('radio', { name: '一部のカードだけ登録する' });
  const user = userEvent.setup();
  await press(user, account.signIn);
  await waitFor(() => expect(sdk.redirect).toHaveBeenCalledOnce());
  return { auth, partial, user };
}

async function revisit() {
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await showPage(false);
  await showPage(true);
}

it('T142: focus, visibility and pageshow before departure keep redirect admission closed', async () => {
  const store = createMemoryStore();
  const commit = vi.spyOn(store, 'commit');
  const { auth, partial } = await startRedirect(store);
  await revisit();
  expect(auth.getSnapshot().redirect).toBe('preparing');
  window.dispatchEvent(new Event('pagehide'));
  await showPage(false);
  expect(auth.getSnapshot().redirect).toBe('preparing');
  expect(button(account.signIn)).toBeDisabled();
  expect(button(viewerMessages.openViewer)).toBeDisabled();
  expect(partial).toBeDisabled();
  expect(commit).not.toHaveBeenCalled();
  await returnFromRedirect();
  await waitFor(() => expect(partial).toBeEnabled());
});

it('T142: retry after Back rechecks new input at SDK readiness and preserves the pending popup',
  async () => {
    const store = createMemoryStore();
    const { auth, partial } = await startRedirect(store);
    await returnFromRedirect();
    await waitFor(() => expect(button(account.signIn)).toBeEnabled());
    const write = createGate();
    const popup = createGate();
    const { commit } = store;
    const saving = vi.spyOn(store, 'commit').mockImplementationOnce(async (...args) => {
      await write.paused;
      return commit(...args);
    });
    sdk.popup.mockImplementationOnce(() => popup.paused);
    // 接続済みの SDK でも ready を待つ間に受け付けた入力を保護する。
    fireEvent.click(button(account.signIn));
    fireEvent.click(partial);
    await waitFor(() => expect(sdk.popup).toHaveBeenCalledOnce());
    expect(saving).toHaveBeenCalledOnce();
    expect(sdk.redirect).toHaveBeenCalledOnce();
    expect(auth.getSnapshot().redirect).toBeUndefined();
    await act(async () => write.release());
    await screen.findByText(editorMessages.localOnly);
    expect(readLibrary((await store.readShared(null)).records).decks[0].draft.registration)
      .toBe('partial');
    await revisit();
    await returnFromRedirect();
    await waitFor(() => expect(partial).toBeEnabled());
    expect(button(account.signIn)).toBeDisabled();
    await act(async () => popup.release());
    await waitFor(() => expect(button(account.signIn)).toBeEnabled());
    expect(sdk.popup).toHaveBeenCalledOnce();
  });

it('T142: redirect rejection before account notification preserves sign-out confirmation and failure',
  async () => {
    const store = createMemoryStore();
    const base = await store.read('A', 'tab');
    const saved = await store.commit('A', 'tab', base, makeRecords().records, base.selection, 'x');
    sdk.redirect.mockRejectedValueOnce(new Error('redirect failed'));
    const { auth, user } = await startRedirect(store);
    expect(await screen.findByText(account.signInFailed)).toBeVisible();
    await act(async () => changeUser({ uid: 'A' }));
    await screen.findByText(account.signOut);
    expect(screen.queryByText(account.signInFailed)).toBeNull();
    await press(user, account.signOut);
    const confirmation = await screen.findByRole('group', { name: account.pending });
    await revisit();
    await returnFromRedirect();
    expect(confirmation).toBeVisible();
    expect(sdk.logout).not.toHaveBeenCalled();
    const signOut = createGate();
    sdk.logout.mockImplementationOnce(async () => {
      await signOut.paused;
      throw new Error('sign-out failed');
    });
    await press(user, account.signOut);
    await waitFor(() => expect(sdk.logout).toHaveBeenCalledOnce());
    await revisit();
    await returnFromRedirect();
    expect(confirmation).toBeVisible();
    await waitFor(() => expect(button(account.decline)).toBeEnabled());
    expect(button(account.signOut)).toBeDisabled();
    await act(async () => signOut.release());
    expect(await screen.findByText(account.signOutFailed)).toBeVisible();
    expect(button(account.signOut)).toBeEnabled();
    expect(auth.getSnapshot().owner).toBe('A');
    expect((await store.readShared('A')).pending).toEqual(saved.pending);
  });
