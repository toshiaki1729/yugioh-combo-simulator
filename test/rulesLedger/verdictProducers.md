# 判定の生成箇所（T83）

`ledger.json` の `V83.` で始まる行は、規則の項目から逆引きしたものではなく、診断・判定を生成する式から作った目録です。同じ診断コードでも呼び出しが異なれば行を分けています。「判定文」の行はメッセージ表と診断生成関数の契約を示します。呼び出し条件を確かめた証拠は、その生成箇所の行に載せます。

判定の行は変更を検出する目録です。ルールの証拠は [判定の種類](verdictKinds.md) に対応させます。同じ処理を中継するだけの行は単独で検証する必要がありません。従来の分類と実行例はそのまま引き継ぎます。

`verdictProducerInventory.test.ts` は、現行のソースから TypeScript の構文木で対応する式を拾い、行 ID とファイルごとの指紋を比較します。呼び出しとその分岐・ループを構文トークンで照合するため、行番号やトークン間の空白を変えたり、同じ関数の途中に別の生成箇所を挿入したりしても、既存の行 ID は変わりません。前にある条件分岐で処理を抜けられる場合は、その条件分岐も指紋に含めます。`switch` は比較対象と `case` の両方を照合します。`verdictProducerIds.json` は当初の行 ID をその式に結び付け、新しい箇所には指紋から ID を割り当てます。判定の変更後は旧行の ID を維持し、継続、置き換え先の ID、または到達しなくなった根拠を記録します。指紋は次の式で出力できます。

```ts
JSON.stringify(digestVerdictProducers(readVerdictProducers()), null, 2)
```

### ソースの確認と引き継ぎ

対象は `src/` の実行時の式です。診断・判定の形は `verdictPayload.ts` にあります。状態、条件の成否、応答の可否、診断コードなどを決める箇所も含めます。ソースの目録で探索するものは次のとおりです。追跡が途切れる形は後述の一覧で扱います。

- 判定を作る式。判定を表すフィールドを設定するオブジェクト、既存の診断を書き換える式、診断を投げる箇所を含みます。関数内や呼び出し先で作った判定が、戻り値・生成器の出力・例外に届く場合、関数本体と各呼び出し位置を別々に記録します。ゲッターは本体と読み出し位置を記録します。
- どの判定を返すか、判定を返すかどうかを選ぶ関数・定数。種類・状態・コードを決めるフィールドの値と、その結果に至る分岐を出発点にします。途中で処理を抜ける条件、戻り値を選ぶ条件、選択に使う変数の初期値・代入・引数・呼び出し先の戻り値を、ソース内で参照を解決できる限りたどります。状態や既知の診断コードだけを返す関数は、まだ呼ばれていなくても登録します。関数の本文だけが変わったときも、定義のあるファイルの指紋が変わります。
- 上の関数を呼ぶ位置。公開し直した名前、別名、ローカル関数を経由しても元の実装に対応付けます。定数の参照を介した依存は定義で照合します。いずれかの構成型がオブジェクト型の仮引数では、呼び出し側の実引数まで追跡しません。この制限は盤面の入力だけでなく、実装側が渡す選択用の定数や分割代入にも及びます。値をそのまま引き渡す関数、受け取った判定を格納するだけの配列・プロパティ・画面の状態には、生成の証拠がありません。たとえば `ComparisonView.tsx` の `[routeBook, id]` は再計算に使う依存配列です。判定を実行する呼び出しには独自の行があります。

`verdictSemanticInventory.ts` は生成する式の型を契約と照合し、そこで作った値を参照先、戻り値、呼び出し側へ順にたどります。`referenceVerdictInventory.ts` はフィールド名の宣言と書き込み位置からオブジェクトを特定し、関数の出力から逆向きに生成元を探索します。`referenceVerdictCalls.ts` は関数として使われる値とゲッターの参照から呼び出し位置を列挙します。照合する 2 系統は TypeScript のシンボル、値の伝播と制御依存の規則を共有しています。参照側はスキャナーの候補一覧、行 ID、指紋を読みません。版の比較、メッセージ表、空の戻り値、旧記録の復号など、従来から台帳にある箇所は `referenceVerdictMarkers.ts` とも照合します。`verdictClosure.test.ts` は両方の目録のファイル、式の開始・終了位置、構文の種類を全件比較します。末尾に改行がない 1 関数のファイルでは、ファイル全体と関数の位置が一致するためです。呼び出し先と、判定を選ぶ識別子の参照先も指紋に含めます。

### 静的にたどれない箇所

基準の実装は `34c2e903b8af725cb9aa43f7972a59f66762f5cd` です。`verdictResiduals.json` の `classes` に、種類ごとの探索の限界、担当 T110 と扱いを記録します。領域の担当者は判定に影響する箇所ごとに、実際に成立する場合と最も近い不成立の場合の公開結果を確かめます。

| 種類 | 基準時点に調べた箇所 |
| --- | --- |
| `mutableAlias`、`opaque`、`dynamicWrite`、`dispatch`、`getterDispatch`、`opaqueThrow` | `sites` に位置と指紋があります。別名を介した変更 269 箇所、型が不透明な出力 104 箇所、動的な書き込み 92 箇所、呼び出す本体が不明な関数 14 箇所とゲッター 1 箇所、型から診断と分からない明示的な例外 0 箇所です。外部実装が暗黙に投げる値は取得できません。 |
| `objectArgument` | ソース全体で 7,321 箇所。ファイル直下でオブジェクトを初期化する変数、分割代入の仮引数、`src/` の宣言を呼ぶ際に渡すオブジェクト型の値とプロパティ・要素の読み出しを集めます。たとえば `checkSource.ts:16` の `materialGrant` は 107 行目で既定のセレクターに選ばれ、109 行目で `checkSelector` の第 2 引数になります。`checkLinkWindow.ts:5` では分割代入した `chain`、`window`、`history` が応答の可否に関わります。7,321 は探索候補の数です。呼び出し元が渡した通常の入力も含みます。実際の判断に結び付けた 3 箇所は `knownDecisions` に決定箇所と担当を記録しています。 |
| `enumCode`、`rejectedPromise` | 列挙型のメンバーの宣言とプロパティ参照を検索します。非同期では `reject` の呼び出し、`new Promise`、`async` 関数内の `throw` を調べます。どちらも該当は 0 箇所です。拒否理由を外部が受け取る経路や実行時に選ばれる関数の追跡には限界があります。 |
| `sharedFlow` | 意味による探索の対象となった 231 ファイルの 7,567 行 ID を `sharedSites` に記録します。コールバック、制御依存、選択条件とその入力の探索は 2 系統が共有しています。両方の目録が一致しても、この共通部分の完全性は証明できません。 |

`verdictResidualSearch.ts` は共通の値の探索を呼ばず、TypeScript の構文木と呼び出しの宣言を使って実装を読みます。`files` は `src/` の 実装 315 ファイル（TS が 260、TSX が 55）と、取り込んでいる vocabulary.jsonの内容の指紋と、追加で検索した形の位置（1 始まりの行・列）です。改行形式をそろえてから照合します。新規・変更ファイルでは、そのファイルの候補を位置付きで報告します。既存の位置で定数の値だけが変わった場合も、候補を再確認します。削除されたファイルや該当する候補のないファイルの変更も確認対象に残します。件数は重複する場合があり、判定の種類の数には換算できません。

T110 は元の実装のコミットからの本番コード・判定用データの差分を調べます。台帳のタグは範囲・期待値・指摘の履歴に使います。既知の形を探すこの照合でカードデータの変更や新しい書き方まで検証することはできません。受け入れ時には、箇所が継続するか、置き換わったか（後継 ID）、なくなったか（根拠）、どの種類の証拠を再実行したかを残します。

`verdictRetiredIds.json` には、旧目録が型に判定を含むことだけを根拠に登録していた未分類の行のうち、この定義で引き継ぎ対象から外れた ID を残します。同じ式を別種の役割として確認できた場合は旧 ID を維持します。分類済みの行と証拠は `ledger.json` にあります。

構文木で作る目録とは別に、`rg -n '\b(failResponse|failRoute|checkReservedInstance)\b' src/core src/moves` と `rg -n 'ok: false|status:|undecidable|disproved|finding:|diagnostic:' src/core src/moves` で、呼び出し、オブジェクトの戻り値、型宣言を確認しました。版の比較式も別に検索しました。

| 呼び出し・生成の形 | ソースで確認した箇所 |
| --- | --- |
| メッセージ表、コードを引数に取る生成関数、関数内の補助関数 | `historyMessages.ts`、`operationMessages.ts`、`responseMessages.ts` の 14 項目、`bindClauses.ts` の `fail`、`decoding/messages.ts` の `fail` |
| ラッパーの定義と、特定のコードを渡す呼び出し | `moveRules.ts` の `checkReservedInstance` と 15 箇所の呼び出し（`board.ts` を含む）、`routeMessages.ts` の `failRoute` と 27 箇所、`responseMessages.ts` の `failResponse` と 22 箇所（`responseBoard.ts` と `queryResponseEligibility.ts` を含む） |
| `ok: false` と `diagnostic`、および `status` と診断を持つオブジェクト | `responseSelection.ts` の `diagnostic`、`activationConditions.ts` の `finding`、`actionEdit.ts` の `edit-preview-stale`、`effectCandidates.ts` の診断への `status` の追加 |
| 診断を直に返す式、応答の判定を返す式、空の戻り値 | `checkSource.ts` の `hand-permission-unverified`、`activationConditions.ts` の `activation-zone-unknown`、`queryResponseEligibility.ts` の `facts` を含む結果、`bindClauses.ts` の `judgeBinding` |
| `kind: 'undecidable'` と `kind: 'disproved'` の条件結果 | `respondedEffect.ts` では 5 箇所、`evaluateConditions.ts` では 18 箇所。`trap-subtype-unknown` と `responded-resolution-unknown` の `finding`、デッキと非公開領域の `cause: 'hidden'`、条件式で `disproved` を選ぶ戻り値を含みます。 |
| 版の比較と、先に実行を打ち切る条件 | `history.ts` の `Number(version) >= Number(minimum)`、`decodeIndex.ts` の `input === SAVE_FORMAT_VERSION`、`moveRules.ts` の `if (effectLink)` |
| 展開した診断のコードの変更と、関数を経由した作成 | `confirmDeckSelection.ts` の `deck-presence-unknown` と `failAbsentDeckCard`、`actionCorrespondence.ts` と `actionEdit.ts` の `refuseRecord`、`checkChoiceBindings.ts` の `invalid` |

上の呼び出し数と条件結果、応答のメッセージ表は、目視した内容と照合します。別名でインポートした生成関数、名前空間経由のラッパー、診断に直接書いたコード、新しいファイル、先行条件の反転、条件結果と応答のメッセージの追加は、テスト用のソースを渡して検出を確かめます。再エクスポートとローカル関数を重ねて呼び出す例では、型による二つの目録を変更後も照合します。

`verdictHandoff.json` の `sourceCommit` は、調べた実装のコミットです。`owners` は T111・T112・T113・T115・T116・T117 の未分類の種類 ID を保持します。種類を分類したら、その ID を一覧から外します。担当の境界と照合方法は [判定の種類と担当](verdictKinds.md) にあります。

第 6 回時点の探索結果には、表示と収集だけの式も含まれます。再照合ではそれらの旧 ID を数えますが、現行の行と担当一覧からは除外し、理由を `verdictPassThrough.json` に残します。

### 召喚とセットの一手全体

`getUnauthorizedProcedures()`（`verdictProcedureScene.ts`）は紙 OCG の先攻メインフェイズ 1 の準備盤面を作ります。盤面の検証に必要な札だけを含みます。手札には「ジェネティック・ワーウルフ」「岩石の巨兵」「強欲な瓶」、および「ブラック・マジシャン」2 枚、デッキには「岩石の巨兵」2 枚があり、両者の場とチェーンは空です。通常召喚は残り 1 回です。

いずれも `commitBareProcedure` が作った正規の一手から 1 カ所だけを変更し、`decodeExecutableNode` を経由して評価器 7 の `applyNode` に渡します。対照は `verdictReducer.test.ts` の `confirms the closest legal controls for the whole-node authorization findings` が確認します。

| 入力 | 評価器 7 で確認した結果 | 指摘 |
| --- | --- | --- |
| `extraDraw`。通常召喚の節に、デッキから「岩石の巨兵」1 枚を引く操作を追加する | 確定。デッキ残数 2 → 1、判定なし | `F-T83-NORMAL-EXTRA-DRAW` |
| `freeSpecial`。表側の通常召喚を `method: 'special'` に替える | 確定。モンスターを配置し、通常召喚は残り 1 回、判定なし | `F-T83-UNGROUNDED-SPECIAL` |
| `wrongMonsterSet`。モンスターのセットを `method: 'special'` に替える | 確定。裏側守備で配置し、通常召喚は残り 1 回、判定なし | `F-T83-MONSTER-SET-METHOD` |
| `wrongTrapSet`。通常の罠のセットで移動の `cause` だけを `'effect'` に替える | 確定。裏側で配置し、効果の参照・チェーン・判定なし | `F-BASIC-UNBOUND-FIELD-MOVE` と同じ未束縛の移動 |
| 妥当な罠のセットと、同じ配置先を `summon` に替えた手順を比較する | 対照は確定。差し替えた手順は `summon-location-invalid`（「ルール上不可能」）。入力盤面は同一 | `V83.applySummon.checkSummon.failOperation.3` |

### 判定なし・「自動判定未対応」の経路

解決・訂正・再判定の経路では、操作に関する判定が手の判定を優先して置き換える場合があります。下表は最終表示が同じでも別々に追跡します。承認済みの未確認は、定義がない効果全体と、手順・他の表側カードなどの特定の未確認箇所です。汎用処理の欠落や履歴の不整合はその理由に含めません。

| 生成箇所・診断 | 確定と未確認の範囲 | 担当 |
| --- | --- | --- |
| `bindOutcome` に定義も束縛の組もない → `judgeBinding` の第 2 の空の戻り値 | 通常召喚・セット・定義なしの手順に加え、未束縛の特殊召喚や余分な操作も確定します。手順全体の権限、リリース・素材・召喚先と操作数をここでは保証しません。 | T94。素材と個別の召喚方法は T98–T101 |
| `judgeBinding` → `describeActivation` の手順分岐（`procedure-not-evaluated`） | 手順の定義または前提に条件があり、条件を評価していなくても操作を確定します。条件を確かめられる盤面と、条件を満たさない盤面で同じ判定になることは `F-T83-AUTHORED-PROCEDURE-CONDITIONS` に記録しました。 | T94。固有の手順は T97・T101 |
| `judgeBinding` → `describeBinding`（`binding-complete`） | 節の選択・操作の束縛だけで「合法」を返す経路です。表側攻撃表示の通常召喚を表側守備表示に替えた直接入力も「合法」になることを `F-T83-AUTHORED-NORMAL-POSITION` に記録しました。 | T94 |
| `judgeBinding` → `describeActivation` の発動分岐（`activation-not-evaluated`） | 補助定義・前提の条件、発動順に記録のない誘発、評価器 5 以前の発動対象を区別します。定義不在の発動は先に版不足またはプレイヤーの記述の処理に入ります。 | T90（発動）、T102（誘発）、旧版は T110 の互換確認 |
| `checkPermissionConditions` → `prepareClauses`（`permission-condition-manual`） | 他のカードによる速攻魔法の手札発動許可。その条件を評価できない場合に限って、根拠つきで手動確定できます。自動のままなら `bindManualClaims` が `manual-required` を返します。 | T103 |
| `bindManualClaims` の節による `manual-required` と `judgeBinding` の `binding-unsupported` | 自動では拒否し、条件に合う手動記録を確定します。未対応節の内容、または `checkPresence` 以外で失敗した処理の成否は確かめていません。 | T107 |
| `checkPlayerDescription`（`description-needs-manual`）と `recordManualProcessing` → `describePlayerProcessing`（`description-processed`） | 自動の形式では拒否します。手動で発動・解決・手順を確定しても記述した効果自体を「合法」にはしません。周囲の条件、素材・費用、使用済み効果、制約などの判定は独立して補います。 | T108。定義がない効果自体の未確認は承認済み |
| `applyPremises` の 2 つの `premise-unsupported` | 評価器 5 以前に後から追加された「その他」の正体を仮定する記録と、手札以外に相手カードを導入する記録をそれぞれ拒否します。前者は保存時の版境界、後者は現行の分岐が相手の手札だけを導入できる境界です。 | T110（互換）、T108（発動の周囲の前提） |
| `applyDeclaration`・`reduceOperation`・`expireRestriction` の `operation-unsupported` | 節の段階を渡さない名前宣言・制約の生成と失効、および振り分け外の種類を確定しません。前者は試算入口の引数、後者は復号時の種類検査でも区別します。 | T88（宣言）、T103（制約）、T110（入口・判定の整合） |
| `describeReplacement`（`replacement-not-evaluated`） | 墓地の代わりに除外する行き先と定義・出典を照合し、置換の適用時期・盤面で有効だったことは確かめません。 | T103 |
| `judgeFieldEntries`（`field-entry-unsupported`） | 登場時の節と出典を記録し、永続効果の状態や後のどの判定に作用するかは確かめません。戦闘中にだけ働く効果も現状はこの表示になります。 | T103（状態と伝播）、T107（スコープ）。具体的な他カードの未確認箇所だけが残り得る |
| `judgeBinding` の `pass`・`closeChain` と、それ以外の束縛なしの `endTurn` | 前二者はパスと終了時の片付けの記録です。正規のパス・チェーン終了では束縛がなく、直後の空の戻り値と結果が同じです。プレイヤーの一手の合法性と区別します。旧版で保存できたターン終了も別に扱います。 | T94（管理上の手順）、T106（ターン終了の入口） |
| `routeSession.record`、`recheckRevision.revisionRecord`、`rejudgeBranch.compareResults`（`move-not-evaluated`／`replayed-without-judgment`） | 下書きの確定・訂正・再判定で、上で判定が付かなかった場合にフォールバックを表示します。元の手順の権限やルールを改めて確かめる処理はありません。 | T94（手順）、T110（下書き・訂正・再判定の整合） |
| `applyOperations` の成功時の空の判定、`recheckManualNode`・`recheckManualCommitment` の照合結果 | 操作の仮適用と定義の照合可能性を表します。プレイヤーの一手として確定・合法とする入口ではありません。 | T108（手動の照合）、T110（入口の整合） |
| `applyClauses` → `judgeBinding` の、対応済みの節が失敗した場合の `binding-unsupported` | `checkPresence` 以外の節で失敗を記録できる場合、照合できる操作だけを適用します。対応済みの節でも、宣言した失敗自体が正しいかはこの判定で確かめません。 | T107 |
| `judgeActivationConditions` の版境界と `judgeBinding` の発動の判定 | 評価器 4 以前では条件を照合しません。条件つきの発動には `activation-not-evaluated` が残ります。現行版の確定や再判定は同じ入力でも条件を照合します。 | T110（互換） |

束縛、前提、登場の版、条件の照合で返す中間結果は、その検査を通ったという意味です。未判定のプレイヤー操作と管理上の処理は上表の経路で区別します。T111 の実行例と残存箇所の照合は [発動条件・節・束縛の監査](historyBindingAudit.md) にあります。

操作の試算で判定を付ける出口と、拒否を返さずに次の検査へ進む出口を T112 で照合しました。C13 の診断組み立て、制約が不明な場合の戻り値、残存箇所は [操作で生じる判定の監査](operationAudit.md) にあります。

「情報不足」で止まる定義の参照、識別できない個体、出典が読めない場合と、適用そのものを判定していない場合は台帳で分けています。発動できるかの照会は `can`・`cannot`・`undecidable` を返します。照会自体の調査は T85 です。

### `activation-not-evaluated` に合流する条件

`applyNode` の発動確定では `startBinding` → `judgeActivationConditions` → `checkActivationConditions` が条件を読みます。下書きと応答の試算も同じ条件評価を呼びます。下表の未対応理由はいずれも同じ診断コードになり得ます。

| 分岐 | その場で確かめていないこと | 担当 |
| --- | --- | --- |
| `evaluateDeck` のセレクター | 名前 1 種・単一のデッキだけを調べる入口です。複数の名前、属性、複数領域、両者のデッキ、別の個体との関係などが条件にあると、選ぶ側が確認できる範囲で条件全体を満たすかを調べません。 | T89 |
| `evaluate` の `targetAvailable` | 指定先の発動節に対象の選択があるかを照合できない場合、その対象が存在するかを調べません。復号器が止める参照不整合と、直接渡した定義での評価を区別します。 | T90・T91 |
| `evaluate` の未実装の条件 | `summoned` と `respondsTo` は召喚・直前の応答に必要な事象と照合しません。旧版では旧版にない応答条件も同じ経路を通ります。 | T102。旧版の互換は T110 |
| `evaluate` の `unsupported` と、裏側の発動を許す条件の内側にある `unsupported` | 読めない発動条件そのものを調べません。裏側の発動元では、未確認条件が裏側からの発動を本当に許すかも未確認です。 | T91。承認済みの例外はカードと未確認の箇所を特定できる場合に限ります |
| `checkMonsterSourceFace` の候補に反転コストがあるが、`mustFlipSource` が保証しない場合 | 任意の節・宣言した選択肢・先行節の適用・選択した個体によって、この発動のコストとして**裏側の発動元自身が表側になるか**を調べません。唯一の反転コストを飛ばした発動が両入口で確定するケースを `F-T83-FLIP-COST-BINDING` に記録しました。 | T90。下書きの選択との接続は T92 |
| `checkMonsterSourceFace` の反転コストが見つからず、発動節が `unsupported` の場合 | その発動節に、裏側の発動元を反転する処理や別の発動許可があるかを調べません。`checkActivationConditions` の判定にカード名と未確認の本文が欠けることを `F-T83-UNREAD-ACTIVATION-ATTRIBUTION` に記録しました。 | T90（発動判定での出典の明示）、T107（発動節の処理） |

`judgeBinding` が条件の評価を経由せず同じコードを出す場合は、補助定義か手順の前提の未評価（T90）、発動順にない誘発の時点（T102）、旧版で再生する発動対象（T110）、および本体定義がない経路（T108）を区別します。現行の定義なし効果の手動確定ではプレイヤー記述の判定が優先され、版不足を明示する経路は「情報不足」が優先されます。
