/**
 * Whether NODE_ENV is exactly `production`: the one switch for the rules that
 * must not reach a developer machine by accident, refusing to start on
 * placeholder secrets and withholding CORS credentials from localhost pages.
 * An unset NODE_ENV is not production here, because a plain local `yarn dev`
 * or `yarn start` sets none, while the Docker image and the deploy compose
 * files set `NODE_ENV=production` (docker-mac sets `development`). This
 * differs on purpose from `config.env`, which reads an unset NODE_ENV as
 * production.
 */
export function isNodeEnvProduction(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return env.NODE_ENV === "production";
}
