# Repository Guidelines

## Project Structure & Module Organization

NH Archive is a local-first React + FastAPI + SQLite application.

For frontend work, read `docs/AGENT_MAP.md` first. It maps each demo module, scene animation, CSS layer, formal component, and real API entry so agents can load only the files relevant to the change.

- `apps/api/app/`: FastAPI entrypoint, SQLite schema, config, and service modules.
- `apps/api/app/services/`: domain services such as discovery, import, archive parsing, reader state, settings, jobs, and dictionary logic.
- `apps/api/tests/`: focused pytest coverage for API services and HTTP behavior.
- `apps/web/src/`: React application code, grouped by `components/`, `lib/`, and global styles.
- `apps/web/src/components/`: feature folders for discover, library, reader, dictionary, settings, and shell layout.
- `apps/web/src/components/folio/`: current visual system; use `/demo` and formal feature CSS as the maintained UI baseline.
- `docs/`: project map, status, development rules, and next-stage prompts for future agents.

## Build, Test, and Development Commands

- Unified development environment: `npm run dev` (starts backend on 8001 and frontend on 5173; one `Ctrl+C` stops both)
- API dev server: `PYTHONPATH=apps/api .venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8001`
- API tests: `PYTHONPATH=apps/api .venv/bin/pytest apps/api/tests -q`
- Web dev server: `cd apps/web && npm run dev`
- Web build: `cd apps/web && npm run build`
- Web preview: `cd apps/web && npm run preview`
- Development dependencies: `.venv/bin/pip install -r apps/api/requirements-dev.txt`
- Production image verification with disposable storage: `python3 scripts/smoke_image.py IMAGE`

Development source lives in `nhentai-dev`, with isolated `.local-data/`. Production `/opt/nhentai` uses the published GHCR image through `compose.yaml`, with `data/` mounted at `/data`. Never point development or tests at production data. GitHub Actions runs tests/build/smoke checks before publishing; production updates pull the registry image instead of building an old checkout.

Use `VITE_API_PROXY_TARGET=http://127.0.0.1:8001` when the frontend must proxy to a non-default backend port.

## Coding Style & Naming Conventions

Python uses small service classes, explicit return dictionaries, and SQLite access through the existing database helpers. Keep API routes thin and put business logic in `apps/api/app/services/*_service.py`.

React uses TypeScript components with PascalCase filenames, feature-local components, and shared API types in `apps/web/src/lib/api.ts`. Keep styling in the existing CSS system unless a feature already has a localized style pattern.

## Testing Guidelines

Use pytest for backend tests. Add small, real-behavior tests only; avoid large fixtures and generated fake libraries. Test names should describe behavior, for example `test_preview_apply_does_not_write`.

Frontend verification currently relies on `npm run build` plus browser/screenshot checks for visual changes. Do not add mock作品、假任务、随机统计、硬编码 tag 候选, or adult sample assets.

## Commit & Pull Request Guidelines

Recent commits use short imperative or descriptive messages, often in Chinese, for example `rebuild settings and discover baseline` or `热门模块动画效果完成`. Keep commits scoped to one stage or bugfix.

Pull requests should include: changed module summary, verification commands and results, UI screenshots for visual work, API or schema notes, and any known limitations. Update `docs/PROJECT_MAP.md`, `docs/PROJECT_STATUS.md`, and `docs/NEXT_STAGE_PROMPT.md` when module boundaries or stage status change.

## Maintainer release workflow

For application changes requested by the maintainer in the development checkout on the production host, include publication and deployment by default unless the maintainer specifies a different scope. After local verification, update version references and README, push the scoped changes to `main` with a version tag, and wait for CI. Verify the GHCR image revision, publish the GitHub Release, back up the existing Compose configuration and deploy the versioned image. Check the service and HTTPS assets, preserving the prior version for rollback. This workflow excludes review-only requests and local experiments.

## Security & Configuration Tips

Never commit `.env`, API keys, imported CBZ files, generated page caches, or `.local-data/`. Settings APIs must report whether sensitive values are configured, not return plaintext secrets.
