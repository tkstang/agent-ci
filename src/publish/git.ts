import { spawn } from 'node:child_process';

import { SAFE_GIT_ENV, safeGitArgs } from '@agent-ci/git/safe-git.js';

export interface GitResult {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/** Runs git in one repository; `input` is written to stdin, else stdin is closed. */
export type GitRunner = (
  args: readonly string[],
  options?: {
    readonly input?: string | Buffer;
    readonly env?: Readonly<Record<string, string>>;
  },
) => Promise<GitResult>;

const MAX_OUTPUT = 16 * 1024 * 1024;

export function createGit(
  cwd: string,
  baseEnv: Readonly<Record<string, string | undefined>>,
  command = 'git',
): GitRunner {
  return (args, options = {}) =>
    new Promise((resolve) => {
      const env: Record<string, string> = {};
      for (const [key, value] of Object.entries(baseEnv)) {
        if (value !== undefined) env[key] = value;
      }
      Object.assign(env, options.env ?? {}, SAFE_GIT_ENV, { LC_ALL: 'C' });
      // The publisher talks to the remote (fetch, ls-remote, push); every
      // other neutralizing setting applies.
      const child = spawn(command, safeGitArgs(args, { network: true }), {
        cwd,
        env,
        stdio: [
          options.input === undefined ? 'ignore' : 'pipe',
          'pipe',
          'pipe',
        ],
      });
      const out: Buffer[] = [];
      const err: Buffer[] = [];
      let size = 0;
      const collect = (into: Buffer[]) => (chunk: Buffer) => {
        size += chunk.length;
        if (size <= MAX_OUTPUT) into.push(chunk);
      };
      child.stdout?.on('data', collect(out));
      child.stderr?.on('data', collect(err));
      child.on('error', (error) =>
        resolve({ code: null, stdout: '', stderr: error.message }),
      );
      child.on('close', (code) =>
        resolve({
          code,
          stdout: Buffer.concat(out).toString('utf8'),
          stderr: Buffer.concat(err).toString('utf8'),
        }),
      );
      if (options.input !== undefined) child.stdin?.end(options.input);
    });
}

/** URL credentials and GitHub token shapes, masked before a message is shown. */
function redactGit(line: string): string {
  return line
    .replaceAll(/(\b[a-z][\d+.a-z-]*:\/\/)[^\s/@]+@/giu, '$1***@')
    .replaceAll(/\b(gh[opsur]_|github_pat_)\w+/gu, '$1***');
}

/**
 * A git failure for error messages: the last line, preceded by the lines that
 * carry the reason. A rejected push ends with only "failed to push some
 * refs"; the cause is on its ref-status line (` ! [remote rejected] ...
 * (reason)`) and on `remote: error:` lines.
 */
export function gitError(result: GitResult): string {
  const lines = result.stderr
    .split('\n')
    .map((line) => redactGit(line.trim()))
    .filter((line) => line !== '');
  const last = lines.at(-1);
  if (last === undefined) return `git exited with ${result.code ?? 'no code'}`;
  const reasons = lines
    .slice(0, -1)
    .filter(
      (line) =>
        line.startsWith('! ') || /^remote: (error|fatal)\b/iu.test(line),
    )
    .slice(0, 3);
  return [...reasons, last].join(' | ').slice(0, 600);
}
