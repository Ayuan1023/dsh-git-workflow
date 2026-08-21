# DSH Git 工作流

面向 DeepSeek Harness Agent 的 Git 工作流工具。

## 安装

```bash
dsh plugin add github:Ayuan1023/dsh-git-workflow
```

## 工具

- `git_worktree_summary`：返回分支、状态、最近提交、diff 统计和受限长度的 diff。
- `git_commit_message_draft`：根据已暂存变更生成 conventional commit 草稿，若没有暂存内容则回退到未暂存变更。
- `git_pr_description_draft`：根据当前分支 diff 生成 Pull Request 描述草稿。

## 配置

```yaml
+plugins:
  dsh-git-workflow:
    package: dsh-git-workflow
    config:
      cwd: .
      maxDiffChars: 16000
      timeoutMs: 15000
```

## 说明

这个插件只读取 Git 元数据和 diff，不会执行 commit、push、reset 或修改仓库内容。

## 本地检查

```bash
npm install
node --check index.js
```
