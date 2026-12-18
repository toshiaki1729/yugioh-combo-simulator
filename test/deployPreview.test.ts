import { describe, expect, it } from 'vitest';
import {
  BUILD_INPUTS, checkHostingDomain, FIREBASE_VARIABLES, findMissingFirebaseVariables, isOnOrigin, isProjectId,
  makeDeployCommand, makeSourceUrl, parseGitHubRepository, readHostingUrl,
} from '../scripts/deployPreview.mjs';

describe('手元から公開するときの確認', () => {
  it.each([
    ['https://github.com/owner/repo.git', 'owner/repo'],
    ['https://github.com/owner/repo', 'owner/repo'],
    ['git@github.com:owner/my.repo.git', 'owner/my.repo'],
    ['ssh://git@github.com/owner/repo.git\n', 'owner/repo'],
  ])('reads the GitHub repository from %j', (remote, expected) => {
    expect(parseGitHubRepository(remote)).toBe(expected);
  });

  it.each(['https://gitlab.com/owner/repo.git', 'https://github.com/owner', ''])(
    'refuses %j as a GitHub repository', remote => {
      expect(parseGitHubRepository(remote)).toBeUndefined();
    });

  it('links the footer to the exact commit, in the same form as the deploy workflow', () => {
    const sha = '0123456789abcdef0123456789abcdef01234567';
    expect(makeSourceUrl('owner/repo', sha)).toBe(`https://github.com/owner/repo/tree/${sha}`);
  });

  it('lists every missing or blank Firebase web configuration value', () => {
    const complete = Object.fromEntries(FIREBASE_VARIABLES.map(name => [name, 'value']));
    expect(findMissingFirebaseVariables(complete)).toEqual([]);
    expect(findMissingFirebaseVariables({ ...complete, VITE_FIREBASE_APP_ID: ' ' }))
      .toEqual(['VITE_FIREBASE_APP_ID']);
    expect(findMissingFirebaseVariables({})).toEqual(FIREBASE_VARIABLES);
  });

  it.each([['combo-simulator-1a2b3', true], ['my-project', true], ['Project', false],
    ['abc', false], ['ends-with-', false], ['has space', false], ['a;rm -rf', false]])(
    'accepts only project IDs (%j is %s)', (value, expected) => {
      expect(isProjectId(value)).toBe(expected);
    });

  it('reads the Hosting URL that firebase deploy prints, with or without terminal colors', () => {
    const output = ['✔  Deploy complete!', '', 'Project Console: https://console.firebase.google.com/x',
      '\u001b[1mHosting URL:\u001b[22m https://my-project-1a2b3.web.app\u001b[39m', ''].join('\n');
    expect(readHostingUrl(output)).toBe('https://my-project-1a2b3.web.app');
    expect(readHostingUrl('Error: deploy failed')).toBeUndefined();
  });

  // firebase-tools 16.0.1 の deploy（lib/deploy/index.js）が最後に出す行の形。
  it('reads the Hosting URL from the closing lines of firebase-tools 16 and compares its domain', () => {
    const output = ['', '\u001b[32m\u001b[1m✔ \u001b[22m\u001b[39m \u001b[1m\u001b[4mDeploy complete!\u001b[24m\u001b[22m',
      '', '\u001b[1mProject Console:\u001b[22m https://console.firebase.google.com/project/my-project/overview',
      '\u001b[1mHosting URL:\u001b[22m https://my-project-1a2b3.web.app', ''].join('\n');
    const hostingUrl = readHostingUrl(output)!;
    expect(hostingUrl).toBe('https://my-project-1a2b3.web.app');
    expect(checkHostingDomain(hostingUrl, 'my-project-1a2b3.web.app')).toBeUndefined();
    expect(checkHostingDomain(hostingUrl, 'my-project.firebaseapp.com'))
      .toContain('VITE_FIREBASE_AUTH_DOMAIN');
  });

  it('deploys only Hosting, to the given project, with the commit SHA as the release message', () => {
    const sha = '0123456789abcdef0123456789abcdef01234567';
    const command = makeDeployCommand({ projectId: 'my-project-1a2b3', sha });
    expect(command).toBe(
      `npx firebase deploy --only hosting --project my-project-1a2b3 --message ${sha}`);
    expect(command.split(' ')).toEqual(expect.arrayContaining(['--only', 'hosting']));
  });

  it('accepts only a commit that an origin branch contains', () => {
    expect(isOnOrigin('  origin/feat/saving\n  origin/HEAD -> origin/master')).toBe(true);
    expect(isOnOrigin('  fork/feat/saving')).toBe(false);
    expect(isOnOrigin('')).toBe(false);
  });

  it('reports a Hosting domain that differs from the sign-in domain', () => {
    expect(checkHostingDomain('https://my-project.web.app', 'my-project.web.app')).toBeUndefined();
    expect(checkHostingDomain('https://my-project-1a2b3.web.app', 'my-project.web.app'))
      .toContain('my-project-1a2b3.web.app');
  });

  it('treats every name Vite loads its configuration from as a build input', () => {
    for (const extension of ['js', 'mjs', 'ts', 'cjs', 'mts', 'cts']) {
      expect(BUILD_INPUTS).toContain(`vite.config.${extension}`);
    }
    expect(BUILD_INPUTS).toEqual(expect.arrayContaining(['index.html', 'public', 'src', 'data']));
  });
});
