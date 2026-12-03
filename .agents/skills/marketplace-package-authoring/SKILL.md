---
name: marketplace-package-authoring
description: Create and validate TraceX Marketplace packages for card types and process bundles. Use for private package drafts, draft edits, next-version drafts, and reuse of published Marketplace packages as dependencies.
---

<!--
Copyright © 2026 TraceX SAS.

Licensed under the Eclipse Public License, Version 2.0 (the "License");
you may not use this file except in compliance with the License. You may
obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.

See the License for the specific language governing permissions and
limitations under the License.
-->

# TraceX Marketplace package authoring

## Resolve the workspace and contracts

Use the connected TraceX MCP tools by their advertised IDs. Call `my_workspaces` and pass the exact returned `workspace` ID to each package tool. Clarify the workspace when several accessible workspaces match. Package tools require OAuth workspace consent and an administrator-approved author account. The connected MCP server supplies the authoring guidance and workspace contracts, so this skill can be used independently of a TraceX checkout. In a TraceX checkout, see `services/mcp/pod-mcp/README.md` for connection and access setup.

Start with `package_authoring_guide` to get the section index. Read `Design preferences`, `YAML contract`, `Validation boundaries`, and the sections relevant to the request. Request `schema` or `example:<filename>` when useful. Use `package_contracts` to confirm methods, triggers and functions in the selected workspace. For existing fields, use `card_list_master_tags` and `card_master_tag_details`. Resolve workspace-specific bindings from the target model or a supplied export.

If MCP is unavailable and a TraceX checkout is available, use `plugins/process/docs/authoring.md` and its schema and examples for supported local YAML work. The guide documents an offline validator that uses existing compiled artifacts. Report which workspace contracts, bindings, or draft operations require MCP access. If a required capability or binding cannot be confirmed, identify it and the business behavior it blocks before generating that definition. Use the guide's `Checking support before stopping` section when support is unclear.

## Design and validate

1. Search for reusable packages with `package_search` before designing new logic. Use `package_releases` when choosing among versions and `package_inspect` for the exact release and its contracts. When reuse involves an existing installation, use `package_installed` and `package_inspect_installed` to verify the current graph, local process IDs and bindings. Catalog member keys identify members in a release. Process slots for child execution use compatible local IDs.
2. Present the card fields, state graph, transitions with ordered actions, context dependencies and required bindings before generating the definition. Resolve routine technical choices from the confirmed contracts and document assumptions in the review. Ask about business rules only when they materially change the outcome or contradict each other.
3. Author plain YAML `version: 2` with `kind: card` or `kind: process`. Keep stable member and field keys when editing. Use `package_validate` with `workspace` and `source`, and resolve reported errors before saving. Use the returned portable `source` with explicit outputs for the draft write. Validation checks compiler and installed operation contracts. Destination review and manual execution are still required for acceptance.

## Save the requested draft

- **New package.** Use `package_save_draft` with `workspace`, validated `source`, `name`, `description`, and `review`. The service assigns identity, version and hash. A request to create a package includes saving its private draft. A request to inspect, validate, or generate a local file only stays within that scope.
- **Edit a private draft.** Find it with `package_list_drafts` using the exact display `name` if the ID is unknown. For pagination, pass `nextCursor` as `after` with the same filter. Clarify duplicate names using modification times. Read the selected draft with `package_get_draft`, preserve its dependency locks, validate the edit, and add `draftId` and `expectedRevision` to `package_save_draft`. This increments the draft revision.
- **Prepare a new release version.** Read `Editing packages and creating versions` and use `package_create_version_draft` only when the user asks for a new version. Pass the same draft content fields and one verified `base`, either `{draftId, expectedRevision}` from an owned draft or `{id, author, version, contentHash}` from the latest owned published release. The service creates a separate private draft and increments the patch version. Use ordinary draft edits for follow-up changes.
- **Reuse a published package.** Read `Reusing a Marketplace process`. Lock the dependency to the inspected original `id`, `author`, `version`, and `contentHash`, and map its members and required slots in `destinations`. In a new definition use the top-level `dependencies` map. In a saved draft use `package_add_dependency` with `workspace`, `draftId`, `expectedRevision`, `alias`, `dependency`, and the updated `review`. Use `$parent.<member>` for model identities in the immediate parent and stored field names for attribute slots. Keep the dependency's graph in its original package. Read the child-execution contracts separately if the business request includes launching and waiting for a child execution.

On a revision conflict, reload the draft and reconcile the latest source before retrying. After an uncertain write, check the draft list or read back the affected draft before retrying.

Write the review in the user's language with fields, graph, ordered actions, context and destination bindings, pinned dependency releases, assumptions and manual acceptance scenarios. Report the saved draft ID, revision and package version from the result. Direct the user to **Settings → Package drafts** for review and download of the `.package.yaml`. The MCP package workflow ends at the private draft. Installation, execution and publication are separate actions.
