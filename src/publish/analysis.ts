import type { ChangeEntry, ChangeSet } from '@agent-ci/publish/changes.js';

/**
 * OAT analysis artifacts (`.oat/repo/analysis/`) are machine-local
 * provenance: the agent presets write them so the apply step can read them,
 * but they are never committed. The publisher drops them from the change set
 * and attaches them to the pull request as one pull request artifact (a
 * Markdown document GitHub renders), which the pull request body links to.
 */

export const ANALYSIS_DIR = '.oat/repo/analysis/';

/** The pull request artifact name; republishing adds a version. */
export const ANALYSIS_ARTIFACT = 'oat-analysis';

/** True for a repository-relative path inside the OAT analysis directory. */
export function isAnalysisPath(file: string): boolean {
  return file.toLowerCase().startsWith(ANALYSIS_DIR);
}

/** The change set without analysis entries, and the analysis entries. */
export function splitAnalysis(changeSet: ChangeSet): {
  readonly published: ChangeSet;
  readonly analysis: readonly ChangeEntry[];
} {
  return {
    published: {
      ...changeSet,
      files: changeSet.files.filter((entry) => !isAnalysisPath(entry.path)),
    },
    analysis: changeSet.files.filter((entry) => isAnalysisPath(entry.path)),
  };
}

const FENCE = '````';

const depth = (file: string) => file.split('/').length;

const text = (entry: Extract<ChangeEntry, { action: 'write' }>) =>
  Buffer.from(entry.contentBase64, 'base64').toString('utf8');

/**
 * One Markdown document for the analysis files the run wrote: a single
 * Markdown file as it is; otherwise a section per file (top-level documents
 * before companion bundles), non-Markdown files fenced. Null when the run
 * wrote none (deletions are not attached).
 */
export function renderAnalysis(entries: readonly ChangeEntry[]): string | null {
  const written = entries
    .filter(
      (entry): entry is Extract<ChangeEntry, { action: 'write' }> =>
        entry.action === 'write',
    )
    // The reviewer-facing documents (directly in the directory) first, then
    // companion bundles.
    .toSorted(
      (a, b) => depth(a.path) - depth(b.path) || a.path.localeCompare(b.path),
    );
  const [only] = written;
  if (only === undefined) return null;
  if (written.length === 1 && /\.md$/iu.test(only.path)) return text(only);
  return written
    .map((entry) => {
      const body = /\.md$/iu.test(entry.path)
        ? text(entry)
        : `${FENCE}${entry.path.split('.').at(-1) ?? ''}\n${text(entry)}\n${FENCE}`;
      return `# ${entry.path}\n\n${body}`;
    })
    .join('\n\n---\n\n');
}
