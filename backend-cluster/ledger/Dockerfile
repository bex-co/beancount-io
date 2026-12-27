FROM node:22.23.4-alpine

WORKDIR /app

# corepack keeps the Yarn it downloads during the build here rather than in
# root's home, so the `node` user the service runs as finds it at start. The
# ledger has no route out on the Docker targets, so a download then would fail.
ENV COREPACK_HOME=/usr/local/share/corepack
RUN corepack enable

# Manifests first for layer caching (Yarn 4 needs .yarnrc.yml before install,
# otherwise it defaults to PnP and produces no node_modules)
COPY package.json yarn.lock .yarnrc.yml ./
RUN yarn install --immutable

COPY . .

EXPOSE 8000

ENV NODE_ENV=production
ENV PORT=8000

# Run as the image's unprivileged user; the code and packages stay root-owned.
USER node

CMD ["yarn", "start"]
