import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it } from 'vitest';
import type { RouteSession } from '../src/moves';
import { idleForm } from '../src/ui/route/moveFormState';
import { RouteSection } from '../src/ui/route/RouteSection';
import { reduceRoute, type RouteWorkspace } from '../src/ui/route/routeWorkspace';
import { fillMonsters, scene } from './moves/scene';

// 効果の入力はまだ画面に無いため、2 体のモンスターを並べた盤面から展開の入力を描く。
function Harness({ session }: { session: RouteSession }) {
  const [route, setRoute] = useState<RouteWorkspace>({ session, startProblem: '', form: idleForm,
    notice: '', landingProblem: '', focus: undefined, serial: 0 });
  function dispatch(action: Parameters<typeof reduceRoute>[1]) {
    setRoute(current => reduceRoute(current, action));
  }
  return <RouteSection route={route} dispatch={dispatch} />;
}

function getZoneRows(heading: string) {
  const zone = screen.getByRole('heading', { name: heading, level: 4 }).parentElement!;
  return [...zone.querySelectorAll(':scope > ul > li')].map(row => row.textContent);
}

it('Xyz Summons with two materials by keyboard and shows them under the monster', async () => {
  const start = scene();
  const [first, second] = start.opening.hand.map(entry => entry.card.instanceId);
  const user = userEvent.setup();
  render(<Harness session={fillMonsters(start, [first, second])} />);
  expect(getZoneRows('モンスターゾーン')).toEqual(['下級ゾーン 1・表側攻撃表示', '下級ゾーン 2・表側攻撃表示']);
  await user.tab();
  expect(screen.getByRole('button', { name: '通常召喚・セットする' })).toHaveFocus();
  await user.tab();
  await user.tab();
  expect(document.activeElement).toHaveTextContent('エクストラデッキから召喚する');
  await user.keyboard('{Enter}');
  await user.keyboard('{ArrowDown}{Tab}{Enter}');
  expect(screen.getByRole('group', { name: 'エクストラデッキからエクシーズ召喚するモンスターを選んでください' }))
    .toBeVisible();
  const source = screen.getAllByRole('radio').find(radio => radio.closest('label')!.textContent!
    .startsWith('エクシーズ'))!;
  expect(source.closest('label')).toHaveTextContent('エクシーズ（2 枚）エクストラデッキ・裏側');
  await user.click(source);
  await user.tab();
  await user.keyboard('{Enter}');
  const materials = within(screen.getByRole('group', { name: '素材にするモンスターを 1〜2 体選んでください' }));
  expect(materials.getAllByRole('checkbox')[0]).toHaveFocus();
  await user.keyboard(' {Tab} {Tab}{Enter}');
  expect(screen.getByRole('group', { name: 'エクシーズを置くゾーンを選んでください' })).toBeVisible();
  await user.keyboard(' {Tab}{Enter}');
  expect(screen.getByRole('group', { name: '表示形式を選んでください' })).toBeVisible();
  await user.keyboard('{ArrowDown}{Tab}{Enter}');
  await user.keyboard('{Enter}');
  expect(screen.getByRole('status')).toHaveTextContent('手順を記録しました');
  const zone = screen.getByRole('heading', { name: 'モンスターゾーン', level: 4 }).parentElement!;
  const monster = zone.querySelector(':scope > ul > li')!;
  expect(monster.querySelector('.ZoneList-name')).toHaveTextContent('エクシーズ');
  expect(monster).toHaveTextContent('ゾーン 1・表側守備表示');
  expect([...monster.querySelectorAll('.ZoneList-material')].map(row => row.textContent))
    .toEqual(['下級素材', '下級素材']);
  expect(screen.getByRole('heading', { name: '墓地', level: 4 }).parentElement)
    .toHaveTextContent('なし');
});
