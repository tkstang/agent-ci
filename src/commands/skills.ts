import path from 'node:path';

import { optional, parseFlags, required } from '@agent-ci/commands/flags.js';
import type { CommandSpec } from '@agent-ci/commands/types.js';
import { CliError } from '@agent-ci/errors.js';
import type { ProcessRunner } from '@agent-ci/harness/install.js';
import {
  installSkills,
  OAT_CLI,
  writeOatLauncher,
} from '@agent-ci/skills/install.js';

const USAGE = `agent-ci skills install — install skills into a home root before a run.

  agent-ci skills install --home-root <dir> --workspace <dir>
                          [--oat-pack <name[,name]>]... [--source <dir>]
                          [--oat-command <path>] [--oat-bin <dir>]
                          [--allow-workspace-source]

Creates (or reuses) the home root, which must not overlap the workspace, then
installs OAT packs at user scope with HOME inside the root (pinned OAT CLI via
npx; --oat-command uses a local oat binary instead) and/or copies the skills
under --source. A --source inside the workspace is repository content and
is refused unless --allow-workspace-source (edit runs only). Pass the same
--home-root to agent-ci run. Reports the skill
names found in each provider view (.agents/skills, .claude/skills,
.codex/skills, .cursor/skills, .config/opencode/skills).

--oat-bin writes an \`oat\` launcher for the same OAT command into <dir>
(outside the workspace) so the agent can run the installed skills' oat
commands; put <dir> on PATH before the run.`;

export function createSkillsCommand(
  deps: { readonly run?: ProcessRunner; readonly git?: string } = {},
): CommandSpec {
  return {
    name: 'skills',
    summary: 'Install skills into a per-job home root',
    usage: USAGE,
    async run(argv, context) {
      const [action, ...rest] = argv;
      if (action !== 'install') {
        throw new CliError('E_INVALID_INPUT', 'use: skills install', {
          hint: USAGE,
        });
      }
      const flags = parseFlags(
        rest,
        {
          'home-root': { type: 'string' },
          workspace: { type: 'string' },
          'oat-pack': { type: 'string', multiple: true },
          source: { type: 'string' },
          'oat-command': { type: 'string' },
          'oat-bin': { type: 'string' },
          'allow-workspace-source': { type: 'boolean' },
        },
        USAGE,
      );
      const resolve = (value: string) => path.resolve(context.cwd, value);
      const workspace = resolve(required(flags.workspace, '--workspace'));
      const oatCommand =
        optional(flags['oat-command']) === undefined
          ? undefined
          : [flags['oat-command'] ?? ''];
      const installed = await installSkills({
        homeRoot: resolve(required(flags['home-root'], '--home-root')),
        workspace,
        // Comma-separated values; empty values are unset workflow inputs.
        oatPacks: (flags['oat-pack'] ?? [])
          .flatMap((value) => value.split(','))
          .map((pack) => pack.trim())
          .filter(Boolean),
        ...(optional(flags.source) === undefined
          ? {}
          : { sourceDir: resolve(flags.source ?? '') }),
        ...(oatCommand === undefined ? {} : { oatCommand }),
        allowWorkspaceSource: flags['allow-workspace-source'] === true,
        env: context.env,
        ...(deps.run === undefined ? {} : { run: deps.run }),
        ...(deps.git === undefined ? {} : { git: deps.git }),
      });
      if (!installed.ok) throw CliError.fromFailure(installed);
      for (const [view, names] of Object.entries(installed.value.views)) {
        context.log(
          `agent-ci skills: ~/${view}: ${names.join(', ') || '(empty)'}`,
        );
      }
      const binDir = optional(flags['oat-bin']);
      if (binDir === undefined || installed.value.oatPacks.length === 0) {
        return installed.value;
      }
      const launcher = await writeOatLauncher(
        resolve(binDir),
        workspace,
        oatCommand ?? OAT_CLI,
      );
      if (!launcher.ok) throw CliError.fromFailure(launcher);
      context.log(`agent-ci skills: oat launcher at ${launcher.value}`);
      return { ...installed.value, oatLauncher: launcher.value };
    },
  };
}

export const skillsCommand = createSkillsCommand();
