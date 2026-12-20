# Controlled document cleanup

`cleanup-documents` works with any workspace UUID or workspace URL slug, using the
normal tool environment and account/transactor configuration. It runs in dry-run
mode unless `--apply` is explicitly supplied. No workspace is selected implicitly.

## Prepare and review a plan

Run the deployed tool entrypoint, or build its bundle manually before using the
repository entrypoint below:

```bash
node dev/tool/bundle/bundle.js cleanup-documents <workspace> \
  --dry-run --codes 'PS-4,PS-5,PS-6,SOP-18,SOP-19,SOP-20,SOP-21,SOP-23,SOP-24,SOP-26,SOP-27,SOP-29,SOP-30,SOP-31,SOP-32,SOP-33,SOP-34,SOP-35,SOP-36,QM-2' \
  --output /tmp/document-cleanup-plan.json
```

Use `--ids 'id-one,id-two'` to select exact document versions. A code shared by
multiple versions or duplicate records requires explicit IDs. Selecting one version
does not release its number if another version remains. Active documents, missing
selectors, invalid counters and retained typed references are reported as issues.
Exit code `2` means the dry-run found issues requiring review.

Dry-run uses a read-only transactor token. It reads all document states and versions
and does not invoke number allocation, update counters, delete records or write blobs.
The JSON plan includes the workspace UUID, selected versions, dependent records,
record snapshots, proposed counter changes and a digest used to reject stale plans.
Keep the plan in an access-controlled location because it contains workspace data.

## Interpret the numbering report

Each affected per-template document sequence and global code-prefix sequence has
its own entry in `report.numbering`:

- `freedNumbers`: selected numbers no longer used by any retained version.
- `stillUsedNumbers`: selected numbers also used by retained versions.
- `newlyCreatedGaps`: freed numbers below the highest retained number.
- `removedTailNumbers`: freed numbers above the highest retained number.
- `gapsBefore` / `gapsAfter`: missing-number ranges before and after the hypothetical
  deletion, including gaps that already existed.
- `storedCounter` / `templateHint`: current allocation inputs.
- `proposedCounter`: the highest retained number, or zero when none remain.
- `nextWithoutReset` / `nextAfterReset`: next allocation candidates with the current
  inputs or after resetting the counter and template hint.
- `defaultCodeConflicts`: retained codes that would conflict with default numbering
  after a reset, including codes used by another template with the same prefix.
- `nextDefaultCodeAfterReset` / `nextDefaultNumberAfterReset`: the first unoccupied
  default code/number after skipping these conflicts. These are hypothetical values;
  the normal allocator still enforces its retry limit and uniqueness checks.

Code-prefix entries describe the prefix allocator when it is used; custom codes and
explicit allocation minimums can change actual creation behavior. Per-template
`seqNumber` and the numeric suffix of a custom code are analyzed independently.

For example, deleting `SOP-2` while retaining `SOP-3` creates an internal gap. Resetting
the counter still proposes `4`; it does not make normal creation reuse `2`. Deleting
`SOP-3` and `SOP-4` while retaining only `SOP-1` and `SOP-2` removes a tail and allows
allocation to continue from `3` after the reviewed counter reset.

## Apply a reviewed plan

Retain a workspace backup before production cleanup. Pause document creation,
editing, imports and background writers in the workspace before applying the plan.
`--maintenance-confirmed` acknowledges that operational step; it does not put the
workspace into maintenance or stop other writers. The export advisory lock alone
does not cover ordinary document creation.

```bash
node dev/tool/bundle/bundle.js cleanup-documents <workspace> \
  --apply /tmp/document-cleanup-plan.json --maintenance-confirmed \
  --backup /safe/path/document-cleanup-backup.jsonl
```

To also apply the exact counter and template-hint changes listed in the plan:

```bash
node dev/tool/bundle/bundle.js cleanup-documents <workspace> \
  --apply /tmp/document-cleanup-plan.json --maintenance-confirmed --reset-sequences \
  --backup /safe/path/document-cleanup-backup.jsonl
```

The command resolves the workspace again and rebuilds the plan from current data.
It rejects a different workspace, changed documents/counters, unresolved references,
unknown custom deletion participants and partial prior execution. Snapshot guards
are checked by a scoped platform apply operation. Removals and optional numbering
updates go through the transactor, retaining normal trigger, history and live-update
behavior. No direct SQL cleanup or transaction/audit-history deletion is performed.

The plan enumerates owned collections, unshared document/hierarchy metadata,
unshared change controls and origin records pointing at removed targets. It also
includes owned activity messages/replies/reactions, outgoing activity references,
user mention records, collaborators, notification contexts and dependent inbox
notifications. These are explicit planned removals even when normal deletion uses
asynchronous triggers. Retained business documents with typed references still
block cleanup. Shared
templates and retained versions are preserved. References declared in the installed
model are checked; free-form text links are not rewritten. Additional custom
trigger behavior must be reviewed on a copy of the workspace before production use.

`attachmentFilesRemovedByTriggers` lists attachment blobs whose normal deletion
triggers can remove storage data. Retained typed references to those files block
the cleanup. The tool reads blob storage to prepare the pre-delete archive; normal
deletion triggers perform storage removal.

## Pre-delete archive

`--backup <file>` is required with `--apply`. Use storage configuration for the same
deployment as the transactor (`STORAGE_CONFIG` and its provider credentials). The
workspace UUID and legacy storage data ID are resolved from the account database.

After revalidating the plan and checking blockers, before submitting any deletion,
the tool writes a JSONL archive containing the full current plan (all planned record
snapshots and original counter/template values), referenced blob metadata and file
contents, including attachments, stored collaborative content and existing mutable
collaborative state. Shared files are archived once. This is a pre-delete snapshot,
not confirmation that a later cleanup transaction succeeded.

The archive uses mode `0600`; existing archives are never overwritten. Data is
streamed to `<file>.partial`, fsynced and published at `<file>` only after writing
the completion footer. A missing referenced file, storage read error, size mismatch
or local write error prevents cleanup. Mutable collaborative blobs may never have
existed; their absence is explicitly recorded. An unsuccessful attempt can leave a
`.partial` file; inspect it and choose a fresh archive path before retrying.

Archive format version 1 has these JSONL record kinds:

- `cleanup-backup`: workspace identity, reset choice, full plan and blob inventory.
- `blob-start`: blob ID and original storage metadata.
- `blob-chunk`: blob ID and an independently base64-encoded byte chunk.
- `blob-end`: byte length and SHA-256 of the original complete blob.
- `blob-missing`: optional collaborative state that did not exist before cleanup.
- `complete`: plan digest and inventory counts; required for a completed archive.

For recovery, decode each chunk separately and concatenate the decoded bytes in
archive order; verify length and SHA-256 against `blob-end`. No automatic restore
command is provided. Restoration of document relationships, collection counts and
storage metadata needs review. Keep a full workspace backup as well: the cleanup
archive covers the planned deletion and numbering inputs, not every retained
record or arbitrary side effect of custom triggers.

Regenerate dry-run plans after updating the dependency analysis; earlier plans may
be rejected because their removal set/digest no longer matches.

After apply, the command verifies planned record removal and requested counter/hint
values. Rerunning a completed plan performs no further mutations, even if a new
document has since reused a freed code. Choose `--reset-sequences` on the first apply
when reclaiming the tail is required; rerunning an already completed plan never
rewinds counters. If only some planned records are missing,
it stops and requires a fresh dry-run; it does not silently continue a partial cleanup.

Dry-run consists of multiple reads, not a database snapshot. Generate the final
plan while writers are paused and keep them paused through apply. The plan's record
snapshots aid review; use the workspace backup for recovery.
