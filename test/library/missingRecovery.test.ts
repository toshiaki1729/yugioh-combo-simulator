import { it } from 'vitest';
import { checkMissingRecovery, checkQueuedDeletion, deletionCases, missingCard } from './missingRecovery';
import { FakeRemote } from './syncScene';

class MissingCardRemote extends FakeRemote {
  override async read(owner: string) {
    const result = await super.read(owner);
    const { image } = result;
    if (image.revisions[missingCard] === 'seed' && !Object.hasOwn(image.records, missingCard)) {
      image.missing = [missingCard];
    }
    return result;
  }
}

it.each([true, false])('deletes a missing card and restores the backup (offline rename %s)',
  async pendingRename => {
    const remote = new MissingCardRemote();
    await checkMissingRecovery('owner', () => remote, pendingRename, async () => {
      remote.records.delete(JSON.stringify(['owner', missingCard]));
    });
  });

it.each(deletionCases)('refusal, fresh deletion then damage ($outcome, mixed $mixed, later $laterEdit)', async row => {
  const remote = new MissingCardRemote();
  await checkQueuedDeletion('owner', () => remote, async () => {
    remote.records.delete(JSON.stringify(['owner', missingCard]));
  }, row);
});
