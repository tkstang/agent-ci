---
title: Workflows
description: The reusable GitHub Actions workflows, what each job may do, the consumer templates and the permissions a caller grants.
---

# Workflows

agent-ci ships reusable workflows (`on: workflow_call`) under
`.github/workflows/` and copy-in callers under `consumer-workflows/`. A
repository calls a reusable workflow at a pinned ref and passes the secrets
it needs. Reusable workflow logic runs through `agent-ci` subcommands, so the YAML
stays thin and the logic is tested in TypeScript. The repository-only `selftest-content` command checks the PR-command fixture.

The Actions sidebar distinguishes three roles. `CI` and `CI: …` identify
this repository's validation and self-test callers, including callers that
exercise the reusable workflows. `[agent-ci]` identifies the supported
workflows and consumer templates. `[internal]` identifies implementation
workflows such as `agent-job.yml`, which callers should not use directly.
These labels change display names only; workflow filenames and `uses:`
references stay stable.

The workflow files are the reference for inputs: each input has a
description and default there. This page explains what each workflow does,
how its jobs divide authority, and how to call it. Secrets are described in
[Configuration and credentials](configuration.md); PR review has its own
page, [PR review](pr-review.md).

## Overview

| Workflow                  | Use it to                                                                                        | Caller permissions                                        |
| ------------------------- | ------------------------------------------------------------------------------------------------ | --------------------------------------------------------- |
| `run-agent.yml`           | Run one prompt with a chosen model and optionally publish a pull request and comment.            | `contents: write`, `pull-requests: write`                 |
| `pr-agent.yml`            | Execute a trusted PR comment, verify the result and update that PR's existing branch.            | `contents: write`, `pull-requests: write`                 |
| `agent-job.yml`           | Internal: the agent job of `run-agent.yml`. Do not call it.                                      | n/a                                                       |
| `pr-review.yml`           | Review a pull request on request and publish one review.                                         | `contents: read`, `issues: write`, `pull-requests: write` |
| `fan-out.yml`             | Run one maintenance preset across the repositories in a `targets.yaml`.                          | `contents: write`, `pull-requests: write`                 |
| `docs-update.yml`         | Update OAT documentation (`oat-docs-analyze`, then `oat-docs-apply`) and publish a pull request. | `contents: write`, `pull-requests: write`                 |
| `instructions-update.yml` | Update agent instruction files with the OAT skills and publish a pull request.                   | `contents: write`, `pull-requests: write`                 |
| `tools-update.yml`        | Run `oat tools update` (no model) and publish a pull request.                                    | `contents: write`, `pull-requests: write`                 |

GitHub checks the permissions a nested job requests against the original
caller. A caller must therefore grant `contents: write` and
`pull-requests: write` even when every target is another repository, because
the nested publish job asks for them.

## Pinning and helpers

Call a workflow as `uses: tkstang/agent-ci/.github/workflows/<file>@<ref>`
with a tag or commit SHA. Each job that runs agent-ci checks out the helpers at that
same commit (`job.workflow_repository` at `job.workflow_sha`) and builds them
with the `.github/actions/setup-agent-ci` action, so there is no second pin.
The `agent_ci_repository` and `agent_ci_ref` inputs override this; leave
them empty so the helpers always match the pinned workflow. agent-ci is
public, so the helper checkout uses the job's `GITHUB_TOKEN` without a
separate source token.

> [!NOTE]
> No release tag exists yet. The consumer templates pin `@main` with a
> comment; replace it with a released version or reviewed agent-ci commit SHA when you copy one.

## run-agent.yml

Runs one prompt through the routed harness, then publishes. Its jobs hold
separate authority:

| Job                                 | Runs repository code | Holds                                                                                                                                                    | Does                                                                                                                                                                                                                                                            |
| ----------------------------------- | -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `resolve`                           | no                   | `GITHUB_TOKEN` (helper checkout); for another repository `AGENT_CI_TARGET_TOKEN` and `AGENT_CI_TARGET_READ_TOKEN`, which it checks                       | Resolves the target repository, the one commit every job checks out, the publish base and the pull request to comment on (`agent-ci targets resolve`), and the route (`agent-ci route`).                                                                        |
| `setup` (only with `setup_command`) | yes                  | no secret; the read-only target token for a private other repository                                                                                     | Runs `setup_command` in the target checkout and uploads the working tree without `.git`.                                                                                                                                                                        |
| `agent` (`agent-job.yml`)           | the agent            | the one model credential the route names, the read-only target token; for a pool route only, `AGENT_CI_PROXY_BASE_URL`                                   | Restores the setup tree (`agent-ci workspace restore`), installs the harness and skills, runs `agent-ci run`, and uploads `run-result.json`, `run-log.jsonl` and `changes.json` with their digest.                                                              |
| `publish`                           | no                   | `contents: write` and `pull-requests: write` (`GITHUB_TOKEN`, or `AGENT_CI_TARGET_TOKEN` for another repository), the optional `AGENT_CI_NOTIFY_WEBHOOK` | Downloads the agent's artifact by ID, checks its digest, publishes the static-branch pull request (with any OAT analysis attached as a pull request artifact) and the PR comment (`agent-ci publish`), and sends the optional notification (`agent-ci notify`). |

Key inputs (all optional; see the file for every input):

| Input                                                      | Default                                      | Meaning                                                                                                                                                                                                                                                                |
| ---------------------------------------------------------- | -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `model`, `harness`, `route`                                | empty                                        | What to run. Set `model` or `route`. See [Harnesses and routing](harnesses-and-routing.md).                                                                                                                                                                            |
| `prompt` or `preset`                                       | empty                                        | Your prompt, or a preset whose prompt agent-ci owns (`docs-update`, `instructions-update`). Set one.                                                                                                                                                                   |
| `mode`                                                     | `read-only`                                  | `read-only` or `edit`.                                                                                                                                                                                                                                                 |
| `output_contract`                                          | `report`                                     | `report`, `changes`, `issues` or `verdict`.                                                                                                                                                                                                                            |
| `use_case`                                                 | `generic-prompt`                             | Run identity; also names the default static branch `agent-ci/<use_case>`.                                                                                                                                                                                              |
| `target_repository`, `target_ref`                          | the calling repository and event commit      | Run on and publish to another repository (needs `AGENT_CI_TARGET_TOKEN`).                                                                                                                                                                                              |
| `setup_command`                                            | empty                                        | Trusted setup, for example dependency installation, in the separate secret-free setup job.                                                                                                                                                                             |
| `skills_oat_packs`, `skills_source`                        | empty                                        | OAT packs installed into the per-job home; repository skills (edit runs only).                                                                                                                                                                                         |
| `publish_pr`, `publish_branch`, `publish_base`, `pr_title` | `false`, `agent-ci/<use_case>`               | Publish an edit run's changes as a pull request from a static branch.                                                                                                                                                                                                  |
| `path_policy`                                              | the preset's policy                          | Refuse to publish changes outside a use-case path policy.                                                                                                                                                                                                              |
| `adopt_branch`                                             | `false`                                      | Replace the static branch content even if agent-ci did not make its head commit. History is kept; agent-ci never force-pushes.                                                                                                                                         |
| `comment_pr`                                               | the triggering pull request                  | Pull request to comment on.                                                                                                                                                                                                                                            |
| `allow_pool`                                               | `false`                                      | Allow a proxy-pool route (a self-hosted runner, or any runner with a remote https `AGENT_CI_PROXY_BASE_URL`). Needs `AGENT_CI_PROXY_API_KEY` for Codex or `ANTHROPIC_AUTH_TOKEN` for Claude Code; the optional `AGENT_CI_PROXY_BASE_URL` replaces the loopback origin. |
| `runs_on`                                                  | `ubuntu-latest`                              | Runner label or JSON array of required labels for every job.                                                                                                                                                                                                           |
| `timeout_minutes`, `max_attempts`, `job_timeout_minutes`   | `30`, `2`, `60`                              | Agent deadline, attempts for transient failures, per-job timeout.                                                                                                                                                                                                      |
| `publisher_login`                                          | the token's user, else `github-actions[bot]` | Login the publish token acts as (empty: `GET /user`, else `github-actions[bot]`); set it for a GitHub App token.                                                                                                                                                       |

Outputs: `status`, `pr_url` and `comment_url`.

The optional `AGENT_CI_PROXY_BASE_URL` secret is available during route
selection so the policy can admit remote HTTPS pools on hosted runners.
It reaches the agent step only for a pool route. The two agent wrappers (`docs-update.yml`,
`instructions-update.yml`) and `fan-out.yml` pass it on
to `run-agent.yml`; `pr-agent.yml` and `pr-review.yml` use it during route
selection and pass it to their execution steps under the same rule. See
[Configuration and credentials](configuration.md).

Publishing details (`agent-ci publish`):

- The static branch must sit under `agent-ci/`. agent-ci updates an existing
  branch or pull request only when its own publishing identity made the head
  commit or opened it, unless `adopt_branch` is set.
- A new commit's parent is the branch head (plus the new base as a second
  parent when the base moved). An identical tree is reported as `unchanged`.
- A run built on an older base than the one the branch already publishes
  (a delayed or re-run job after a newer run published) is refused with
  `E_PUBLISH_STALE_BASE` and nothing is pushed: its tree would undo the newer
  base's changes. A base that cannot be related to the branch's recorded base
  (for example a rewritten base branch) is refused too, unless `adopt_branch`
  is set. Rerun the agent on the current base branch.
- The path policy and the workflow-file rule apply to the whole pull request
  diff (the branch head against its merge base with the base branch), not only
  to the run's change set. The check runs before anything is pushed and before
  the pull request or comment is created or updated, also when the branch is
  `unchanged` (the same branch can be a different diff against another base).
- Changes under `.github/workflows/` are refused; `GITHUB_TOKEN` cannot push
  them.
- Files under `.oat/repo/analysis/` (the OAT analysis the agent presets write
  before applying it) are never committed, whatever the target's
  `.gitignore` says. `agent-ci publish` attaches them to the pull request as
  one [pull request artifact](https://github.com/github/gh-pr-artifact)
  named `oat-analysis`, a Markdown document GitHub renders and versions on
  each publish, and the pull request body links to it under "Analysis".
  Attaching needs the pull request artifacts preview on the publishing
  account; a failed attach is reported in the publish result and the pull
  request body, and does not fail the publish. A run that changed only
  analysis files opens no pull request.

Edit runs that may retry run every attempt in a fresh copy of the repository
and promote only the successful attempt's changes.

## pr-agent.yml

Runs a newly created `/agent-ci` or `@agent-ci` comment against an open
same-repository PR. Its gate captures the exact head and review context;
an optional setup job prepares dependencies; `agent-job.yml` runs the task
with one model credential; a separate job verifies the reconstructed tree;
and the publisher commits to the existing head after stale-state checks.
`runs_on` selects the gate, setup, agent and publisher runners.
`verify_runs_on` selects verification independently and defaults to
`ubuntu-latest`. Both accept a label or JSON label array.
Task text travels in a digest-bound artifact, never a job output or shell
script. The workflow serializes executions per repository.

`check_command` is required. An empty `model` uses agent-ci's default model
(`defaults.model` in `models.yaml`), and an empty `allowed_models` allows
exactly the default and profile models. Repository skills
come from `skills_source` in the pinned PR checkout and use native harness
invocation syntax. The workflow exports `status`, `commit` and `pr_url`.
See [PR commands](pr-commands.md) for setup, authorization, native skill
limits, conflict handling and the real-comment dispatch test path.

## pr-review.yml

Reviews a pull request when someone with write access asks, through the
`agent-ci:review` label, a `/agent-ci-review` comment or a manual dispatch,
and publishes one inline review plus a summary comment. Its jobs, triggers,
inputs and verify-review mode are described in [PR review](pr-review.md).

## fan-out.yml and targets.yaml

`fan-out.yml` runs one preset across the repositories in the caller's
`targets.yaml` and/or its `targets_json` input:

1. The `targets` job runs `agent-ci targets matrix`. It combines and validates the sources
   (schema, unique IDs and repositories, `allowedOwners`, and that each
   target's model resolves under the CI routing policy) and emits at most
   `max_targets` (default and maximum 50) matrix entries.
2. For `docs-update` and `instructions-update` it calls `run-agent.yml` once
   per target; for `tools-update` it calls `tools-update.yml`, which needs no
   model credential.
3. `max_parallel` (default 4) bounds how many targets run at once.

Inputs: `preset` (required), `target` (`all`, a target ID or an
`owner/name`), `reset` (one target only; replaces its static branch
content), `targets_file` (default `targets.yaml`; empty disables the file),
`targets_json` (a JSON target array appended after the file), `base` and `model`
(override every selected target), `allow_pool`, `runs_on`,
`private_target` (default `false`), `public_only` (default `false`) and
`publisher_login`. With `public_only: true`, each target's resolve job refuses
a repository GitHub does not report as public (`E_TARGET_VISIBILITY`) before
any job runs its code; `run-agent.yml` and `tools-update.yml` accept the same
input. Fork pull-request events are refused. JSON entries inherit the file's defaults and
`allowedOwners`. The combined sources must contain 1–50 targets; JSON input
is limited to 256 KiB. Set `targets_file: ''` for JSON-only configuration.
`targets_json` travels through a quoted environment variable to
`--targets-json`; a repository variable such as `vars.AGENT_CI_TARGETS_JSON`
can supply it. Variables and workflow inputs are visible configuration.
Selection always suppresses detailed agent-ci output so it does not echo
the complete matrix before each selected target's output policy applies.

A minimal `targets.yaml`:

```yaml
version: 1
allowedOwners: [my-org]
defaults:
  base: main
  model: deepseek-v4.1-flash
targets:
  - id: web-app
    repository: my-org/web-app
  - id: docs-site
    repository: my-org/docs-site
    useCases: [docs-update]
    inputs:
      setupCommand: pnpm install --frozen-lockfile --ignore-scripts
```

A target may set `private` (default `false`), `base`, `model`, `harness`,
`route`, `mode`, `useCases`
(default: every preset) and `inputs` (`setupCommand`, `skillsOatPacks`,
`timeoutMinutes` 1-360, `maxAttempts` 1-5, `oatCliVersion`,
`dependencyPolicy`, `prTitle`, `publishBranch` under `agent-ci/`).
`targets.example.yaml` shows an expanded example. Validation does not check that the
caller passes each route's model secret, so add one `secrets:` line per
credential your targets' routes name. Validate a file locally:

```bash
agent-ci targets validate --file targets.yaml
agent-ci targets matrix --preset docs-update --file targets.yaml
```

`private_target: true` replaces detailed CLI output with a compact JSON
envelope, suppresses diagnostics and step summaries, and discards stdout/stderr
from `corepack enable` and `setup_command`. Failures retain their error codes
and exit status. Each target's `private: true`
also enables suppression; the workflow input can enable it for the entire fleet.
Every reusable call forwards the flag explicitly, including reviewer children.
Standalone execution workflows and wrappers accept the same `private_target`
input. It does not disable publishing changes, pull requests, comments or
notifications.

This is output suppression, not encrypted artifact transport. Run artifacts,
prepared working trees and GitHub Actions metadata remain exposed to their
normal readers. Inputs, environments, job/matrix names, checkouts and artifact
metadata can reveal target configuration and identity. Review that exposure
before using private targets; see [Security model](security-model.md).
The public fleet template is manual-only with `public_only: true`; its
comments show how to add schedules after manual runs succeed. The private
fleet starter uses manual dispatch, explicit self-hosted labels, `allow_pool: true`,
`private_target: true` and `max_parallel: 1`; review runner admission before
adding schedules. It supplies no target list or credentials and enables no
adjudicator by default. A caller with authority may explicitly enable the
Sol Low pool adjudicator after qualifying its proxy route; see
[PR review](pr-review.md#inputs).

For running a fleet from its own repository, see
[Using agent-ci from another repository](fleet-repo.md).

## Use-case wrappers

The wrappers call `run-agent.yml` or run the OAT CLI with a fixed prompt,
path policy and static branch. Consumers call them and never copy their
prompts.

| Workflow                  | Preset                | Kind                    | Default branch                           | OAT packs   | Publishes only                                                                                                                                                                                                                                                      |
| ------------------------- | --------------------- | ----------------------- | ---------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docs-update.yml`         | `docs-update`         | agent, edit mode        | `agent-ci/oat-docs-update`               | `core,docs` | Markdown and images under any `docs/` directory plus its named navigation files, root Markdown files, `AGENTS.md`/`CLAUDE.md`/`GEMINI.md` and the OAT tracking file; never `.github/`, provider directories, MCP configuration or package manifests                 |
| `instructions-update.yml` | `instructions-update` | agent, edit mode        | `agent-ci/oat-agent-instructions-update` | `core,docs` | `AGENTS.md`, `CLAUDE.md` and `GEMINI.md` files, rule files under `.claude/rules`, `.agents/rules`, `.windsurf/rules` and `.cursor/rules`, GitHub Copilot instruction files and the OAT tracking file; never settings, hooks, MCP configuration, skills or workflows |
| `tools-update.yml`        | `tools-update`        | deterministic, no model | `agent-ci/oat-tools-update`              | none        | the OAT-managed directories (`.oat`, `.cursor`, `.claude`, `.agents`, `.codex/agents`) and root `.gitignore`/`.gitattributes`; `package.json` and lockfiles only with `dependency_policy: include-lockfile`                                                         |

The two agent presets run unattended, so their prompts approve only part of
an analysis. `docs-update` applies `approval: default` recommendations and
skips `approval: explicit` ones (tooling updates, restructures, changes
outside the Markdown scope). `instructions-update` applies recommendations
that add guidance or move text unchanged. It deletes no existing `CLAUDE.md`
unless `.oat/config.json` sets `instructions.claude.shims` to `"none"`, and
no existing section or fact in `AGENTS.md` or a canonical rule. Skipped
recommendations are in the run result's `errors`, and in the pull request
under "Skipped or failed items" when the run opens one; apply them
interactively.

With OAT packs installed, the agent can run the same pinned `oat` CLI that
installed them, installed outside the checkout and on its `PATH`, so the
skills' own checks
(`oat docs check`, nav sync, index generation) run. Tools from the target
repository, such as its formatter, need its dependencies: set the target's
`setupCommand`, for example `pnpm install --frozen-lockfile --ignore-scripts`.
A pull request body says pushes start no CI only when the branch was pushed
with the job's `GITHUB_TOKEN`, which happens when the target is the calling
repository.

`agent-ci preset list` prints each preset with its exact path policy rules.
The two agent wrappers take `model`, `harness`, `route`,
`target_repository`, `base` (in place of `target_ref` and `publish_base`),
`setup_command`, `skills_oat_packs`, `publish_branch`, `pr_title`,
`adopt_branch`, `allow_pool`, `runs_on`, `timeout_minutes`, `max_attempts`
and `publisher_login`; the preset fixes the mode, output contract, path
policy and `publish_pr`. `tools-update.yml` takes `oat_cli_version` (default
`latest`; pin an exact version for reproducible runs) and
`dependency_policy` (`skills-only` or `include-lockfile`). All three wrappers
output `status` and `pr_url`.

## Consumer templates

Copy one of these into the calling repository's `.github/workflows/`, pin
the `uses:` ref, and add the secrets it lists.

| Template                                        | Calls                                       | Triggers                                                                        | Secrets                                                                     |
| ----------------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `consumer-workflows/agent-ci-run.yml`           | `run-agent.yml` (edit mode, publishes a PR) | `workflow_dispatch` with `prompt` and `model`                                   | one model secret                                                            |
| `consumer-workflows/agent-ci-pr-command.yml`    | `pr-agent.yml`                              | `issue_comment` (created), `workflow_dispatch` with a real `comment_id`         | one model secret, optional `AGENT_CI_PUBLISH_TOKEN`                         |
| `consumer-workflows/agent-ci-pr-review.yml`     | `pr-review.yml`                             | `pull_request_target` (labeled), `issue_comment` (created), `workflow_dispatch` | the reviewer model secrets, optional `AGENT_CI_PROXY_BASE_URL`              |
| `consumer-workflows/agent-ci-docs-update.yml`   | `docs-update.yml`                           | weekly schedule, `workflow_dispatch`                                            | one model secret                                                            |
| `consumer-workflows/agent-ci-tools-update.yml`  | `tools-update.yml`                          | weekly schedule, `workflow_dispatch`                                            | none                                                                        |
| `consumer-workflows/agent-ci-private-fleet.yml` | `fan-out.yml`                               | `workflow_dispatch` only; review admission before scheduling                    | target write/read tokens, existing pool key, optional proxy origin          |
| `consumer-workflows/agent-ci-fleet.yml`         | `fan-out.yml`                               | `workflow_dispatch` with `preset`, `target`, `reset`; public targets only       | `AGENT_CI_TARGET_TOKEN` and the model secret of every route the targets use |

`actionlint` checks every template in CI.

## This repository's self-tests

Three callers exercise the workflows on same-repository pull requests in
`tkstang/agent-ci` with the `fake` harness and no model secret, each only
on pull requests that carry its label (the review self-test only when a
review label is added):
`agent-ci-selftest.yml` (`run-agent.yml`, including the setup handoff and a
static pull request, plus a harness install and Codex sandbox check; label
`agent-ci-selftest`), `agent-ci-fanout-selftest.yml` (`fan-out.yml` against
this repository; label `agent-ci-fanout-selftest`) and
`agent-ci-review-selftest.yml` (`pr-review.yml` and verify-review, triggered
by the review labels). The first two can also be dispatched. They use
`pull_request` because the workflows reach the default branch only when they
merge.

The registered `agent-ci-selftest.yml` caller also provides the pre-merge
dispatch path for `pr-agent.yml` using an actual command comment ID. That
path updates the test PR's existing branch rather than opening a static
branch PR; see [PR commands](pr-commands.md#replay-a-real-comment-for-a-pre-merge-test).

Both PR-command self-tests check out the assertion code at
`github.workflow_sha` in `.agent-ci-src/` and set up Node 24 before fetching
the full published history in `published-result/`. Neither checkout persists
credentials. The fake model needs no package install. Only `grok-4.7` uses
the setup action to install frozen dependencies and build the trusted CLI.
Its additional `agent-ci selftest-content --sha "$FINAL_SHA"` check reads
fixture files with `git show`. The assertion job never runs candidate code.

From `published-result/`, run
`node ../.agent-ci-src/scripts/ci/assert-published-history.ts` with the same
environment as the workflow. Supply full lowercase commit IDs for
`FINAL_SHA` (published commit or original head), `ORIGINAL_HEAD_SHA` and
`BASE_SHA`. Each flag accepts only `true` or `false`.

- `CHANGED=true` requires the original head as the final commit's first parent.
- `EXPECT_BASE_MERGED=true` (Grok) requires the base to be an ancestor of
  the final commit, even if the run made no change.

Run `pnpm test src/workflows/pr-agent.test.ts` for a local Git fixture with
both models' history checks. `pnpm run typecheck` also checks native scripts
under `scripts/ci/` and the artifact conformance collector with
`tsconfig.ci.json`. Node executes those sources directly without resolving
application aliases or transforming non-erasable syntax.

To check content locally after `pnpm build`, run
`node /absolute/path/to/agent-ci/dist/cli.js selftest-content --sha <full-commit-sha>`
from the repository holding the published commit. The command emits the standard
JSON envelope with `sha` and `valid: true` on success. Invalid SHA input returns
`E_INVALID_INPUT`; unreadable or mismatched fixtures return `E_PR_RUN_FAILED`.
The focused regression suite is
`pnpm test src/workflows/assert-published-content.test.ts`.
