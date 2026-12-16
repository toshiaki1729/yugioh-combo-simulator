import { testOwnerHistory } from './ownerHistory';
import { FakeRemote } from './syncScene';

testOwnerHistory(() => new FakeRemote());
