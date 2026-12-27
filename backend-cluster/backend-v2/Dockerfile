 FROM node:22.23.4-alpine

 # Set working directory
 WORKDIR /app

 # Install system dependencies including Yarn
 RUN apk add --no-cache git yarn

 # Copy package files
 COPY package.json yarn.lock ./

 # Install exactly what yarn.lock pins; the build fails if package.json and
 # yarn.lock disagree, so it never resolves fresh versions.
 # Note: Peer dependency warnings for @as-integrations/koa are expected and non-blocking
 # Clear the download caches in the same layer: they are never read at runtime
 # and otherwise add ~10 GB to the image.
 RUN yarn install --frozen-lockfile && \
     yarn cache clean && \
     rm -rf /usr/local/share/.cache /root/.cache /tmp/*

 # Copy source code
 COPY . .

 # Run as the image's unprivileged `node` user. The code and packages stay
 # root-owned, so the app cannot change them; the sitemap cache in .cache is
 # the one path it writes.
 RUN mkdir -p .cache && chown node:node .cache
 USER node

 # Expose port
 EXPOSE 4104

 # Set environment variables
 ENV NODE_ENV=production
 ENV PORT=4104

 # Start the application
 CMD ["yarn", "start"]

