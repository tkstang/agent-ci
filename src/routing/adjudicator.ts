import { failure, success, type Result } from '@agent-ci/result.js';
import {
  checkEligibility,
  checkRoutePolicy,
  type EligibilityRequest,
} from '@agent-ci/routing/policy.js';
import type { Route } from '@agent-ci/routing/schema.js';

/** A purpose-specific transport, never a new harness or CLI capability. */
export type AdjudicatorTransport = 'harness' | 'adjudicator-responses';

/**
 * The only models admitted to the direct transport, each bound to its one
 * provider model. Every other route condition below applies to all of them.
 */
const DIRECT_PROVIDER_MODELS: ReadonlyMap<string, string> = new Map([
  ['gpt-6.1-sol-low', 'gpt-6.1-sol'],
  ['gpt-6.2-sol-low', 'gpt-6.2-sol'],
]);

/** Shared by planning, route outputs and execution; never includes the endpoint. */
export function adjudicatorTransport(
  route: Route,
  request: EligibilityRequest,
): Result<AdjudicatorTransport> {
  const policy = checkRoutePolicy(route);
  if (!policy.ok) return policy;
  const eligible = checkEligibility(route, request);
  if (!eligible.ok) return eligible;
  const directProviderModel = DIRECT_PROVIDER_MODELS.get(route.model);
  if (
    directProviderModel === undefined &&
    (route.harness === 'claude' || route.harness === 'fake')
  )
    return success('harness');
  let endpoint = false;
  try {
    const url = new URL(route.baseUrl ?? '');
    endpoint =
      route.baseUrl === `${url.origin}/v1` &&
      (url.protocol === 'https:' ||
        (url.protocol === 'http:' &&
          ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)));
  } catch {
    // Refuse without exposing the configured endpoint.
  }
  if (
    directProviderModel !== undefined &&
    route.providerModel === directProviderModel &&
    route.effort === 'low' &&
    route.harness === 'codex' &&
    route.family === 'openai' &&
    route.account === 'pool' &&
    route.billing === 'subscription' &&
    !route.login &&
    !request.seedLogin &&
    route.credentials.length === 1 &&
    route.credentials[0] === 'AGENT_CI_PROXY_API_KEY' &&
    endpoint
  )
    return success('adjudicator-responses');
  return failure(
    'E_POLICY_HARNESS',
    'the adjudicator requires a tool-free Claude/fake harness or the exact Sol 6.1 or 6.2 Low subscription pool route',
  );
}
