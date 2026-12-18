import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

function readText(relativePath: string) {
  return readFileSync(new URL(`../${relativePath}`, import.meta.url), 'utf8');
}

// 手元の公開（npx firebase）と CI の公開（deploy.yml）が、同じ版の Firebase CLI を使うことを確かめる。
describe('Firebase CLI の版', () => {
  it('pins the deploy workflow to the version the lockfile installs', () => {
    const lock = JSON.parse(readText('package-lock.json'));
    const locked: string = lock.packages['node_modules/firebase-tools'].version;
    const pinned = /^\s*firebaseToolsVersion:\s*(\S+)\s*$/mu
      .exec(readText('.github/workflows/deploy.yml'))?.[1];
    expect(pinned).toBe(locked);
    expect(JSON.parse(readText('node_modules/firebase-tools/package.json')).version).toBe(locked);
  });
});
