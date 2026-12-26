# Frontend

## Run

```bash
npm install
cp .env.example .env
npm run dev
```

`VITE_API_URL` defaults to `http://localhost:3000` in `.env.example`.

> **Important:** `VITE_API_URL` is baked into the static bundle at build time by Vite. It must be the URL that the user's browser reaches (for example, `http://localhost:3000`), not an internal Docker Compose service name (such as `http://backend:3000`).

Production build:

```bash
npm run build
npm run preview
```

## Auth & Storage Tradeoff

The JWT access token is stored in Zustand and persisted to `sessionStorage` so it survives page refreshes within the same tab without lingering across browser restarts. Because `sessionStorage` is readable by same-origin JavaScript, this trades off XSS resilience compared to an `HttpOnly` cookie; strict CSP headers and avoiding `dangerouslySetInnerHTML` are required in production.

## Test

```bash
npm test
npm run lint
npm run typecheck
```

## Docker image

```bash
docker build --build-arg VITE_API_URL=http://localhost:3000 -t ecom-frontend .
```

The container serves the static bundle via `nginxinc/nginx-unprivileged` on port `8080`:

```bash
docker run --rm -p 8080:8080 ecom-frontend
```
