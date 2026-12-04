# 入力の監査（T84）

監査した実装は `adebc7b70912b669d0c06d38ecb241b1941f6bcd` です。判定の種類の引き継ぎ元は `34c2e903b8af725cb9aa43f7972a59f66762f5cd`（`verdictHandoff.json`）です。

`ledger.json` の `C84.Request.*`、`C84.Procedure.*`、`C84.Question.*`、`C84.Filter.*`、`C84.Complete.*` に、入力側とコア側の箇所を記録しました。未解決の指摘は `F-C84-*` と既存の指摘を参照します。確定する手のテストでは、入力して確定した手を元の盤面から直接 `applyNode` に渡して、盤面が一致することを確認します。ケースに応じて、候補に出ない個体、選べない回答、書き替えたノードを同じ条件で比較します。選択分岐で元と同じ答えを除くことや、古い編集プレビューを拒否することは、記録の編集操作に対する条件です。

## T110 で照合する箇所

`composerInventory.json` は、入力の種類、手順の種類、質問の種類、完了結果の種類と、`src/moves/` から確定・公開・再生を呼ぶ箇所を台帳の行に結び付けます。`composerInventory.test.ts` は、対象の型にリテラルの種類（`kind` と `'kind'` を含む）が追加された場合と、監視対象名の直接呼び出しまたはプロパティ呼び出しを追加した場合に検出します。呼び出しはファイル・関数宣言・呼び出す名前と出現回数で照合します。別名を介した呼び出し、既存の `complete` を返すだけの新しい分岐、監視対象名を使わない新しい処理経路は、T110 でソース差分も確認します。

### T117 に引き継ぐ判定

`K83.8334eb6304a2ea8b026b` は候補を作るときの診断を記録しています。フェイズが合わない誘発について、`test/moves/chainDraft.test.ts` の `marks a Battle Phase trigger and refuses to queue it during Main Phase 1` は次の結果も確認します。

- `src/moves/triggerDraft.ts:82` の候補生成で、候補に `trigger-phase-invalid` が付き、選べない状態になります。
- `src/moves/draftQuestions.ts:137` の回答処理で、その候補を送ると `trigger-phase-invalid` の下書き拒否になります。

## 判定を取り除いた場合の確認

各変更をシステムの一時フォルダへ 1 件ずつ書き、専用の Vitest 設定で対象のファイルとテストだけに適用しました。下記の変更はいずれも引用テストが失敗しました。

| 台帳の行 | 取り除いた判定・処理 | 失敗した結果 |
|---|---|---|
| `C84.Filter.ProcedureOccupiedSlot` | `procedureChoices.ts` の占有枠の除外 | 占有枠 0 が候補に出ました。 |
| `C84.Filter.AnswerSelection` | `draftQuestions.ts` の最小選択数の検査 | 0 件を回答したときに、下書きの診断が変わりました。 |
| `C84.Filter.RequiresApplied` | `clauseDraft.ts` の従属節のスキップ | 任意の先行節を省く入力が `clause-outcome-invalid` になりました。 |
| `C84.Filter.FixedSource` | `clauseDraft.ts` の発動元の固定 | カードを配置した後に発動元を選び直す質問が出ました。 |
| `C84.Filter.GrantSource` | `effectCandidates.ts` の不適格な付与元の除外 | 墓地に置いたモルモラットの付与効果が候補に出ました。 |
| `C84.Filter.ResolveNewest` | `moveDraft.ts` の指定リンクと解決順の照合 | 古いリンクを指定しても別のリンクの解決が確定しました。 |
| `C84.Filter.ManualNotes` | `manualDraft.ts` の説明の空欄チェック | 空白の説明が下書きのチェックを通り、コアの診断に変わりました。 |
| `C84.Filter.TriggerSummonEvent` | `triggerDraft.ts` の召喚の契機の照合 | 通常召喚した個体のほか、以前から場にいた同名個体も候補に出ました。 |
| `C84.Filter.WindowAnchor` | `windowResponse.ts` の要求した窓 ID の照合 | 別の窓 ID を指定しても分岐が確定しました。 |
| `C84.Filter.WarnedEligibility` | `responseWarnings.ts` のマークの条件を `can` から `undecidable` に変更 | 発動できる灰流うららのマークが消えました。 |
| `C84.Filter.ChoiceAlternative` | `choiceDraft.ts` の元の選択との一致の検査 | 元の選択を入力したときの診断が変わりました。 |
| `C84.Filter.EditPublish` | `actionEdit.ts` の古い正本の検査 | 古い編集プレビューを公開できました。 |
| `C84.Filter.LandingEffects` | `landingRecord.ts` の後続の認定を `can` から `undecidable` に変更 | 窓で使える効果が未使用としてだけ記録されました。 |
| `C84.Filter.ProcedureKind` | `procedureChoices.ts` のモンスター・魔法・罠の区別 | 手札の魔法が通常召喚の候補に出ました。 |
| `C84.Filter.ProcedureLocation` | `procedureChoices.ts` の召喚前の所在の照合 | 墓地に移した個体が次の質問に進めました。 |
| `C84.Filter.ProcedureLeavingSlot` | `procedureChoices.ts` の素材が離れて空く枠の算入 | リリースで空く枠に召喚できませんでした。 |
| `C84.Filter.ActivationHand` | `draftQuestions.ts` の発動元の予約の照合 | 予約した手札の発動元に診断が出ませんでした。 |
| `C84.Filter.ActivationController` | `moveDraft.ts` の発動元のコントローラーによる絞り込み | 相手側のモンスターが発動元の候補に出ました。 |
| `C84.Filter.ActivationCondition` | `effectCandidates.ts` の条件不成立の診断 | 相手の表側モンスターがいないのに診断が出ませんでした。 |
| `C84.Filter.SetActivationSlot` | `draftPlacement.ts` のセットした枠の固定 | セットした魔法カードの発動で枠を選び直す質問が出ました。 |
| `C84.Filter.PendulumPlacement` | `draftPlacement.ts` の両端の枠への限定 | 中央の枠でもスケールを選べました。 |
| `C84.Filter.Selector` | `effectCandidates.ts` の選択条件の照合 | 指定外の種類のカードに診断が出ませんでした。 |
| `C84.Filter.OptionGate` | `clauseDraft.ts` の選択肢と対応する節の照合 | 選んでいない節が試算され、合法な選択が拒否されました。 |
| `C84.Filter.NamedDeckCopies` | `draftSearch.ts` の判明済みの名前候補の採用 | デッキにあると確認した個体を選べませんでした。 |
| `C84.Filter.DeckIdentity` | `draftDeckIdentity.ts` の仮定の記録 | 入力した仮定がノードに残りませんでした。 |
| `C84.Filter.Host` | `draftPlacement.ts` のモンスターゾーンへの重ね先の限定 | 手札などの個体が重ね先に出ました。 |
| `C84.Filter.ManualDetach` | `manualOperations.ts` の素材の所在の限定 | 素材でない個体も取り除く個体を選ぶ質問に出ました。 |
| `C84.Filter.UnknownOpponentDraw` | `draftDeckTop.ts` の未登録の相手デッキへの対応 | 相手への不明なドローの入力が止まりました。 |
| `C84.Filter.TriggerFirstCondition` | `triggerDraft.ts` の最初の誘発の条件検査 | 先行リンクが必要な誘発を最初に確定できました。 |
| `C84.Filter.ResponsePoint` | `responsePoints.ts` の応答窓の照合 | 順番待ちの誘発がある窓を相手の応答点として表示しました。 |
| `C84.Filter.ResponseDefinition` | `windowResponse.ts` の発動タイミングの照合 | 直前のリンクへの応答だけに使える効果が召喚直後の候補に出ました。 |
| `C84.Filter.LandingPhase` | `routeArchive.ts` のチェーンが残る盤面での拒否 | 未解決のチェーンを残して着地点を記録できました。 |
| `C84.Filter.OptionGate` | `draftOptions.ts` の発動元に応じた配置の選択 | 手札からの配置で、記録する選択が一意に決まっているのに選択肢が出ました。 |
| `C84.Question.Link` | `draftActions.ts` の解決中のリンクの除外 | 解決中のリンクが無効にするリンクの候補に出ました。 |
| `C84.Filter.ResponseGroups` | `windowResponse.ts` の確かめられない誘発の振り分け | 未確認の発動条件を持つ応手が「確かめられない誘発」に出ませんでした。 |
| `C84.Filter.ProcedureLeavingSlot` | `procedureChoices.ts` の素材が離れる枠の扱い | リリースで空く枠 0 が召喚先の候補に出ませんでした。 |
| `C84.Complete.NegatedDefined` | `clauseDraft.ts` の無効になった解決節の省略 | 無効になったドローの処理について質問が出ました。 |
| `C84.Complete.NegatedDescribed` | `describedDraft.ts` の無効になった手動操作の省略 | 説明の入力の前に、無効になった効果の操作一覧が出ました。 |
| `C84.Complete.BookAction` | `bookEditor.ts` の停止中の枝の公開の拒否 | 停止中の枝に操作が公開されました。 |

手動の操作一覧から入力できなかった無効化 3 種は、一時プローブで同じ解決ノードに操作を付けて直接確定し、`effectNegated`、`activationNegated`、`negatedEffects` への追加を確認しました。使用回数、制約、同時誘発、相手の手札への戻し、魔法のセット先 2 通り、フィールド魔法をセットするときの表側・裏側の置き換え、表側魔法の再発動、手順の発動元の確認も、一時プローブで台帳に記録した差を確認しました。

追加の一時プローブでは、表示名だけを重複させた二択の両方、非チューナーの所有者を固定してコントローラーを変えた手動シンクロ召喚、月の書に相当する同じ枠での裏側守備表示への変更を照合しました。引用テストとプローブの盤面は、用意した盤面または操作を確定して作りました。
