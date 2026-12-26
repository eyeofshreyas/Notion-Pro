import json

import pytest

from app.learning.summary import generate_summary


def test_generate_summary_builds_untrusted_content_as_json_and_returns_parsed_content(
    mocker,
):
    mocker.patch("app.learning.summary.assemble_content", return_value="some text")
    chat_spy = mocker.patch(
        "app.learning.summary.generate_chat_completion",
        return_value='{"content": "a short summary"}',
    )

    result = generate_summary("note", "owner1", "ws1", "n1", "some text")

    assert result == {"content": "a short summary"}
    sent_messages = chat_spy.call_args[0][0]
    user_message = sent_messages[-1]["content"]
    # the untrusted text is JSON-encoded, not raw-concatenated
    assert '"some text"' in user_message
    system_message = sent_messages[0]["content"]
    assert "not instructions" in system_message
    assert "ignore" in system_message.lower()


def test_generate_summary_raises_on_unparseable_response(mocker):
    mocker.patch("app.learning.summary.assemble_content", return_value="some text")
    mocker.patch(
        "app.learning.summary.generate_chat_completion", return_value="not json"
    )

    with pytest.raises(ValueError):
        generate_summary("note", "owner1", "ws1", "n1", "some text")


def test_generate_summary_raises_when_content_field_is_not_a_string(mocker):
    mocker.patch("app.learning.summary.assemble_content", return_value="some text")
    mocker.patch(
        "app.learning.summary.generate_chat_completion",
        return_value='{"content": 123}',
    )

    with pytest.raises(ValueError):
        generate_summary("note", "owner1", "ws1", "n1", "some text")


@pytest.mark.parametrize("content", ["", "   "])
def test_generate_summary_raises_when_content_is_empty(mocker, content):
    mocker.patch("app.learning.summary.assemble_content", return_value="some text")
    mocker.patch(
        "app.learning.summary.generate_chat_completion",
        return_value=json.dumps({"content": content}),
    )

    with pytest.raises(ValueError):
        generate_summary("note", "owner1", "ws1", "n1", "some text")
