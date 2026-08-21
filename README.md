# DSH Git Workflow

中文版本见 [README.zh-CN.md](./README.zh-CN.md).

Git workflow tools for DeepSeek Harness agents.

## Install

```bash
dsh plugin add github:Ayuan1023/dsh-git-workflow
```

## Tools

- `git_worktree_summary`: returns branch, status, recent commits, diff stat, and a bounded diff.
- `git_commit_message_draft`: drafts a conventional commit message from staged changes, falling back to unstaged changes.
- `git_pr_description_draft`: drafts a pull request description from the current branch diff.

## Configure

```yaml
+plugins:
  dsh-git-workflow:
    package: dsh-git-workflow
    config:
      cwd: .
      maxDiffChars: 16000
      timeoutMs: 15000
```

## Notes

This plugin reads Git metadata and diffs. It does not commit, push, reset, or mutate the repository.

## Local Check

```bash
npm install
node --check index.js
```
