import { testLateReferences } from './lateReferences';
import { FakeRemote } from './syncScene';

testLateReferences(() => new FakeRemote());
