import pytest

from app.learning.concepts import generate_concepts


def test_generate_concepts_returns_parsed_concepts(mocker):
    mocker.patch("app.learning.concepts.assemble_content", return_value="text")
    mocker.patch(
        "app.learning.concepts.generate_chat_completion",
        return_value=(
            '{"concepts": [{"term": "T1", "explanation": "E1"}, '
            '{"term": "T2", "explanation": "E2"}]}'
        ),
    )

    result = generate_concepts("note", "owner1", "ws1", "n1", "text")

    assert result == {
        "concepts": [
            {"term": "T1", "explanation": "E1"},
            {"term": "T2", "explanation": "E2"},
        ]
    }


def test_generate_concepts_encodes_untrusted_content_as_json_not_raw_text(mocker):
    mocker.patch("app.learning.concepts.assemble_content", return_value="some text")
    chat_spy = mocker.patch(
        "app.learning.concepts.generate_chat_completion",
        return_value='{"concepts": []}',
    )

    generate_concepts("note", "owner1", "ws1", "n1", "some text")

    sent_messages = chat_spy.call_args[0][0]
    user_message = sent_messages[-1]["content"]
    assert '"some text"' in user_message  # JSON-encoded, not raw-concatenated
    system_message = sent_messages[0]["content"]
    assert "not instructions" in system_message
    assert "ignore" in system_message.lower()


def test_generate_concepts_requests_a_higher_output_token_cap(mocker):
    mocker.patch("app.learning.concepts.assemble_content", return_value="text")
    chat_spy = mocker.patch(
        "app.learning.concepts.generate_chat_completion",
        return_value='{"concepts": []}',
    )

    generate_concepts("note", "owner1", "ws1", "n1", "text")

    assert chat_spy.call_args.kwargs["max_output_tokens"] == 1500


def test_generate_concepts_drops_malformed_items_without_failing(mocker):
    mocker.patch("app.learning.concepts.assemble_content", return_value="text")
    mocker.patch(
        "app.learning.concepts.generate_chat_completion",
        return_value=(
            '{"concepts": [{"term": "T1", "explanation": "E1"}, '
            '{"term": "no explanation"}, "garbage"]}'
        ),
    )

    result = generate_concepts("note", "owner1", "ws1", "n1", "text")

    assert result == {"concepts": [{"term": "T1", "explanation": "E1"}]}


def test_generate_concepts_raises_on_unparseable_response(mocker):
    mocker.patch("app.learning.concepts.assemble_content", return_value="text")
    mocker.patch(
        "app.learning.concepts.generate_chat_completion", return_value="not json"
    )

    with pytest.raises(ValueError):
        generate_concepts("note", "owner1", "ws1", "n1", "text")
