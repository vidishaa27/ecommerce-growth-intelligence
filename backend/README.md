# Backend

## Run

```bash
npm install
npm run dev
```

`PORT` defaults to `3000`. Copy `.env.example` if you want to set it.

Production:

```bash
npm run build
npm start
```

## Test

```bash
npm test
npm run lint
npm run typecheck
```

## Seed synthetic data

Run from the host against the Compose PostgreSQL (`127.0.0.1:5432`). `npm run seed` requires dev dependencies (`@faker-js/faker`, `tsx`), which are not installed in the production Docker image (`npm ci --omit=dev`), and refuses to run when `NODE_ENV=production`.

```bash
SEED_STAFF_PASSWORD=your-dev-password npm run seed
```

Optional environment variables:

- `SEED_CUSTOMERS` (default `3000`)
- `SEED_END_DATE` (default `2026-11-30`)
- `SEED_MONTHS` (default `24`)
- `SEED_STAFF_PASSWORD` (required, no default)

## Docker image

```bash
docker build -t ecom-backend .
```
