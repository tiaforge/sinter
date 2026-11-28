# The RealWorld example with its own backend: the app's pages, each with its API data in the HTML
# (@tiaforge-ui/sinter/server), and the official RealWorld API (realworld-apps/nitro-prisma-zod-realworld-example-app, Nitro +
# Prisma + SQLite), in one Bun process on one origin (examples/realworld/backend/server.mjs).
#
#   docker run --rm -p 8080:8080 ghcr.io/tiaforge/sinter-realworld
#   docker build -f examples/realworld/Dockerfile -t sinter-realworld .      (from the repository's root)
#
# Environment: PORT (8080), HOST (0.0.0.0);
#   CONDUIT_AUTH: `cookie` (a session cookie: every page's data, signed in too, is in the page) or `token` (the app holds the
#     token, as RealWorld's SPA clients do);
#   CONDUIT_ISOLATE: `1` (a visitor sees the seeded articles and their own, nobody else's) or `0`.
# The database is new at every start (four seeded articles); visitors' accounts older than a day are removed every hour.

# 1. sinter, then the app, built both ways (backend/build.sh: CONDUIT_AUTH=token and cookie, the API at /api)
FROM node:24-bookworm-slim AS app
WORKDIR /repo
COPY package.json package-lock.json tsconfig.json tsconfig.build.json ./
COPY src ./src
COPY scripts ./scripts
COPY packages/sinter-markdown ./packages/sinter-markdown
COPY bench/gzip.mjs ./bench/gzip.mjs
COPY examples/realworld ./examples/realworld
RUN npm ci --ignore-scripts && npm run build
WORKDIR /repo/examples/realworld
# `file:` dependencies linked, not copied: the build must use the sinter just built
RUN npm ci --install-links=false && ./backend/build.sh

# 2. the API (backend/setup.mjs: the backend at its commit, with its edits, built for Bun), and the server as one file
# (sinter's server layer, the seed, gzip; the API is imported from its build when the server starts)
FROM oven/bun:1-debian AS backend
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends git ca-certificates > /dev/null
COPY --from=app /repo /repo
WORKDIR /repo/examples/realworld
RUN bun backend/setup.mjs \
 && bun build backend/server.mjs --target=bun --outfile=/out/backend/server.js \
 && cp -r backend/nitro/.output /out/backend/nitro-output \
 && cp -r .build /out/build

# 3. Bun, the server, the API's build and the app's two builds
FROM oven/bun:1-slim
COPY --from=backend /out /app
ENV HOST=0.0.0.0 PORT=8080 CONDUIT_AUTH=cookie CONDUIT_ISOLATE=1 BACKEND=/app/backend/nitro-output DATA=/tmp/conduit.db
USER 10001:10001
EXPOSE 8080
WORKDIR /app
CMD ["sh", "-c", "DIST=/app/build/$CONDUIT_AUTH exec bun /app/backend/server.js"]
