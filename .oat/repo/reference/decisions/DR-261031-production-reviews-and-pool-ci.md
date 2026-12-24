---
id: DR-261031-production-reviews-and-pool-ci
title: Production reviews and pool CI
date: 2026-10-31
status: accepted
legacy_id: null
---

# Production reviews and pool CI

## Context

The current Haiku/Grok defaults were cheap test choices. On 2026-10-31 the operator selected Sol 6.1 High primary review, optional Opus 5.5 High second review, and Sol 6.1 Low adjudication, then activated a delivery goal. The operator explicitly reversed DR-261025-keep-claude-pool-routes, which refused Claude pool routes in CI.

## Decision

Use effort-specific catalog keys gpt-6.1-sol-high and gpt-6.1-sol-low with provider model gpt-6.1-sol, and claude-opus-5-5-high with provider model claude-opus-5-5. Reusable workflow defaults enable the primary reviewer only; the operator's callers should enable primary plus adjudicator, with the second reviewer on request. Permit Claude subscription-pool routes through Claude Code in CI on an explicitly opted-in self-hosted runner. This replaces the Claude-family CI refusal in DR-261025-keep-claude-pool-routes and the corresponding CI restriction in DR-261025-use-the-local-proxy-pool. Keep all other billing, harness, runner and opt-in boundaries.

## Consequences

Forward route effort through the relevant harness and wire ANTHROPIC_AUTH_TOKEN through static workflow secret chains; callers may map their existing AGENT_CI_PROXY_API_KEY explicitly, without creating another credential. New routes remain unqualified until live checks succeed. Keep pool opt-in disabled by default and document the required self-hosted caller setup. Never fall back to paid billing or use CODEX_OPENAI_API_KEY. Sol adjudication is a desired outcome, not an implemented capability: pinned Codex0.163.0 exposes no verified global zero-tool CLI configuration. Preserve supportsNoTools:false and existing adjudicator protections until a separately approved and verified tool-free transport exists; the direct subscription-pool Responses alternative is awaiting the operator's choice. DR-261025-run-the-pr-review-adjudicator remains the current execution guarantee until that transport decision is settled.

## Exception 2026-12-24: paid OpenAI key behind the operator's proxy

Consequences above says "Never fall back to paid billing". On 2026-12-24 Thomas
Stang, the operator, allowed one exception: automatic agent-ci reviews that use a
Codex pool route through the operator's shared proxy may be served by the paid
OpenAI API key configured in that proxy when neither Codex subscription can take
the request.

**Reason.** The proxy has had this fallback since 2026-12-02, so the setup and
this record disagreed. Without the key, those reviews can fail when both
subscriptions are unavailable, and pausing it removes the fallback for everything
else that uses the proxy.

**No spending cap.** The key has the lowest priority in the proxy, but priority is
not a cap, and neither the proxy nor agent-ci limits what it can spend. A session
that has moved to the key can stay on it after a subscription recovers. agent-ci
cannot see which upstream served a request and still reports
`billing: subscription` ([routing guide](../../../../docs/harnesses-and-routing.md#the-proxy-pool)).

**Scope.** This is billing inside the proxy only. agent-ci's behavior is unchanged:
it never moves from a subscription route to a `paid-api` route
(`E_POLICY_FALLBACK`), never uses `CODEX_OPENAI_API_KEY`, and pool routes still
need `allow_pool: true`. The exception does not cover a paid Claude key or any
other metered service behind the proxy.

**Review it** before scheduling reviews or fleet runs through the pool, because
the reasoning assumes today's low use.

**To end it,** pause the paid OpenAI key in the proxy and confirm that the running
proxy has loaded the change. That stops the fallback for every client of the proxy.
Then add a dated note here saying the exception has ended. No agent-ci change is
needed.
