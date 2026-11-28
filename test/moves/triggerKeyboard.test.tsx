import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it } from 'vitest';
import { RouteSection } from '../../src/ui/route/RouteSection';
import { idleForm } from '../../src/ui/route/moveFormState';
import { reduceRoute, type RouteWorkspace } from '../../src/ui/route/routeWorkspace';
import { acceptWithKeyboard, answerWithKeyboard, getChainRows, getRouteStatus, tabUntil } from '../routeScreen';
import { definition, withEffects } from './draftScene';
import { fillMonsters, scene } from './scene';

it('selects another field trigger by keyboard and announces the committed move', async () => {
  const user = userEvent.setup();
  const trigger = definition([], { timing: { phases: ['main1'], opportunity: 'trigger' },
    conditions: [{ kind: 'present', minimum: 1, selector: { side: 'actor', zones: ['monster'] } }] });
  const start = withEffects(scene(), trigger);
  const session = fillMonsters(start, [start.opening.hand[0].card.instanceId]);
  function Harness() {
    const [route, setRoute] = useState<RouteWorkspace>({ session, startProblem: '', form: idleForm,
      notice: '', landingProblem: '', focus: undefined, serial: 0 });
    return <RouteSection route={route} dispatch={action => setRoute(before => reduceRoute(before, action))} />;
  }
  render(<Harness />);
  await tabUntil(user, '通常召喚・セットする');
  await user.keyboard('{Enter}');
  await answerWithKeyboard(user, '通常召喚する');
  await answerWithKeyboard(user, '下級');
  await answerWithKeyboard(user, 'モンスターゾーン 2');
  expect(screen.getByRole('checkbox', { name: /下級の①の効果.*モンスターゾーン 2/ })).toHaveFocus();
  const more = screen.getByRole('checkbox', { name: 'ほかのカードの誘発効果も選ぶ' });
  await user.tab();
  expect(more).toHaveFocus();
  await user.keyboard(' ');
  expect(more).toBeChecked();
  await acceptWithKeyboard(user);
  const existing = screen.getByRole('checkbox', { name: /下級の①の効果.*モンスターゾーン 1/ });
  await user.tab();
  expect(existing).toHaveFocus();
  await user.keyboard(' ');
  expect(existing).toBeChecked();
  await acceptWithKeyboard(user);
  expect(document.activeElement).toHaveTextContent('この内容で記録する');
  await user.keyboard('{Enter}');
  expect(getRouteStatus()).toHaveTextContent('手順を記録しました');
  expect(getChainRows()).toEqual(['下級の①の効果']);
  expect(screen.getByRole('button', { name: '効果を発動する' })).toHaveFocus();
});
