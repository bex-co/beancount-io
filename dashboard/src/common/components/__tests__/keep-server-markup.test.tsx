import { act, render, screen } from "@testing-library/react";
import { createContext, useContext, useState, type ReactNode } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { KeepServerMarkup } from "../keep-server-markup";
import { lazyComponent } from "@/common/lib/lazy-component";

/**
 * A ledger page hydrates without the code of its README and recent activity,
 * which load on demand (w1/m51). Until it arrives the server's markup must
 * stay on screen, even when an update reaches the boundary first and React
 * has to render it on the client.
 */

// Every lazy component's download is awaited before each test (test setup),
// so none may be left pending past its own test.
const unsettled = new Set<() => void>();
const hydrated: Array<() => void> = [];
afterEach(() => {
  for (const settle of unsettled) settle();
  unsettled.clear();
  for (const unmount of hydrated.splice(0)) unmount();
});

async function hydrate(html: string, ui: ReactNode) {
  const container = document.createElement("div");
  container.innerHTML = html;
  document.body.append(container);
  const root = await act(async () => hydrateRoot(container, ui));
  hydrated.push(() => {
    act(() => root.unmount());
    container.remove();
  });
}

function deferred<T>(fallback: T) {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  const settle = () => resolve(fallback);
  unsettled.add(settle);
  return {
    promise,
    resolve: (value: T) => {
      unsettled.delete(settle);
      resolve(value);
    },
  };
}

const Theme = createContext("light");

function Notes({ text }: { text: string }) {
  return <p data-theme={useContext(Theme)}>{text}</p>;
}

function page(Lazy: (props: { text: string }) => ReactNode, theme = "light") {
  return (
    <Theme.Provider value={theme}>
      <h1>Overview</h1>
      <KeepServerMarkup pending={<p>Loading notes</p>}>
        <Lazy text="Ledger notes" />
      </KeepServerMarkup>
    </Theme.Provider>
  );
}

async function serverHtml() {
  const server = lazyComponent(
    async () => ({ Notes }),
    (module) => module.Notes,
  );
  await server.load();
  return renderToString(page(server.Component));
}

describe("KeepServerMarkup", () => {
  it("keeps the server's markup while the code is still downloading", async () => {
    const code = deferred({ Notes });
    const client = lazyComponent(
      () => code.promise,
      (module) => module.Notes,
    );

    await hydrate(await serverHtml(), page(client.Component));
    expect(screen.getByRole("heading", { name: "Overview" })).toBeVisible();
    expect(screen.getByText("Ledger notes")).toBeVisible();
    expect(screen.queryByText("Loading notes")).not.toBeInTheDocument();

    await act(async () => code.resolve({ Notes }));
    expect(screen.getByText("Ledger notes")).toBeVisible();
  });

  it("repeats the server's markup when an update forces a client render first", async () => {
    const code = deferred({ Notes });
    const client = lazyComponent(
      () => code.promise,
      (module) => module.Notes,
    );
    let setTheme!: (theme: string) => void;
    function App() {
      const [theme, set] = useState("light");
      setTheme = set;
      return page(client.Component, theme);
    }

    await hydrate(await serverHtml(), <App />);
    // A context change reaches the still-dehydrated boundary.
    await act(async () => setTheme("dark"));
    expect(screen.getByText("Ledger notes")).toBeVisible();
    expect(screen.queryByText("Loading notes")).not.toBeInTheDocument();

    await act(async () => code.resolve({ Notes }));
    expect(screen.getByText("Ledger notes")).toHaveAttribute(
      "data-theme",
      "dark",
    );
  });

  it("shows the pending state when there is no server markup", async () => {
    const code = deferred({ Notes });
    const client = lazyComponent(
      () => code.promise,
      (module) => module.Notes,
    );
    render(page(client.Component));
    expect(screen.getByText("Loading notes")).toBeVisible();

    await act(async () => code.resolve({ Notes }));
    expect(screen.getByText("Ledger notes")).toBeVisible();
    expect(screen.queryByText("Loading notes")).not.toBeInTheDocument();
  });
});

describe("lazyComponent", () => {
  it("renders at once once its module has loaded", async () => {
    const component = lazyComponent(
      async () => ({ Notes }),
      (module) => module.Notes,
    );
    await component.load();
    // No Suspense fallback even for one render: the server's first render
    // after startup must not stream a placeholder.
    expect(renderToString(page(component.Component))).toContain("Ledger notes");
  });

  it("starts one download however often it is asked", async () => {
    let imports = 0;
    const component = lazyComponent(
      async () => {
        imports += 1;
        return { Notes };
      },
      (module) => module.Notes,
    );
    await Promise.all([component.load(), component.load()]);
    render(page(component.Component));
    expect(imports).toBe(1);
  });
});
