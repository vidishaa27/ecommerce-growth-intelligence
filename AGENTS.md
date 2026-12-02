# Project: AI-Based E-commerce Growth & Retention Platform

Full spec is in docs/PRD.md. Read only the sections named in the task.

## Stack
- frontend/: React + TypeScript (strict) + Vite + Tailwind + Recharts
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
- AI service checks: cd ai-service && ruff check . && pytest
- CI workflow: .github/workflows/ci.yml (runs backend, frontend, ai-service, and docker checks on push and pull_request)

## Current phase
MVP 0: Docker Compose foundation. See the MVP plan in docs/MVP_PLAN.md.