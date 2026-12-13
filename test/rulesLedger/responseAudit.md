# T85 の応答・再判定監査

監査したソースは `339ebce0e323c1bef1a9c5994a4a582ce29e349c` です。紙 OCG の根拠は台帳の各行に記録しています。Medius の既存記録は準備盤面として使い、MD の判定は検証していません。発動の照会と確定は現行の判定器、再生は記録の判定器、再判定は現行の判定器を使います。

Medius の既存フィクスチャは、現行判定器で効果定義のピンがない通常召喚を確定しています。T94 でフィクスチャを移行する際は、それを使う T85 の照会・分岐・再生の引用も再実行します。

`kind: verdict` の行は T83 の生成元の棚卸しと照合されます。この監査では公開結果の約束を、紙 OCG の規則に結び付く `rule` 行と、照会・入力・閲覧経路の `composer` 行に記録しました。T83 の判定の種類、引き継ぎ、照合条件には手を加えていません。

## 応答の照会

| 到達する箇所 | 台帳または追加の確認箇所 |
| --- | --- |
| `queryResponseEligibility`、`tryResponse`。同じ窓の確定による can、ピンの欠落、盤面に与えた変化 | `V85.Query.Witness`、`V85.Query.Definition` |
| `listLegalResponses`、`judgeRefusal`、`isDefiniteRefusal`。窓・発動機会・手札からの罠の発動・セットしたターン・固定コスト | `V85.Query.Window`、`V85.Query.WindowGuards`、`V85.Query.Timing`、`V85.Query.TrapMethod`、`V85.Query.SetTurn`、`V85.Query.FixedPayment` |
| 同じ箇所で、使用回数・裏側の発動元・必須の配置 | `V85.Query.UsageLimit`、`V85.Query.FaceDownSource`、`V85.Query.HandPlacement`。発動禁止・支払いの選択・発動を許す効果・付与元は `test/core/responseEligibility.test.ts` |
| `findResponse`、`prepareResponses`、`preparePaymentTrials`、`selectResponseCards`。プレイヤーが指定できる対象、支払いと対象の整合、記録した盤面への再適用 | `V85.Query.HiddenTarget`、`V85.Query.KnownEmptyTarget`。以前の節の選択、宣言キーの再利用、選び直した支払いは `test/core/responseEligibility.test.ts` と `test/moves/responseHandDiscard.test.ts` |
| `decideResponse`、`checkHandSourceOriginals`。手札の元個体すべてに共通する選択、個体ごとに異なる不成立、予約、縮約後に所在が確かめられる札 | `V85.Query.SourceOriginals`、`V85.Query.DifferentOriginalRefusals`、`V85.Query.SourceAliasCommit`。共通の支払いと予約の追加確認は `test/moves/responseReservedBindings.test.ts`、公開前後の支払いは `test/moves/responsePaymentKnowledge.test.ts` |
| `buildResponseClause`。発動時のカード名の宣言 | `V85.Query.NameDeclaration`。照会が選択を試算できない場合でも、利用者が選んだ名前を下書きと直接確定で記録できます。 |
| `evaluateConditions`。直前のリンク、発動元の場での登場、場の空き、対象、罠の種類、ダメージステップ、在否、複合条件、未確認の意味 | `V85.Condition.*`。発動時に宣言した選択と解決時に選ぶ分岐の区別は `test/core/handTrapRulings.test.ts`。「相手に優先権が渡ったか」は `V85.Query.InitialPriority` |
| カードごとの判定、警戒する誘発の印・理由、警戒外の候補群、着地点の後続と比較 | `V85.Consumer.Aggregate`、`C85.Consumer.*`。T69 の要件どおり、警戒対象は判定にかかわらず「警戒している誘発」に残します。 |

## 再生・再判定

- `replayBranch`、`replayBookRevision`、`openBookBranch` の経路で、旧定義での再生、破損した一枝の切り離し、訂正後に最後の有効な操作から開くことを確認しました。応答点の列挙と分岐もその再生経路を通ります。該当行は `V85.Replay.*`、`C85.Recheck.Editor`、`C85.Consumer.Marks`、`C85.Consumer.ForkGroups` です。
- `rejudgeBranch` と `rejudgeBookRevision` の経路で、効果定義の変更・削除、カード属性の修正、最初の停止と後続、初手だけの枝を確認しました。当時の閲覧用の値は別です。該当行は `V85.Rejudge.*` です。手動処理と文言だけの変更は `test/core/rejudgeBranch.test.ts` の既存の検証も確認に使いました。
- `recheckRevision` の結果を訂正で使う箇所は `src/moves/actionEdit.ts` と `src/core/route/correctSharedStep.ts` にあります。前者の台帳は `C85.Recheck.Editor`、後者の補足は `test/core/routeCorrection.test.ts` の “corrects a shared step, reports only the dependent failure, and reopens the old revision and unrelated sibling” です。

## 指摘の再現

- `F-T85-LAYOUT-CORRELATION-PRUNED` と `F-T85-LAYOUT-CORRELATION-UNREAD`。作業ツリー外のコピーで `responseLayoutAudit.test.ts` の `project(universal)` と `project(twoUniversal)` に `verdict` を適用します。全列挙の期待値はそれぞれ can、現在の値は両方とも undecidable です。`project(universal)` と `project(mixed)` は縮約後に同じ盤面になります。
- `F-T85-REPLAY-CARD-FACTS`。作業ツリー外のコピーで `routeJudgmentAudit.test.ts` の属性を変えるケースに `replayBranch(read, landed.ref, changed)` を追加します。発動ノードで `activation-condition-unmet` になります。再判定の期待値は本体のテストで照合しています。
- `F-T85-KNOWN-EMPTY-TARGET`、`F-T85-SUMMONED-CONDITION`、`F-T85-RESPONDS-TO-CONDITION` は台帳の準備盤面で `queryResponseEligibility`、`applyNode`、下書きを確認しました。ナラカの検証はジェスター・コンフィを同じ枠へ通常召喚または特殊召喚した直後で行い、どちらもチェーンや順序待ちがないことを照合しました。ターンプレイヤーが優先権を渡す前提は両方に置き、現行形式では個別のパスを記録できないことを台帳に記しました。
- `F-T85-SOURCE-ALIAS-RESTRICTION`。`responseTrialAudit.test.ts` のドロー盤面で、両方の元個体、記録上の元個体だけ、もう一方だけに発動禁止を付けた場合と、発動禁止と個体別の使用済みを別々の元個体に付けた場合を照合しました。照会は順に `cannot`、`undecidable`、`undecidable`、`cannot` ですが、`applyNode` と `commitMoveDraft` は 4 通りすべてで `binding-complete` の「合法」になります。制限なしの対照では両方の経路で確定でき、ドロー結果 ID 自体を制限した対照では両方が `restriction-violated` を返しました。
- `F-ACT-B20-InitialPriority` に応答経路を追加しました。Medius の基準ルートの `window:after-chain:burnish` で、相手手札の無限泡影から表側の神芸学徒 グラフレアを指定します。現状は照会が `can` で、分岐下書きと `applyNode` の発動は「合法」です。

## 判定を変えたときの検証

作業ツリー外のコピーで判定を 1 か所ずつ変え、該当ケースを実行しました。`killed` はケースが失敗、`survived` はケースが引き続き合格した結果です。

| 変更した箇所と内容 | 対象のケース | 結果 |
| --- | --- | --- |
| `queryResponseEligibility.ts` の成功を `undecidable` に変更 | `V85.Query.Witness` | killed |
| `evaluateConditions.ts` の場のコントローラー比較を反転 | `V85.Condition.EmptyField` | killed |
| `evaluateConditions.ts` の対象の在否を常に成立させる | `V85.Condition.Target` | killed |
| `responseBinding.ts` で場から離れた発動元を許す | `V85.Condition.FieldEffect` | killed |
| `evaluateConditions.ts` でカウンター罠の種類を照合しない | `V85.Condition.CounterTrap` | killed |
| `evaluateConditions.ts` で不明なバトルフェイズのステップを成立扱いにする | `V85.Condition.DamageStep` | killed |
| `evaluateConditions.ts` の `all` 分岐を `any` に変更 | `V85.Condition.Boolean` | killed |
| `responseKnowledge.ts:49` で非縮約時も `layouts.actual` を代入する | `V85.Query.HiddenTarget` | survived |
| `checkResponseWindow.ts` で窓 ID が合わない場合の拒否を外す | `V85.Query.Window` | killed |
| `applyOperations.ts` で残り LP を超える支払いを許す | `V85.Query.FixedPayment` | killed |
| `responseWarnings.ts` で未確認のカードにも撃てる印を付ける | `C85.Consumer.Marks` | killed |
| `windowResponse.ts` で「定義のある誘発」に `cannot` を選ぶ | `C85.Consumer.ForkGroups` | killed |
| `landingRecord.ts` で未確認の後続にも `proven-at-window` を付ける | `C85.Consumer.FollowUps` | killed |
| `rejudgeBranch.ts` で後続を `awaitingRecheck` から `changed` に移す | `V85.Rejudge.FirstBlock` | killed |
| `recheckRevision.ts` で先行手順の失敗後も再確認を続ける | `V85.Recheck.Suffix` | killed |
| `layoutBounds.ts` で履歴数の上限を外す（初回・再レビュー） | `V85.Layout.Oracle` | killed |
| `queryResponseEligibility.ts` で元個体がすべて不成立の分岐を外す | `V85.Query.SourceOriginals` | killed |
| `evaluateConditions.ts` のデッキの在否の比較を反転 | `V85.Condition.DeckPresence` | killed |
| `evaluateConditions.ts` で `respondedFieldEffect` を常に成立扱いにする | `V85.Condition.FieldDomain` | killed |
| `effectPlacement.ts` で `previousEffects` の照合をすべて外す | `V85.Replay.PinnedDefinition` | 準備盤面の作成で停止したため証拠に使いません |
| `effectPlacement.ts` で監査用の現行版を加えた場合だけ旧版を照合しない | `V85.Replay.PinnedDefinition` | killed |
| `responseKnowledge.ts` で照会の知識投影をすべて外す | `responsePaymentKnowledge.test.ts` の公開・非公開の支払い | killed |
| `ResponsePointRow.tsx` で未確認のカードも撃てる名前に含める | `C85.Consumer.MarkText` | killed |
| `respondedEffect.ts` で応答先の記録版を現行版に置き換える | `V85.Condition.Resolution` | killed |
| `responseBinding.ts` で場の発動元の登場 ID を照合しない | `V85.Condition.FieldDomain` | killed |
| `responseWarnings.ts` で `undecidable` を `can` より優先する | `V85.Consumer.Aggregate` | killed |
| `windowResponse.ts` で `cannot` の警戒対象を除く | `C85.Consumer.ForkGroups` | killed |
| `responseBoard.ts` で `usage-limit-reached` を確定した不成立にしない | `V85.Query.UsageLimit` | killed |
| `responseBoard.ts` で `hand-activation-placement` を確定した不成立にしない | `V85.Query.HandPlacement` | killed |
| `responseBoard.ts` で `activation-source-face-down` を確定した不成立にしない | `V85.Query.FaceDownSource` | killed |
| `queryResponseEligibility.ts` で異なる診断でも最初の診断を返す | `V85.Query.DifferentOriginalRefusals` | killed |
| `compareBookBranch.ts` で `unused-in-record` を確認済みの後続にも含める | `C85.Consumer.FollowUps` の保存分類の比較 | killed |

`V85.Query.HiddenTarget` は公開操作で相手の `knownTo` が変わる対象照合を検証しています。そのケースだけでは、非縮約のレイアウトを誰の視点に投影するかは区別できないため、台帳の実装箇所から `projectResponseKnowledge` を外しました。

## T83 への引き継ぎ

次の公開結果を振り分ける箇所には、T83 の表に対応する個別の判定の種類がありません。T85 の行では呼び出し側の約束を記録しています。

| 箇所 | 公開結果 |
| --- | --- |
| `src/moves/responseWarnings.ts:27`、同 :47 | `manual-only` / `can` / `undecidable` / `cannot` への集約、`marked` |
| `src/moves/windowResponse.ts:22`、`src/ui/route/ResponsePointRow.tsx:37` | 定義済み・未確認の候補群と、撃てる名前・不足理由の選別 |
| `src/moves/landingRecord.ts:46`、`src/moves/compareBookBranch.ts:69` | `proven-at-window` / `unused-in-record` と比較の後続 |
| `src/core/archive/rejudgeBranch.ts:91`、同 :114、同 :115 | `awaitingRecheck` / `changed` / `wordingOnly` |
| `src/moves/bookArchive.ts:137` | 初手だけの枝の空の再判定 |
