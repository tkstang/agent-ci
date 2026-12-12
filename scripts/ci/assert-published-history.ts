import { spawnSync } from 'node:child_process';

function fail(
  code: 'E_INVALID_INPUT' | 'E_PR_RUN_FAILED',
  reason: string,
): never {
  process.stderr.write(`${JSON.stringify({ code, reason })}\n`);
  process.exit(1);
}

function input(name: string, pattern: RegExp): string {
  const value = process.env[name];
  if (value === undefined || !pattern.test(value)) {
    fail('E_INVALID_INPUT', name);
  }
  return value;
}

const sha = /^[0-9a-f]{40}$/u;
const flag = /^(true|false)$/u;
const final = input('FINAL_SHA', sha);
const head = input('ORIGINAL_HEAD_SHA', sha);
const base = input('BASE_SHA', sha);
const changed = input('CHANGED', flag) === 'true';
const expectBase = input('EXPECT_BASE_MERGED', flag) === 'true';

if (changed) {
  const parent = spawnSync('git', ['rev-parse', '--verify', `${final}^1`], {
    encoding: 'utf8',
  });
  if (parent.error || parent.status !== 0) {
    fail('E_PR_RUN_FAILED', 'first_parent_unavailable');
  }
  if (parent.stdout.trim() !== head) {
    fail('E_PR_RUN_FAILED', 'first_parent_mismatch');
  }
}

if (expectBase) {
  const ancestor = spawnSync('git', [
    'merge-base',
    '--is-ancestor',
    base,
    final,
  ]);
  if (ancestor.status === 1) {
    fail('E_PR_RUN_FAILED', 'base_not_ancestor');
  }
  if (ancestor.error || ancestor.status !== 0) {
    fail('E_PR_RUN_FAILED', 'ancestry_check_failed');
  }
}

process.stdout.write('Published history verified\n');
