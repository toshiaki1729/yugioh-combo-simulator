import { testSuspendedGuards } from './suspendedGuards';
import { testSuspendedReceipt } from './suspendedReceipt';
import { FakeRemote } from './syncScene';

testSuspendedReceipt(() => new FakeRemote());
testSuspendedGuards(() => new FakeRemote());
