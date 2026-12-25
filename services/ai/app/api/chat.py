from typing import Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel

from app.core.internal_auth import require_internal_secret
from app.rag.answer import build_answer

router = APIRouter(
    prefix="/internal",
    dependencies=[Depends(require_internal_secret)],
)


class ChatScope(BaseModel):
    type: Literal["workspace", "selected_sources"]
    source_ids: list[str] | None = None


class ChatMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str


class ChatRequest(BaseModel):
    query: str
    owner_id: str
    workspace_id: str
    scope: ChatScope
    history: list[ChatMessage] = []


@router.post("/chat")
def chat(body: ChatRequest):
    # Plain `def`, not `async def`: same rationale as search.py's handler —
    # this one also makes a blocking LLM call (via build_answer), so it
    # needs to run in FastAPI's worker thread pool instead of the event loop.
    return build_answer(
        body.query,
        body.owner_id,
        body.workspace_id,
        body.scope.model_dump(),
        [m.model_dump() for m in body.history],
    )
