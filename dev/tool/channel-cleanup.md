# Channel cleanup

`cleanup-channels` removes selected channels together with everything stored in them
or depending on them, for example to fulfil a data deletion request. It runs in
dry-run mode unless `--apply` is explicitly supplied. No channel is selected
implicitly, and the default `general` and `random` channels are refused unless
removed explicitly as described below.

## Prepare and review a plan

```bash
node dev/tool/bundle/bundle.js cleanup-channels <workspace> \
  --dry-run --ids '<channel-id>,<channel-id>' \
  --output /tmp/channel-cleanup-plan.json
```

Use `--names 'name-one,name-two'` to select channels by exact name. A name shared by
several channels is reported as an issue and requires `--ids`. Exit code `2` means the
dry-run found issues requiring review.

Dry-run uses a read-only transactor token. The console shows the selected channels,
removal counts per class and the issues; the full plan is written only to `--output`.
Archived channels are included: all queries ask for archived data explicitly.

The plan lists:

- the channels and everything stored in them (messages, thread replies, reactions,
  attachments, activity);
- everything attached to removed records, at any depth;
- notification contexts and inbox notifications, saved messages, mention copies
  (`ActivityReference`) placed in other documents, and drawings of removed attachments;
- `attachmentFiles`: storage files whose deletion the normal attachment triggers request.

The plan keeps only record identities (`id`, `_class`, `space`, `modifiedOn`) and the
reason each record is included. It never stores message text, so the plan file is not
a copy of the data being erased. It still names channels and record IDs: keep it in an
access-controlled location.

### Issues that block apply

- a channel ID or name was not found, or a name is ambiguous;
- a default workspace channel, or a channel migrated to a card (its migrated messages
  are not covered);
- a retained document references removed data through a typed attribute;
- a retained attachment uses the same storage file as a removed one;
- a removed class has a custom deletion participant;
- an ownership cycle.

A retained reference is never removed silently: review it, then either remove or
update the referencing record, or keep the channel.

### Default channels

`chunter:space:General` and `chunter:space:Random` are created by the workspace
migration and are refused by default. To remove them, select them by ID and pass
`--allow-default-channels`, then repeat the option when applying:

```bash
node dev/tool/bundle/bundle.js cleanup-channels <workspace> --dry-run \
  --ids 'chunter:space:General,chunter:space:Random' --allow-default-channels \
  --output /tmp/default-channels-plan.json

node dev/tool/bundle/bundle.js cleanup-channels <workspace> \
  --apply /tmp/default-channels-plan.json --maintenance-confirmed --allow-default-channels
```

The option is recorded in the plan and covered by its digest. A default channel
selected by name is still refused. The migration that creates these channels runs
once per workspace, so a removed default channel is not recreated by later upgrades,
and new members are no longer added to it.

## Apply a reviewed plan

Retain a workspace backup before production cleanup, and pause writes to the selected
channels (archive them first, and stop integrations and imports that post there).
`--maintenance-confirmed` acknowledges that step; it does not enforce it.

```bash
node dev/tool/bundle/bundle.js cleanup-channels <workspace> \
  --apply /tmp/channel-cleanup-plan.json --maintenance-confirmed
```

The command resolves the workspace again and rebuilds the plan from current data. It
rejects a different workspace, issues, and any change since the dry-run (the digest
covers every record identity and `modifiedOn`).

Removals go through the transactor in batches of `--batch-size` (default 200), deepest
records first and the channels last, so a parent is never removed together with its own
children in one transaction. Normal triggers, history and live updates are kept: the
transactor removes inbox notifications of removed messages and asks storage to delete
attachment files.

After apply, the command verifies that every planned record is gone. Rerunning a
completed plan performs no further mutations.

### Interrupted runs

Batches are separate transactions. If a batch fails, earlier batches stay committed and
the channel itself is still present. Rerun the same plan with `--resume`: it rebuilds the
plan and continues only when every record still present was in the reviewed plan. If new
records have appeared in the channel since the dry-run, it stops and requires a new plan.

## What this command does not remove

- **Transaction history.** The `tx` domain keeps create and update transactions of
  removed records, including original message text. History cleanup by plan IDs is a
  separate step that is not implemented yet.
- **Storage files.** With datalake storage, deletion only marks a file as deleted; the
  file data stays until it is purged.
- **Full-text index.** Check that removed messages no longer appear in search, and
  reindex the workspace if they do.
- **Backups.** Snapshots taken before the cleanup still contain the data. Keep the plan
  file as a record of removed IDs, so the removal can be repeated after a restore.
- **Free-form text.** Links or quotes pasted as text into other documents are not found.
- **Mixin attributes** referencing removed data are not scanned.
- **Direct messages.** Only channels can be selected.

Run the command on a copy of the workspace before using it in production.
