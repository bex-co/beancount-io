import type { TranslationEntry } from "@/i18n";

const zhCommits: Record<string, TranslationEntry> = {
  "commits.versionHistory": {
    message: "版本历史",
    description: "Navigation menu item for version history/commits",
  },
  "commits.listTitle": {
    message: "提交记录",
    description: "Title for commits list page",
  },
  "commits.detailTitle": {
    message: "提交详情",
    description: "Title for commit detail page",
  },
  "commits.filesChanged": {
    message: "更改的文件",
    description: "Label for number of files changed in commit",
  },
  "commits.changes": {
    message: "变更",
    description: "Heading for commit changes/diff section",
  },
  "commits.hunkStartsAt": {
    message: "此差异块从旧版本的第 {oldLine} 行和新版本的第 {newLine} 行开始。",
    description:
      "Accessible description of a source diff hunk's old and new starting lines",
  },
  "commits.addedLine": {
    message: "新增行",
    description: "Accessible label for an added line in a source diff",
  },
  "commits.removedLine": {
    message: "删除行",
    description: "Accessible label for a removed line in a source diff",
  },
  "commits.noChanges": {
    message: "没有可显示的变更",
    description: "Empty state when a commit has no diff content",
  },
  "commits.renamedWithoutChanges": {
    message: "文件已重命名，内容未更改",
    description:
      "Body of a diff file section for a file that was renamed with no content changes",
  },
  "commits.noLineChanges": {
    message: "没有可显示的行更改",
    description:
      "Body of a diff file section with no text changes, such as a file-mode or binary change",
  },
  "commits.noNewlineAtEnd": {
    message: "文件末尾没有换行符",
    description:
      "Diff note after a file's last line when that version lacks a final line break",
  },
  "commits.diffParseError": {
    message: "无法读取差异内容，其格式可能有误。",
    description: "Error shown when commit diff content cannot be parsed",
  },
  "commits.loadLargeDiff": {
    message: "加载大型差异",
    description: "Button to load and display large commit diff (1000+ lines)",
  },
  "commits.loadOlder": {
    message: "加载更早的提交",
    description: "Button to load the next page of older commits",
  },
  "commits.selectedOutsideHistory": {
    message: "所选提交不在已加载的历史记录中。",
    description:
      "Notice when the selected commit is absent from loaded history",
  },
  "commits.loadedOlder_other": {
    message: "已加载 {count} 条更早的提交",
    description:
      "Polite announcement after older commits are appended (other form)",
  },
  "commits.noCommits": {
    message: "未找到提交记录",
    description: "Empty state for commits list",
  },
  "commits.notFound": {
    message: "未找到提交",
    description: "Error message when commit doesn't exist",
  },
  "commits.selectCommitToView": {
    message: "选择一个提交以查看详情",
    description: "Placeholder text shown when no commit is selected",
  },
  "commits.loadingDiff": {
    message: "正在加载差异...",
    description: "Loading state text when loading large diff",
  },
  "commits.largeDiffWarning": {
    message:
      "警告：此差异非常大（{totalLines} 行）。为了性能，将禁用语法高亮。",
    description: "Warning message for very large diffs (10000+ lines)",
  },
  "commits.fileCount_other": {
    message: "{count} 个文件",
    description:
      "Number of files a commit changed, in its metadata line (other form)",
  },
  "commits.additions": {
    message: "+{count}",
    description: "Label showing number of lines added",
  },
  "commits.deletions": {
    message: "-{count}",
    description: "Label showing number of lines deleted",
  },
};

export default zhCommits;
