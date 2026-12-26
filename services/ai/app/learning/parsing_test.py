import pytest

from app.learning.parsing import keep_valid_items, parse_tool_response


def test_parse_tool_response_returns_the_keys_value():
    result = parse_tool_response('{"content": "hello"}', "content", str, "summary")

    assert result == "hello"


def test_parse_tool_response_raises_on_invalid_json():
    with pytest.raises(ValueError):
        parse_tool_response("not json", "content", str, "summary")


def test_parse_tool_response_raises_when_not_a_json_object():
    with pytest.raises(ValueError):
        parse_tool_response("[1, 2]", "content", str, "summary")


def test_parse_tool_response_raises_when_key_is_missing():
    with pytest.raises(ValueError):
        parse_tool_response("{}", "content", str, "summary")


def test_parse_tool_response_raises_when_key_is_the_wrong_type():
    with pytest.raises(ValueError):
        parse_tool_response('{"cards": "not a list"}', "cards", list, "flashcards")


def test_keep_valid_items_filters_malformed_items():
    items = [{"front": "Q1", "back": "A1"}, {"front": "no back"}, "garbage"]

    result = keep_valid_items(items, ("front", "back"), 10, "flashcard")

    assert result == [{"front": "Q1", "back": "A1"}]


def test_keep_valid_items_caps_at_the_given_limit():
    items = [{"front": f"Q{i}", "back": f"A{i}"} for i in range(5)]

    result = keep_valid_items(items, ("front", "back"), 3, "flashcard")

    assert result == items[:3]


def test_keep_valid_items_drops_items_with_empty_field_values():
    items = [{"front": "Q1", "back": ""}, {"front": "", "back": "A2"}]

    result = keep_valid_items(items, ("front", "back"), 10, "flashcard")

    assert result == []
