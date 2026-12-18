import { execFileSync, spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv } from 'vite';
import { listDirectoryFiles, scanFiles } from './scanSecrets.mjs';

/** 公開する版に必要な Firebase のウェブ設定。どれも公開してよい値で、秘密ではない。 */
export const FIREBASE_VARIABLES = [
  'VITE_FIREBASE_API_KEY', 'VITE_FIREBASE_AUTH_DOMAIN', 'VITE_FIREBASE_PROJECT_ID',
  'VITE_FIREBASE_APP_ID',
];

const GITHUB_REMOTE =
  /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/u;
// Firebase のプロジェクト ID の決まり（英小文字で始まり、6〜30 文字）。コマンドに渡す前に確かめる。
const PROJECT_ID = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/u;
const BUILD_DIRECTORY = 'dist';
/**
 * ビルドに入りうるファイル。ここにある未コミットのファイルは、リンク先のコミットと公開する内容をずらす。
 * Vite は vite.config.ts より先に .js・.mjs などを探すので、どの名前も含める。
 */
export const BUILD_INPUTS = ['index.html', 'public', 'src', 'data', 'scripts',
  ...['js', 'mjs', 'ts', 'cjs', 'mts', 'cts'].map(extension => `vite.config.${extension}`),
  'package.json', 'package-lock.json', 'tsconfig.json', 'tsconfig.app.json', 'tsconfig.node.json'];
const ORIGIN_PREFIX = 'origin/';
const HOSTING_URL = /Hosting URL:\s*(https:\/\/\S+)/u;
// 端末の色の指定（ESC [ … m）。URL の後ろに付くことがあるので取り除く。
const TERMINAL_COLOR = new RegExp(String.raw`\u001b\[[0-9;]*m`, 'gu');

/** git の origin の URL から「所有者/リポジトリ名」を取り出す。GitHub でなければ undefined。 */
export function parseGitHubRepository(remoteUrl) {
  return GITHUB_REMOTE.exec(remoteUrl.trim())?.[1];
}

/** フッターのリンク先（そのコミットのソース）。CI の deploy.yml と同じ形にする。 */
export function makeSourceUrl(repository, sha) {
  return `https://github.com/${repository}/tree/${sha}`;
}

/** 設定されていない Firebase のウェブ設定の名前を返す。 */
export function findMissingFirebaseVariables(env) {
  return FIREBASE_VARIABLES.filter(name => !env[name]?.trim());
}

/** Firebase のプロジェクト ID として使える値か。 */
export function isProjectId(value) {
  return PROJECT_ID.test(value);
}

function readGit(root, args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
}

function refuse(reason) {
  return { ok: false, reason };
}

/** `firebase deploy` の出力から、公開先の URL（Hosting URL）を取り出す。 */
export function readHostingUrl(output) {
  return HOSTING_URL.exec(output.replace(TERMINAL_COLOR, ''))?.[1];
}

/** `git branch --remotes --contains` の出力に、origin のブランチがあるか。 */
export function isOnOrigin(branches) {
  return branches.split('\n').some(line => line.trim().startsWith(ORIGIN_PREFIX));
}

function checkFiles(root) {
  if (readGit(root, ['status', '--porcelain', '--untracked-files=no'])) {
    return refuse('コミットしていない変更があります。フッターのリンク先と公開する内容を一致させるため、'
      + 'コミットして push してから公開してください。');
  }
  const untrackedArgs = ['ls-files', '--others', '--exclude-standard', '--', ...BUILD_INPUTS];
  const untracked = readGit(root, untrackedArgs);
  if (untracked) {
    return refuse(`コミットしていないファイルがあります: ${untracked.split('\n').join('、')}。`
      + 'ビルドに含まれるおそれがあるため、コミットするか削除してから公開してください。');
  }
}

function checkCommit(root) {
  const failure = checkFiles(root);
  if (failure) return failure;
  const sha = readGit(root, ['rev-parse', 'HEAD']);
  if (!isOnOrigin(readGit(root, ['branch', '--remotes', '--contains', sha]))) {
    return refuse('このコミットはまだ GitHub（origin）にありません。push してから公開してください。');
  }
  const repository = parseGitHubRepository(readGit(root, ['remote', 'get-url', 'origin']));
  if (!repository) return refuse('git の origin が GitHub のリポジトリではありません。');
  return { ok: true, sha, repository };
}

/** 手元から公開してよいかを確かめる。問題があれば、その理由を返す。 */
export function checkDeployable(root, env) {
  const commit = checkCommit(root);
  if (!commit.ok) return commit;
  const missing = findMissingFirebaseVariables(env);
  if (missing.length) {
    return refuse(`Firebase の設定が不足しています: ${missing.join('、')}。`
      + 'docs/setup.md の手順 8 のとおり、.env.local に設定してください。');
  }
  const projectId = env.VITE_FIREBASE_PROJECT_ID.trim();
  if (!isProjectId(projectId)) {
    return refuse(`VITE_FIREBASE_PROJECT_ID の値「${projectId}」は、有効なプロジェクト ID ではありません。`);
  }
  return { ...commit, projectId, authDomain: env.VITE_FIREBASE_AUTH_DOMAIN.trim(),
    sourceUrl: makeSourceUrl(commit.repository, commit.sha) };
}

/** 公開先のドメインと、ログインに使う authDomain が違えば、その理由を返す。 */
export function checkHostingDomain(hostingUrl, authDomain) {
  const host = new URL(hostingUrl).host;
  if (host === authDomain) return undefined;
  return `公開先のドメイン ${host} が、VITE_FIREBASE_AUTH_DOMAIN の値 ${authDomain} と異なります。`
    + 'このままではログインできません。docs/setup.md の手順 4 と手順 8 を'
    + ` ${host} に合わせて設定し直してから、もう一度公開してください。`;
}

/** 公開のコマンド。Hosting だけを、指定のプロジェクトに、コミットの SHA をメッセージにして公開する。 */
export function makeDeployCommand({ projectId, sha }) {
  return `npx firebase deploy --only hosting --project ${projectId} --message ${sha}`;
}

// npm と npx は Windows ではバッチファイルなので、シェルを通して起動する。
function runCommand(root, command, env) {
  return spawnSync(command, { cwd: root, env, shell: true, stdio: 'inherit' }).status === 0;
}

// 公開の出力は、そのまま画面に流しながら（確認の質問も見えるように）、URL を読むために残す。
function runAndKeepOutput(root, command, env) {
  return new Promise(resolve => {
    const child = spawn(command, { cwd: root, env, shell: true,
      stdio: ['inherit', 'pipe', 'inherit'] });
    let output = '';
    child.stdout.on('data', chunk => {
      process.stdout.write(chunk);
      output += chunk.toString();
    });
    child.on('error', () => resolve({ ok: false, output }));
    child.on('close', code => resolve({ ok: code === 0, output }));
  });
}

async function deploy(root, env, target) {
  const buildEnv = { ...env, VITE_SOURCE_URL: target.sourceUrl };
  if (!runCommand(root, 'npm run build', buildEnv)) return { failure: 'ビルドに失敗しました。' };
  if (scanFiles(root, listDirectoryFiles(root, BUILD_DIRECTORY)).length) {
    return { failure: 'ビルドした dist に、秘密鍵、サービスアカウントの鍵、または鍵らしい名前の'
      + 'ファイルが含まれています。公開を中止しました。' };
  }
  const result = await runAndKeepOutput(root, makeDeployCommand(target), env);
  if (!result.ok) return { failure: '公開に失敗しました。上に表示されたエラーを確認してください。' };
  return { hostingUrl: readHostingUrl(result.output) };
}

function report(target, hostingUrl) {
  if (!hostingUrl) {
    console.log('公開しました。公開先の URL は、上に表示された「Hosting URL」で確認してください。');
  } else {
    console.log(`公開しました: ${hostingUrl}`);
  }
  console.log(`コミット: ${target.sha}（フッターのリンク先: ${target.sourceUrl}）`);
  return hostingUrl && checkHostingDomain(hostingUrl, target.authDomain);
}

async function main() {
  const root = path.resolve(fileURLToPath(import.meta.url), '..', '..');
  const env = { ...process.env, ...loadEnv('production', root, 'VITE_FIREBASE_') };
  const target = checkDeployable(root, env);
  const result = target.ok ? await deploy(root, env, target) : { failure: target.reason };
  const failure = result.failure ?? report(target, result.hostingUrl);
  if (failure) {
    console.error(failure);
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
