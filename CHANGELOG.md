# Changelog

All notable changes to **SlottD** are documented in this file.

## [v0.5.0] - 2026-12-19

### Features
- feat(packs): add @slottd/pack-docs with error_codes collection (50b4745)

### Other Changes
- ci(release): upgrade npm for OIDC trusted publishing, run CLI tests, and sync package-lock.json (49d9c89)

## [v0.4.0] - 2026-12-17

### Features
- feat(cli): add first-party slottd CLI (init, dev, bridge, migrate, sync, media, doctor) (236a938)

## [v0.3.3] - 2026-12-17

- Maintenance release.

## [v0.3.2] - 2026-12-17

### Fixes
- fix(bridge): detect stale Git Bridge on port 8788 and surface actionable 404 guidance (dc8ea08)

## [v0.3.1] - 2026-12-17

### Fixes
- fix(git): return JSON 401 for studio API auth and implement /exec/load on Node Git Bridge (2097e7f)

## [v0.3.0] - 2026-12-12

### Features
- feat(release): add SemVer versioning mechanism, X-SlottD-Version header, and release script (13cf61d)
- feat(studio): display site card operating modes (briefcase only vs mixed) and cloud CMS url (5c17c4b)
- feat(briefcase): add local D1 hydration on clean rebase and /exec/rebase/push endpoint (9597ce9)
- feat(editor): implement localStorage autosave recovery and persistent 409 conflict banner (8644bfb)
- feat(briefcase): implement deploy readiness guardrails, force override, and bridge endpoints (9a43cbb)
- feat(sync): add HMAC-verified inbound webhook POST /ext/sync/webhook and website rebuild trigger (25f8f86)
- feat(briefcase): implement local export branch tracking, rebase engine, and bridge endpoints (7bf2d46)
- feat(studio): unified git center with reactive tag inspection and live-reference draft workspace (876d137)
- feat(git): audit-driven conventional commits, activity serialization, and draft-driven conflict resolution (280c958)
- feat(packs): decouple founder data into authors model pack and generalize standard schemas (f85d635)
- feat(models): allow absolute URLs on CTA/link fields and add Studio force save bypass (39debe2)
- feat(git): add direct local repository release and adoption workflow (b469aa7)
- feat(multisite): enforce strict site_id tenancy, abolish 'default' site, and isolate CMS routes (a759bd0)
- feat(studio): Multi-Site Hub, topbar switcher, Git Center ergonomics, and cached vector favicons (99fa50a)
- feat(sync): monorepo guardrails, isolated scratch cloning, and ZIP export (df77db9)
- feat(multisite): multi-tenant data partitioning, atomic site settings, and API resolution (4dc62c5)
- feat(auth): add SlotWire popup auth handshake and session endpoints (cdc081f)
- feat(editor): configurable editor suite with Markdown, Pell, and R2 media picker (6500d78)
- feat(admin): overhaul Studio docs and add universal in-situ contextual help bubbles (562910f)
- feat(models): implement lifecycle hooks, triggers, and constraint validation engine (cf26ffd)
- feat(checks,git): add media integrity check, pre-release summary modal with override, and universal git sync (v0.2.0) - Checks: add mediaIntegrityCheck to verify referenced assets against D1 media and R2 storage - Studio UI: add pre-release verification summary modal in /admin/git with actionable recommendations and 'Override & Publish Anyway' - API: connect onBeforePublish hook pipeline to /admin/git/release - Git Sync: introduce isomorphic Git Smart HTTP driver, native shell driver, and content diff engine - Tests: add git-universal and media-check test suites (52 passing tests) - Bump version to 0.2.0 in package.json (4bb6c70)

### Fixes
- fix(items): prevent legacy core fields in documents.data from overwriting title/slug updates (e57d5d3)
- fix(auth): harden site resolution against Zero Trust referers, enforce DB baseline check, and prevent phantom site injection (cb32d8f)
- fix(git): resolve site ID properly in release pipeline and prevent cookie/context clobbering (1ef559f)
- fix(auth): prioritize D1 system_settings password hash over bootstrap env vars (b133962)
- fix(studio): unblock collection reordering and fix multi-site order persistence (421deca)

### Performance
- perf(briefcase): throttle TUI status polling and scroll 10 lines per jump (ef9bcfa)

### Refactors
- refactor(briefcase): neutralize hardcoded paths, add auto-discovery, and enhance CLI/TUI ergonomics (fe2d5fc)

### Other Changes
- test(briefcase): add end-to-end Vitest suite for mixed-mode rebase and deploy workflow (5269417)
- chore: bump version to 0.2.0 and update wrangler dependency (f245a2d)
- docs: update README with briefcase mode, git sync, and precompiled architecture diagram (f679cc1)
