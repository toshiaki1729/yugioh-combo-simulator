import { expect, it } from 'vitest';
import { recordKey } from '../../src/library';
import {
  collectImage, decodeManifest, InvalidManifestError, listPages, prepareStage, type Manifest,
} from '../../src/storage/firebaseRecords';
import { checkGuardAdmission } from './guardAdmission';
import { FakeRemote } from './syncScene';

checkGuardAdmission(() => new FakeRemote());

it('C64/C68: manifest keeps the last genuine edit across guards but resets it on restoration', () => {
  const key = recordKey('deck', 'small');
  let manifest: Manifest = new Map();
  let index = 0;
  function stage(id: string, value: string, isGuard: boolean) {
    const entries = [{ key, value, baseRevision: manifest.get(key)?.revision ?? null }];
    const result = prepareStage(manifest, entries, () => String(++index), id, isGuard ? [key] : []);
    manifest = decodeManifest(listPages(result.head), result.pages);
    const image = collectImage(manifest, result.records);
    expect(image.revisions[key]).toBe(id);
    expect(image.records[key]).toBe(value);
    return image.editRevisions?.[key] ?? id;
  }
  expect(stage('original', 'first', false)).toBe('original');
  expect(stage('S', 'first', true)).toBe('original');
  expect(stage('T', 'first', true)).toBe('original');
  expect(stage('edit', 'second', false)).toBe('edit');
  expect(stage('restore', 'first', false)).toBe('restore');
  expect(stage('U', 'first', true)).toBe('restore');
});

it.each(['', null, 5])('refuses an invalid manifest edit revision %j', edit => {
  const values = [[recordKey('deck', 'small'), 'guard', 'doc', edit]];
  expect(() => decodeManifest(['page'], new Map([['page', JSON.stringify(values)]])))
    .toThrow(InvalidManifestError);
});
