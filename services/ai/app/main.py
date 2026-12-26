from contextlib import asynccontextmanager

from fastapi import FastAPI

from app.api import chat, documents, health, learning, notes, search
from app.core.config import get_settings
from app.core.logging import configure_logging

configure_logging(get_settings().log_level)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    get_settings()  # fail fast if required env vars are missing/invalid
    yield


app = FastAPI(lifespan=lifespan)
app.include_router(health.router)
app.include_router(documents.router)
app.include_router(notes.router)
app.include_router(search.router)
app.include_router(chat.router)
app.include_router(learning.router)
