import type { useTranslations } from "@/common/hooks/use-translations";
import { isPortablePath, pathRefusalOf } from "./portable-path-key";

type UnsafeFilePathIssue = "unsafe" | "backslash" | "emptySegment" | "git";
export type FilePathIssue = UnsafeFilePathIssue | "portable";
type Translate = ReturnType<typeof useTranslations>["t"];

/** Match the server's safety rules for a path relative to the ledger root. */
export function unsafeFilePathIssue(path: string): UnsafeFilePathIssue | null {
  if (typeof path !== "string" || !path || path.includes("\0")) return "unsafe";
  if (path.includes("\\")) return "backslash";
  for (const segment of path.split("/")) {
    if (segment === "") return "emptySegment";
    if (segment === "." || segment === "..") return "unsafe";
    if (segment.toLowerCase() === ".git") return "git";
  }
  return null;
}

export function filePathIssue(path: string): FilePathIssue | null {
  return (
    unsafeFilePathIssue(path) ?? (isPortablePath(path) ? null : "portable")
  );
}

export function filePathIssueMessage(
  issue: FilePathIssue,
  t: Translate,
): string {
  switch (issue) {
    case "unsafe":
      return t("ledgerEditor.invalidFilePath");
    case "backslash":
      return t("ledgerEditor.backslashFilePath");
    case "emptySegment":
      return t("ledgerEditor.emptyFilePathSegment");
    case "git":
      return t("ledgerEditor.gitFilePathNotAllowed");
    case "portable":
      return t("ledgerEditor.portableFileName", { con: "con", nul: "nul" });
  }
}

export function filePathRefusalMessage(
  error: unknown,
  t: Translate,
): string | null {
  const refusal = pathRefusalOf(error);
  if (!refusal) return null;
  return refusal.kind === "fileAsFolder"
    ? t("ledgerEditor.fileIsNotFolder", { name: refusal.name })
    : filePathIssueMessage(refusal.kind, t);
}
