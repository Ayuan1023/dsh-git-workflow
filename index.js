import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { defineTool } from '@deepseek-ai/dsh-tools';
import Schema from '@deepseek-ai/schemastery';

const execFileAsync = promisify(execFile);

export const name = 'dsh-git-workflow';

export const Config = Schema.object({
  cwd: Schema.string().default('.'),
  maxDiffChars: Schema.number().default(16000),
  timeoutMs: Schema.number().default(15000),
}).description('Git helper defaults.');

export async function apply(ctx, config = {}) {
  const cfg = {
    cwd: '.',
    maxDiffChars: 16000,
    timeoutMs: 15000,
    ...config,
  };

  ctx.tools.register(defineTool({
    name: 'git_worktree_summary',
    description: 'Summarize the current Git worktree status, branch, recent commits, and a bounded diff.',
    parameters: Schema.object({
      cwd: Schema.string().default(cfg.cwd),
      maxDiffChars: Schema.number().default(cfg.maxDiffChars),
    }),
    execute: async ({ cwd, maxDiffChars }) => {
      const repo = await resolveRepo(cwd, cfg.timeoutMs);
      const [branch, status, recent, stat, diff] = await Promise.all([
        git(repo, ['branch', '--show-current'], cfg.timeoutMs),
        git(repo, ['status', '--short'], cfg.timeoutMs),
        git(repo, ['log', '--oneline', '-5'], cfg.timeoutMs).catch(() => ''),
        git(repo, ['diff', '--stat'], cfg.timeoutMs).catch(() => ''),
        git(repo, ['diff', '--no-ext-diff', '--unified=3'], cfg.timeoutMs).catch(() => ''),
      ]);

      return {
        repo,
        branch: branch.trim() || '(detached)',
        status: lines(status),
        recentCommits: lines(recent),
        diffStat: stat.trim(),
        diff: truncate(diff, maxDiffChars),
      };
    },
  }));

  ctx.tools.register(defineTool({
    name: 'git_commit_message_draft',
    description: 'Draft a conventional commit message from staged changes, falling back to unstaged changes.',
    parameters: Schema.object({
      cwd: Schema.string().default(cfg.cwd),
      type: Schema.union(['feat', 'fix', 'docs', 'style', 'refactor', 'test', 'chore', 'perf', 'build', 'ci']).default('chore'),
      scope: Schema.string().default(''),
      maxDiffChars: Schema.number().default(cfg.maxDiffChars),
    }),
    execute: async ({ cwd, type, scope, maxDiffChars }) => {
      const repo = await resolveRepo(cwd, cfg.timeoutMs);
      const staged = await git(repo, ['diff', '--cached', '--no-ext-diff', '--unified=2'], cfg.timeoutMs).catch(() => '');
      const unstaged = staged.trim() ? '' : await git(repo, ['diff', '--no-ext-diff', '--unified=2'], cfg.timeoutMs).catch(() => '');
      const status = await git(repo, ['status', '--short'], cfg.timeoutMs);
      const diff = staged.trim() ? staged : unstaged;
      const summary = summarizeDiff(diff, maxDiffChars);
      const subject = `${type}${scope ? `(${scope})` : ''}: ${inferSubject(status, diff)}`;

      return {
        repo,
        source: staged.trim() ? 'staged' : 'unstaged',
        message: `${subject}\n\n${summary}`,
        status: lines(status),
      };
    },
  }));

  ctx.tools.register(defineTool({
    name: 'git_pr_description_draft',
    description: 'Draft a pull request description from the merge-base diff against a target branch.',
    parameters: Schema.object({
      cwd: Schema.string().default(cfg.cwd),
      base: Schema.string().default('main'),
      maxDiffChars: Schema.number().default(cfg.maxDiffChars),
    }),
    execute: async ({ cwd, base, maxDiffChars }) => {
      const repo = await resolveRepo(cwd, cfg.timeoutMs);
      const head = (await git(repo, ['branch', '--show-current'], cfg.timeoutMs)).trim() || 'HEAD';
      const mergeBase = (await git(repo, ['merge-base', base, 'HEAD'], cfg.timeoutMs).catch(() => '')).trim();
      const range = mergeBase ? `${mergeBase}..HEAD` : `${base}..HEAD`;
      const [commits, stat, diff] = await Promise.all([
        git(repo, ['log', '--oneline', range], cfg.timeoutMs).catch(() => ''),
        git(repo, ['diff', '--stat', range], cfg.timeoutMs).catch(() => ''),
        git(repo, ['diff', '--no-ext-diff', '--unified=2', range], cfg.timeoutMs).catch(() => ''),
      ]);

      return {
        repo,
        base,
        head,
        markdown: [
          '## Summary',
          '',
          draftBullets(diff, maxDiffChars),
          '',
          '## Changes',
          '',
          stat.trim() || '- No file changes detected.',
          '',
          '## Commits',
          '',
          lines(commits).map((line) => `- ${line}`).join('\n') || '- No commits detected.',
          '',
          '## Test Plan',
          '',
          '- [ ] Add the commands or manual checks run for this change.',
        ].join('\n'),
      };
    },
  }));
}

async function resolveRepo(cwd, timeoutMs) {
  const root = path.resolve(cwd || '.');
  const out = await git(root, ['rev-parse', '--show-toplevel'], timeoutMs);
  return out.trim();
}

async function git(cwd, args, timeoutMs) {
  const { stdout, stderr } = await execFileAsync('git', args, {
    cwd,
    timeout: timeoutMs,
    windowsHide: true,
    maxBuffer: 1024 * 1024 * 8,
  });
  if (stderr?.trim()) {
    return stdout || stderr;
  }
  return stdout;
}

function lines(value) {
  return String(value || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

function truncate(value, maxChars) {
  const text = String(value || '');
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars)}\n\n[truncated ${text.length - maxChars} characters]`;
}

function inferSubject(status, diff) {
  const files = lines(status).map((line) => line.slice(3).trim()).filter(Boolean);
  if (!files.length) return 'update repository files';
  const roots = new Set(files.map((file) => file.split(/[\\/]/)[0]));
  const verb = /^(A|\?\?)/m.test(status) ? 'add' : /^(D)/m.test(status) ? 'remove' : 'update';
  if (roots.size === 1) return `${verb} ${[...roots][0]}`;
  if (/test|spec/i.test(diff)) return `${verb} tests and related code`;
  return `${verb} ${files.length} files`;
}

function summarizeDiff(diff, maxChars) {
  const files = [...String(diff || '').matchAll(/^diff --git a\/(.+?) b\/(.+)$/gm)]
    .map((match) => match[2])
    .slice(0, 12);

  if (!files.length) return '- No diff detected.';
  const extra = files.length === 12 ? '\n- Additional files may be omitted from this summary.' : '';
  return `${files.map((file) => `- Updates ${file}`).join('\n')}${extra}\n\nDiff excerpt:\n${truncate(diff, Math.min(maxChars, 6000))}`;
}

function draftBullets(diff, maxChars) {
  const files = [...String(diff || '').matchAll(/^diff --git a\/(.+?) b\/(.+)$/gm)].map((match) => match[2]);
  if (!files.length) return '- No code changes detected in the selected range.';
  const groups = new Map();
  for (const file of files) {
    const group = file.includes('/') ? file.split('/')[0] : 'root';
    groups.set(group, (groups.get(group) || 0) + 1);
  }
  const bullets = [...groups.entries()]
    .slice(0, 8)
    .map(([group, count]) => `- Updates ${count} file${count === 1 ? '' : 's'} under ${group}.`);
  return `${bullets.join('\n')}\n\n<!-- Diff excerpt for the agent: ${truncate(diff, Math.min(maxChars, 3000)).replaceAll('--', '- -')} -->`;
}
