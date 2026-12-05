import { createContext, useContext } from "react";

export interface FilesWorkspaceScope {
  ledgerId: string;
  /** The open file, or the folder shown ("" is the ledger's root). */
  currentPath: string;
  currentType: "file" | "dir";
}

/** Set by `FilesWorkspace` around the folder or file pane. */
export const FilesWorkspaceContext = createContext<FilesWorkspaceScope | null>(
  null,
);

/** The Files workspace this pane sits in, or null outside one. */
export function useFilesWorkspace(): FilesWorkspaceScope | null {
  return useContext(FilesWorkspaceContext);
}
