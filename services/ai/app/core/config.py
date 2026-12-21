from functools import lru_cache

from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    qdrant_url: str
    internal_service_secret: str
    openai_api_key: str
    openai_chat_model: str
    openai_embedding_model: str


@lru_cache
def get_settings() -> Settings:
    return Settings()
