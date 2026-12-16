import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  KEY_FILE_KIND, KEY_FILE_NAME, listDirectoryFiles, listRepositoryFiles, makeGitEnvironment,
  scanDiffLines, scanFiles, scanHistory, scanHistoryNames, scanText, type SecretFinding,
} from '../scripts/scanSecrets.mjs';

// 検査の対象にこのファイルも含まれるので、見本の文字列は実行時に組み立てる。
const keyHeader = ['-----BEGIN', 'PRIVATE KEY-----'].join(' ');
const rsaHeader = ['-----BEGIN RSA', 'PRIVATE KEY-----'].join(' ');
const typeLine = `  "type": "${['service', 'account'].join('_')}",`;
const keyIdLine = `  "${['private', 'key', 'id'].join('_')}": "0123",`;
const keyLine = `  "${['private', 'key'].join('_')}": "${keyHeader}\\nAAAA",`;
const root = path.resolve('.');
const temporaryFolders: string[] = [];

afterAll(() => {
  for (const folder of temporaryFolders) rmSync(folder, { recursive: true, force: true });
});

// 使い捨てのリポジトリは一時フォルダに作る。利用者の git の設定（署名・除外など）は読まない。
function runGit(cwd: string, ...args: string[]) {
  return execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid',
    '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args],
  { cwd, encoding: 'utf8', env: makeGitEnvironment(), stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function makeFolder() {
  const cwd = mkdtempSync(path.join(tmpdir(), 'scan-secrets-'));
  temporaryFolders.push(cwd);
  return cwd;
}

function commitFile(cwd: string, name: string, text: string) {
  writeFileSync(path.join(cwd, name), text);
  runGit(cwd, 'add', name);
  runGit(cwd, 'commit', '-q', '-m', name);
}

// 最初のコミットの鍵らしい名前・引用符で囲まれる名前・名前の変更・バイナリと、
// 側のブランチにも主のブランチにもなくマージの解決のときにだけ加わる鍵を、1 つの履歴にそろえる。
function makeHistory() {
  const cwd = makeFolder();
  runGit(cwd, 'init', '-q', '-b', 'main');
  commitFile(cwd, 'root.pem', 'base\n');
  const base = runGit(cwd, 'rev-parse', 'HEAD');
  runGit(cwd, 'switch', '-q', '-c', 'side');
  mkdirSync(path.join(cwd, '設定'));
  commitFile(cwd, '設定/.env.local', 'VITE_FIREBASE_PROJECT_ID=example\n');
  const side = runGit(cwd, 'rev-parse', 'HEAD');
  runGit(cwd, 'switch', '-q', 'main');
  commitFile(cwd, 'old.txt', 'old\n');
  runGit(cwd, 'merge', '-q', '--no-ff', '--no-commit', 'side');
  writeFileSync(path.join(cwd, 'deploy.json'), ['{', typeLine, '}'].join('\n'));
  writeFileSync(path.join(cwd, 'deploy.p12'), Buffer.from([0, 159, 146, 150]));
  runGit(cwd, 'add', 'deploy.json', 'deploy.p12');
  runGit(cwd, 'commit', '-q', '-m', 'merge');
  const merge = runGit(cwd, 'rev-parse', 'HEAD');
  runGit(cwd, 'mv', 'old.txt', 'service-account.txt');
  runGit(cwd, 'commit', '-q', '-m', 'rename');
  return { cwd, base, side, merge, rename: runGit(cwd, 'rev-parse', 'HEAD') };
}

// 利用者がリポジトリに置きうる、履歴の出力を変える設定。検査の明示した指定で打ち消す。
const REPOSITORY_SETTINGS = [['diff.noprefix', 'true'], ['diff.mnemonicPrefix', 'true'],
  ['log.showSignature', 'true'], ['log.showRoot', 'false'], ['diff.renames', 'copies'],
  ['color.ui', 'always'], ['diff.external', 'false'], ['core.quotePath', 'true']];
const MERGE_FORMATS = ['off', 'combined', 'dense-combined', 'first-parent'];

// 全体の設定と、環境変数で渡す設定を、検査を動かすあいだだけ置く（検査はどちらも読まない）。
async function runWithUserConfig<T>(folder: string, action: () => Promise<T>) {
  const ignoreFile = path.join(folder, 'global-ignore');
  const configFile = path.join(folder, 'global.gitconfig');
  writeFileSync(ignoreFile, '*.pem\n');
  writeFileSync(configFile, ['[log]', '  diffMerges = off', '  showRoot = false', '[core]',
    `  excludesFile = ${ignoreFile.replaceAll('\\', '/')}`, ''].join('\n'));
  const values = { GIT_CONFIG_GLOBAL: configFile, GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'log.diffMerges', GIT_CONFIG_VALUE_0: 'off' };
  const saved = Object.fromEntries(Object.keys(values).map(name => [name, process.env[name]]));
  Object.assign(process.env, values);
  try {
    return await action();
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

function sortFindings(findings: SecretFinding[]) {
  return [...findings].sort((left, right) =>
    JSON.stringify([left.commit, left.file]).localeCompare(JSON.stringify([right.commit, right.file])));
}

describe('秘密鍵とサービスアカウントの鍵を見つける', () => {
  it('finds each pattern of a service-account key file and a PEM private key', () => {
    const file = ['{', typeLine, keyIdLine, keyLine, '}'].join('\n');
    expect(scanText(file).map(row => row.line)).toEqual([2, 3, 4, 4]);
    expect(scanText(rsaHeader)).toHaveLength(1);
  });

  it('does not flag the public Firebase web configuration or ordinary text', () => {
    const config = [
      `VITE_FIREBASE_API_KEY=${['AIza', 'Sy0123456789abcdefghijklmnopqrstuv'].join('')}`,
      'VITE_FIREBASE_AUTH_DOMAIN=example-project.web.app',
      'サービスアカウントの鍵（JSON）は GitHub のシークレットにだけ置きます。',
      'private key and service account are explained in the guide.',
    ].join('\n');
    expect(scanText(config)).toEqual([]);
  });

  it.each([['.env', true], ['config/.env.local', true], ['my-project-firebase-adminsdk-1a2b.json', true],
    ['service-account.json', true], ['keys/deploy.pem', true], ['cert.P12', true], ['ssh.key', true],
    ['src/vite-env.d.ts', false], ['docs/setup.md', false], ['src/library/keys.ts', false]])(
    'judges the file name %j as a key or environment file: %s', (name, expected) => {
      expect(KEY_FILE_NAME.test(name)).toBe(expected);
    });

  it('reports only lines added in a commit of the history', async () => {
    const log = [
      'commit 1111111111111111111111111111111111111111',
      'diff --git a/key.json b/key.json',
      `+++ b/key.json`,
      `+${typeLine}`,
      ` ${keyIdLine}`,
      'commit 2222222222222222222222222222222222222222',
      `-${typeLine}`,
    ];
    expect(await scanDiffLines(log)).toEqual([
      { commit: '1111111111111111111111111111111111111111', kind: 'サービスアカウントの鍵' },
    ]);
  });

  it('reads key-like names from the name list once per commit', () => {
    const output = ['\u0001aaa', '\n.env.production', 'docs/a.md', '.env.production',
      '\u0001bbb', '\nkeys/deploy.pem', ''].join('\0');
    expect(scanHistoryNames(output)).toEqual([
      { commit: 'aaa', file: '.env.production', kind: KEY_FILE_KIND },
      { commit: 'bbb', file: 'keys/deploy.pem', kind: KEY_FILE_KIND },
    ]);
  });

  it('reads the commit after the mark even when other output precedes it', () => {
    const output = ['gpg: no signature\n\u0001ccc', '\nkeys/deploy.pem', ''].join('\0');
    expect(scanHistoryNames(output)).toEqual([
      { commit: 'ccc', file: 'keys/deploy.pem', kind: KEY_FILE_KIND },
    ]);
  });

  it('finds keys in root commits, quoted paths, renames, binaries and merges whatever Git settings',
    async () => {
      const { cwd, base, side, merge, rename } = makeHistory();
      for (const [name, value] of REPOSITORY_SETTINGS) runGit(cwd, 'config', name, value);
      const expectedNames = sortFindings([
        { commit: base, file: 'root.pem', kind: KEY_FILE_KIND },
        { commit: side, file: '設定/.env.local', kind: KEY_FILE_KIND },
        { commit: merge, file: '設定/.env.local', kind: KEY_FILE_KIND },
        { commit: merge, file: 'deploy.p12', kind: KEY_FILE_KIND },
        { commit: rename, file: 'service-account.txt', kind: KEY_FILE_KIND },
      ]);
      for (const format of MERGE_FORMATS) {
        runGit(cwd, 'config', 'log.diffMerges', format);
        const findings = await runWithUserConfig(makeFolder(), () => scanHistory(cwd));
        expect(findings.filter(row => row.kind !== KEY_FILE_KIND))
          .toEqual([{ commit: merge, kind: 'サービスアカウントの鍵' }]);
        expect(sortFindings(findings.filter(row => row.kind === KEY_FILE_KIND)))
          .toEqual(expectedNames);
      }
    }, 60_000);

  it('lists untracked files that only the user\'s global excludes would hide', async () => {
    const cwd = makeFolder();
    runGit(cwd, 'init', '-q', '-b', 'main');
    writeFileSync(path.join(cwd, 'deploy.pem'), 'key\n');
    const files = await runWithUserConfig(makeFolder(), async () => listRepositoryFiles(cwd));
    expect(files).toEqual(['deploy.pem']);
  });

  it('finds none in the repository files and the built files', () => {
    const files = [...listRepositoryFiles(root), ...listDirectoryFiles(root, 'dist')];
    expect(files).toContain('scripts/scanSecrets.mjs');
    expect(scanFiles(root, files)).toEqual([]);
  });

  it('flags a key-like file name in the working tree even when its content is unreadable', () => {
    const cwd = makeFolder();
    writeFileSync(path.join(cwd, 'deploy.p12'), Buffer.from([0, 159, 146, 150]));
    expect(scanFiles(cwd, ['deploy.p12'])).toEqual([{ file: 'deploy.p12', kind: KEY_FILE_KIND }]);
  });

  it('finds none in the added lines of every commit', async () => {
    expect(await scanHistory(root)).toEqual([]);
  }, 60_000);
});
