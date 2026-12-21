# Notion-Pro

## Getting started

```
npm install
cp .env.example .env
docker compose up -d --wait
```

Once everything reports healthy, check each service:

```
curl localhost:4000/health   # api
curl localhost:8000/health   # ai (loopback-only, not reachable from the LAN)
curl localhost:6333/collections   # qdrant
docker compose exec redis redis-cli ping   # redis
```

`api`, `worker`, and `web` bind-mount the repo and run against the `node_modules` installed on the host in step 1 — `npm install` has to happen before `docker compose up`. `ai` is the exception: it installs its own Python dependencies inside its container automatically on startup.
