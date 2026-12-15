import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import App from '../../src/App';
import type { CardDbLoadResult } from '../../src/carddb/loadCardDb';
import { createMemoryStore, readLibrary } from '../../src/library';
import { tabToField } from '../routeScreen';

const cards: CardDbLoadResult = {
  ok: true, value: { version: 1, generatedAt: 'test', cards: [] },
};
const loadAuthored = () => ({ ok: true as const, value: { cards: [], evidence: [] } });
const partial = { name: '一部のカードだけ登録する' };
const draw = { name: 'ランダムに 5 枚引く' };
const current = { name: '現在の初手' };

it.each(['loading', 'failed'])('cannot create an unnamed opening with card data in the %s state',
  async state => {
    const user = userEvent.setup();
    const store = createMemoryStore();
    const random = vi.fn(() => 0);
    let finish!: (result: CardDbLoadResult) => void;
    const pending = new Promise<CardDbLoadResult>(resolve => { finish = resolve; });
    render(<App store={store} clientId="one" loadCards={() => pending}
      loadAuthored={loadAuthored} random={random} />);
    await screen.findByRole('radio', partial);
    await tabToField(user, 'すべてのカードを登録する');
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('radio', partial)).toBeChecked();
    if (state === 'failed') {
      await act(async () => finish({ ok: false, code: 'card-db-http-error',
        reason: 'cards.ja.json を読み込めませんでした（HTTP 404）。' }));
    }
    const randomButton = screen.getByRole('button', draw);
    const specifiedButton = screen.getByRole('button', { name: '手札を指定する' });
    await user.click(randomButton);
    expect(random).not.toHaveBeenCalled();
    expect(screen.queryByText('初手を作りました')).toBeNull();
    const snapshot = await store.read(null, 'one');
    expect(readLibrary(snapshot.records).routes).toHaveLength(0);
    for (const button of [randomButton, specifiedButton]) {
      expect(button).toBeDisabled();
      expect(button).toHaveAccessibleDescription('カードデータの読み込みが終わると、初手を作れます');
    }
    if (state === 'loading') {
      await act(async () => finish(cards));
      expect(specifiedButton).toBeEnabled();
      expect(randomButton).toBeEnabled();
      await user.click(randomButton);
      expect(random).toHaveBeenCalledTimes(5);
      expect(readLibrary((await store.read(null, 'one')).records).routes).toHaveLength(1);
    }
  });

it('focuses a new opening without skipping the route selector on reload or route switch',
  async () => {
    const user = userEvent.setup();
    const store = createMemoryStore();
    const random = vi.fn(() => 0);
    const app = <App store={store} clientId="one" loadCards={async () => cards}
      loadAuthored={loadAuthored} random={random} />;
    const page = render(app);
    await user.click(await screen.findByRole('radio', partial));
    await user.click(screen.getByRole('button', draw));
    expect(screen.getByRole('heading', current)).toHaveFocus();
    await user.click(screen.getByRole('button', { name: '引き直す' }));
    expect(screen.getByRole('heading', current)).toHaveFocus();
    page.unmount();
    render(app);
    const routes = await screen.findByRole('combobox', { name: 'ルート' });
    expect(screen.getByRole('heading', current)).not.toHaveFocus();
    for (let i = 0; i < 10 && document.activeElement !== routes; i++) await user.tab();
    expect(routes).toHaveFocus();
    expect(routes).toHaveDisplayValue('ルート 2');
    await user.selectOptions(routes, 'ルート 1');
    expect(routes).toHaveFocus();
    expect(routes).toHaveDisplayValue('ルート 1');
    expect(random).toHaveBeenCalledTimes(10);
  });
