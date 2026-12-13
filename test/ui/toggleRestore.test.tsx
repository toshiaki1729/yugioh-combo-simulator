import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import App from '../../src/App';
import { createDeckDraft } from '../../src/deck';
import { createMemoryStore, encodeLibrary, openSavedBranch, readLibrary } from '../../src/library';
import {
  annotateBookBranch, BASELINE_BRANCH_ID, compareBookBranch, getBookRevision, recordBookLanding,
} from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { definition, withEffects } from '../moves/draftScene';
import { db, scene } from '../moves/scene';
import { fromSession } from '../moves/selectionScene';
import { playBook } from '../moves/windowForkScene';
import { answerWithKeyboard, button, getMoveSummaries, getRouteStatus, tabUntil } from '../routeScreen';
import { answerByMouse } from '../trialScreenScene';

async function seedLanding(session = scene()) {
  const { deck, opening, catalog, getCard } = session;
  const summoned = playBook(fromSession(session), { kind: 'procedure', procedure: 'normal' },
    { source: opening.hand[0].card.instanceId, slot: 0 });
  const landed = valueOf(recordBookLanding(summoned));
  const book = valueOf(annotateBookBranch(landed.book, BASELINE_BRANCH_ID,
    { kind: 'breakdown', text: '残しておく内訳' }));
  const records = valueOf(encodeLibrary({
    decks: [{ name: '試験', draft: createDeckDraft(deck.deckId), revision: '1',
      warnings: { environmentId: null, additions: [], removals: [] } }],
    routes: [{ id: opening.id, title: '初手', book, catalog }],
    environments: [],
  }));
  const store = createMemoryStore();
  const read = () => store.read(null, 'tab');
  const selection = { deckId: deck.deckId, routeId: opening.id, branchId: BASELINE_BRANCH_ID };
  await store.commit(null, 'tab', await read(), records, selection, 'seed');
  const loadCards = async () => ({ ok: true as const, value: { version: 1,
    generatedAt: db.generatedAt, specialSummonList: db.specialSummonList,
    cards: catalog.cards.map(card => getCard(card.konamiId)!) } });
  function mount() {
    return render(<App store={store} clientId="tab" loadCards={loadCards}
      loadAuthored={() => ({ ok: true, value: catalog })} />);
  }
  return { mount, read, getCard };
}

it('refuses an incompatible restore after undo and a use toggle, then reopens and appends',
  async () => {
    const user = userEvent.setup();
    const { mount, read, getCard } = await seedLanding();
    async function press(name: string) {
      await tabUntil(user, name);
      await user.keyboard('{Enter}');
    }
    const toggle = () => screen.getByRole('checkbox', { name: '1 枚目の下級を使わない' });
    const first = mount();
    await screen.findByRole('button', { name: '最後の操作を取り消す' });
    await press('最後の操作を取り消す');
    await waitFor(() => expect(toggle()).toBeEnabled());
    await tabUntil(user, '1 枚目の下級を使わない', true);
    await user.keyboard(' ');
    await waitFor(() => expect(toggle()).toBeChecked());
    const saved = await read();
    await press('前の版を見る');
    const label = screen.getByRole('button', { name: /^見る（版 2:/u }).getAttribute('aria-label')!;
    await press(label);
    expect(screen.getByRole('region', { name: /^見ている版: 版 2:/u }))
      .toHaveTextContent('残しておく内訳');
    await press('この版に戻す（版 2）');
    expect(getRouteStatus()).not.toHaveTextContent('版 2 に戻しました');
    expect(screen.getByText(/初手で「使わない」と指定した/u)).toBeVisible();
    expect(await read()).toEqual(saved);
    first.unmount();

    mount();
    await screen.findByRole('button', { name: '前の版を見る' });
    expect(toggle()).toBeChecked();
    expect(toggle()).toBeEnabled();
    await press('魔法・罠をセットする');
    await answerWithKeyboard(user, '魔法');
    await answerWithKeyboard(user, '魔法＆罠ゾーン 1');
    await press('この内容で記録する');
    await waitFor(() => expect(getMoveSummaries()).toEqual(['魔法をセットしました。']));
    const [route] = readLibrary((await read()).records).routes;
    const reopened = valueOf(openSavedBranch(route, BASELINE_BRANCH_ID, getCard));
    expect(reopened.session.actions).toHaveLength(1);
  }, 30_000);

it.each(['available', 'reserved'] as const)(
  'restores a compatible landing with the unused trap now %s and compares a fork after reload',
  async use => {
    const user = userEvent.setup();
    const session = withEffects(scene(undefined, undefined, use === 'reserved' ? [] : [3]),
      definition([], { konamiId: 90003, domain: 'spellTrap' }));
    const { mount, read, getCard } = await seedLanding(session);
    const first = mount();
    const archived = valueOf(getBookRevision(readLibrary((await read()).records).routes[0].book,
      BASELINE_BRANCH_ID));
    await user.click(await screen.findByRole('button', { name: '最後の操作を取り消す' }));
    const toggle = () => screen.getByRole('checkbox', { name: '4 枚目の罠を使わない' });
    await waitFor(() => expect(toggle()).toBeEnabled());
    await user.click(toggle());
    await waitFor(() => expect(toggle()).toHaveProperty('checked', use === 'reserved'));
    await user.click(button('前の版を見る'));
    await user.click(screen.getByRole('button', { name: /^見る（版 2:/u }));
    await user.click(button('この版に戻す（版 2）'));
    await waitFor(() => expect(getRouteStatus()).toHaveTextContent('版 2 に戻しました'));
    first.unmount();

    mount();
    await screen.findByRole('heading', { name: '着地点' });
    expect(toggle()).toHaveProperty('checked', use === 'reserved');
    expect(screen.getByRole('textbox', { name: '妨害の内訳' })).toHaveValue('残しておく内訳');
    const [route] = readLibrary((await read()).records).routes;
    const restored = valueOf(getBookRevision(route.book, BASELINE_BRANCH_ID));
    const replay = valueOf(openSavedBranch(route, BASELINE_BRANCH_ID, getCard));
    const fresh = valueOf(getBookRevision(valueOf(recordBookLanding(replay)).book, replay.ref));
    expect(restored.landing?.cards).toEqual(fresh.landing?.cards);
    expect(restored.landingFacts).toEqual(fresh.landingFacts);
    expect(restored.landingFacts?.effects).toHaveLength(use === 'reserved' ? 0 : 1);
    expect(restored.landing?.baseline).toEqual(archived.landing?.baseline);
    expect(restored.branch.notes).toEqual(archived.branch.notes);

    await user.click(screen.getByRole('button', { name: /^自分が別の操作をする枝を作る/u }));
    await user.click(button('魔法・罠をセットする'));
    await answerByMouse(user, '魔法、手札');
    await answerByMouse(user, '魔法＆罠ゾーン 1');
    await user.click(button('この内容で記録する'));
    await waitFor(() => expect(button('着地点を記録する')).toBeEnabled());
    await user.click(button('着地点を記録する'));
    await screen.findByRole('heading', { name: '着地点' });
    const saved = await read();
    const { book } = readLibrary(saved.records).routes[0];
    expect(valueOf(getBookRevision(book, archived.branch))).toEqual(archived);
    expect(valueOf(getBookRevision(book, BASELINE_BRANCH_ID))).toEqual(restored);
    const fork = Object.values(book.revisions).find(row => row.branch.id === saved.selection.branchId)!;
    expect(fork.parent).toEqual(replay.ref);
    const result = valueOf(compareBookBranch(book, fork.branch));
    expect(result.baseline).toEqual({ ...replay.ref, tip: restored.branch.tip });
    expect(result.interruptions.before).toBe('残しておく内訳');
    expect(result.hand?.reserved).toEqual({ added: [], removed: [] });
    expect(result.hand?.available.added.map(card => card.displayName)).toEqual(['下級']);
    expect(result.hand?.available.removed.map(card => card.displayName)).toEqual(['魔法']);
    for (const side of ['before', 'after'] as const) {
      const resources = result.followUps[side]!;
      expect(resources.cards.some(card => card.displayName === '罠')).toBe(use === 'available');
      expect(resources.unusedEffects).toHaveLength(use === 'reserved' ? 0 : 1);
    }
  }, 30_000);
