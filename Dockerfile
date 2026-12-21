# BuildAIResume — production image (Next.js web tier)
#
#   docker build --target runner .        the Next.js web tier (default)
#
# Background workers (job ingestion, Playwright ATS automation, email delivery, reconciliation)
# run from the separate private `resumebuilder-worker` repository.
#
# Build context is the REPOSITORY ROOT (`.`), not `apps/airesume_app`. The app's sources are read from
# `apps/airesume_app/` and are installed there; the *runtime* stages then flatten the app back to `/app` so the
# container layout is byte-for-byte what it was before the monorepo move. That matters because several
# route handlers resolve paths against `process.cwd()`:
#
#   src/app/images/[filename]/route.ts   → <cwd>/public/images/...
#   src/app/api/cv/parse/route.ts        → <cwd>/package.json, <cwd>/node_modules/pdfjs-dist/...
#
# so `<cwd>` must keep containing `public/`, `package.json` and `node_modules/`.
#
# NOT to be confused with `apps/resumebuilder-worker/` — that is the standalone job-ingestion
# microservice (its own Dockerfile, its own build context, port 4001). The `worker` target *here* is
# the Next.js app's own background tier: email delivery, inbound mail, the application queue and the
# reconciliation watchdog.
#
# The web tier runs the Next.js application and nothing else. Everything that needs a browser or Python
# lives on the VPS host as a systemd service, reached over HTTP / CDP:
#
#   ATS form automation  → Playwright.connectOverCDP → PLAYWRIGHT_REMOTE_URL      (browser service)
#   PDF rendering        → Puppeteer.connect         → PUPPETEER_BROWSER_WS_ENDPOINT
#   Job discovery        → HTTP                      → INGESTION_WORKER_URL       (worker gateway)
#
# See `docs/deployment/vps-automation-workers.md` for the host services, the env contract and rollback.
#
# Layer-cache strategy
# --------------------
# Everything expensive is keyed on inputs that application source cannot change. The base image is
# pinned by DIGEST, not tag: `node:22-bookworm-slim` is mutable, and when Docker Hub republishes it the
# digest changes, invalidating every layer after `FROM base` — which is what produced the "deps cached,
# apt re-running" pattern in the old deploy logs. Bump deliberately; expect one slow build when you do.
#
# What this replaced (Stage 2 of the automation migration):
#   - a `browsers` stage running `playwright install --with-deps chromium`
#   - an apt layer with python3/pip/git/wget plus 15 X/GTK libraries
#   - `pip3 install playwright` and JobSpy from a git URL, per deploy
#   - `COPY scripts/` so those workers could be spawned in-container
#
# Result: no browser, no Python, no apt at all in the runtime image. Rollback is a code revert — the
# old stages are in git history — but note that auto-apply and PDF rendering then require the remote
# browser to be configured, since the image no longer *has* a Chromium to fall back to.

FROM node:22-bookworm-slim@sha256:48e4b67d85f87bd551df43704e24d252f56cc5f8e9718841aace50f19948f0f9 AS base

# ── deps ───────────────────────────────────────────────────────────────────────
# Installs into the app's own directory (`/app/apps/airesume_app/node_modules`) rather than hoisting to `/app`.
# Keeping the install where the app expects it means the app tree stays self-contained — nothing here
# depends on a workspace-aware root lockfile.
FROM base AS deps
WORKDIR /app/apps/airesume_app
COPY apps/airesume_app/package.json apps/airesume_app/package-lock.json apps/airesume_app/.npmrc* ./
# Neither browser engine is downloaded: the runtime reaches a browser on another host, and shipping a
# ~300 MB cache into the image would defeat the point of this file.
ENV PUPPETEER_SKIP_DOWNLOAD=true
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=true
RUN npm ci --legacy-peer-deps

# Fail here — loudly and immediately — if a package the image cannot run without is missing.
# `npm ci` treats a failed fetch of an *optional* dependency as non-fatal: it warns, skips it, and
# still exits 0. That is how a missing `tesseract.js` slipped through and resurfaced ~3.5 minutes
# later inside the bundler as `Module not found: Can't resolve 'tesseract.js'` — an error naming
# neither the install nor the network. `tesseract.js` is now a real dependency, so this check is
# belt-and-braces against any future silent skip.
RUN node -e "const req=['next','react','mongoose','mammoth','tesseract.js'];const missing=req.filter(p=>{try{require.resolve(p);return false}catch{return true}});if(missing.length){console.error('FATAL: required dependencies missing after npm ci: '+missing.join(', '));process.exit(1)}console.log('OK required dependencies present: '+req.join(', '))"

# ── source ─────────────────────────────────────────────────────────────────────
FROM base AS source
WORKDIR /app
COPY --from=deps /app/apps/airesume_app/node_modules ./apps/airesume_app/node_modules
COPY . .

# ── builder ────────────────────────────────────────────────────────────────────
FROM source AS builder
WORKDIR /app/apps/airesume_app
ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_ENV=production
ENV PUPPETEER_SKIP_DOWNLOAD=true
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=true
# Version truth: `/api/health` reports this, so an operator can confirm which commit is actually
# running instead of inferring it from an image build timestamp. Passed by the build, not baked from
# `.git` (the context is `.dockerignore`-filtered and may not contain history at all).
ARG GIT_COMMIT=unknown
ENV GIT_COMMIT=${GIT_COMMIT}
RUN npm run build

# Build identity that needs nothing passed in.
#
# `GIT_COMMIT` above only reports anything if something *supplies* it, and nothing does: Dokploy has no
# build-arg for it and `.dockerignore` excludes `.git`, so `/api/health` has reported `"commit":"unknown"`
# on every deploy. An identity field that is always "unknown" is worse than none — it reads as a feature.
# A timestamp written at build time is always populated, and it is what actually answers "is this
# container older than that one?".
#
# Placed after `npm run build` so it does not invalidate the expensive `deps`/`npm ci` layers.
RUN date -u +%Y-%m-%dT%H:%M:%SZ > /app/.build-time

# ── runner ─────────────────────────────────────────────────────────────────────
FROM base AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

# Carried from the builder stage so `/api/health` can report the running commit.
ARG GIT_COMMIT=unknown
ENV GIT_COMMIT=${GIT_COMMIT}

# Create user and group FIRST (needed for chown later)
RUN groupadd --system --gid 1001 nodejs && \
    useradd --system --uid 1001 nextjs

# Application files, flattened back to /app. No apt, no Python, no browser binaries, no `scripts/`.
# The flattening is deliberate: `<cwd>` (= /app) must contain `public/`, `package.json` and
# `node_modules/` for the `process.cwd()`-relative route handlers listed at the top of this file.
COPY --from=builder --chown=nextjs:nodejs /app/apps/airesume_app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/apps/airesume_app/.next ./.next
COPY --from=builder --chown=nextjs:nodejs /app/apps/airesume_app/node_modules ./node_modules
COPY --from=builder --chown=nextjs:nodejs /app/apps/airesume_app/package.json ./package.json
# `next start` re-reads next.config.ts at BOOT, and only the keys it loads at boot apply to the
# request path — `images.*` above all. Without this file the container started with the *default*
# image config (`qualities: [75]`, `formats: ['image/webp']`), so every next/image url carrying
# `q=85` or `q=100` (the landing hero, the five HowItWorks screenshots) was answered with
# `400 "q" parameter (quality) of 85 is not allowed` — broken images in production only, because a
# local `next dev` reads the project's own next.config.ts. Keep this next to package.json; the
# config imports only `path`, `@sentry/nextjs`, and `next`.
COPY --from=builder --chown=nextjs:nodejs /app/apps/airesume_app/next.config.ts ./next.config.ts
# The build stamp, so `/api/health` can report when this image was built.
COPY --from=builder --chown=nextjs:nodejs /app/.build-time ./.build-time

# Next.js writes ISR / image-optimizer output here.
RUN mkdir -p /app/.next/cache && chown -R nextjs:nodejs /app/.next

USER nextjs
EXPOSE 3000

CMD ["npm", "run", "start"]
