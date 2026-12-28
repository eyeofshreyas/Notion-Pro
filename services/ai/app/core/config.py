from functools import lru_cache

from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    qdrant_url: str
    internal_service_secret: str
    openai_api_key: str
    openai_chat_model: str
    openai_embedding_model: str
    log_level: str = "INFO"
    chunk_size: int = 1000
    chunk_overlap: int = 150
    embedding_dimensions: int = 1536
    qdrant_collection: str = "knowledge_chunks"


@lru_cache
def get_settings() -> Settings:
    return Settings()
