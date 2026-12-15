# Firestore storage protocol

All paths below are relative to `users/{uid}/`. The UID is the Firebase Auth UID.
The adapter always uses the owner that started a request, including on retries.

| Document | Fields | Meaning |
| --- | --- | --- |
| `state/head` | `id`, `count`, `bytes` | Generation, number of scope heads including tombstones, and UTF-8 export content size. |
| `heads/{scopeId}` | `id`, `pages`, `parents`, `bytes`, `digest` | Visible manifest ID and page count for one scope, parent scope IDs, content size and membership digest. |
| `manifests/{id}-{index}` | `payload` | JSON array of triples `[key, revision, documentId]`. Page numbers start at zero. |
| `records/{documentId}` | `payload` | One record's original JSON string, including its format version. |
| `receipts/{encodeURIComponent(changeId)}` | `id` | Attempt that committed this change. Retained across subsequent edits and deletion. |

`key` is the exact key from `src/library/records.ts`. The same mapping covers
environments, deck headers, deck versions, route headers, branch revisions,
nodes and saved cards. `revision` is the last change ID for this key. A null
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
Admission and the final overlap check both follow the guard back to its
base revision. The deletion uses the current publication base. A real
intervening revision requires confirmation even if the bytes match.
Unrelated sibling edits can still publish. A refused deletion changes
nothing in storage and produces no deletion copy. The refusal identifies
the blocking IDs. An obsolete confirmation needs a fresh one. If the shared
store is unavailable, a signed-in deletion cannot use the memory-only buffer.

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
resolving a signed-out tab conflict do not do this. Memory-only work stays
in the originating owner's separate buffer. Recovery cannot run from it.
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
   or write leaves the partition unchanged. A completed write belongs to
   its original owner across a session switch.

The result includes the working `snapshot`, distinct newly archived
`archivedChangeIds` and all outstanding `copies`. An operation can produce
several IDs. Each copy has its change ID, client ID, the original records
for a T60 export, affected item keys with create/update/delete operations,
an `outcome` and an `awaitingReceipt` flag. An empty library is a valid deletion copy.
The owner transaction records dispatch before a publication can be archived.
A change never sent is `unsubmitted`, a definitive refusal is `rejected`, and
a sent change with a possible acceptance is `uncertain`. Only the last
category awaits a receipt. A delayed refusal updates the original owner's
copy even after the editor closes.
`client.listConflicts()` returns outstanding copies after a restart.
A new edit starts from the downloaded revisions. A pre-recovery editor is
refused. A selected upload rechecks the queue in a browser transaction at
dispatch, so it cannot start after archival. Retry only targets queued work.

## Displayed save state

`deriveSaveState` in `src/library/saveStatus.ts` compares the displayed
snapshot with the shared owner partition. The store returns both from the
same transaction when a tab is viewing a conflict. Upload and retry eligibility
use the shared queue and its complete dependencies. The conflict view can
omit a parent that the shared queue has. Only queued changes can be retried.

For each change ID, `getChangeOutcome` combines dispatch markers with the
owner's settled results. The store retains an acknowledgement or refusal
reason even after the corresponding copy is discarded. Dispatch counts
survive archival. A refusal before publication, including an export size
failure, settles only that attempt. Another in-flight or ambiguous attempt
keeps the change uncertain until its receipt or a definitive result arrives.
A confirmed commit stays acknowledged if cleanup fails.

After a late receipt settles, the browser sends an invalidation without
record or account data.
Subscribed editors read their own partition and install the new image and
status together if still on the recovered version. Earlier views retain
their data and derive status for their displayed change IDs. Copy lists and
outstanding receipt IDs come from one read.

## Failed local writes

The memory-only buffer belongs to the owner who started the write. If
IndexedDB fails, the client compares decoded JSON values with the edit's
base, starting with the first failed write. Reordering object fields or
changing whitespace leaves the original bytes and change ID intact. Array
order still matters. The client applies independent edits to that owner's
latest buffered image using the original change IDs. A route rename and
an environment rename survive in either completion order, including when
a failed selection or consent operation put the editor into memory-only
mode first.
This also holds for edits prepared with `readLibrary` and `encodeLibrary`
without passing the original bytes. Reopening the owner after the failures
exposes both records in one export. The failed writes remain unsubmitted,
including on retry. Switching accounts does not copy these changes into
the other account.

Completion order alone cannot replace a newer buffered edit to the same
record. The overlap check also protects related route records and parent
references. A delayed deck deletion cannot remove a newly added route.
Selection is separate from record content. A newer explicit selection made
through `select` can survive alongside the delayed edit.

The buffer lasts only while the page retains it. If the returning session
already read the buffer before a prior write failed, it can miss that edit
or overwrite it during a later fallback. Overlapping failures can also
reset the selected deck, route or branch.

## Late receipts

An in-flight publication can still commit. A positive callback or
`client.refreshReceipts()` after reopening checks the original owner's IDs,
even with an empty queue. Discarding the contents of a copy leaves its
unresolved ID available for this check. An absent receipt alone leaves a
possibly accepted change unresolved.
A refresh with no positive receipts needs no library download. A positive
receipt removes its copy once and refreshes from the authoritative image,
including any later rename or deletion. A refresh preserves newer local
edits and the records needed to keep their references intact. If another
tab edits during this read, receipt reconciliation can reread the new base.
If validation or storage fails, the previous queue and copies remain
available for another check. Receipt checks never submit a copy.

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
