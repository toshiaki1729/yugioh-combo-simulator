import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { ResponsePointRow } from '../../src/ui/route/ResponsePointRow';
import type { CardResponseAnswer, WarnedResponsePoint } from '../../src/moves';
import { fixtureCatalog } from '../moves/bookMedius';

it('[C85.Consumer.MarkText] names the proven card, exposes the missing fact, and leaves the fork operable', async () => {
  const window = { kind: 'afterProcedure', id: 'window:audit' } as const;
  const missing = { code: 'trap-hand-method-unknown', path: ['source'],
    reason: 'この罠を手札から発動できるか分かりません。' };
  function answer(konamiId: number, kind: 'can' | 'cannot' | 'undecidable'): CardResponseAnswer {
    const effect = fixtureCatalog.cards.find(card => card.konamiId === konamiId)!.effects[0];
    const facts = { effect, window, player: 'opponent' as const, phase: 'main1' as const,
      firstPlayer: 'self' as const, windowEvents: [],
      source: { zone: 'hand', player: 'opponent' } as const, assumedInHand: true,
      conditions: effect.conditions, usage: effect.usage, uses: [],
      respondedLink: undefined, respondedActivationChoices: undefined };
    const checked: CardResponseAnswer['effects'][number] = kind === 'can'
      ? { kind, code: 'response-available', reason: '', missingFacts: [], facts: { ...facts, clauses: [] } }
      : { kind, code: missing.code, reason: missing.reason,
        diagnostic: { ...missing, status: kind === 'undecidable' ? '情報不足' : '条件を満たさない' },
        missingFacts: kind === 'undecidable' ? [missing] : [], facts };
    return { konamiId, kind, effects: [checked] };
  }
  const point: WarnedResponsePoint = { branch: { id: 'branch:audit', revision: '1' },
    firstPlayer: 'self',
    nodeId: 'node:audit', windowId: window.id, description: '応答時点', branchTiming: '応答時点',
    marked: true, cards: [answer(12950, 'can'), answer(13631, 'undecidable'), answer(11708, 'cannot')] };
  const dispatch = vi.fn();
  const session = { catalog: fixtureCatalog, getCard: () => undefined };
  const { rerender } = render(<ResponsePointRow point={point} session={session} problem="" dispatch={dispatch} />);
  expect(screen.getByText('この時点で撃てる誘発: 灰流うらら')).toBeVisible();
  expect(screen.queryByText(/幽鬼うさぎ/)).not.toBeInTheDocument();
  const user = userEvent.setup();
  await user.tab();
  const summary = screen.getByText('確かめられない誘発');
  expect(summary).toHaveFocus();
  expect(summary.closest('details')).not.toHaveAttribute('open');
  expect(screen.getByText(/無限泡影.*この罠を手札から発動できるか分かりません。/)).toBeInTheDocument();
  await user.tab();
  expect(screen.getByRole('button', { name: /相手の手札誘発を受ける枝を作る/ })).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(dispatch).toHaveBeenCalledWith({ type: 'fork', nodeId: point.nodeId, windowId: window.id });
  rerender(<ResponsePointRow point={{ ...point, marked: false, cards: point.cards.slice(1) }}
    session={session} problem="" dispatch={dispatch} />);
  expect(screen.queryByText(/この時点で撃てる誘発/)).not.toBeInTheDocument();
});
