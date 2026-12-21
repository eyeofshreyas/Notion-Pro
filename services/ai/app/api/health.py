import httpx2
from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse

from app.core.config import get_settings

router = APIRouter()


def get_qdrant_client():
    with httpx2.Client(base_url=get_settings().qdrant_url, timeout=2.0) as client:
        yield client


@router.get("/health")
def health(client: httpx2.Client = Depends(get_qdrant_client)):
    try:
        client.get("/collections").raise_for_status()
        return {"status": "ok"}
    except Exception:  # noqa: BLE001 - health check must degrade, never raise
        return JSONResponse(
            status_code=503,
            content={"status": "degraded", "checks": {"qdrant": "error"}},
        )
