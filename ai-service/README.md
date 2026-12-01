# AI service

Minimal FastAPI app. `GET /health` returns `{ "status": "ok" }`.

## Run

```bash
pip install -r requirements.txt
uvicorn app.main:app --host 0.0.0.0 --port 8000
```

## Test

```bash
pip install -r requirements-dev.txt
ruff check .
pytest
```

## Build

```bash
docker build -t ai-service .
```
