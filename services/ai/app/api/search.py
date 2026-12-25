from fastapi import APIRouter, Depends
from pydantic import BaseModel

from app.core.internal_auth import require_internal_secret
from app.embeddings.openai_provider import embed_texts
from app.vector_store.qdrant_store import search_chunks

router = APIRouter(
    prefix="/internal",
    dependencies=[Depends(require_internal_secret)],
)


class SearchRequest(BaseModel):
    query: str
    owner_id: str
    workspace_id: str
    source_type: str | None = None
    limit: int = 10


@router.post("/search")
def search(body: SearchRequest):
    # Plain `def`, not `async def`: this handler's body is blocking.
    # FastAPI runs a sync path-operation function in a worker thread pool
    # instead of on the event loop, so the embedding call doesn't stall
    # other concurrent requests.

    # Embed the query
    vector = embed_texts([body.query])[0]

    # Search the chunks with the vector and filters
    hits = search_chunks(
        vector, body.owner_id, body.workspace_id, body.source_type, body.limit
    )

    return {"results": hits}
