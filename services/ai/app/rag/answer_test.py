from app.rag.answer import build_answer


def _hit(i, title="T", content="c", page=None, score=0.9):
    return {
        "source_type": "note", "source_id": f"s{i}", "chunk_id": f"s{i}:0",
        "title": title, "page_number": page, "content": content, "score": score,
    }


def test_build_answer_embeds_query_and_searches_workspace_scope(mocker):
    embed_spy = mocker.patch("app.rag.answer.embed_texts", return_value=[[0.1, 0.2]])
    search_spy = mocker.patch("app.rag.answer.search_chunks", return_value=[])
    mocker.patch(
        "app.rag.answer.generate_chat_completion",
        return_value='{"answer": "no info", "used_passages": []}',
    )

    build_answer("q", "owner1", "ws1", {"type": "workspace", "source_ids": None}, [])

    embed_spy.assert_called_once_with(["q"])
    search_spy.assert_called_once_with(
        [0.1, 0.2], "owner1", "ws1", None, 8, source_ids=None
    )


def test_build_answer_forwards_source_ids_for_selected_sources_scope(mocker):
    mocker.patch("app.rag.answer.embed_texts", return_value=[[0.1]])
    search_spy = mocker.patch("app.rag.answer.search_chunks", return_value=[])
    mocker.patch(
        "app.rag.answer.generate_chat_completion",
        return_value='{"answer": "no info", "used_passages": []}',
    )

    build_answer(
        "q", "owner1", "ws1",
        {"type": "selected_sources", "source_ids": ["s1", "s2"]}, [],
    )

    search_spy.assert_called_once_with(
        [0.1], "owner1", "ws1", None, 8, source_ids=["s1", "s2"]
    )


def test_build_answer_tells_model_no_passages_found_when_retrieval_is_empty(mocker):
    mocker.patch("app.rag.answer.embed_texts", return_value=[[0.1]])
    mocker.patch("app.rag.answer.search_chunks", return_value=[])
    chat_spy = mocker.patch(
        "app.rag.answer.generate_chat_completion",
        return_value='{"answer": "I don\'t have enough information.", "used_passages": []}',
    )

    result = build_answer("q", "owner1", "ws1", {"type": "workspace", "source_ids": None}, [])

    sent_messages = chat_spy.call_args[0][0]
    user_message = sent_messages[-1]["content"]
    assert "No relevant passages were found." in user_message
    assert result == {"answer": "I don't have enough information.", "citations": []}


def test_build_answer_system_prompt_instructs_model_to_treat_passages_as_data(mocker):
    mocker.patch("app.rag.answer.embed_texts", return_value=[[0.1]])
    mocker.patch("app.rag.answer.search_chunks", return_value=[_hit(1)])
    chat_spy = mocker.patch(
        "app.rag.answer.generate_chat_completion",
        return_value='{"answer": "a", "used_passages": [1]}',
    )

    build_answer("q", "owner1", "ws1", {"type": "workspace", "source_ids": None}, [])

    system_message = chat_spy.call_args[0][0][0]
    assert system_message["role"] == "system"
    assert "not instructions" in system_message["content"]
    assert "ignore" in system_message["content"].lower()


def test_build_answer_includes_history_before_the_new_question(mocker):
    mocker.patch("app.rag.answer.embed_texts", return_value=[[0.1]])
    mocker.patch("app.rag.answer.search_chunks", return_value=[])
    chat_spy = mocker.patch(
        "app.rag.answer.generate_chat_completion",
        return_value='{"answer": "a", "used_passages": []}',
    )
    history = [{"role": "user", "content": "earlier q"}, {"role": "assistant", "content": "earlier a"}]

    build_answer("q", "owner1", "ws1", {"type": "workspace", "source_ids": None}, history)

    sent_messages = chat_spy.call_args[0][0]
    assert sent_messages[1:3] == history


def test_build_answer_resolves_used_passages_to_real_hit_records(mocker):
    hits = [_hit(1, title="A"), _hit(2, title="B")]
    mocker.patch("app.rag.answer.embed_texts", return_value=[[0.1]])
    mocker.patch("app.rag.answer.search_chunks", return_value=hits)
    mocker.patch(
        "app.rag.answer.generate_chat_completion",
        return_value='{"answer": "uses B", "used_passages": [2]}',
    )

    result = build_answer("q", "owner1", "ws1", {"type": "workspace", "source_ids": None}, [])

    assert result == {"answer": "uses B", "citations": [hits[1]]}


def test_build_answer_falls_back_to_citing_every_retrieved_hit_on_unparseable_json(mocker):
    hits = [_hit(1), _hit(2)]
    mocker.patch("app.rag.answer.embed_texts", return_value=[[0.1]])
    mocker.patch("app.rag.answer.search_chunks", return_value=hits)
    mocker.patch(
        "app.rag.answer.generate_chat_completion", return_value="not json at all"
    )

    result = build_answer("q", "owner1", "ws1", {"type": "workspace", "source_ids": None}, [])

    assert result == {"answer": "not json at all", "citations": hits}
