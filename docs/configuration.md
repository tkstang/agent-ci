---
title: Configuration and credentials
description: Every secret agent-ci reads, what each token needs, how to store it, and how to set up runners and the proxy.
---

# Configuration and credentials

This page owns the facts about credentials: which secret each workflow
reads, what permissions each token needs, how to store it, and the GitHub
settings and runners agent-ci depends on. It applies to local runs and to
repositories that call agent-ci's reusable workflows.

## Secrets

Workflows pass secrets to agent-ci explicitly under `secrets:` in the
caller; none is inherited. Each workflow selects the model secret for the
resolved route by a static chain, so it can only ever pass one of the six
model secrets below.

| Secret                       | What it is                                                                                                                                                                                                                           | What it needs                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Used by                                                                                                                      |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `CLAUDE_CODE_OAUTH_TOKEN`    | Claude subscription token for the `claude-haiku-4-5-personal` and `claude-haiku-5-5-personal` routes.                                                                                                                                | Create it with `claude setup-token` on a machine where you are logged in to Claude Code with a personal subscription.                                                                                                                                                                                                                                                                                                                                              | Agent step, review passes, adjudicator                                                                                       |
| `OPENCODE_API_KEY`           | OpenCode Go API key for the `*-opencode` key routes (Grok, GLM, DeepSeek).                                                                                                                                                           | An OpenCode Go key from your OpenCode account.                                                                                                                                                                                                                                                                                                                                                                                                                     | Agent step, review passes                                                                                                    |
| `CURSOR_API_KEY`             | Cursor API key for the `grok-4.7-cursor` route.                                                                                                                                                                                      | A Cursor API key. The route is on the `work` account, so it is used only when a caller pins the `cursor` harness or the route.                                                                                                                                                                                                                                                                                                                                     | Agent step, review passes                                                                                                    |
| `ANTHROPIC_API_KEY`          | Metered Anthropic API key.                                                                                                                                                                                                           | Used only by the `paid-api` routes `claude-haiku-4-5-api` and `claude-haiku-5-5-api`, which a caller must name with `route:` (or `--route`); agent-ci never falls back to it.                                                                                                                                                                                                                                                                                      | Agent step, review passes, adjudicator                                                                                       |
| `ANTHROPIC_AUTH_TOKEN`       | Subscription proxy-pool key for Claude Code routes, including `claude-opus-5-6-high-pool`.                                                                                                                                           | Explicit `allow_pool: true`, and a self-hosted runner that can reach the proxy or a remote https `AGENT_CI_PROXY_BASE_URL`. A caller can map its existing `AGENT_CI_PROXY_API_KEY` secret to this input; no additional credential is required.                                                                                                                                                                                                                     | Agent step, review passes, adjudicator                                                                                       |
| `AGENT_CI_PROXY_API_KEY`     | Key for the operator's CLIProxyAPI pool, for Codex pool routes, including the Sol High and Sol Low aliases.                                                                                                                          | With `allow_pool: true`, on a self-hosted runner that can reach the proxy (on its host, or through `AGENT_CI_PROXY_BASE_URL`), or on any runner through a remote https `AGENT_CI_PROXY_BASE_URL`.                                                                                                                                                                                                                                                                  | Agent step, review passes, Sol Low adjudicator                                                                               |
| `AGENT_CI_PROXY_BASE_URL`    | Optional. Replaces the loopback origin of every pool route with the operator's private proxy endpoint (for example `https://localhost`); each route keeps its own path, such as `/v1`. Unset or empty keeps `http://127.0.0.1:8317`. | Exactly `scheme://host[:port]` in canonical form: lowercase, `https` (plain `http` only for a loopback host), no default port, no trailing slash, path, query, fragment, user name or surrounding whitespace; anything else fails with `E_ROUTE_CONFIG`. Canonical form keeps the value matching every URL built from it, so output masking catches them all. Store it as a secret, not a variable: Actions prints variables in logs, and the endpoint is private. | Route selection and the PR review gate (no repository code); agent step, review passes and adjudicator only for a pool route |
| `AGENT_CI_TARGET_TOKEN`      | Writes to a target repository that is not the calling repository.                                                                                                                                                                    | Fine-grained or GitHub App token on each target, Contents: Read and write and Pull requests: Read and write. Referenced only in the resolve and publish jobs.                                                                                                                                                                                                                                                                                                      | `run-agent.yml`, `tools-update.yml`, `fan-out.yml` and the wrappers                                                          |
| `AGENT_CI_TARGET_READ_TOKEN` | Checks out a private target repository in the jobs that run repository code or the agent.                                                                                                                                            | Fine-grained or GitHub App token, Contents: Read-only and nothing else. Public targets need none. See [the read-token check](#the-read-token-check).                                                                                                                                                                                                                                                                                                               | Same as the target token                                                                                                     |
| `AGENT_CI_NOTIFY_WEBHOOK`    | Optional incoming-webhook URL (Slack-compatible). agent-ci posts one JSON `{"text": ...}` message per run.                                                                                                                           | Must be an `https` URL. Unset or empty sends nothing.                                                                                                                                                                                                                                                                                                                                                                                                              | Publish job of `run-agent.yml` and `tools-update.yml`                                                                        |
| `AGENT_CI_PUBLISH_TOKEN`     | Optional GitHub App token for updating an existing PR branch and triggering its normal CI.                                                                                                                                           | Contents: Read and write and Pull requests: Read and write on the calling repository. Referenced only in the publisher; the default is the job's `GITHUB_TOKEN`.                                                                                                                                                                                                                                                                                                   | Publish job of `pr-agent.yml`                                                                                                |

Locally, `GITHUB_TOKEN` or `GH_TOKEN` is the token `agent-ci publish`,
`agent-ci review`, and the `pr-run` gate and publisher use. In Actions they receive the job's own
`GITHUB_TOKEN`. agent-ci never prints a token.

Credentials reach agent-ci only through the environment. Never pass a token
value as a flag or commit it to a file. `agent-ci doctor` reports each
variable as present or absent without printing values.

### Create target tokens for a private pilot

Two distinct fine-grained GitHub personal access tokens are the simplest initial
setup. GitHub App installation tokens are also supported. Public cross-repository
targets still need the publisher token when publishing; the separate read token
is needed for private targets.

1. Open [GitHub fine-grained token settings](https://github.com/settings/personal-access-tokens/new).
   Select the target repository's resource owner, an expiry, and **Only select
   repositories**, limited to the chosen pilot repository.
2. Create the read token with **Contents: Read-only** and no other optional
   repository permissions. GitHub adds Metadata read access automatically.
3. Create a different publisher token with **Contents: Read and write** and
   **Pull requests: Read and write**. Leave unrelated permissions unset.
4. Store recovery copies in your credential manager. Add the tokens as Actions
   secrets in the **calling fleet repository**, not the public helper repository:

   ```bash
   gh secret set AGENT_CI_TARGET_READ_TOKEN --repo <owner>/<fleet-repository>
   gh secret set AGENT_CI_TARGET_TOKEN --repo <owner>/<fleet-repository>
   ```

Each command prompts for its value; keep values out of command arguments and
chat. Do not reuse the publisher token as the read token. For private targets,
keep the caller private while artifacts remain plaintext. A token's existence
does not establish that the target, runner or model route has passed live
qualification.

### The read-token check

Before any job uses `AGENT_CI_TARGET_READ_TOKEN`, the resolve job
(`agent-ci targets resolve`) refuses it (`E_TARGET_TOKEN`) when it:

- equals `AGENT_CI_TARGET_TOKEN`;
- is a classic token that reports any scope, because a classic token can
  read a private repository only with the writable `repo` scope;
- can write repository contents (a dry-run ref creation succeeds).

No GitHub API reports a fine-grained token's other permissions, so a token
with Contents: Read plus pull-request, Actions, secrets or administration
write access would pass the check and reach the agent job. Grant Contents:
Read only. One read token serves a whole fleet; see
[Security model](security-model.md#residual-risk).

### PR command publishing token

`pr-agent.yml` updates a branch in the calling repository, so it does not
need the cross-repository target tokens. Its publisher uses `GITHUB_TOKEN`
unless the caller explicitly passes `AGENT_CI_PUBLISH_TOKEN`. Give that
optional GitHub App installation token Contents: Read and write and Pull
requests: Read and write, limited to the calling repository. It reaches
only the publishing job, never setup, agent execution or verification.

Pushes made with `GITHUB_TOKEN` do not trigger subsequent workflow runs.
The PR command's own required `check_command` still runs before publication,
but normal CI on the pushed commit requires the optional App token. This
workflow updates an existing PR and does not need the repository setting
that allows Actions to create new pull requests.

## Store a secret

Use the GitHub CLI and paste the value at its prompt, so the value never
lands in your shell history or a process list:

```bash
gh secret set CLAUDE_CODE_OAUTH_TOKEN --repo <owner>/<repository>
```

`<owner>/<repository>` is the repository whose workflow calls agent-ci (for a
fleet, the fleet repository). Repeat for each secret the caller passes.
Store only the model secrets your routes use; a caller that passes more
model secrets than it needs gives every reviewer job all of them (see
[Security model](security-model.md#residual-risk)).

## Repository settings

| Setting                                               | Where                                                                | When                                                                                                     |
| ----------------------------------------------------- | -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Allow GitHub Actions to create pull requests          | Calling repository: Settings, Actions, General, Workflow permissions | When the caller publishes pull requests with `GITHUB_TOKEN` (`publish_pr: true`, the wrappers, fan-out). |
| Labels `agent-ci:review` and `agent-ci:verify-review` | Reviewed repository                                                  | For label-triggered PR review.                                                                           |

Static-branch publishing to the calling repository uses `GITHUB_TOKEN`; no
workflow input accepts another token for that path. The PR-command publisher
can separately use `AGENT_CI_PUBLISH_TOKEN` to update an existing pull-request
branch (see [PR command publishing token](#pr-command-publishing-token)).
GitHub treats events made with `GITHUB_TOKEN` specially:

- **Pull request events** (`opened`, `synchronize`, `reopened`) on a pull
  request agent-ci opened or updated create `pull_request` runs that wait
  for approval (`action_required`). A user with write access starts them
  with **Approve workflows to run** on the pull request; no push is needed.
  This repository observed such a held run for a pull request opened by
  `github-actions[bot]`.
- **Push events** from agent-ci's commits to its static branch start no
  workflow run.

To get CI without approval, publish with a token other than `GITHUB_TOKEN`,
for example a GitHub App token. That is possible only for another
repository's target: pass the token as `AGENT_CI_TARGET_TOKEN` and set
`publisher_login` to the identity it acts as, such as `my-app[bot]`.

## Self-hosted runners and the proxy

Every reusable workflow takes `runs_on` (default `ubuntu-latest`).
`pr-agent.yml` selects final verification separately with `verify_runs_on`,
which also defaults to `ubuntu-latest`; `runs_on` selects its other jobs.
Pass either one label or a JSON array of labels. With an array, the runner
must carry **all** labels:

```yaml
with:
  runs_on: '["self-hosted", "linux", "ARM64", "your-private-fleet-label"]'
  allow_pool: true
```

The array must start with `[` and contain valid JSON strings; malformed JSON
fails workflow evaluation. Wrappers forward it unchanged to nested workflows. For PR-comment runner
configuration and isolation requirements, see [Select runners](pr-commands.md#select-runners).
Use the exact labels admitted by your runner manager. A label selects a
registered runner; it does not authorize registration or expand its admission
policy. A self-hosted runner is needed only for a proxy pool served on
the runner's own network. A pool route runs in CI only on a self-hosted
runner (`RUNNER_ENVIRONMENT=self-hosted`), or on any runner when the
`AGENT_CI_PROXY_BASE_URL` secret names a remote https origin (see
[Choosing how models run](running-models.md)). By default a pool route uses
the loopback address `http://127.0.0.1:8317`, so the runner must run on the
proxy's host unless that secret points it at an https endpoint.

1. Admit the private calling repository through your runner manager's
   reviewed repository, workflow and job policy, then register its runner
   (repository Settings, Actions, Runners). A personal account has no
   account-level runners. Keep the public agent-ci source repository on
   hosted runners. A manager configured for another repository or one
   `ci.yml` job does not automatically admit fleet or nested workflow jobs.
2. Keep the runner in its approved isolation boundary. Inside a container
   or virtual machine, `127.0.0.1` is the guest's loopback; it does not reach
   a proxy running on the host. Set the `AGENT_CI_PROXY_BASE_URL` secret to
   the admitted private HTTPS origin instead. It must not be a metered
   service: the packaged table labels every pool route `subscription`, and
   agent-ci cannot see what the proxy bills. Check connectivity from the
   actual runner identity and network namespace, reporting only success or
   failure. If the proxy is deliberately in the same namespace, a
   credential-free loopback check is
   `curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8317/`:
   any HTTP status proves transport reachability, not authentication or
   model availability. Do not move a runner onto the proxy host just to
   make loopback work.
3. On a Linux host using a Codex route, let Codex create its sandbox. The
   Sol review routes use Codex, whose Linux sandbox (bubblewrap)
   needs unprivileged user namespaces. The workflows lift Ubuntu's AppArmor
   restriction only on GitHub-hosted runners, never on a self-hosted one,
   and then always run `agent-ci harness smoke --harness codex`, which fails
   the job ("Check the Codex sandbox") when the sandbox does not work. On
   Ubuntu 23.10 or later the restriction is on by default. Check it on the
   host with `sysctl kernel.apparmor_restrict_unprivileged_userns` (`1`
   blocks the sandbox), and either set it to `0`
   (`sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0`, plus a
   file under `/etc/sysctl.d/` to keep it after a reboot) or give `bwrap` an
   AppArmor profile that allows user namespaces. Then confirm, as the runner
   user, with `agent-ci harness smoke --harness codex` from an agent-ci
   checkout. A macOS host is not affected: Codex uses the macOS sandbox
   there.
4. Pass the admitted label or JSON label array as `runs_on`, with
   `allow_pool: true` and the route's pool credential. The Sol reviewer uses
   `AGENT_CI_PROXY_API_KEY`; Claude Code routes use `ANTHROPIC_AUTH_TOKEN`,
   which the caller can map from the same pool secret.

The Actions runner sets `RUNNER_ENVIRONMENT=self-hosted`, which the pool
policy checks. On any other runner a pool route runs only when
`AGENT_CI_PROXY_BASE_URL` is a valid origin whose host does not reach the
runner itself (no loopback or unspecified address), which the origin rules
make an https origin. Claude pool routes use the
same runner and opt-in requirements and still run only through Claude Code.
In CI, verify-review is refused when `allow_pool` is on, and the verify job refuses
self-hosted runners unless `verify_on_self_hosted: true` (for ephemeral
runners only), because it runs pull-request code. A pool route has not yet
run on a self-hosted runner; the policy and wiring are covered by unit and
workflow structure tests.

> [!WARNING]
> A self-hosted runner that is reused across jobs keeps whatever a job left
> behind. Do not run untrusted pull-request code on the runner that holds
> the proxy pool.

## Local defaults

| Setting            | Default                                     | Change with                               |
| ------------------ | ------------------------------------------- | ----------------------------------------- |
| Routing table      | `models.yaml` in the agent-ci checkout      | `--models <path>`                         |
| Output directory   | `<cwd>/.agent-ci`                           | `--out <dir>`                             |
| Isolated home root | a temporary root, removed after the run     | `--home-root <dir>` (kept)                |
| Run deadline       | 30 minutes for all attempts                 | `--timeout-minutes <n>`                   |
| Attempts           | 2, for transient failures, 30 seconds apart | `--max-attempts`, `--retry-delay-seconds` |
