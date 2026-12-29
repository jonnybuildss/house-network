# Development

## Prerequisites

| Tool | Version | Needed for |
| --- | --- | --- |
| Node.js + npm | 20+ (tested with 26) | Web UI, scripts, tests |
| Go | 1.26+ (module declares `go 1.26.0`) | Monitoring service, tests |
| Rust + Cargo | 1.77+ | Desktop shell (optional) |
| Platform tools | see `docs/PLATFORM_COMPATIBILITY.md` | Tauri build, OS probes |

Run `npm run setup` once: it checks the toolchain, installs npm workspaces, and downloads Go modules.

## Repository layout

```
apps/web                     Next.js app (workspace @house-network/web)
apps/desktop/src-tauri       Tauri 2 Rust shell, config, capabilities, icons
services/monitor             Go module github.com/jonnybuildss/house-network/services/monitor
scripts                      Node automation (setup, dev, build, start, desktop, lint, test, sidecar)
docs                         Documentation
.github/workflows            CI and release pipelines
```

## Daily workflow

```bash
npm install
npm run dev            # Go service on 127.0.0.1:8787 + Next dev on http://localhost:3000
```

Useful commands:

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts both processes with a per-run token; Ctrl+C stops both. Override ports with `HN_PORT` / `HN_WEB_PORT`, data dir with `HN_DATA_DIR`. |
| `npm run typecheck` | `tsc --noEmit` in `apps/web`. |
| `npm run lint` | TypeScript, ESLint, gofmt check, `go vet`, `cargo check` (if Rust is present). |
| `npm run test` | Vitest, `go test ./...`, `cargo test` (if Rust is present). |
| `npm run build` | Static export to `apps/web/out` and Go binary in `services/monitor/bin/`. |
| `npm start` | Serves the built UI + API from the Go binary on http://127.0.0.1:8787. |
| `npm run desktop:dev` | Builds web export + sidecar, then runs `tauri dev`. |
| `npm run desktop:build` | Builds web export + sidecar, then `tauri build` for the current OS. |
| `npm run format` | Prettier for web sources, scripts, docs, and markdown. |

Single checks can be run directly: `cd apps/web && npx vitest run`, `cd services/monitor && go test ./...`, `cd apps/desktop/src-tauri && cargo check`.

## Environment variables

Service (`services/monitor`):

- `HN_ADDR` (default `127.0.0.1:8787`)
- `HN_DATA_DIR` (default OS app data dir; see README)
- `HN_TOKEN` (optional; otherwise `<HN_DATA_DIR>/api-token` is created/read)
- `HN_WEB_DIR` (optional static export directory)
- `HN_ALLOW_REMOTE=1` (unsafe; allows non-loopback binding)

Scripts and desktop:

- `HN_PORT`, `HN_WEB_PORT` for `dev.mjs`
- `HN_TARGET_TRIPLE` for `scripts/build-sidecar.mjs` (cross-compile target)
- `HN_MONITOR_BIN` for the desktop shell (explicit sidecar path override)

## Conventions

### TypeScript / React

- Strict TypeScript (`strict`, `noUncheckedIndexedAccess`, `noFallthroughCasesInSwitch`). No `any` (lint error); use `unknown` and narrow.
- Next.js App Router with static export: pages are client components under `apps/web/src/app/(app)/<route>/page.tsx`. Data loading always happens client-side against the local API (never at build time).
- React Compiler lint rules are enabled (`react-hooks/purity`, `set-state-in-effect`, `static-components`, `refs`):
  - Do not call `Date.now()`/`Math.random()` during render.
  - Do not call `setState` synchronously inside `useEffect`; use keyed components, derived values, or draft state updated in event handlers.
  - Do not create components with `const Icon = fn()` during render; use `React.createElement(fn(), props)` or render the component expression directly.
- Server state uses React Query (`useApi`); invalidation happens from SSE events in `LiveBridge`. Session/bootstrap state lives in the Zustand store (`lib/store.ts`).
- Every page must fit the viewport: `Page` + `min-h-0 flex-1` panels; tables scroll inside `.hn-scroll min-h-0 flex-1 overflow-auto`. No page-level vertical scrolling.
- Values without a measured source must render `—` via formatters, never `0`. Show `SourceBadge` (`measured`, `observed`, `router`, `estimated`, `synthetic · demo`, etc.) where the origin matters.
- UI text follows the spec palette: neon mint primary, cyan/info, amber/warning, magenta/destructive, deep navy surfaces; Geist for UI and JetBrains Mono for technical values.
- shadcn/ui primitives live in `components/ui`; prefer composing them over ad-hoc widgets. Icons come from `lucide-react`.

### Go

- Standard library HTTP (`net/http` Go 1.22+ patterns), `log/slog`-free simple logger passed in.
- Package boundaries: `api` only handles HTTP; `monitor.Service` orchestrates; `storage` is the only package touching SQL; OS specifics live in `platform`, `wifi`, `bt`, `traffic`, `diagnostics`; pure rules in `security`.
- JSON tags in `internal/model` are the API contract — mirror changes in `apps/web/src/lib/types.ts`.
- Never pass user input to a shell; use `exec.CommandContext` with separate arguments and validate targets (`diagnostics.ValidateTarget`).
- Return explicit capability/error states instead of fabricated values. Optional data is `*float64`/`null`.
- Format with `gofmt`; `go vet ./...` must be clean.
- New migrations: add `internal/storage/migrations/000N_desc.sql` and never modify applied files.

### Demo mode

- Extend `DemoBackend.handle` in `apps/web/src/lib/demo.ts` for new endpoints so demo mode stays complete.
- Never import real API data into demo mode or vice versa; keep `source: 'demo'` / `synthetic · demo` labels.
- Demo mode must not write to `localStorage` beyond `hn:mode`.

### Tests

- Web: Vitest + Testing Library (`environment: jsdom`, setup `src/test/setup.ts`). Current suites cover formatting helpers, navigation model, and the demo backend contract.
- Go: table-driven tests for pure logic (OUI normalization, Wi-Fi channel analysis/security normalization, ARP/NDP parsers, private range checks, diagnostics target validation, router address normalization, time range parsing).
- Desktop: Rust unit tests can be added in `src-tauri/src`; the shell logic that talks to real services is verified manually.

## Adding features

1. **API endpoint**: model (`internal/model`) → handler + route (`internal/api`) → service/store logic → capability entry if hardware/OS dependent → frontend types → page usage → demo mode handler → docs (`docs/API.md`).
2. **Page**: create `apps/web/src/app/(app)/<route>/page.tsx`; register in `lib/nav.ts` (`NAV_GROUPS`, `PAGE_DESCRIPTIONS`) and map its icon in `components/shell/nav-icons.ts`.
3. **Router adapter**: implement `routers.Adapter` in `internal/routers`, register in `init()`, add tests with `httptest`, update `docs/ROUTER_INTEGRATIONS.md`.
4. **Storage change**: new migration + store functions + tests using a temp database, update `docs/DATABASE.md` and `docs/RETENTION.md`.

## Release process

Releases are produced by `.github/workflows/release.yml` when a tag matching `v*` is pushed.

1. Update versions consistently: root `package.json`, `apps/web/package.json`, `apps/desktop/src-tauri/Cargo.toml`, `apps/desktop/src-tauri/tauri.conf.json`, `services/monitor/internal/config/config.go` (`Version`), and `services/monitor/cmd/monitor` ldflags inject the package version at build time.
2. Commit, tag (`git tag v0.1.0`), push the tag.
3. The workflow builds:
   - Windows: sidecar (`x86_64-pc-windows-msvc`) + Tauri NSIS `.exe` and `.msi`
   - macOS: universal or separate Intel/Apple Silicon `.dmg`
   - Linux: sidecar (`x86_64-unknown-linux-gnu`) + `.AppImage`, `.deb`, `.rpm`
4. Installers are uploaded to a draft GitHub Release together with `SHA256SUMS.txt`.
5. Optional signing: macOS signing/notarization uses `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID` secrets when configured; Windows signing uses `WINDOWS_CERTIFICATE`, `WINDOWS_CERTIFICATE_PASSWORD` (via `TAURI_SIGNING_*` / custom env) when configured; otherwise artifacts are unsigned and the workflow notes that.
6. Publish the draft after review. No force pushes; no LICENSE file is added by the workflow.

## CI

`.github/workflows/ci.yml` runs on pushes and pull requests to `main`:

- Web job: `npm ci`, `npm run typecheck`, `npm run lint --workspace @house-network/web`, `npm run test --workspace @house-network/web`, `npm run build --workspace @house-network/web`.
- Service job (matrix Windows/macOS/Linux): `go vet ./...`, `go test ./...`, `go build ./...`, `gofmt -l` check.
- Desktop check job: sidecar build + `cargo check` (and `cargo test`) for `apps/desktop/src-tauri`.
- Security job: `npm audit --omit=dev --audit-level=high` (non-blocking) and `govulncheck` (advisory).

## Code of conduct and contributions

- Keep changes small and focused; never commit real network captures, credentials, API tokens, `.db` files, or household data.
- Explain the measured/estimated/synthetic source of any new value in the UI.
- If a feature cannot work on a platform or without a router, return an honest capability status instead of placeholder data.
