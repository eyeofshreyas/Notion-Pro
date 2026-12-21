import pytest
from fastapi.testclient import TestClient

from app.api.health import get_qdrant_client
from app.main import app


class _FakeOkClient:
    def get(self, path):
        class _Response:
            def raise_for_status(self):
                pass

        return _Response()


class _FakeDownClient:
    def get(self, path):
        raise RuntimeError("qdrant unreachable")


@pytest.fixture
def client_with_fake_qdrant_ok():
    app.dependency_overrides[get_qdrant_client] = lambda: _FakeOkClient()
    try:
        yield TestClient(app)
    finally:
        app.dependency_overrides.clear()


@pytest.fixture
def client_with_fake_qdrant_down():
    app.dependency_overrides[get_qdrant_client] = lambda: _FakeDownClient()
    try:
        yield TestClient(app)
    finally:
        app.dependency_overrides.clear()


def test_health_ok_when_qdrant_reachable(client_with_fake_qdrant_ok):
    res = client_with_fake_qdrant_ok.get("/health")
    assert res.status_code == 200
    assert res.json()["status"] == "ok"


def test_health_degraded_when_qdrant_unreachable(client_with_fake_qdrant_down):
    res = client_with_fake_qdrant_down.get("/health")
    assert res.status_code == 503
    assert res.json()["status"] == "degraded"
