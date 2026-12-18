import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { optional, parseFlags, required } from '@agent-ci/commands/flags.js';
import { appendGithubOutput } from '@agent-ci/commands/github.js';
import type { CommandSpec } from '@agent-ci/commands/types.js';
import { CliError } from '@agent-ci/errors.js';
import { renderAnalysis, splitAnalysis } from '@agent-ci/publish/analysis.js';
import { readRunOutputs } from '@agent-ci/publish/publish.js';

const USAGE = `agent-ci analysis — extract a run's OAT analysis artifact for upload.

  agent-ci analysis --result-dir <dir> --out <file> [--result-digest <hex>] [--github-output]

Reads changes.json ONLY from --result-dir (the downloaded run artifact) and
writes the files the run wrote under .oat/repo/analysis/ to --out as one
Markdown document. agent-ci publish never commits those files; the workflow
uploads --out as a single-file artifact and passes its URL to
agent-ci publish --analysis-url. Writes nothing when the run wrote none.

Flags:
  --result-dir <dir>         Canonical result directory (required).
  --out <file>               Markdown file to write (required).
  --result-digest <hex>      Refuse the result directory unless its content
                             digest (agent-ci digest) matches.
  --github-output            Write present=true|false to $GITHUB_OUTPUT.`;

export const analysisCommand: CommandSpec = {
  name: 'analysis',
  summary: "Extract a run's OAT analysis artifact for upload",
  usage: USAGE,
  async run(argv, context) {
    const flags = parseFlags(
      argv,
      {
        'result-dir': { type: 'string' },
        out: { type: 'string' },
        'result-digest': { type: 'string' },
        'github-output': { type: 'boolean' },
      },
      USAGE,
    );
    const out = path.resolve(context.cwd, required(flags.out, '--out'));
    const digest = optional(flags['result-digest']);
    const outputs = await readRunOutputs(
      path.resolve(context.cwd, required(flags['result-dir'], '--result-dir')),
      digest === undefined ? {} : { digest },
    );
    if (!outputs.ok) throw CliError.fromFailure(outputs);
    const { changeSet } = outputs.value;
    const markdown =
      changeSet === null
        ? null
        : renderAnalysis(splitAnalysis(changeSet).analysis);
    if (markdown !== null) {
      await mkdir(path.dirname(out), { recursive: true });
      await writeFile(out, markdown);
    }
    context.log(
      markdown === null
        ? 'agent-ci analysis: the run wrote no analysis artifact'
        : `agent-ci analysis: wrote ${out}`,
    );
    if (flags['github-output'] === true) {
      await appendGithubOutput(context.env, {
        present: String(markdown !== null),
      });
    }
    return {
      present: markdown !== null,
      ...(markdown === null ? {} : { out }),
    };
  },
};
