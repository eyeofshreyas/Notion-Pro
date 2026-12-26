import json
import logging

from app.core.logging import configure_logging


def test_configure_logging_emits_one_json_line_per_record(capsys):
    configure_logging("INFO")
    logging.getLogger("app.test").warning("something happened")

    captured = capsys.readouterr()
    line = captured.err.strip().splitlines()[-1]
    parsed = json.loads(line)
    assert parsed["level"] == "WARNING"
    assert parsed["name"] == "app.test"
    assert parsed["message"] == "something happened"
