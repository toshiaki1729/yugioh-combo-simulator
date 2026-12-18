import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

// 正規表現の原文は自分自身に一致しない書き方にしてある（このファイルも検査の対象になるため）。
/** 秘密鍵と、サービスアカウントの鍵ファイルに特有の書き方。 */
export const SECRET_PATTERNS = [
  { kind: '秘密鍵', pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/u },
  { kind: 'サービスアカウントの鍵', pattern: /"type"\s*:\s*"service_account"/u },
  { kind: 'サービスアカウントの鍵', pattern: /"private_key(?:_id)?"\s*:/u },
];

/** 鍵や環境変数のファイルによく使われる名前（中身を読めないファイルも名前で見つける）。 */
export const KEY_FILE_NAME = /(?:^|\/)\.env|adminsdk|service.?account|\.(?:pem|p12|key)$/iu;

/** 名前で見つけたファイルの種類。 */
export const KEY_FILE_KIND = '鍵か環境変数のファイルらしい名前';

const HISTORY_COMMIT_PREFIX = 'commit ';
// ファイル名の一覧で、コミットの始まりを示す印（ファイル名には現れない制御文字）。
const NAME_COMMIT_MARK = '\u0001';
const BUILD_DIRECTORY = 'dist';
const GIT_OUTPUT_LIMIT_BYTES = 64 * 1024 * 1024;
// Git for Windows でも、/dev/null は空のファイルとして読まれる。
const EMPTY_GIT_CONFIG = '/dev/null';
// 環境変数で渡す git の設定（git -c や GIT_CONFIG_COUNT で渡したもの）。
const INJECTED_GIT_CONFIG = /^GIT_CONFIG_(?:PARAMETERS|COUNT|KEY_\d+|VALUE_\d+)$/iu;

/**
 * 全体とシステムの git の設定、環境変数で渡した設定を読まないようにした環境変数を返す。
 * 利用者の設定（log.diffMerges・core.excludesFile など）で、調べるファイルや履歴が変わらないようにする。
 */
export function makeGitEnvironment(environment = process.env) {
  const kept = Object.entries(environment).filter(([name]) => !INJECTED_GIT_CONFIG.test(name));
  return {
    ...Object.fromEntries(kept),
    GIT_CONFIG_GLOBAL: EMPTY_GIT_CONFIG,
    GIT_CONFIG_SYSTEM: EMPTY_GIT_CONFIG,
    GIT_CONFIG_NOSYSTEM: '1',
  };
}

function runGit(root, args) {
  return execFileSync('git', args, {
    cwd: root, encoding: 'utf8', env: makeGitEnvironment(), maxBuffer: GIT_OUTPUT_LIMIT_BYTES,
  });
}

/** 1 行の中に見つかった秘密の種類を返す。 */
export function findSecretKinds(line) {
  return SECRET_PATTERNS.filter(({ pattern }) => pattern.test(line)).map(({ kind }) => kind);
}

/** 文章を行ごとに調べ、見つかった行番号と種類を返す。 */
export function scanText(text) {
  const findings = [];
  for (const [index, line] of text.split('\n').entries()) {
    for (const kind of findSecretKinds(line)) findings.push({ line: index + 1, kind });
  }
  return findings;
}

/** 指定したファイルを名前と中身で調べる。読めないファイル（消したばかりのファイルなど）は飛ばす。 */
export function scanFiles(root, files) {
  const findings = [];
  for (const file of files) {
    const fullPath = path.join(root, file);
    if (!existsSync(fullPath) || !statSync(fullPath).isFile()) continue;
    const name = file.replaceAll('\\', '/');
    if (KEY_FILE_NAME.test(name)) findings.push({ file: name, kind: KEY_FILE_KIND });
    const rows = scanText(readFileSync(fullPath, 'utf8'));
    findings.push(...rows.map(row => ({ ...row, file: name })));
  }
  return findings;
}

/** コミット済みのファイルと、.gitignore で除いていない未コミットのファイルを並べる。 */
export function listRepositoryFiles(root) {
  const output = runGit(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
  return [...new Set(output.split('\0').filter(Boolean))];
}

/** フォルダの中のファイルを、root からの相対パスで並べる。 */
export function listDirectoryFiles(root, directory) {
  const start = path.join(root, directory);
  if (!existsSync(start)) return [];
  return readdirSync(start, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => path.relative(root, path.join(entry.parentPath ?? entry.path, entry.name)));
}

/** `git log -p` の出力の行を読み、コミットごとに追加された行を調べる。 */
export async function scanDiffLines(lines) {
  const findings = [];
  let commit = '';
  for await (const line of lines) {
    if (line.startsWith(HISTORY_COMMIT_PREFIX)) commit = line.slice(HISTORY_COMMIT_PREFIX.length);
    if (!line.startsWith('+') || line.startsWith('+++ ')) continue;
    for (const kind of findSecretKinds(line)) findings.push({ commit, kind });
  }
  return findings;
}

/** `git log --name-only -z` の出力から、鍵や環境変数のファイルらしい名前を、コミットごとに 1 回ずつ返す。 */
export function scanHistoryNames(output) {
  const findings = [];
  const seen = new Set();
  let commit = '';
  for (const token of output.split('\0')) {
    const value = token.replace(/^\n/u, '');
    // 印の前に別の出力（署名の検証結果など）が付いていても、印のあとをコミットとして読む。
    const markAt = value.indexOf(NAME_COMMIT_MARK);
    if (markAt >= 0) {
      commit = value.slice(markAt + NAME_COMMIT_MARK.length);
      continue;
    }
    const key = JSON.stringify([commit, value]);
    if (!value || !KEY_FILE_NAME.test(value) || seen.has(key)) continue;
    seen.add(key);
    findings.push({ commit, file: value, kind: KEY_FILE_KIND });
  }
  return findings;
}

// 履歴を並べる git log の共通の指定。リポジトリの設定（log.showRoot・log.showSignature）でも変わらないように、
// 最初のコミットの差分を出す・署名を出さないことを明示する。
const HISTORY_OPTIONS = ['log', '--all', '--root', '--no-show-signature', '--no-color'];

// ファイル名は、差分の見出しの書式の設定（diff.noprefix など）に左右されない一覧から読む。
// マージは、それぞれの親との違いを並べる。
function listHistoryNames(root) {
  return runGit(root, [...HISTORY_OPTIONS, '--diff-merges=separate', '--name-only', '-z',
    '--no-renames', `--format=${NAME_COMMIT_MARK}%H`]);
}

/** すべてのブランチとタグの履歴を、追加された行とファイル名で調べる。マージで加わった変更も調べる。 */
export async function scanHistory(root) {
  const args = [...HISTORY_OPTIONS, '-p', '--diff-merges=first-parent', '--no-ext-diff',
    '--no-textconv', `--format=${HISTORY_COMMIT_PREFIX}%H`];
  const options = { cwd: root, env: makeGitEnvironment(), stdio: ['ignore', 'pipe', 'inherit'] };
  const git = spawn('git', args, options);
  const closed = new Promise((resolve, reject) => {
    git.on('error', reject);
    git.on('close', resolve);
  });
  const findings = await scanDiffLines(createInterface({ input: git.stdout, crlfDelay: Infinity }));
  const code = await closed;
  if (code !== 0) throw Error(`git log が終了コード ${code} で終了しました。`);
  return [...findings, ...scanHistoryNames(listHistoryNames(root))];
}

function describeFinding({ commit, file, line, kind }) {
  if (kind === KEY_FILE_KIND) {
    const place = commit ? `コミット ${commit} の` : '';
    return `${place}「${file}」は、${kind}です。`;
  }
  const place = commit ? `コミット ${commit}` : `${file}:${line}`;
  return `${place} に${kind}があります。`;
}

async function main() {
  const root = path.resolve(fileURLToPath(import.meta.url), '..', '..');
  const isHistory = process.argv.includes('--history');
  const files = [...listRepositoryFiles(root), ...listDirectoryFiles(root, BUILD_DIRECTORY)];
  const findings = scanFiles(root, files);
  if (isHistory) findings.push(...await scanHistory(root));
  for (const row of findings) console.error(describeFinding(row));
  if (findings.length) {
    console.error('秘密鍵、サービスアカウントの鍵、または鍵らしい名前のファイルが見つかりました。'
      + '公開する前に確認し、削除してください。');
    process.exitCode = 1;
    return;
  }
  const scope = isHistory ? 'と、すべてのコミットの履歴' : '';
  console.log('秘密鍵やサービスアカウントの鍵、鍵らしい名前のファイルは見つかりませんでした'
    + `（ファイル ${files.length} 件${scope}を調べました）。`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
