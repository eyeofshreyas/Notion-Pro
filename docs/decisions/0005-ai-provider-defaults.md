# ADR 0005: AI provider defaults

## Context
`plan.md` §9.5 requires an `EmbeddingProvider`/`ChatModelProvider` abstraction so providers are swappable. The user confirmed they have an OpenAI API key for both chat and embeddings.

## Decision
Default `LLM_PROVIDER=openai` for both chat and embeddings, implementing the two interfaces against the OpenAI API in `services/ai/app/providers`. Model names stay env-configured (`OPENAI_CHAT_MODEL`, `OPENAI_EMBEDDING_MODEL`), not hard-coded, since embedding dimension changes are a breaking change for existing Qdrant collections.

Per `plan.md` working rule 11, if `OPENAI_API_KEY` is missing at startup the AI service fails fast with a clear configuration error — it does not silently fall back to a stub in a real run. A separate, explicitly labelled dev-stub provider may exist for tests only.

## Consequences
- Real RAG answers and real embeddings from day one of Phase 6, no placeholder quality to unwind later.
- Qdrant collection is created with a fixed vector size matching the chosen embedding model; changing embedding models later means re-indexing, not a config flag.
