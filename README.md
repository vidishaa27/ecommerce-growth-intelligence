# AI-Based E-commerce Growth & Retention Platform

## Quick Start (Docker Compose)

1. Copy the root environment file:

   ```bash
   cp .env.example .env
   ```

2. Build and start all services:

   ```bash
   docker compose up --build
   ```

3. Stop all services:

   ```bash
   docker compose down
   ```

> **Note:** `VITE_API_URL` is passed to the `frontend` image as a build arg (`build: args:`) and baked into the static bundle at build time. If you change `VITE_API_URL` in `.env`, rebuild with `docker compose up --build`.

### Local Endpoints

- Frontend: `http://localhost:5173`
- Backend health: `http://localhost:3000/health`
- AI service health: `http://localhost:8000/health`
- PostgreSQL: `127.0.0.1:5432` (loopback only)
- Redis: `127.0.0.1:6379` (loopback only)
