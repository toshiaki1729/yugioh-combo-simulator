/** 見つかった秘密の場所。ファイルなら file と line、履歴なら commit を持つ。 */
export interface SecretFinding {
  kind: string;
  file?: string;
  line?: number;
  commit?: string;
}

/** 秘密鍵と、サービスアカウントの鍵ファイルに特有の書き方。 */
export const SECRET_PATTERNS: readonly { kind: string; pattern: RegExp }[];

/** 鍵や環境変数のファイルによく使われる名前（中身を読めないファイルも名前で見つける）。 */
export const KEY_FILE_NAME: RegExp;

/** 名前で見つけたファイルの種類。 */
export const KEY_FILE_KIND: string;

/**
 * 全体とシステムの git の設定、環境変数で渡した設定を読まないようにした環境変数を返す。
 * 利用者の設定（log.diffMerges・core.excludesFile など）で、調べるファイルや履歴が変わらないようにする。
 */
export function makeGitEnvironment(environment?: Record<string, string | undefined>):
  Record<string, string | undefined>;

/** 1 行の中に見つかった秘密の種類を返す。 */
export function findSecretKinds(line: string): string[];

/** 文章を行ごとに調べ、見つかった行番号と種類を返す。 */
export function scanText(text: string): { line: number; kind: string }[];

/** 指定したファイルを名前と中身で調べる。読めないファイル（消したばかりのファイルなど）は飛ばす。 */
export function scanFiles(root: string, files: readonly string[]): SecretFinding[];

/** コミット済みのファイルと、.gitignore で除いていない未コミットのファイルを並べる。 */
export function listRepositoryFiles(root: string): string[];

/** フォルダの中のファイルを、root からの相対パスで並べる。 */
export function listDirectoryFiles(root: string, directory: string): string[];

/** `git log -p` の出力の行を読み、コミットごとに追加された行を調べる。 */
export function scanDiffLines(lines: Iterable<string> | AsyncIterable<string>):
  Promise<SecretFinding[]>;

/** `git log --name-only -z` の出力から、鍵や環境変数のファイルらしい名前を、コミットごとに 1 回ずつ返す。 */
export function scanHistoryNames(output: string): SecretFinding[];

/** すべてのブランチとタグの履歴を、追加された行とファイル名で調べる。マージで加わった変更も調べる。 */
export function scanHistory(root: string): Promise<SecretFinding[]>;
