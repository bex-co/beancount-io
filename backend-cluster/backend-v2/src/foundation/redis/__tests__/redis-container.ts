import {
  RedisContainer,
  type StartedRedisContainer,
} from "@testcontainers/redis";

/**
 * Starts a throwaway Redis for one integration suite, on the image the Docker
 * deployments run and with persistence off. `hostPort` publishes it on a port
 * an earlier server held, so its clients see that server come back.
 */
export function startRedisContainer(
  hostPort?: number,
): Promise<StartedRedisContainer> {
  const container = new RedisContainer("redis:7-alpine").withCommand([
    "redis-server",
    "--save",
    "",
    "--appendonly",
    "no",
  ]);
  if (hostPort) container.withExposedPorts({ container: 6379, host: hostPort });
  return container.start();
}
