---
title: Security model
description: Where agent-ci draws trust boundaries, how it scopes tokens and credentials, and the residual risks it accepts.
---

# Security model

agent-ci runs a model, with a credential, against repository content that
may be untrusted, and then writes to GitHub. Its design keeps three things
apart: the model credential, write access to GitHub, and code from the
repository or pull request. This page explains where those boundaries are
and what is still exposed. The reasoning behind these choices is in the
[decision records](../.oat/repo/reference/decisions/index.md), and open
gaps are tracked in the [backlog](../.oat/repo/pjm/backlog/index.md).

## Principles

- **The job is the boundary.** On a GitHub-hosted runner any step can read
  every secret its job references, so agent-ci separates authority by job,
  not by step. Tool restrictions and output guards inside a job reduce
  accidents; they do not contain a determined agent.
- **One model credential, only where the agent runs.** The agent receives
  only the credential its route names, in the agent step only.
- **No write token next to the agent.** Jobs that publish hold no model
  credential and run no repository code; jobs that run the agent hold no
  write-capable token.
- **Setup and final verification run without model credentials.** Edit-mode
  agents can execute repository code and installed skills while holding
  their own model credential. Read-only review jobs install no repository
  skills or setup command; a Codex or Cursor reviewer's own shell can still
  run checkout files while its credential is in the environment. A Claude
  or OpenCode reviewer has no shell. See [Residual risk](#residual-risk).

## Trust boundaries by job

### run-agent.yml

| Job                       | Repository code       | Model credential                            | GitHub write                               | Other tokens                                                                                                 |
| ------------------------- | --------------------- | ------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `resolve`                 | none                  | none                                        | target-token scopes for another repository | `GITHUB_TOKEN`; for another repository `AGENT_CI_TARGET_TOKEN` and the read-only target token (checked here) |
| `setup`                   | runs `setup_command`  | none                                        | none                                       | read-only target token for a private other repository                                                        |
| `agent` (`agent-job.yml`) | the agent works on it | the route's one credential, agent step only | none (`contents: read`)                    | read-only target token; `AGENT_CI_PROXY_BASE_URL` for a pool route only (route selection and agent step)     |
| `publish`                 | none (artifact only)  | none                                        | `contents`, `pull-requests`                | `GITHUB_TOKEN` or `AGENT_CI_TARGET_TOKEN`; optional `AGENT_CI_NOTIFY_WEBHOOK`                                |

The agent job sits behind its own `workflow_call` boundary
(`agent-job.yml`), which declares only three secrets: the selected model
credential, the read-only target token and, for a pool route only, the
private proxy origin (`AGENT_CI_PROXY_BASE_URL`). So even
the runner that executes the agent holds no other model secret and no
write token.

The setup job's output is untrusted: the agent job downloads the archive by
artifact ID, checks its digest, and parses it itself (`agent-ci workspace
restore`), accepting only directories, regular files, in-tree links and hard
links, never `.git`, absolute paths, devices or setuid bits. The publish job
downloads the agent's artifact by ID and refuses it unless its content
digest matches the one the agent job recorded.

### pr-agent.yml

| Job                       | Repository code                                                                                  | Model credential           | GitHub write                                                    |
| ------------------------- | ------------------------------------------------------------------------------------------------ | -------------------------- | --------------------------------------------------------------- |
| `gate`                    | no target checkout                                                                               | none                       | eyes reaction on an accepted command comment                    |
| `setup`                   | optional dependency preparation                                                                  | none                       | none                                                            |
| `agent` (`agent-job.yml`) | edits, shell commands and installed skills                                                       | the route's one credential | none                                                            |
| `verify`                  | configured checks on the reconstructed final tree, on `verify_runs_on` (default `ubuntu-latest`) | none                       | none; read-only `GITHUB_TOKEN` and Actions runtime token remain |
| `publish`                 | no target code execution; Git plumbing only                                                      | none                       | existing branch update and PR summary                           |

The gate downloads no target code and fetches the real command comment
through GitHub. It checks the requester's current permission, the PR
author's trust, same-repository branches and an open PR. It rejects edited
commands, bot requesters and protected target heads. A dispatch replay
requires the fetched comment author to equal the dispatcher. The task and
review observations travel only inside a digest-bound request artifact.

The agent and verification jobs never receive `AGENT_CI_PUBLISH_TOKEN`.
Each downstream job downloads the request and result by their producing
job's artifact ID and verifies their content digest. Verification and
publication independently rebuild the final tree from the pinned commits
and the captured file changes, including the recomputed merge baseline
when the base conflicts. Publication requires successful verification and
rechecks the PR's head and base state before an exact-head lease push.
See [PR commands](pr-commands.md) for invocation and conflict limits.

### pr-review.yml

| Job                               | Pull-request code                                                       | Model credential                                                                                                          | GitHub write                  |
| --------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| `gate`                            | no checkout                                                             | none                                                                                                                      | label, reaction and one reply |
| `verify` (verify-review only)     | runs the `setup` command (with network) and the configured checks on it | none; the job's read-only `GITHUB_TOKEN` and Actions runtime token remain                                                 | none (`contents: read`)       |
| `review-primary`, `review-second` | read-only checkout, no setup command, no repository skills              | only the route's credential, plus `AGENT_CI_PROXY_BASE_URL` for a pool route                                              | none                          |
| `adjudicate`                      | no checkout; sources come from the git database API                     | only the route's credential and pool-only origin, tool-free Claude/fake harness or exact Sol Low pool Responses transport | none                          |
| `findings`                        | no checkout                                                             | none                                                                                                                      | none (read-only token)        |
| `publish`                         | no checkout                                                             | none                                                                                                                      | review and summary comment    |

The reviewer jobs call `review-pass.yml`; the adjudicator calls
`review-adjudicate.yml`. Each child declares only `AGENT_CI_CREDENTIAL`
and `AGENT_CI_PROXY_BASE_URL`. After authorization and spec binding, the
gate resolves each enabled role to a route ID, credential name and account
name; its authorization and route steps see `AGENT_CI_PROXY_BASE_URL` (no
credential) so the pool policy can admit a remote https pool. The caller selects one credential with static secret references and
passes the origin only for a pool route. Each child re-resolves that exact
route under its own runner policy; the review command checks it against
the model bound in the spec. Other model credentials do not reach these
runners.

Every job except `verify` also checks out the public agent-ci helpers with
the job's `GITHUB_TOKEN`.

### fan-out.yml and tools-update.yml

`fan-out.yml` calls `run-agent.yml` or `tools-update.yml` once per target,
so the same job boundaries apply per target. `tools-update.yml` never runs a
model and declares no model credential. Its run job runs the pinned OAT CLI
from npm (npm code) and holds the job's read-only `GITHUB_TOKEN` and, for a
private target in another repository, `AGENT_CI_TARGET_READ_TOKEN`; it holds
no write token. Its resolve and publish jobs match `run-agent.yml`'s.

## Private target output

The general execution and maintenance workflows and PR review accept
`private_target` (default `false`) and supply `AGENT_CI_PRIVATE_TARGET` to
their agent-ci commands. Wrappers and
review parents forward the input explicitly because workflow-level environments
do not propagate to called reusable workflows. Fan-out enables it when either
the workflow input or a selected target's `private: true` is set. Selection
always enables suppression to avoid echoing the full matrix before routing.

Private mode replaces detailed CLI output with a compact JSON envelope, suppresses
diagnostics and step summaries, and discards setup stdout/stderr from both
`corepack enable` and `setup_command`. It retains machine-readable error codes, exit status and
required workflow outputs. It still publishes the requested changes, pull
requests, comments and notifications.

This is output suppression only. Artifact transport is not encrypted:
prepared working trees, run logs/results, changes and review artifacts can
contain private source or generated content. GitHub Actions inputs,
environments, job and matrix names, checkout output and artifact metadata can
still reveal target configuration and identity. The flag provides no
confidentiality or anonymity guarantee; review artifact access and runner
admission before executing private code. The private fleet starter is manual
only until its operator reviews runner admission and chooses to add schedules.
See [Workflows](workflows.md#fan-outyml-and-targetsyaml).

## Token scoping

- **Static secret references only.** Each workflow picks the model secret
  for the resolved route with a fixed chain of comparisons
  (`credential == 'CLAUDE_CODE_OAUTH_TOKEN' && secrets.CLAUDE_CODE_OAUTH_TOKEN || ...`).
  A dynamic `secrets[...]` lookup would make the runner receive every secret
  the workflow holds.
- **One transport variable.** The selected secret reaches the agent step as
  `AGENT_CI_CREDENTIAL`; `agent-ci run --credential-from-env` moves it into
  the route's own variable. A caller cannot route a paid key into a
  subscription route's variable.
- **Write tokens stay out of code-running jobs.** `AGENT_CI_TARGET_TOKEN` is
  referenced only in the resolve and publish jobs. Code-running jobs check
  out another repository with `AGENT_CI_TARGET_READ_TOKEN`, which the
  resolve job refuses when it is the write token, a classic token with any
  scope, or able to write contents.
- **Checkouts do not persist credentials** (`persist-credentials: false`),
  except the publish jobs' target checkout: `agent-ci publish` pushes with
  that checkout's token, and the publish job runs no repository code.
- **The verify-review job gets no helper token.** agent-ci reaches it as a bundle
  the gate job uploads, checked against its sha256.
- **Pool routes** need an explicit opt-in and run in CI only on a self-hosted
  runner, or on any runner through a remote https `AGENT_CI_PROXY_BASE_URL`.
  Claude pool routes run through Claude Code (see
  [Harnesses and routing](harnesses-and-routing.md#policy)).
- **Private proxy origin.** The optional `AGENT_CI_PROXY_BASE_URL` secret
  replaces the loopback origin of pool routes. It is a secret, not a
  variable, so Actions masks the exact value in logs. It must be a bare
  origin in canonical form (`https://host[:port]`; plain `http` only for a
  loopback host), so every URL built from it contains the masked value. A
  message that shows only the host name, such as a DNS or connection
  error, is neither masked nor refused by the secret guard, so treat the
  host name as discoverable from logs and run artifacts. Workflows pass it
  to the steps that select routes, which run no repository code, so the
  pool policy can see a remote origin; and, only for a pool route, to the
  agent step, the reviewer passes and the adjudicator. With it set, the
  pool key travels to that host (over https unless it is a loopback host).
  A remote https origin also lets a pool route run on a GitHub-hosted
  runner (DR-261110-allow-pool-routes-on-hosted).

## Isolated home and environment

Every harness process:

- starts from an environment allowlist (`PATH`, locale, `TZ`, `TMPDIR`,
  `USER`, `LOGNAME`, `SHELL`, `TERM`, `NO_COLOR` and certificate paths) plus
  only the credential variables the route names; every other credential
  variable is dropped, and adapter settings cannot add one;
- runs against an isolated home root (`HOME`, `XDG_*`, `CLAUDE_CONFIG_DIR`,
  `CODEX_HOME`) created for the run, so saved logins and user settings on
  the machine cannot select another account. The root must not overlap the
  workspace. Each run clears known login stores and any harness
  configuration that could run commands or widen permissions (hooks, rules,
  custom agents and commands) before the harness starts;
- has stdin closed, a deadline enforced with a process-group kill (2-second
  grace) and a 4 MiB output cap on stdout and stderr together; an output file
  read after the process exits (Codex's `-o` final answer) is held to the
  same cap, and a link at its path is refused;
- uses the read-only or edit posture listed in
  [Harnesses and routing](harnesses-and-routing.md#harnesses).

Workflows install skills into the per-job home root before the agent step.
Read-only runs never install repository skills; edit runs may
(`skills_source`), because their agent can already act on the repository.
The run fingerprints the installed skills and fails if an attempt changed
them.

A seeded login (`--seed-login`) is local only and refused in CI.

## Secret guard

Before writing results, agent-ci refuses (`E_SECRET_COPY`) a run whose
`run-result.json`, run log or changed files contain the exact value of any
known credential variable present in its environment (not only the
route's), including token-like values from a seeded login and
`AGENT_CI_PROXY_BASE_URL`: an output that echoes the private proxy origin
is refused like a credential. Values shorter than 8 characters are not
guarded. This catches accidental copies. It does not catch an encoded,
split or transformed value, and it cannot stop an agent that sends its
credential over the network.

## Publishing and path policies

- Static-branch publishing uses ordinary fast-forward pushes. Static branches live under `agent-ci/`,
  and agent-ci updates a branch or pull request only when its own
  publishing identity made the head commit or opened it, unless
  `adopt_branch` (or `reset` in fan-out) is set.
- PR-command publishing updates the authorized PR head rather than an
  agent-owned branch. The publisher first proves that its new commit has
  the pinned head as its first parent, then uses `--force-with-lease` with
  that exact expected head as a compare-and-swap check. It cannot discard
  the captured branch history, and a concurrent branch change is refused.
- The use-case presets publish only paths their policy allows (for example,
  docs-update refuses `.github/`, provider directories, MCP configuration
  and package manifests). The policy is checked against the change set and
  against the whole resulting pull request diff, so a deletion or revert
  outside the policy that the new tree would cause is refused too. `agent-ci preset list` prints every
  rule.
- A change set built on an older base than the static branch already
  publishes is refused (`E_PUBLISH_STALE_BASE`), so a delayed or re-run job
  cannot undo a newer base's changes.
- Changes to `.github/workflows/` are refused unless a caller passes
  `--allow-workflow-changes`, which no workflow does.

## PR review

- The gate is the only authority: the requester needs write, maintain or
  admin access; the pull request must be same-repository, open and not a
  draft; its author needs write access or an `allowed_pr_authors` entry.
  Fork pull requests never reach a credential.
- Consumers trigger from the default branch (`pull_request_target`,
  `issue_comment`), so a pull request cannot change its own review
  workflow, models or pin. A manual `workflow_dispatch` runs the caller at
  the ref the dispatcher selects; dispatch only from trusted refs.
- Commenter text travels only inside the digest-bound request and spec
  files, never through a step output or a shell script.
- The findings gate treats every reviewer artifact as untrusted and
  re-reads cited source itself. The adjudicator runs with every tool
  removed and may only drop or downgrade findings: it cannot add any or
  change protected ones (`high`, `critical`, or at or above
  `fail_on_severity`), and the findings gate enforces these limits again.
- The direct adjudicator is limited to Sol 6.1 or 6.2 Low on the subscription pool.
  It posts only to the selected proxy's `/v1/responses`, refuses redirects,
  sends no tools, disables storage and streaming, and requests the strict
  adjudication schema. A single deadline covers headers and body; response
  and error bodies share the existing output bound. HTTP errors never
  retain raw bodies, headers or fetch causes. Output credentials and private
  origin/hostname echoes fail before any accepted answer is persisted,
  including echoes in reasoning or fields semantic acceptance would strip.
  Only bounded transient retries on the same route are allowed; auth errors
  are never retried and agent-ci never switches to a paid route. Billing inside
  the proxy is [outside its control](harnesses-and-routing.md#the-proxy-pool).
  Response IDs never become
  CLI session IDs; one repair uses bounded local prompt/answer context with
  the same model, credential and posture. Claude remains Claude Code only.

## Verify-review

- In Actions, checks run only in the verify job: no model credential and no
  helper token, a GitHub-hosted runner unless `verify_on_self_hosted`
  (meant only for ephemeral runners; agent-ci cannot check that), and never
  with `allow_pool`. The job's read-only
  `GITHUB_TOKEN` and Actions runtime token remain (see
  [Residual risk](#residual-risk)).
- The checks list comes from the default branch head or the caller's
  `verify_config_ref`, never from the pull request. Do not set
  `verify_config_ref` to the pull request's base branch
  (`github.base_ref`): its author can retarget the pull request to a branch
  they pushed.
- The optional `setup` command runs pull-request-controlled code (install
  scripts, lockfile resolution) with the network open. Only the checks lose
  the network, and only where isolation is available (a loopback-only
  network namespace on Linux, or the macOS sandbox, which allows only
  localhost).
- Each check runs with an environment allowlist that strips tokens, a
  `PATH` without checkout entries, a fresh copy of the tree, a deadline and
  a process-group kill, plus Linux namespaces where available.
- Locally, every `--verify` run requires `--verify-trust-pr-code`, because no
  local isolation is a credential boundary.

## Residual risk

These risks are accepted, with the conditions that would change that.

**Agents and reviewers**

- **An agent can leak its own credential on purpose.** An edit-mode agent
  can read its credential and could exfiltrate it through the network or an
  encoded output. The output guard catches only exact values. The job
  boundary limits the damage to that one credential.
- **Non-Claude reviewers can read process files and run checkout files.**
  Codex read-only mode keeps a shell that cannot write but can run commands,
  including scripts from the pull-request checkout, and read
  `/proc/self/environ`. Cursor's ask mode runs shell commands its classifier
  treats as read-only, in reviews and in read-only `run-agent` runs alike.
  OpenCode's read tool outside the workspace was not probed. A prompt
  injection in a pull request could make such a reviewer run pull-request
  code with the model credential in its environment, or try to publish an
  encoded credential in a finding.
  Claude's read-only posture refuses reads outside the workspace, and a pull
  request with links out of the checkout is refused. Requester and author
  write access is the trust boundary; prefer a Claude reviewer for
  repositories that accept outside contributions.
- **Cursor offers account connector tools.** Headless Cursor runs on a
  team-managed account were offered the account's cloud connector tools (mail- and
  calendar-style actions) whatever the isolated home contains. This affects
  every Cursor run and review route. Do not run Cursor on untrusted content
  until the account can disable connectors for API keys.
- **Repository symlinks.** A repository can commit a link to a sensitive
  path such as `/proc/self/environ` that a read-only agent then reads.
  Exact credential values are masked in outputs; encoded ones are not.

**Secrets and tokens**

- **A remote pool key works from anywhere.** With a remote https
  `AGENT_CI_PROXY_BASE_URL`, a pool route can run on a GitHub-hosted runner,
  and a leaked pool key can spend the pool from any network until it is
  rotated. Only people with write access to the caller start runs and choose
  targets, and fork
  pull requests receive no secrets, so a leak needs injected content already
  in a target or a file the agent reads. Give each caller its own pool key,
  rate-limited where the proxy supports it
  (DR-261110-allow-pool-routes-on-hosted).
- **One read token per fleet.** An agent on one target could read every
  private target the fleet's read token can read. The token's permissions
  beyond writing contents cannot be checked through the API, so a token with
  extra write permissions (for example, approving pull requests) would reach
  the agent job.
- **`setup_command` runs repository code** in the secret-free setup job, and
  an edit-mode agent can later run that code with the model credential in
  its environment. Point it only at trusted refs, never at fork pull
  requests.

**Verify-review**

- **The verify `setup` command has the network.** It runs the pull
  request's install scripts and lockfile with network access in the verify
  job, which is what makes the runtime-token and cache exposure below an
  exfiltration path.
- **Local verify has no credential boundary.** On macOS a check can read
  other processes' environments and the Keychain, and a lingering process
  could read a later harness's credential. On Linux, host service sockets
  (the systemd user manager, container daemons, D-Bus) stay reachable. Hence
  the mandatory `--verify-trust-pr-code`.
- **The verify job runs PR code in the default branch's Actions scope.** It
  can obtain that job's `ACTIONS_RUNTIME_TOKEN` (artifact uploads, cache
  access) and its read-only `GITHUB_TOKEN`.
- **Cache poisoning through a dispatched run.** Since 2026-06-26
  GitHub gives untrusted triggers such as `pull_request_target` and
  `issue_comment` a
  [read-only cache token](https://github.blog/changelog/2026-06-26-read-only-actions-cache-for-untrusted-triggers/),
  so label- and comment-requested verify-reviews and `pr-agent.yml`
  commands can restore default-branch caches but not save them.
  `workflow_dispatch` keeps read-write cache access: in a dispatched
  verify-review, or a `pr-agent.yml` command replayed by dispatch (whose
  `setup`, `agent` and `verify` jobs run PR code), PR code can write
  cache entries scoped to the dispatched ref, usually the default branch,
  which later workflows on that ref may restore. agent-ci's workflows declare
  no `cache-mode`; a caller that declares a write-capable
  [`cache-mode`](https://docs.github.com/en/actions/reference/workflows-and-actions/dependency-caching)
  (`write` or `write-only`) brings the same risk to label and comment
  requests.
- **Reused self-hosted runners.** With `verify_on_self_hosted`, PR code can
  persist on a reused runner into later jobs that hold model secrets.
- **Evidence is an observation, not an attestation.** PR code controls the
  verify job and can make its own checks report anything; the gate only
  ensures citations match what the job recorded.

**Policy gaps**

- **Model identity declarations.** Load-time guards reject known Claude
  names (including separator-less IDs) on other harnesses and reject Cursor
  automatic selectors. An arbitrary neutral provider alias can still conceal
  its underlying model; route authors must declare the correct `family` and
  review provider identity. Name matching is defense in depth, not proof of
  a remote provider's behavior.
- **Non-Claude skills access in edit mode.** Whether Codex, OpenCode and
  Cursor edit runs can write the installed skills was not probed. Any change
  to them fails the run through the skills fingerprint check.

**Supply chain and coverage**

- **Harness installs.** npm-installed harnesses pin only their top-level
  version; transitive dependencies resolve on each install, and Claude Code
  and OpenCode keep their install scripts. Codex installs with
  `--ignore-scripts`; the Cursor tarball is sha256-pinned. Read-only
  guarantees were probed against the pinned versions and must be re-probed
  when a pin changes.
- **OAT CLI.** Skill installs run the pinned `@open-agent-toolkit/cli` through
  `npx` from the isolated home. With OAT packs, the agent job also installs
  that pinned version outside the checkout, before the agent step, and puts
  its `bin` on `PATH`, so the agent's `oat` runs that package by path and
  never resolves one through the checkout's `.npmrc` or `node_modules`. It is
  npm code inside the agent step, which an edit agent could already run; it
  adds no credential.
- **Not exercised live yet:** review child-workflow artifact ID and digest
  propagation after a failed child job, a model-backed Actions run of `pr-review.yml`
  (a model-backed `fan-out.yml` docs-update run has passed), the
  default-branch review triggers,
  cross-repository fan-out with real target tokens, and a pool route on a
  self-hosted runner, including the Codex sandbox prerequisite on a
  self-hosted Linux host (see
  [Configuration and credentials](configuration.md#self-hosted-runners-and-the-proxy)). These paths are covered by unit and workflow
  structure tests; those checks do not prove hosted reusable-workflow output
  propagation.
