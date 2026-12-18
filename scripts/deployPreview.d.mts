/** 公開する版に必要な Firebase のウェブ設定。どれも公開してよい値で、秘密ではない。 */
export const FIREBASE_VARIABLES: readonly string[];

/** ビルドに入りうるファイル（未コミットなら公開を止める）。 */
export const BUILD_INPUTS: readonly string[];

/** git の origin の URL から「所有者/リポジトリ名」を取り出す。GitHub でなければ undefined。 */
export function parseGitHubRepository(remoteUrl: string): string | undefined;

/** フッターのリンク先（そのコミットのソース）。CI の deploy.yml と同じ形にする。 */
export function makeSourceUrl(repository: string, sha: string): string;

/** 設定されていない Firebase のウェブ設定の名前を返す。 */
export function findMissingFirebaseVariables(
  env: Readonly<Record<string, string | undefined>>): string[];

/** Firebase のプロジェクト ID として使える値か。 */
export function isProjectId(value: string): boolean;

/** `firebase deploy` の出力から、公開先の URL（Hosting URL）を取り出す。 */
export function readHostingUrl(output: string): string | undefined;

/** `git branch --remotes --contains` の出力に、origin のブランチがあるか。 */
export function isOnOrigin(branches: string): boolean;

/** 公開先のドメインと、ログインに使う authDomain が違えば、その理由を返す。 */
export function checkHostingDomain(hostingUrl: string, authDomain: string): string | undefined;

/** 公開のコマンド。Hosting だけを、指定のプロジェクトに、コミットの SHA をメッセージにして公開する。 */
export function makeDeployCommand(target: { projectId: string; sha: string }): string;

/** 手元から公開してよいかを確かめる。問題があれば、その理由を返す。 */
export function checkDeployable(root: string, env: Readonly<Record<string, string | undefined>>):
  | { ok: false; reason: string }
  | { ok: true; sha: string; repository: string; projectId: string; authDomain: string;
      sourceUrl: string };
