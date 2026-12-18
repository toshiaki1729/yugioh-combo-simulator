import { testMixedOutcomes } from './mixedOutcomes';
import { FakeRemote } from './syncScene';

testMixedOutcomes(owner => {
  const service = new FakeRemote();
  return { service, async damage(key) { service.records.set(JSON.stringify([owner, key]), ' {'); } };
});
