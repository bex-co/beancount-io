import type { TranslationEntry } from "@/i18n";

const faCommits: Record<string, TranslationEntry> = {
  "commits.versionHistory": {
    message: "تاریخچه نسخه‌ها",
    description: "Navigation menu item for version history/commits",
  },
  "commits.listTitle": {
    message: "کامیت‌ها",
    description: "Title for commits list page",
  },
  "commits.detailTitle": {
    message: "جزئیات کامیت",
    description: "Title for commit detail page",
  },
  "commits.filesChanged": {
    message: "فایل‌های تغییر یافته",
    description: "Label for number of files changed in commit",
  },
  "commits.changes": {
    message: "تغییرات",
    description: "Heading for commit changes/diff section",
  },
  "commits.hunkStartsAt": {
    message:
      "بلوک تغییرات از خط {oldLine} در نسخهٔ قبلی و خط {newLine} در نسخهٔ جدید شروع می‌شود.",
    description:
      "Accessible description of a source diff hunk's old and new starting lines",
  },
  "commits.addedLine": {
    message: "خط افزوده‌شده",
    description: "Accessible label for an added line in a source diff",
  },
  "commits.removedLine": {
    message: "خط حذف‌شده",
    description: "Accessible label for a removed line in a source diff",
  },
  "commits.noChanges": {
    message: "تغییری برای نمایش وجود ندارد",
    description: "Empty state when a commit has no diff content",
  },
  "commits.renamedWithoutChanges": {
    message: "نام فایل بدون تغییر محتوا عوض شد",
    description:
      "Body of a diff file section for a file that was renamed with no content changes",
  },
  "commits.noLineChanges": {
    message: "تغییری در خطوط برای نمایش وجود ندارد",
    description:
      "Body of a diff file section with no text changes, such as a file-mode or binary change",
  },
  "commits.noNewlineAtEnd": {
    message: "در پایان فایل نویسهٔ خط جدید وجود ندارد",
    description:
      "Diff note after a file's last line when that version lacks a final line break",
  },
  "commits.diffParseError": {
    message: "تفاوت قابل پردازش نیست. ممکن است ناقص باشد.",
    description: "Error shown when commit diff content cannot be parsed",
  },
  "commits.loadLargeDiff": {
    message: "بارگذاری تفاوت بزرگ",
    description: "Button to load and display large commit diff (1000+ lines)",
  },
  "commits.loadOlder": {
    message: "بارگذاری کامیت‌های قدیمی‌تر",
    description: "Button to load the next page of older commits",
  },
  "commits.selectedOutsideHistory": {
    message: "کامیت انتخاب‌شده خارج از تاریخچه بارگذاری‌شده است.",
    description:
      "Notice when the selected commit is absent from loaded history",
  },
  "commits.loadedOlder_one": {
    message: "{count} کامیت قدیمی‌تر بارگذاری شد",
    description:
      "Polite announcement after older commits are appended (one form)",
  },
  "commits.loadedOlder_other": {
    message: "{count} کامیت قدیمی‌تر بارگذاری شد",
    description:
      "Polite announcement after older commits are appended (other form)",
  },
  "commits.noCommits": {
    message: "کامیتی یافت نشد",
    description: "Empty state for commits list",
  },
  "commits.notFound": {
    message: "کامیت یافت نشد",
    description: "Error message when commit doesn't exist",
  },
  "commits.selectCommitToView": {
    message: "یک کامیت را انتخاب کنید تا جزئیات را مشاهده کنید",
    description: "Placeholder text shown when no commit is selected",
  },
  "commits.loadingDiff": {
    message: "در حال بارگذاری تفاوت...",
    description: "Loading state text when loading large diff",
  },
  "commits.largeDiffWarning": {
    message:
      "هشدار: این تفاوت بسیار بزرگ است ({totalLines} خط). برجسته‌سازی نحوی برای عملکرد غیرفعال خواهد شد.",
    description: "Warning message for very large diffs (10000+ lines)",
  },
  "commits.fileCount_one": {
    message: "{count} فایل",
    description:
      "Number of files a commit changed, in its metadata line (one form)",
  },
  "commits.fileCount_other": {
    message: "{count} فایل",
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

export default faCommits;
