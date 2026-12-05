import type { ReactNode } from "react";
import { NewFileRow, type NewFileState } from "../file-tree";

/**
 * The Files workspace for page tests that mock the router and Apollo: the
 * real new-file row (name field, then draft row) where the tree would show
 * it, and a plain title row. The tree itself has its own tests.
 */
export function FilesWorkspace({
  newFile,
  children,
}: {
  newFile?: NewFileState;
  children: ReactNode;
}) {
  return (
    <div>
      {newFile && (
        <ul role="tree" aria-label="Files">
          <NewFileRow depth={0} newFile={newFile} />
        </ul>
      )}
      <section>{children}</section>
    </div>
  );
}

export function FilePaneHeader({
  title,
  actions,
}: {
  title: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div>
      <h1>{title}</h1>
      {actions}
    </div>
  );
}

/** The stub's name field is always on screen: there is no sheet to reopen. */
export function NameFileButton() {
  return null;
}
