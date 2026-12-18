import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import App from '../../src/App';
import { editorMessages as words } from '../../src/ui/editorMessages';
import { prepareMixedAssignment } from '../library/mixedOutcomes';
import { FakeRemote } from '../library/syncScene';

const loadCards = async () => ({ ok: true as const, value: {
  version: 1, generatedAt: 'test', cards: [],
} });
const loadAuthored = () => ({ ok: true as const, value: { cards: [], evidence: [] } });

it('review 5 #2 C54: keyboard retry sends only D2→E while the displayed rename stays unsaved',
  async () => {
    const user = userEvent.setup();
    const owner = 'account';
    const service = new FakeRemote();
    const { store, remote, client, independent, submitted } =
      await prepareMixedAssignment(owner, service);
    client.close();
    render(<App store={store} remote={remote} owner={owner} clientId="A"
      loadCards={loadCards} loadAuthored={loadAuthored} />);
    const displayed = await screen.findByRole('combobox', { name: words.deck });
    expect(displayed).toHaveDisplayValue('控えの名前');
    expect(await screen.findByText(words.outcome.unsubmitted)).toBeVisible();
    expect(await screen.findByText(words.outcome.uncertain)).toBeVisible();
    expect(screen.queryByText(words.saved)).toBeNull();
    expect(screen.getByText(`未保存（${words.conflict}${words.reasons.offline}）`)).toBeVisible();
    const retry = screen.getByRole('button', { name: words.retry });
    for (let i = 0; i < 10 && document.activeElement !== retry; i++) await user.tab();
    expect(retry).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(await screen.findByText(`未保存（${words.conflict}）`)).toHaveFocus();
    expect(screen.queryByRole('button', { name: words.retry })).toBeNull();
    expect(screen.queryByText(words.saved)).toBeNull();
    expect(displayed).toHaveDisplayValue('控えの名前');
    expect(await store.listConflicts(owner)).toMatchObject([{ id: 'rename', outcome: 'unsubmitted' }]);
    expect(submitted).toEqual(['assignment-1', 'assignment-2', 'assignment-3', 'assignment-3']);
    expect((await service.read(owner)).image.records).toEqual(independent);
  });
