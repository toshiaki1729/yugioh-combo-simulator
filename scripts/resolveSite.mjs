import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv } from 'vite';
import { isProjectId } from './deployPreview.mjs';

// Firebase Hosting の API が既定のサイトに付ける種類。deploy もこのサイトに公開する。
const DEFAULT_SITE_TYPE = 'DEFAULT_SITE';
const HOSTING_DOMAIN_SUFFIX = '.web.app';

// 出力の前後にほかの文（お知らせなど）があっても、最初の { から最後の } までを JSON として読む。
function parseJsonObject(output) {
  const start = output.indexOf('{');
  const end = output.lastIndexOf('}');
  if (start < 0 || end < start) return undefined;
  try {
    return JSON.parse(output.slice(start, end + 1));
  } catch {
    return undefined;
  }
}

/** `firebase hosting:sites:list --json` の出力から、サイトの一覧を取り出す。読めなければ undefined。 */
export function parseSiteList(output) {
  const sites = parseJsonObject(output)?.result?.sites;
  return Array.isArray(sites) ? sites : undefined;
}

/** `--json` の出力から Firebase CLI のエラーの文を取り出す。JSON のエラーでなければ、出力をそのまま返す。 */
export function readCliError(output) {
  const error = parseJsonObject(output)?.error;
  if (typeof error === 'string') return error;
  if (typeof error?.message === 'string') return error.message;
  return output.trim();
}

/** 既定のサイトの ID と公開先のドメイン。既定のサイトがなければ undefined（作る必要がある）。 */
export function findDefaultSite(sites) {
  const site = sites.find(row => row?.type === DEFAULT_SITE_TYPE && typeof row.name === 'string');
  if (!site) return undefined;
  const id = site.name.split('/').pop();
  const domain = typeof site.defaultUrl === 'string' && site.defaultUrl.startsWith('https://')
    ? new URL(site.defaultUrl).host : `${id}${HOSTING_DOMAIN_SUFFIX}`;
  return { id, domain };
}

/** 手順 4 と手順 8 で使う値を、画面に出す行にする。 */
export function describeSite({ id, domain }) {
  return [
    `公開先のサイト ID: ${id}`,
    `公開先のドメイン: ${domain}`,
    `手順 4 の承認済みドメイン: ${domain}`,
    `手順 4 のリダイレクト URI: https://${domain}/__/auth/handler`,
    `手順 8 の VITE_FIREBASE_AUTH_DOMAIN: ${domain}`,
  ];
}

// npx は Windows ではバッチファイルなので、シェルを通して起動する。
// --json のときは、エラーも標準出力に JSON で出るので、読めなければその文を返す。
function listSites(root, projectId) {
  const result = spawnSync(`npx firebase hosting:sites:list --project ${projectId} --json`,
    { cwd: root, shell: true, encoding: 'utf8', stdio: ['inherit', 'pipe', 'inherit'] });
  const output = result.stdout ?? '';
  const sites = result.status === 0 ? parseSiteList(output) : undefined;
  return sites ? { sites } : { error: readCliError(output) };
}

// サイト ID は Firebase CLI が尋ねる。候補はプロジェクト ID か、使われていれば別の ID。
function createSite(root, projectId) {
  console.log('既定のサイトがまだないので、作成します。'
    + 'サイト ID を尋ねられたら、表示された候補のまま Enter キーを押してください。');
  const command = `npx firebase hosting:sites:create --project ${projectId}`;
  return spawnSync(command, { cwd: root, shell: true, stdio: 'inherit' }).status === 0;
}

function readProjectId(root) {
  const value = process.argv[2]
    ?? loadEnv('production', root, 'VITE_FIREBASE_').VITE_FIREBASE_PROJECT_ID;
  if (!value) {
    return { reason: 'プロジェクト ID を指定してください（例: npm run hosting:site -- <project>）。' };
  }
  if (!isProjectId(value)) return { reason: `「${value}」は有効なプロジェクト ID ではありません。` };
  return { projectId: value };
}

/**
 * 既定のサイトを確かめ、なければ作成する。cli は Firebase CLI の呼び出し（テストでは差し替える）。
 * 失敗したときは、理由と、Firebase CLI のエラーの文（あれば）を返す。
 */
export function resolveSite(projectId, cli) {
  const listed = cli.listSites(projectId);
  if (!listed.sites) {
    return { cliError: listed.error, reason: 'サイトの一覧を読み込めませんでした。'
      + '上に表示されたエラーと、npx firebase login でログインしているかどうかを確認してください。' };
  }
  const site = findDefaultSite(listed.sites);
  if (site) return { site };
  if (!cli.createSite(projectId)) {
    return { reason: 'サイトを作成できませんでした。上に表示されたエラーを確認してください。' };
  }
  const relisted = cli.listSites(projectId);
  if (!relisted.sites) {
    return { cliError: relisted.error, reason: 'サイトは作成できましたが、サイトの一覧を再読み込みできませんでした。'
      + `上に表示されたエラーを確認してから、npm run hosting:site -- ${projectId} をもう一度実行してください。` };
  }
  const created = findDefaultSite(relisted.sites);
  if (created) return { site: created };
  return { reason: '既定のサイトを確認できませんでした。'
    + 'Firebase コンソールの「Hosting」でサイトを確認してください。' };
}

function main() {
  const root = path.resolve(fileURLToPath(import.meta.url), '..', '..');
  const project = readProjectId(root);
  const cli = {
    listSites: projectId => listSites(root, projectId),
    createSite: projectId => createSite(root, projectId),
  };
  const result = project.projectId ? resolveSite(project.projectId, cli) : project;
  if (!result.site) {
    if (result.cliError) console.error(`Firebase CLI のエラー: ${result.cliError}`);
    console.error(result.reason);
    process.exitCode = 1;
    return;
  }
  for (const line of describeSite(result.site)) console.log(line);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
