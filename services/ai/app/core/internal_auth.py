import secrets

from fastapi import Header, HTTPException

from app.core.config import get_settings


def require_internal_secret(x_internal_secret: str = Header(...)) -> None:
    expected = get_settings().internal_service_secret
    if not secrets.compare_digest(x_internal_secret, expected):
        raise HTTPException(status_code=401, detail="Invalid internal service secret")
