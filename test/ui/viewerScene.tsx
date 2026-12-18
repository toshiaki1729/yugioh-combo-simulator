import { act, render, screen } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { expect, vi } from 'vitest';
import App, { type AppMode } from '../../src/App';
import type { CardDbLoadResult } from '../../src/carddb/loadCardDb';
import type { Catalog } from '../../src/core';
import { createDeckDraft } from '../../src/deck';
import {
  createMemoryStore, encodeLibrary, type LibraryRecords, type LibraryRemote, type LibraryStore,
} from '../../src/library';
import type { RouteBook } from '../../src/moves';
import { createDeckWarningSetting } from '../../src/warnings';
import { valueOf } from '../core/helpers/branchRoute';
import type { AccountState, FirebaseAccess } from '../../src/storage/firebaseAccess';
import { tabUntil } from '../routeScreen';

export const selection = { deckId: null, routeId: null, branchId: null };

const writes = ['commit', 'select', 'consent', 'settle', 'reconcile', 'startPublication',
  'retainReceipts', 'removeConflict'] as const;

/** 書き込みの呼び出しを数える保存先。読み取りはそのまま元の保存先に渡す。 */
export function watchStore(store: LibraryStore = createMemoryStore()) {
  const watched = { ...store };
  const calls = vi.fn();
  for (const name of writes) {
    const original = store[name] as ((...args: unknown[]) => Promise<unknown>) | undefined;
    if (!original) continue;
    (watched as Record<string, unknown>)[name] = (...args: unknown[]) => {
      calls(name, ...args);
      return original(...args);
    };
  }
  return { store: watched as LibraryStore, calls };
}

/** 保存先に、未ログインの区画として記録を置く。 */
export async function seedGuest(store: LibraryStore, records: LibraryRecords) {
  const base = await store.readShared(null);
  await store.commit(null, 'seed', base, records, selection, 'seed');
}

/** 画面のログインの操作で、指定したアカウントに切り替わる認証。 */
export function createAuth(owner: string, remote: LibraryRemote) {
  let state: AccountState = { kind: 'guest', owner: null };
  const listeners = new Set<() => void>();
  function change(next: string | null) {
    state = next ? { kind: 'account', owner: next, remote } : { kind: 'guest', owner: null };
    for (const listener of listeners) listener();
  }
  const auth: FirebaseAccess = {
    getSnapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    signIn: vi.fn(async () => {
      change(owner);
      return 'ok' as const;
    }),
    signOut: vi.fn(async () => {
      change(null);
      return 'ok' as const;
    }),
  };
  return { auth, switchTo: (next: string | null) => act(async () => change(next)) };
}

interface MountOptions {
  store: LibraryStore;
  catalog?: Catalog;
  auth?: FirebaseAccess;
  remote?: LibraryRemote;
  owner?: string;
  mode?: AppMode;
}

/** アプリ全体を、閲覧画面（既定）か編集画面で開く。 */
export function mountApp({ store, catalog, auth, remote, owner, mode = 'viewer' }: MountOptions) {
  const loadCards = async (): Promise<CardDbLoadResult> => ({ ok: true,
    value: { version: 1, generatedAt: 'test', cards: [] } });
  const loadAuthored = () => ({ ok: true as const,
    value: catalog ?? { cards: [], evidence: [] } });
  return render(<App store={store} clientId="tab" auth={auth} remote={remote} owner={owner}
    loadCards={loadCards} loadAuthored={loadAuthored} initialMode={mode} />);
}

/** Tab でボタンまで進み、Enter で押す。 */
export async function press(user: UserEvent, name: string) {
  await screen.findByRole('button', { name });
  await tabUntil(user, name);
  await user.keyboard('{Enter}');
}

/** 段を移った後、その段の見出しにフォーカスがあることを確かめる。 */
export async function expectHeading(name: string) {
  const heading = await screen.findByRole('heading', { level: 2, name });
  expect(heading).toHaveFocus();
  return heading;
}

/** 1 つのデッキと 1 つのルートの記録。warned はデッキで警戒する誘発。 */
export function encodeRoute(book: RouteBook, catalog: Catalog, warned: readonly number[] = [],
  deckName = '試験用') {
  return valueOf(encodeLibrary({
    environments: [],
    decks: [{ name: deckName, draft: createDeckDraft(book.deck.deckId),
      warnings: { ...createDeckWarningSetting(), additions: [...warned] }, revision: '1' }],
    routes: [{ id: 'route', title: '展開', book, catalog }],
  }));
}

/** 手順の一覧の、操作ごとの表示文。 */
export function readMoveTexts() {
  return [...document.querySelectorAll('.MoveList-action')].map(row => row.textContent);
}
