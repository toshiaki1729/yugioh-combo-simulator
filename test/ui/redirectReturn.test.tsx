import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AppMode } from '../../src/App';
import { createMemoryStore, readLibrary } from '../../src/library';
import { createFirebaseAccess } from '../../src/storage/firebaseAccess';
import { editorMessages } from '../../src/ui/editorMessages';
import { accountMessages as words } from '../../src/ui/save/accountMessages';
import { viewerMessages } from '../../src/ui/viewer/viewerMessages';
import { createGate } from '../library/adoptionScene';
import { makeRecords } from '../library/syncScene';
import { button, tabToField } from '../routeScreen';
import { config, returnFromRedirect, sdk } from './firebaseScene';
import { expectHeading, mountApp, press, seedGuest, watchStore } from './viewerScene';

const marker = `combo-firebase:${config.appId}`;

beforeEach(() => { vi.stubGlobal('innerWidth', 375); });
afterEach(() => { vi.unstubAllGlobals(); });

async function startRedirect(mode: AppMode, shouldReject = false) {
  const user = userEvent.setup();
  const local = createMemoryStore();
  await seedGuest(local, makeRecords().edit('route', '端末のルート'));
  const { store, calls } = watchStore(local);
  const commit = vi.spyOn(store, 'commit');
  const auth = createFirebaseAccess(config);
  const first = createGate();
  sdk.redirect.mockImplementationOnce(async () => {
    await first.paused;
    if (shouldReject) throw new Error('old redirect');
  });
  mountApp({ mode, store, auth });
  await screen.findByText(editorMessages.localOnly);
  await press(user, words.signIn);
  await waitFor(() => expect(sdk.redirect).toHaveBeenCalledOnce());
  const switchMode = mode === 'viewer' ? viewerMessages.openEditor : viewerMessages.openViewer;
  expect(button(switchMode)).toBeDisabled();
  expect(button(words.signIn)).toBeDisabled();
  return { auth, user, store, commit, calls, first, switchMode };
}

for (const mode of ['viewer', 'editor'] as const) {
  it.each(['pending', 'resolved'])(
    `restarts redirect from the same ${mode} after Back with the SDK %s`, async settlement => {
      const { first, user, switchMode, auth } = await startRedirect(mode);
      if (settlement === 'resolved') await act(async () => first.release());
      expect(button(switchMode)).toBeDisabled();
      expect(button(words.signIn)).toBeDisabled();
      await returnFromRedirect();
      expect(auth.getSnapshot().redirect).toBeUndefined();
      expect(localStorage.getItem(marker)).toBeNull();
      expect(button(switchMode)).toBeEnabled();
      expect(button(words.signIn)).toBeEnabled();
      await press(user, words.signIn);
      expect(sdk.redirect).toHaveBeenCalledTimes(2);
      expect(sdk.popup).not.toHaveBeenCalled();
    });
}

it('switches modes and edits the guest route once after Back', async () => {
  const { user, store, commit, calls } = await startRedirect('viewer');
  await returnFromRedirect();
  await press(user, viewerMessages.openDeckLabel('試験用'));
  await press(user, 'ルートを開く（端末のルート）');
  await expectHeading('端末のルート');
  expect(calls).not.toHaveBeenCalled();
  await press(user, viewerMessages.openEditor);
  await press(user, 'ルートを開く（端末のルート）');
  await press(user, 'ルートの名前を変える');
  expect(screen.getByRole('textbox', { name: 'ルートの名前' })).toHaveFocus();
  await user.keyboard('変更後{Enter}');
  await screen.findByText('ルートの名前を変えました');
  expect(commit).toHaveBeenCalledOnce();
  expect(readLibrary((await store.readShared(null)).records).routes[0].title).toBe('変更後');
  await press(user, viewerMessages.openViewer);
  await press(user, viewerMessages.openDeckLabel('試験用'));
  await press(user, 'ルートを開く（変更後）');
  await expectHeading('変更後');
  expect(commit).toHaveBeenCalledOnce();
}, 15_000);

it.each([
  ['resolves', 'abandoned'], ['rejects', 'abandoned'],
  ['resolves', 'rejected'], ['rejects', 'rejected'],
])('keeps attempt 2 locked when attempt 1 %s until attempt 2 is %s', async (late, outcome) => {
  const { first, auth, user, store, commit } = await startRedirect('editor', late === 'rejects');
  await returnFromRedirect();
  const second = createGate();
  sdk.redirect.mockImplementationOnce(async () => {
    await second.paused;
    throw new Error('current redirect');
  });
  await press(user, words.signIn);
  expect(sdk.redirect).toHaveBeenCalledTimes(2);
  await act(async () => first.release());
  expect(auth.getSnapshot()).toMatchObject({ kind: 'guest', owner: null, redirect: 'preparing' });
  expect(localStorage.getItem(marker)).toBe('redirect');
  expect(screen.queryByRole('alert')).toBeNull();
  expect(button(words.signIn)).toBeDisabled();
  expect(button(viewerMessages.openViewer)).toBeDisabled();
  const partial = screen.getByRole('radio', { name: '一部のカードだけ登録する' });
  expect(partial).toBeDisabled();
  await user.click(partial);
  expect(commit).not.toHaveBeenCalled();
  expect(partial).not.toBeChecked();
  if (outcome === 'abandoned') {
    await returnFromRedirect();
    expect(screen.queryByRole('alert')).toBeNull();
  } else {
    await act(async () => second.release());
    expect(screen.getByRole('alert')).toHaveTextContent(words.signInFailed);
  }
  expect(localStorage.getItem(marker)).toBeNull();
  expect(button(words.signIn)).toBeEnabled();
  await tabToField(user, 'すべてのカードを登録する');
  await user.keyboard('{ArrowRight}');
  expect(commit).toHaveBeenCalledOnce();
  expect(commit.mock.calls[0][0]).toBeNull();
  expect(readLibrary((await store.readShared(null)).records).decks[0].draft.registration)
    .toBe('partial');
});
