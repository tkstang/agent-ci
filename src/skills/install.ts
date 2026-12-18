import { lstat, mkdir, readdir } from 'node:fs/promises';
import path from 'node:path';

import { writeOwnedFile } from '@agent-ci/files.js';
import { BASE_ENV_ALLOWLIST } from '@agent-ci/harness/env.js';
import {
  createHomeRoot,
  seedSkills,
  validateHomeTree,
} from '@agent-ci/harness/home.js';
import {
  defaultProcessRunner,
  type ProcessRunner,
} from '@agent-ci/harness/install.js';
import { failure, success, type Result } from '@agent-ci/result.js';
import {
  findWorkspaceRoot,
  isWithin,
  resolveRealPath,
} from '@agent-ci/run/workspace.js';

/**
 * Install skills into a per-job (or per-run) home root before the agent
 * runs, so isolation and skill discovery share one mechanism: the harness
 * later runs with HOME and its config homes inside the same root.
 *
 * OAT packs are installed at user scope by the OAT CLI with HOME pointed at
 * the root (canonical `~/.agents/skills` plus provider views such as
 * `~/.claude/skills`); a plain skills directory can be copied as well.
 */

/** The OAT CLI package, pinned (the version qualified locally on 2026-10-25). */
export const OAT_CLI_SPEC = '@open-agent-toolkit/cli@0.3.33';

/** The OAT CLI command used to install packs. */
export const OAT_CLI = ['npx', '--yes', OAT_CLI_SPEC];

/** OAT providers enabled for user-scope sync (OAT has no OpenCode provider). */
export const OAT_PROVIDERS = 'claude,codex,cursor';

/** Provider views listed after install, relative to HOME. */
export const SKILL_VIEWS = [
  '.agents/skills',
  '.claude/skills',
  '.codex/skills',
  '.cursor/skills',
  '.config/opencode/skills',
] as const;

const PACK = /^[a-z][a-z-]*$/u;
const OAT_TIMEOUT_MS = 5 * 60_000;

export interface InstallSkillsOptions {
  readonly homeRoot: string;
  /** The workspace the agent will run in; the root must be disjoint from it. */
  readonly workspace: string;
  readonly oatPacks: readonly string[];
  readonly sourceDir?: string;
  /**
   * Allow `sourceDir` inside the workspace. Skills from the checkout are
   * repository content: installing them at user scope makes them trusted
   * instructions, so this is for edit runs only (an edit agent can already
   * act on repository content); read-only runs never get them.
   */
  readonly allowWorkspaceSource?: boolean;
  /** OAT CLI command and leading args (default: pinned `npx`). */
  readonly oatCommand?: readonly string[];
  /**
   * Also provide `oat` for the agent: `<oatBinDir>/bin/oat`, outside the
   * workspace. By default the pinned CLI is installed there (see
   * installOatLauncher); with `oatCommand` it is a launcher for that command.
   */
  readonly oatBinDir?: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly run?: ProcessRunner;
  readonly git?: string;
}

export interface InstalledSkills {
  readonly homeRoot: string;
  readonly home: string;
  readonly oatPacks: readonly string[];
  /** Skill names per view (relative to HOME); absent views are omitted. */
  readonly views: Readonly<Record<string, readonly string[]>>;
  /** The agent's `oat`, when `oatBinDir` was given. */
  readonly oatLauncher?: string;
}

async function listView(dir: string): Promise<string[] | undefined> {
  try {
    return (await readdir(dir)).toSorted();
  } catch {
    return undefined;
  }
}

export async function installSkills(
  options: InstallSkillsOptions,
): Promise<Result<InstalledSkills>> {
  const badPack = options.oatPacks.find((pack) => !PACK.test(pack));
  if (badPack !== undefined) {
    return failure('E_INVALID_INPUT', `invalid OAT pack name ${badPack}`);
  }
  if (options.oatPacks.length === 0 && options.sourceDir === undefined) {
    return failure(
      'E_INVALID_INPUT',
      'nothing to install: pass --oat-pack and/or --source',
    );
  }
  const boundary = await findWorkspaceRoot(options.workspace, options.git);
  if (!boundary.ok) return boundary;
  const home = await createHomeRoot(options.homeRoot, {
    workspaceRoot: boundary.value.root,
  });
  if (!home.ok) return home;
  const layout = home.value;

  if (options.sourceDir !== undefined) {
    let realSource: string;
    try {
      realSource = await resolveRealPath(options.sourceDir);
    } catch {
      return failure(
        'E_HOME_ROOT',
        `skills source not found: ${options.sourceDir}`,
      );
    }
    if (
      isWithin(boundary.value.root, realSource) &&
      options.allowWorkspaceSource !== true
    ) {
      return failure(
        'E_INVALID_INPUT',
        `skills source ${options.sourceDir} is inside the workspace (repository content)`,
        'Repository skills are installed only for edit runs: pass --allow-workspace-source.',
      );
    }
    const seeded = await seedSkills(layout, options.sourceDir);
    if (!seeded.ok) return seeded;
  }

  // No credential or config home from the parent: allowlisted base
  // variables plus the root's own HOME and XDG directories.
  const env: Record<string, string> = {};
  for (const name of BASE_ENV_ALLOWLIST) {
    const value = options.env[name];
    if (value !== undefined) env[name] = value;
  }
  Object.assign(env, layout.env, {
    NO_COLOR: '1',
    npm_config_update_notifier: 'false',
  });
  const run = options.run ?? defaultProcessRunner;

  if (options.oatPacks.length > 0) {
    const [command, ...prefix] = options.oatCommand ?? OAT_CLI;
    if (command === undefined) {
      return failure('E_INVALID_INPUT', 'empty OAT command');
    }
    const steps: string[][] = [
      ['init', '--scope', 'user', '--no-project-guidance', '--no-hook'],
      ...options.oatPacks.map((pack) => [
        'tools',
        'install',
        pack,
        '--scope',
        'user',
        '--no-sync',
        '--no-project-guidance',
      ]),
      ['providers', 'set', '--scope', 'user', '--enabled', OAT_PROVIDERS],
      ['sync', '--scope', 'user'],
    ];
    for (const step of steps) {
      const result = await run(command, [...prefix, ...step, '--json'], {
        cwd: layout.home,
        env,
        timeoutMs: OAT_TIMEOUT_MS,
      });
      if (result.exitCode !== 0) {
        return failure(
          'E_HOME_ROOT',
          `oat ${step.slice(0, 3).join(' ')} failed (exit ${result.exitCode ?? 'none'}): ${result.stderr.trim().split('\n').slice(-2).join(' | ').slice(0, 300)}`,
        );
      }
    }
  }

  // The installer wrote into the root: links must stay inside it and out of
  // the workspace before a harness trusts this home.
  const valid = await validateHomeTree(layout.root, boundary.value.root);
  if (!valid.ok) return valid;

  const views: Record<string, readonly string[]> = {};
  for (const view of SKILL_VIEWS) {
    const names = await listView(path.join(layout.home, view));
    if (names !== undefined) views[view] = names;
  }
  let oatLauncher: string | undefined;
  if (options.oatBinDir !== undefined && options.oatPacks.length > 0) {
    const launcher = await installOatLauncher({
      dir: options.oatBinDir,
      workspaceRoot: boundary.value.root,
      command: options.oatCommand,
      run,
      env,
    });
    if (!launcher.ok) return launcher;
    oatLauncher = launcher.value;
  }
  return success({
    homeRoot: layout.root,
    home: layout.home,
    oatPacks: options.oatPacks,
    views,
    ...(oatLauncher === undefined ? {} : { oatLauncher }),
  });
}

const SHELL_SAFE = /^[\w@%+=:,./-]+$/u;

/**
 * Provide `oat` for the agent at `<dir>/bin/oat`, before the step that holds
 * the model credential. The pinned CLI is installed into `dir` with `npm
 * install --global --prefix`, run from `dir`: calling it by path from the
 * target checkout runs exactly this package, where `npx` there would honor
 * the checkout's `.npmrc` and could resolve a package the checkout supplies.
 * `dir` must be outside the workspace, physically (symlinks resolved).
 */
async function installOatLauncher(input: {
  readonly dir: string;
  readonly workspaceRoot: string;
  readonly command: readonly string[] | undefined;
  readonly run: ProcessRunner;
  readonly env: Readonly<Record<string, string>>;
}): Promise<Result<string>> {
  const inside = failure(
    'E_INVALID_INPUT',
    'the oat launcher directory must be outside the workspace',
  );
  if (isWithin(input.workspaceRoot, path.resolve(input.dir))) return inside;
  await mkdir(input.dir, { recursive: true });
  const dir = await resolveRealPath(input.dir);
  if (isWithin(input.workspaceRoot, dir)) return inside;
  const launcher = path.join(dir, 'bin', 'oat');

  if (input.command === undefined) {
    const installed = await input.run(
      'npm',
      [
        'install',
        '--global',
        '--prefix',
        dir,
        '--no-audit',
        '--no-fund',
        '--loglevel=error',
        OAT_CLI_SPEC,
      ],
      { cwd: dir, env: input.env, timeoutMs: OAT_TIMEOUT_MS },
    );
    if (installed.exitCode !== 0) {
      return failure(
        'E_HOME_ROOT',
        `npm install ${OAT_CLI_SPEC} failed (exit ${installed.exitCode ?? 'none'}): ${installed.stderr.trim().split('\n').at(-1) ?? ''}`.slice(
          0,
          400,
        ),
      );
    }
    try {
      await lstat(launcher);
    } catch {
      return failure(
        'E_HOME_ROOT',
        `npm install ${OAT_CLI_SPEC} did not provide bin/oat`,
      );
    }
    return success(launcher);
  }

  const unsafe = input.command.find((part) => !SHELL_SAFE.test(part));
  if (unsafe !== undefined) {
    return failure(
      'E_INVALID_INPUT',
      `cannot write an oat launcher for the command part ${JSON.stringify(unsafe)}`,
    );
  }
  await mkdir(path.dirname(launcher), { recursive: true });
  await writeOwnedFile(
    launcher,
    `#!/bin/sh\nexec ${input.command.join(' ')} "$@"\n`,
    0o755,
  );
  return success(launcher);
}
