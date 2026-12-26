from typing import Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel

from app.core.internal_auth import require_internal_secret
from app.learning.concepts import generate_concepts
from app.learning.flashcards import generate_flashcards
from app.learning.quiz import generate_quiz
from app.learning.summary import generate_summary

router = APIRouter(
    prefix="/internal",
    dependencies=[Depends(require_internal_secret)],
)


class LearningToolRequest(BaseModel):
    source_type: Literal["note", "document"]
    owner_id: str
    workspace_id: str
    source_id: str
    content: str | None = None


@router.post("/summarize")
def summarize(body: LearningToolRequest):
    # Plain `def`, not `async def`: same rationale as chat.py's handler -
    # this one also makes a blocking LLM call, so it needs to run in
    # FastAPI's worker thread pool instead of the event loop.
    return generate_summary(
        body.source_type, body.owner_id, body.workspace_id, body.source_id, body.content
    )


@router.post("/flashcards")
def flashcards(body: LearningToolRequest):
    # Plain `def`, not `async def`: same rationale as summarize's handler
    # above - this one also makes a blocking LLM call.
    return generate_flashcards(
        body.source_type, body.owner_id, body.workspace_id, body.source_id, body.content
    )


@router.post("/quiz")
def quiz(body: LearningToolRequest):
    # Plain `def`, not `async def`: same rationale as summarize's handler
    # above - this one also makes a blocking LLM call.
    return generate_quiz(
        body.source_type, body.owner_id, body.workspace_id, body.source_id, body.content
    )


@router.post("/concepts")
def concepts(body: LearningToolRequest):
    # Plain `def`, not `async def`: same rationale as summarize's handler
    # above - this one also makes a blocking LLM call.
    return generate_concepts(
        body.source_type, body.owner_id, body.workspace_id, body.source_id, body.content
    )
