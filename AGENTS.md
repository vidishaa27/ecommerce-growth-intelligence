# Project: AI-Based E-commerce Growth & Retention Platform

Full spec is in docs/PRD.md. Read only the sections named in the task.

## Stack
- frontend/: React + TypeScript (strict) + Vite + Tailwind + Recharts + React Router + Zustand + TanStack Query
- backend/: Node.js + Express + TypeScript (strict) + Prisma + Zod + JWT
- ai-service/: Python + FastAPI + pandas + scikit-learn + XGBoost
- PostgreSQL, Redis, Docker Compose, Nginx

## Rules
- Build only what the current task asks for. No extra features, no refactoring other modules.
- Before writing code, post a short plan and wait for approval.
- Use current stable versions and pin them (package.json, requirements.txt, Docker image tags).
- Validate all API input with Zod. Never build SQL from strings; use Prisma or parameterized queries.
- Secrets come from environment variables only. Keep .env.example up to date; never commit .env.
- Every feature needs tests, and the tests must pass before the task is done.
- Keep real data, synthetic demo data and model predictions clearly separated.

## Commands (update as the project grows)
- Env setup: cp .env.example .env
- Start everything: docker compose up --build
- Stop everything: docker compose down
- Docker config check: docker compose config -q
- Frontend checks: cd frontend && npm test && npm run lint && npm run typecheck && npm run build
- Backend checks: cd backend && npm test && npm run lint && npm run typecheck && npm run build
- Backend DB: cd backend && npm run db:generate | npm run db:migrate:dev | npm run db:migrate:deploy
- AI service checks: cd ai-service && ruff check . && pytest
- CI workflow: .github/workflows/ci.yml (runs backend, frontend, ai-service, and docker checks on push and pull_request)

## Conventions
- Money is integer paise everywhere, formatted only in the UI.
- Success responses are `{ data, meta? }`; errors are `{ error: { code, message, details? } }`.
- Soft delete via `isActive`, never hard-delete referenced rows.
- Backend layout: `src/modules/<name>/{routes,service,schemas}.ts`, shared code in `src/lib` and `src/middleware`, env parsed and validated with Zod in `src/config/env.ts`.
- Zod validation at every API boundary; parameterized queries only; never log passwords or tokens.
- Time zone rule: store all timestamps in UTC; bucket monthly analytics with `AT TIME ZONE 'Asia/Kolkata'`. Date-range query filters must use `dateQuerySchema` in `src/lib/dates.ts` (date-only `from` = `00:00:00.000+05:30`, date-only `to` = `23:59:59.999+05:30`, full ISO timestamps with offset used as given).
- Simulated payments: non-COD payments transition to `PAID` (with `paidAt`) when the order is `CONFIRMED`; `COD` payments transition to `PAID` (with `paidAt`) when the order is `DELIVERED`; when an order is `CANCELLED`, `PAID` payments transition to `REFUNDED` and `PENDING` payments transition to `FAILED`.
- Conventional commit messages; one branch per task.

## Current phase
MVP 2: Analytics and customer intelligence. See the MVP plan in docs/MVP_PLAN.md, metric definitions in docs/METRICS.md, and benchmark notes in docs/PERFORMANCE.md.