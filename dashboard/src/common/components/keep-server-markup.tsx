import { Suspense, useId, useState, type ReactNode } from "react";

/**
 * Hydrates the page without waiting for a lazily loaded component's code.
 *
 * Wrap a `React.lazy` element. The server renders it in full, and the browser
 * hydrates everything around it while its chunk downloads; the server's markup
 * stays in place and hydrates when the chunk arrives. Should React have to
 * render the boundary before then (an update reached it while it was still
 * dehydrated), the fallback repeats that markup instead of blanking it.
 * Without server markup, as after a client navigation, `pending` shows.
 */
export function KeepServerMarkup({
  children,
  pending,
}: {
  children: ReactNode;
  pending: ReactNode;
}) {
  const id = useId();
  // Read once, while hydrating, before React has touched the boundary. The
  // markup is the server's render of this same subtree.
  const [serverMarkup] = useState(() =>
    typeof document === "undefined"
      ? undefined
      : document.getElementById(id)?.innerHTML,
  );
  return (
    <div id={id} className="contents">
      <Suspense
        fallback={
          serverMarkup ? (
            <div
              className="contents"
              dangerouslySetInnerHTML={{ __html: serverMarkup }}
            />
          ) : (
            pending
          )
        }
      >
        {children}
      </Suspense>
    </div>
  );
}
