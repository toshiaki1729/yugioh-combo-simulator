# Firestore storage protocol

All paths below are relative to `users/{uid}/`. The UID is the Firebase Auth UID.
The adapter always uses the owner that started a request, including on retries.

| Document | Fields | Meaning |
| --- | --- | --- |
| `state/head` | `id`, `count`, `bytes` | Generation, number of scope heads including tombstones, and UTF-8 export content size. |
| `heads/{scopeId}` | `id`, `pages`, `parents`, `bytes`, `digest` | Visible manifest ID and page count for one scope, parent scope IDs, content size and membership digest. |
| `manifests/{id}-{index}` | `payload` | JSON array of rows `[key, revision, documentId]` with an optional fourth field `editRevision`. Page numbers start at zero. |
| `records/{documentId}` | `payload` | One record's original JSON string, including its format version. |
| `receipts/{encodeURIComponent(changeId)}` | `id` | Attempt that committed this change. Retained across subsequent edits and deletion. |

`key` is the exact key from `src/library/records.ts`. The same mapping covers
environments, deck headers, deck versions, route headers, branch revisions,
nodes and saved cards. `revision` is the latest publication ID for this key.
When publication only guards an unchanged reference, `editRevision` carries
the last actual edit through any number of guards. Otherwise it defaults to
`revision`. Both are covered by the same digest and read together. A null
`documentId` retains the revision of a deletion. An absent referenced document
is reported in `RemoteImage.missing` with its revision retained. An unreadable
record string is passed unchanged to the library decoder. An incomplete manifest
blocks publication because it cannot establish the complete set of revisions.
Each route is one scope including its header, branches, nodes and saved
cards. Each deck, deck version and environment has its own scope. The scope
ID is the SHA-256 hex digest of its header key encoded in UTF-8. The manifest
retains the original keys. A hash keeps long imported keys within the document
ID length limit. The only indexed field is the `parents` array for finding
references when deleting a parent. Record and manifest payloads are exempt.
The head binds membership to the scope with a SHA-256 digest of the UTF-8
encoding of `JSON.stringify([address, parents, pages])`, where `pages` contains
the exact manifest strings in order. Earlier experimental heads without this
evidence are refused as damaged. A consistent manual rewrite of both the
manifest and its evidence lies outside this check.

## Publication

1. Read the generation and the scope heads for the change. Follow the current
   and proposed parent references. Read the manifests and records of these
   scopes only for ordinary edits. Whole-item deletion checks all manifest
   pages for complete and unique membership, reads the affected payloads,
   queries referencing heads and refuses if any unchanged child would lose
   its parent. Recheck the generation. A concurrent change invalidates this
   read and the adapter retries.
2. Check the change receipt, then run `checkPublication` on the scoped image.
   An existing receipt still acknowledges a change after later edits or
   deletion. A receipt can also be read separately without sending a held
   payload. Check aggregate export size by substituting the changed scopes'
   byte counts. Each key/value pair includes one separator byte, with the
   final separator discounted once for the entire envelope.
3. Write new record documents and paginated manifests with fresh IDs.
   Retain unchanged record pointers. Verify every staged string by reading
   it back before making any of these documents visible.
4. In one transaction, check the receipt and the generation used in step 1.
   Advance the affected heads together with the generation and receipt.
   A concurrent winner causes the adapter to discard the attempt and start
   again, up to three attempts per call. This protects the dependency checks
   and size calculation. Ordinary edits do not read unrelated routes.
5. Explicitly delete displaced payloads and old manifest pages after a successful
   switch. Only the staging documents of a rejected attempt are discarded.
   A process exit, a failed cleanup or a lost transaction response can leave
   unreachable documents. Readers ignore them. An ambiguous transaction
   outcome must never cause the writer to delete potentially published data.

## Deletion and damage

A route deletion covers the route header, all branches, nodes and saved
cards. It preserves deck versions, including versions used by other routes.
A deck deletion also covers all of its versions and routes. A missing
document still has a manifest key, a revision and a membership derived
from the scope head's parent IDs. The download maps these IDs back to
record keys in `RemoteImage.parents`. The browser keeps that index alongside
`missing`, so neither operation needs to decode a damaged card or header.
After confirmation, callers can pass `{ kind: 'deck' | 'route', id }` as
the fourth argument to `client.save` or `client.saveWithOutcome`. This
identifies the deletion even when there are no readable records to remove.

Publication checks the original revisions, all live keys in a removed
scope, and incoming references. An intervening edit or new dependant
conflicts. An incomplete or inconsistent manifest fails as damaged.
Only a complete deletion advances the heads. The next manifests contain
tombstones with the deletion revision, no live pointers or parent links.
The receipt remains available. The new byte count excludes missing and
deleted documents. The normal cleanup removes superseded payloads.

### Admission in the browser

Before accepting a signed-in deletion, the browser rechecks the confirmed
membership, revisions and pending work from all tabs in the same owner
transaction that would queue the deletion. This applies to explicit
deletions and removals inferred from the submitted records. Removing an
environment also updates the settings of all affected decks atomically.
Deck versions are removed only with their deck.

The check covers all members, required parents, pinned versions and
references added, changed or removed by earlier operations. It uses both old
and new parent links, including null entries, missing payload markers, held
imports, branch deletions, in-flight edits and active conflict views. A
guard that only checks an unchanged parent does not count as an edit.
Admission and the final overlap check compare edit revisions. The browser
keeps this distinction for queued guards, across acknowledgement and after
a receipt refresh. The deletion uses the current publication base. A real
intervening revision requires confirmation even if the bytes match.
Unrelated sibling edits can still publish. A refused deletion changes
nothing in storage and produces no deletion copy. The refusal identifies
the blocking IDs. An obsolete confirmation needs a fresh one. If the shared
store is unavailable, a signed-in deletion cannot be accepted locally.

`client.listPendingChanges()` reconstructs exact exports without sending,
acknowledging or removing work. Retry eligible changes, check receipts or
explicitly confirm recovery, even without a conflict. A successful recovery
detaches outstanding copies. If the target still exists, confirm its deletion
again from the downloaded version. Damage discovered after admission does
not narrow the queued deletion's original membership. A suspended creation's
unchanged deck guard can still be skipped for a healthy sibling after a
receipt check. Whole-item deletion never bypasses overlapping work.

Signed-out history stays local and does not block deletion. A signed-in user
who declined uploads has the same admission checks as any other account.
Explicit recovery can read that account without granting consent or uploading
any change. Unavailable storage, an unreachable remote or invalid membership
can prevent deletion. Keep the original data for export and a later retry.

## Explicit winner recovery

Only an explicit signed-in `client.loadWinner()` archives the owner's queue.
Opening the editor, signing in, checking receipts, reading the viewer and
resolving a signed-out tab conflict do not do this. After a local storage failure, recovery is blocked in the affected tab
for that owner until reload.
From confirmation through installation of the recovered view and status or
failure, only the initiating editor is locked. It finishes already accepted
writes and ignores stale import results. Every adopted snapshot, including
a refusal's replacement view, determines the displayed value, save status
and retry control together. A delayed status for a replaced view is ignored.

1. Read the shared partition and check receipts for its pending IDs and
   unresolved copies. Download one complete generation. Check negative
   receipts again. Each newly confirmed ID triggers another download and
   reduces the unchecked set.
2. In one owner-partition transaction, compare the input with the current
   snapshot and verify that the initiating session is still active. Rebuild
   each unacknowledged change's original library from its saved differences
   in originating order. Keep existing copies once, respect explicit discards,
   and validate each export separately against the T60 size limits.
3. Detach every previous conflict view across this owner's tabs. Replace the
   shared records, revisions, parents and missing markers with the same
   downloaded image, empty the queue and advance the local recovery version.
   A pending deletion becomes a copy too. Deleting the downloaded version
   requires a new confirmation. A failed read, validation, copy construction
   or write does not install a partial image or discard working data.
   Positive receipts already obtained and independent uploads that settled
   during recovery still count. A completed write belongs to its original
   owner across a session switch.

The result includes the working `snapshot`, distinct newly archived
`archivedChangeIds` and all outstanding `copies`. An operation can produce
several IDs. Each copy has its change ID, client ID, the original records
for a T60 export, affected item keys with create/update/delete operations,
an `outcome` and an `awaitingReceipt` flag. An empty library is a valid deletion copy.

Before sending an edit or a confirmed deletion, the store commits its
change ID and attempt number in the owner's partition. A successful
IndexedDB `put` alone cannot start publication. If that transaction aborts,
the change remains pending and exportable. A second local transaction
checks the active session, consent, recovery version, queue and outstanding
attempt again and starts the request while holding the partition. If the
checks fail, it cancels only that attempt. Neither step reads Firestore.

A change known never to have been sent is `unsubmitted`, a definitive
refusal is `rejected`, and a possible acceptance is `uncertain`. If the page
closes after the first commit, the next session cannot tell whether the
request started. It keeps the attempt uncertain until it has evidence.
Only uncertain changes await receipts. A delayed refusal updates the original owner's
copy even after the editor closes. A copy can also be `acknowledged` while
the authoritative image is still outstanding.
`client.listConflicts()` returns outstanding copies after a restart.
A new edit starts from the downloaded revisions. A pre-recovery editor is
refused. An upload cannot start after archival. Retry only targets queued work.

## Displayed save state

`deriveSaveState` in `src/library/saveStatus.ts` compares the displayed
snapshot with the shared owner partition. The store returns both from the
same transaction when a tab is viewing a conflict. Upload and retry eligibility
use the shared queue and its complete dependencies. The conflict view can
omit a parent that the shared queue has. Only queued changes can be retried.
An independent retryable failure keeps its reason and retry action even
alongside a conflict. A session tracks scheduled automatic uploads and the
change being sent. During an independent upload the editor can temporarily
show saving and hide retry. When it finishes, the shared queue determines
whether retry returns. Uploads run in sequence within the session. The
editor can still accept and export edits while the network is stalled.

Each local owner transaction that updates the partition advances its
`version`, including updates to copies. This counter orders observations
within the browser. It is independent of record revisions and the recovery
version. The page keeps the most recent observed partition per owner,
including the signed-out partition. It orders selections by the operation
that established them. Consent preserves the selection. On a store without
partition metadata, the client rereads the owner and compares the returned
shared snapshot. A delayed edit retains its own base if another writer
replaced that edit or recovered the library, even if the bytes match.
Both recovery paths check shared state again on success and failure. A
successful recovery returns records and copies from the same observation,
with the IDs archived by that operation.

The reservation transaction assigns an increasing attempt number. At
dispatch, the store cancels a delayed reservation if a newer attempt for
the same change is still waiting or has supplied the latest failure
reason. This keeps overlapping requests in attempt order even when tabs
resume out of order or repeated failures leave the queue unchanged.
Cancelling a reservation leaves other attempts and their receipts intact.
For each change ID, the store records which attempts await a reply, whether
an earlier attempt may still have committed, and the latest attempt that
supplied a failure reason. A late refusal closes its own attempt once.
It cannot replace a newer reason. A definitive refusal, including an
export size failure, leaves no uncertainty unless another attempt could
have committed. When a conflict triggers a skipped predecessor lookup,
the browser closes the conflicting attempt first. A positive lookup
belongs to the predecessor. Reading a committed transaction before its
callback returns does not apply the result twice.

`getChangeOutcome` combines this durable evidence with the stored results
even after a copy is discarded. A confirmed commit stays acknowledged if
cleanup fails. A reply arriving after the writer closes still belongs to
the original partition. The adapter notifies local subscribers and broadcasts
`null` on the database's receipt channel after committed updates, including
updates to copies. Each editor rereads only its own partition. It also
checks on subscription and focus. On page restoration or return to a
visible tab, only the latest resume can enable input, after it has obtained
the corresponding status, records and copies. Receipt resolution can
update the displayed records on the same recovery version. Other views
keep their working records and derive status for their displayed IDs.

## Local storage failure

An error opening, reading, writing or committing this browser's library
storage stops work for the affected owner in this tab (a failed database
open currently affects every owner; see C79 below). Observation reads,
copy reads, settlement writes and receipt retention use their bounded
immediate recovery first. A failed acknowledgement settlement can instead
retain the receipt. If that succeeds, the editor continues normally.
Ordinary refusals, validation or size problems, cancelled transactions,
card loading errors and remote failures alone do not enter this state.

The first unrecovered failure freezes the last installed working records,
accepted inputs still awaiting installation and distinct previously
offered recovery, conflict and pending copies (except the cases C78, C81
and C82 below). The editor captures inputs
when admitted to its local queue. Direct client saves capture the submitted
record view before the write. Later typing can supersede the same draft.
Opening picks, unfinished composer answers and unsubmitted note drafts are
outside this capture. An installed deletion is reflected in the working
records. A deletion whose result was never installed must be checked after
reload. Competing inputs are kept separately, including the submitted
content of an unresolved conflict.

Each distinct file is an independently importable version 1 envelope with
its dependencies and the usual per-file and per-record limits. Files can
be downloaded again without consulting storage, Firebase or card data.
A known empty working library is exportable. A failed initial read with
no known records or accepted input offers no invented library.

Until a full reload, edits, selection, consent, new publication, retry and
recovery are blocked for that owner. A transaction or publication already
started may finish. No delayed result changes the frozen exports. No
failed settlement is queued for later replay. Neither refocusing the
window nor returning to the account unlocks it. Sign-out requires
confirmation. Switching accounts hides the previous owner's files and
returning makes them available again. A failed inspection or cleanup of
signed-out records affects the source partition. The signed-in destination
can continue if its own storage works. Other tabs keep their normal state.

Export every needed file before reloading or closing the page. On reload
the editor uses durable records, dispatch evidence, settlements and newly
obtained receipts. A potentially committed attempt stays uncertain without
enough evidence. If storage remains unavailable, the failure state appears
again. Once storage works, restore a file with 「ファイルから読み込む」.
Import into a non-empty library does not overwrite existing records or
replay deletions. A fresh signed-out profile can restore each full view
independently.

## Temporary limitations (until T139)

These deviations from the guarantees above are known in the Part B build and
are documented for the author with workarounds in `docs/setup.md` →
「一時的な制限」. T139 fixes them and removes both descriptions.

- **C76** (T138 review-3 #4). With healthy storage, an older (skipped-predecessor) lookup
  failure can overwrite a newer quota reason in the displayed status.
- **C77** (review-3 #8). The feedback of a retry that could not proceed is
  lost after a selection change.
- **C78** (review-3 #9). A guest inspection during adoption can replace the
  last displayed guest records in the guest working recovery file.
- **C79** (review-3 #11). One failed database open puts every owner on the
  adapter into the local storage failure state, not only the owner whose
  partition was accessed.
- **C80** (review-3 #12). An edit admitted during the sign-out check is not
  counted, so sign-out can proceed without 「保存していない変更があります。」.
- **C81** (review-4 #2). A committed change X whose response is held is
  retired when a conflicting change Y installs the other view. After a later
  local storage failure, X is in no recovery file; it stays only in the
  unreadable local database.
- **C82** (review-4 #3). With a peer's unrelated change, whole-library
  equality never matches, so an installed capture is never retired. A later
  failure can offer an obsolete input as 「最後の変更を含むライブラリ」, and
  healthy narrow-screen redirect sign-in is suppressed.
- **C83** (review-5 #1). When an account notification arrives during
  narrow-screen redirect preparation and the redirect then fails, the sign-in
  failure stays displayed, and a later failed sign-out shows no
  「ログアウトできませんでした。もう一度お試しください。」. The reverse ordering
  behaves as described.

None of these permits a redirect to discard protected work, owner mixing or
a viewer-initiated application-data write.

## Late receipts

An in-flight publication can still commit. A positive callback or
`client.refreshReceipts()` after reopening checks the original owner's IDs,
even with an empty queue. Discarding the contents of a copy leaves its
unresolved ID available for this check. An absent receipt alone leaves a
possibly accepted change unresolved.
A refresh with no positive receipts or outstanding images needs no library
download. A positive receipt that requires a new image is recorded before
the next lookup or download. The ID leaves the unresolved and submitted
sets and enters `imagePendingIds`. It is acknowledged and cannot be resent.
The original bytes stay exportable until the authoritative image is installed
or the user discards the copy. A failed download leaves the editor showing
that the displayed data still needs refreshing. A later receipt check
finishes the download even if the copy has been discarded. A successful
refresh removes the acknowledged copy and includes subsequent remote
renames and deletions. A refresh preserves newer local
edits and the records needed to keep their references intact. If another
tab edits during this read, receipt reconciliation can reread the new base.
A validation failure leaves the previous queue and copies available for
another check. A local storage failure follows the freeze and reload
procedure above. Receipt checks never submit a copy.

## Read costs

A full library download reads the generation twice, all heads, their manifest
pages and their live records. Normal publication reads only the affected
scopes, the receipt, the generation and the staged documents, including
verification and the transaction. There is no background polling.

`test/rules/quota.emulator.ts` counts SDK document reads, query results
(minimum one per query) and transaction reads for one route rename after
importing 1, 5 and 10 completed 71-node Medius routes sharing a deck.
In the emulator the libraries held 93, 457 and 912 live records. The rename
took 106 reads in each case, excluding the initial import and final full
download. Whole-route deletion took 106, 114 and 124 reads respectively.
Each additional route in this fixture contributed one head and one manifest
page to the membership check. No other route's record payloads were fetched.
These counts measure SDK reads in an uncontended run. Actual totals depend
on route size, dependencies, changed payloads and retries.
