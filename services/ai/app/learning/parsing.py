import json
import logging

logger = logging.getLogger(__name__)


def parse_tool_response(raw: str, key: str, expected_type: type, label: str) -> object:
    """
    Parse a chat completion's raw JSON-mode string and return the value of
    its `key` field.

    Raises:
        ValueError: If `raw` isn't valid JSON, isn't a JSON object, or
            `key` isn't present with the expected type.
    """
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise ValueError(f"Unparseable {label} response") from exc

    if not isinstance(parsed, dict) or not isinstance(parsed.get(key), expected_type):
        raise ValueError(f"Unparseable {label} response")

    return parsed[key]


def keep_valid_items(
    raw_items: list, fields: tuple[str, str], cap: int, label: str
) -> list[dict]:
    """
    Filter `raw_items` down to well-formed dicts (both `fields` present as
    non-empty strings), cap the result at `cap` items, and log a warning
    naming `label` for anything dropped.
    """
    field_a, field_b = fields
    valid = [
        {field_a: item[field_a], field_b: item[field_b]}
        for item in raw_items
        if isinstance(item, dict)
        and isinstance(item.get(field_a), str)
        and item.get(field_a)
        and isinstance(item.get(field_b), str)
        and item.get(field_b)
    ]
    kept = valid[:cap]
    dropped = len(raw_items) - len(kept)
    if dropped:
        logger.warning(
            "Dropped %d %s item(s) (malformed or over the %d-item cap) "
            "from chat completion response",
            dropped,
            label,
            cap,
        )
    return kept
