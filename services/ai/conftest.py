import os


def pytest_configure(config):
    """Set up required environment variables for the test session."""
    os.environ["QDRANT_URL"] = "http://localhost:6333"
    os.environ["INTERNAL_SERVICE_SECRET"] = "test-secret"
    os.environ["OPENAI_API_KEY"] = "test-key"
    os.environ["OPENAI_CHAT_MODEL"] = "gpt-4"
    os.environ["OPENAI_EMBEDDING_MODEL"] = "text-embedding-3-small"
