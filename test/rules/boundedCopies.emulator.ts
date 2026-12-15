import { expect, it } from 'vitest';
import {
  checkBoundedRecovery, checkPendingAtLimit, checkQuotaRefusal, orders, pendingOrders,
} from '../library/boundedScene';
import { makeDevice } from './device';

it.each([false, true])('R5 #4: quota preflight preserves only earlier uncertainty (%s)',
  async earlier => {
    const owner = crypto.randomUUID();
    let stages = 0;
    const { remote } = makeDevice(owner, async () => { stages++; });
    await checkQuotaRefusal(remote, owner, earlier);
    // 最初の登録と別端末の変更のみ。上限を超える変更は仮置きもしない。
    expect(stages).toBe(2);
  });

it.each(orders)('C61: independent edit $edit winner read by $reader tab retains its value and revision',
  async order => {
    const owner = crypto.randomUUID();
    await checkBoundedRecovery(makeDevice(owner).remote, owner, order);
  });

it.each(pendingOrders)('C61: near-limit edits starting with $start are archived by $reader tab',
  async order => {
    const owner = crypto.randomUUID();
    await checkPendingAtLimit(makeDevice(owner).remote, owner, order);
  });
