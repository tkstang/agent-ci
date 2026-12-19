import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { PACKAGE_ROOT } from '@agent-ci/paths.js';
import {
  agentJob,
  load,
  secretRefs,
  step,
  modelChain,
} from '@agent-ci/workflows/testing/helpers.js';
import { describe, expect, it } from 'vitest';

describe('PR command workflow authority and transport', () => {
  it('checks the exact published first parent and model-specific ancestry with native Node', async () => {
    const selftest = await load('.github/workflows/agent-ci-selftest.yml');
    const assertion = step(
      selftest.jobs['pr-command-assert'] ?? {},
      'Assert published history',
    );
    const root = mkdtempSync(path.join(os.tmpdir(), 'agent-ci-history-proof-'));
    const cwd = path.join(root, 'published-result');
    const script = 'scripts/ci/assert-published-history.ts';
    const trusted = path.join(root, '.agent-ci-src', script);
    mkdirSync(path.dirname(trusted), { recursive: true });
    copyFileSync(path.join(PACKAGE_ROOT, script), trusted);
    mkdirSync(cwd);
    const git = (...args: string[]) =>
      execFileSync(
        'git',
        ['-c', 'user.name=test', '-c', 'user.email=test@example.com', ...args],
        { cwd, stdio: ['ignore', 'pipe', 'pipe'] },
      )
        .toString()
        .trim();
    git('init', '-q', '-b', 'main');
    writeFileSync(path.join(cwd, 'file.txt'), 'initial\n');
    git('add', '.');
    git('commit', '-qm', 'test: initial');
    git('checkout', '-qb', 'topic');
    writeFileSync(path.join(cwd, 'file.txt'), 'feature\n');
    git('commit', '-qam', 'test: feature');
    const head = git('rev-parse', 'HEAD');
    git('checkout', '-q', 'main');
    writeFileSync(path.join(cwd, 'file.txt'), 'base\n');
    git('commit', '-qam', 'test: base');
    const base = git('rev-parse', 'HEAD');
    const tree = git('rev-parse', `${head}^{tree}`);
    const singleParent = git(
      'commit-tree',
      tree,
      '-p',
      head,
      '-m',
      'fix: incomplete ancestry',
    );
    const merged = git(
      'commit-tree',
      tree,
      '-p',
      head,
      '-p',
      base,
      '-m',
      'fix: preserve base ancestry',
    );
    const execute = (overrides: Record<string, string> = {}) =>
      spawnSync('bash', ['-eu', '-o', 'pipefail', '-c', assertion.run ?? ''], {
        cwd,
        encoding: 'utf8',
        env: {
          PATH: process.env.PATH,
          FINAL_SHA: merged,
          ORIGINAL_HEAD_SHA: head,
          BASE_SHA: base,
          CHANGED: 'true',
          EXPECT_BASE_MERGED: 'true',
          ...overrides,
        },
      });
    const reject = (
      overrides: Record<string, string>,
      reason: string,
      code = 'E_PR_RUN_FAILED',
    ) => {
      const result = execute(overrides);
      expect(result.status).toBe(1);
      expect(JSON.parse(result.stderr)).toEqual({ code, reason });
      expect(result.stdout).toBe('');
    };

    expect(execute().status).toBe(0);
    reject({ FINAL_SHA: singleParent }, 'base_not_ancestor');
    expect(
      execute({ FINAL_SHA: singleParent, EXPECT_BASE_MERGED: 'false' }).status,
    ).toBe(0);
    // The base is a parent of the merge, but not its first parent.
    reject({ ORIGINAL_HEAD_SHA: base }, 'first_parent_mismatch');
    const unchanged = { FINAL_SHA: head, CHANGED: 'false' };
    expect(execute({ ...unchanged, EXPECT_BASE_MERGED: 'false' }).status).toBe(
      0,
    );
    reject(unchanged, 'base_not_ancestor');
    reject({ BASE_SHA: '0'.repeat(40) }, 'ancestry_check_failed');
    reject({ FINAL_SHA: '0'.repeat(40) }, 'first_parent_unavailable');

    // Even when neither Git check applies, every input must be well formed.
    for (const [key, value] of Object.entries({
      FINAL_SHA: 'HEAD',
      ORIGINAL_HEAD_SHA: head.slice(0, 12),
      BASE_SHA: `${base}\n`,
      CHANGED: '1',
      EXPECT_BASE_MERGED: '',
    })) {
      reject(
        { ...unchanged, EXPECT_BASE_MERGED: 'false', [key]: value },
        key,
        'E_INVALID_INPUT',
      );
    }
  });

  it('prepares trusted history checks for both models and builds the CLI only for Grok', async () => {
    const selftest = await load('.github/workflows/agent-ci-selftest.yml');
    const job = selftest.jobs['pr-command-assert'] ?? {};
    const helper = step(job, 'Check out the assertion helpers');
    const node = step(job, 'Set up Node for history only');
    const build = step(job, 'Build the assertion helpers');
    const candidate = step(job, 'Check out the published result');
    const history = step(job, 'Assert published history');
    const content = step(job, 'Assert published content');
    expect(job.if).toBe(
      "github.event_name == 'workflow_dispatch' && inputs.comment_id != ''",
    );
    expect(secretRefs(job)).toEqual([]);
    expect(helper.if).toBeUndefined();
    expect(node.if).toBe("inputs.command_model != 'grok-4.7'");
    expect(node.uses).toMatch(/^actions\/setup-node@[0-9a-f]{40}$/u);
    expect(node.with?.['node-version']).toBe(24);
    expect(helper.with).toMatchObject({
      repository: '${{ github.repository }}',
      ref: '${{ github.workflow_sha }}',
      path: '.agent-ci-src',
      'persist-credentials': false,
    });
    expect(build.uses).toBe('./.agent-ci-src/.github/actions/setup-agent-ci');
    expect(build.with?.path).toBe(helper.with?.path);
    const steps = job.steps ?? [];
    for (const setup of [node, build]) {
      expect(steps.indexOf(helper)).toBeLessThan(steps.indexOf(setup));
      expect(steps.indexOf(setup)).toBeLessThan(steps.indexOf(candidate));
    }
    expect(steps.indexOf(candidate)).toBeLessThan(steps.indexOf(history));
    expect(steps.indexOf(history)).toBeLessThan(steps.indexOf(content));
    expect(candidate.if).toBeUndefined();
    expect(candidate.with).toMatchObject({
      ref: '${{ needs.pr-command.outputs.commit || needs.pr-command.outputs.head_sha }}',
      path: 'published-result',
      'fetch-depth': 0,
      'persist-credentials': false,
    });
    for (const entry of [build, content]) {
      expect(entry.if).toBe("inputs.command_model == 'grok-4.7'");
    }
    expect(content['working-directory']).toBe(candidate.with?.path);
    expect(history.if).toBeUndefined();
    expect(history['working-directory']).toBe(candidate.with?.path);
    expect(history.run).toBe(
      'node ../.agent-ci-src/scripts/ci/assert-published-history.ts',
    );
    expect(history.env).toEqual({
      FINAL_SHA: candidate.with?.ref,
      ORIGINAL_HEAD_SHA: '${{ needs.pr-command.outputs.head_sha }}',
      BASE_SHA: '${{ needs.pr-command.outputs.base_sha }}',
      CHANGED: "${{ needs.pr-command.outputs.status == 'changed' }}",
      EXPECT_BASE_MERGED: "${{ inputs.command_model == 'grok-4.7' }}",
    });
    expect(content.run).toBe('agent-ci selftest-content --sha "$FINAL_SHA"');
    expect(content.env?.FINAL_SHA).toBe(candidate.with?.ref);
    expect(job.permissions).toEqual({ contents: 'read' });
  });

  it('passes one route-selected credential to the read-only agent boundary', async () => {
    const { jobs, on } = await load('.github/workflows/pr-agent.yml');
    expect(Object.keys(on)).toEqual(['workflow_call']);
    expect(jobs.gate?.permissions).toEqual({
      contents: 'read',
      'pull-requests': 'write',
    });
    expect(jobs.agent?.uses).toBe('./.github/workflows/agent-job.yml');
    expect(jobs.agent?.permissions).toEqual({ contents: 'read' });
    expect(jobs.agent?.secrets?.AGENT_CI_CREDENTIAL).toBe(
      modelChain('needs.gate.outputs.credential'),
    );
    expect(JSON.stringify(jobs.agent)).not.toContain('AGENT_CI_PUBLISH_TOKEN');
    expect(jobs.agent?.with?.sha).toBe('${{ needs.gate.outputs.head_sha }}');
    const inner = await agentJob();
    for (const entry of inner.steps ?? []) {
      if (entry.uses?.startsWith('actions/checkout'))
        expect(entry.with?.['persist-credentials']).toBe(false);
    }
  });

  it('passes caller profile config to the authorized gate before credential selection', async () => {
    const { jobs, on } = await load('.github/workflows/pr-agent.yml');
    const inputs = (on.workflow_call as { inputs: Record<string, unknown> })
      .inputs;
    // Empty: agent-ci's default model and the configured allowlist.
    expect(inputs.model).toMatchObject({ default: '' });
    expect(inputs.allowed_models).toMatchObject({ default: '' });
    expect(inputs.model_profiles).toMatchObject({
      type: 'string',
      default: '',
    });
    const gate = step(jobs.gate ?? {}, 'Authorize the PR command');
    expect(gate.env?.MODEL_PROFILES).toBe('${{ inputs.model_profiles }}');
    expect(gate.env?.MODEL).toBe('${{ inputs.model }}');
    expect(gate.run).toContain('--model-profiles "$MODEL_PROFILES"');
    expect(jobs.gate?.outputs?.route_id).toBe(
      '${{ steps.gate.outputs.route_id }}',
    );
    expect(jobs.gate?.outputs?.credential).toBe(
      '${{ steps.gate.outputs.credential }}',
    );
  });

  it('moves task context by exact artifact ID and binds every reader to its digest', async () => {
    const { jobs } = await load('.github/workflows/pr-agent.yml');
    expect(JSON.stringify(jobs.gate?.outputs)).not.toMatch(/prompt|context/u);
    expect(jobs.agent?.with?.pr_request_artifact_id).toBe(
      '${{ needs.gate.outputs.request_artifact_id }}',
    );
    expect(jobs.agent?.with?.pr_request_digest).toBe(
      '${{ needs.gate.outputs.request_digest }}',
    );
    for (const name of ['verify', 'publish']) {
      const job = jobs[name] ?? {};
      expect(step(job, 'Download the request').with?.['artifact-ids']).toBe(
        '${{ needs.gate.outputs.request_artifact_id }}',
      );
      expect(step(job, 'Download the result').with?.['artifact-ids']).toBe(
        '${{ needs.agent.outputs.result_artifact_id }}',
      );
      const command = step(
        job,
        name === 'verify'
          ? 'Materialize the resulting tree'
          : 'Publish the PR update',
      );
      expect(command.run).toContain('--request-digest "$REQUEST_DIGEST"');
      expect(command.run).toContain('--result-digest "$RESULT_DIGEST"');
    }
  });

  it('selects the verification runner independently and defaults to hosted without model or write credentials', async () => {
    const { jobs, on } = await load('.github/workflows/pr-agent.yml');
    const inputs = (on.workflow_call as { inputs: Record<string, unknown> })
      .inputs;
    expect(inputs.check_command).toMatchObject({ required: true });
    const verify = jobs.verify ?? {};
    expect(inputs.verify_runs_on).toMatchObject({
      type: 'string',
      default: 'ubuntu-latest',
    });
    expect(verify['runs-on']).toBe(
      "${{ startsWith(inputs.verify_runs_on, '[') && fromJSON(inputs.verify_runs_on) || inputs.verify_runs_on }}",
    );
    expect(verify.permissions).toEqual({ contents: 'read' });
    expect(verify.secrets).toBeUndefined();
    for (const entry of verify.steps ?? [])
      expect(secretRefs(entry)).toEqual([]);
    expect(jobs.publish?.needs).toEqual(['gate', 'agent', 'verify']);
    const publish = step(jobs.publish ?? {}, 'Publish the PR update');
    expect(publish.env?.VERIFICATION).toBe('${{ needs.verify.result }}');
    expect(publish.run).toContain('--verification "$VERIFICATION"');
  });

  it('keeps publishing credentials out of every repository-executing job', async () => {
    const { jobs } = await load('.github/workflows/pr-agent.yml');
    const gateRoute = step(jobs.gate ?? {}, 'Authorize the PR command');
    expect(gateRoute.env?.AGENT_CI_PROXY_BASE_URL).toBe(
      '${{ secrets.AGENT_CI_PROXY_BASE_URL }}',
    );
    for (const name of ['gate', 'setup', 'agent', 'verify']) {
      expect(JSON.stringify(jobs[name]), name).not.toContain(
        'secrets.AGENT_CI_PUBLISH_TOKEN',
      );
      for (const entry of jobs[name]?.steps ?? [])
        expect(secretRefs(entry), entry.name).toEqual(
          entry === gateRoute ? ['AGENT_CI_PROXY_BASE_URL'] : [],
        );
    }
    expect(jobs.publish?.permissions).toEqual({
      contents: 'write',
      'pull-requests': 'write',
    });
  });

  it('provides comment and real-comment replay consumers without authority overrides', async () => {
    const consumer = await load('consumer-workflows/agent-ci-pr-command.yml');
    expect(consumer.on.issue_comment).toEqual({ types: ['created'] });
    const dispatch = consumer.on.workflow_dispatch as {
      inputs: Record<string, unknown>;
    };
    expect(Object.keys(dispatch.inputs)).toEqual(['comment_id']);
    const selftest = await load('.github/workflows/agent-ci-selftest.yml');
    expect(selftest.jobs['pr-command']?.uses).toBe(
      './.github/workflows/pr-agent.yml',
    );
    expect(selftest.jobs['pr-command']?.if).toBe(
      "github.event_name == 'workflow_dispatch' && inputs.comment_id != ''",
    );
    expect(selftest.jobs['pr-command']?.with?.comment_id).toBe(
      '${{ inputs.comment_id }}',
    );
  });
});
