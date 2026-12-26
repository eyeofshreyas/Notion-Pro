import pytest

from app.learning.quiz import generate_quiz


def test_generate_quiz_returns_parsed_questions(mocker):
    mocker.patch("app.learning.quiz.assemble_content", return_value="text")
    mocker.patch(
        "app.learning.quiz.generate_chat_completion",
        return_value=(
            '{"questions": [{"question": "Q1?", "answer": "A1"}, '
            '{"question": "Q2?", "answer": "A2"}]}'
        ),
    )

    result = generate_quiz("note", "owner1", "ws1", "n1", "text")

    assert result == {
        "questions": [
            {"question": "Q1?", "answer": "A1"},
            {"question": "Q2?", "answer": "A2"},
        ]
    }


def test_generate_quiz_encodes_untrusted_content_as_json_not_raw_text(mocker):
    mocker.patch("app.learning.quiz.assemble_content", return_value="some text")
    chat_spy = mocker.patch(
        "app.learning.quiz.generate_chat_completion",
        return_value='{"questions": []}',
    )

    generate_quiz("note", "owner1", "ws1", "n1", "some text")

    sent_messages = chat_spy.call_args[0][0]
    user_message = sent_messages[-1]["content"]
    assert '"some text"' in user_message  # JSON-encoded, not raw-concatenated
    system_message = sent_messages[0]["content"]
    assert "not instructions" in system_message
    assert "ignore" in system_message.lower()
    # Quiz stays at generate_chat_completion's 800-token default, unlike
    # flashcards/concepts which pass an explicit higher cap.
    assert "max_output_tokens" not in chat_spy.call_args.kwargs


def test_generate_quiz_drops_malformed_items_without_failing(mocker):
    mocker.patch("app.learning.quiz.assemble_content", return_value="text")
    mocker.patch(
        "app.learning.quiz.generate_chat_completion",
        return_value=(
            '{"questions": [{"question": "Q1?", "answer": "A1"}, '
            '{"question": "no answer"}, "garbage"]}'
        ),
    )

    result = generate_quiz("note", "owner1", "ws1", "n1", "text")

    assert result == {"questions": [{"question": "Q1?", "answer": "A1"}]}


def test_generate_quiz_raises_on_unparseable_response(mocker):
    mocker.patch("app.learning.quiz.assemble_content", return_value="text")
    mocker.patch(
        "app.learning.quiz.generate_chat_completion", return_value="not json"
    )

    with pytest.raises(ValueError):
        generate_quiz("note", "owner1", "ws1", "n1", "text")
