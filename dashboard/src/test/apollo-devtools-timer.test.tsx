import type { ApolloClient } from "@apollo/client";
import { useApolloClient } from "@apollo/client/react";
import { MockedProvider } from "@apollo/client/testing/react";
import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Apollo's development build suggests its browser devtools from a 10 s timer
 * that the first client of a file queues, and the timer's callback reads
 * `window`. A file that ended about 10 s after its first client let it fire
 * after Vitest had torn jsdom down, and `yarn test` failed with every test
 * green (`ReferenceError: window is not defined`). `setup.ts` switches the
 * devtools hookup off; these cases build clients with fake timers to show that
 * nothing is left to outlive the environment.
 *
 * The MockedProvider case runs first and nothing here imports `@apollo/client`
 * at load time, so it covers a file that only uses MockedProvider.
 */

function registered(client: ApolloClient) {
  const registry: unknown = Reflect.get(window, Symbol.for("apollo.devtools"));
  return Array.isArray(registry) && registry.includes(client);
}

afterEach(() => {
  vi.useRealTimers();
});

describe("Apollo clients built in tests", () => {
  it("queue no devtools timer for MockedProvider's client", () => {
    vi.useFakeTimers();
    let client: ApolloClient | undefined;
    function Probe() {
      client = useApolloClient();
      return null;
    }
    render(
      <MockedProvider>
        <Probe />
      </MockedProvider>,
    );
    expect(client).toBeDefined();
    expect(registered(client!)).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("queue no devtools timer when a test builds its own client", async () => {
    const { ApolloClient, ApolloLink, InMemoryCache } =
      await import("@apollo/client");
    vi.useFakeTimers();
    const client = new ApolloClient({
      cache: new InMemoryCache(),
      link: ApolloLink.empty(),
    });
    expect(registered(client)).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    client.stop();
  });
});
