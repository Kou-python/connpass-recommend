"""tests/test_fetch.py — fetch_events のレート制限・リトライ・ページネーションテスト。"""
from __future__ import annotations

from unittest.mock import MagicMock, patch

import pytest
import requests

from scripts.fetch import MAX_RETRIES, REQUEST_INTERVAL_SECONDS, fetch_events


def _make_response(
    payload: dict | None = None,
    status_code: int = 200,
    headers: dict | None = None,
) -> MagicMock:
    resp = MagicMock()
    resp.status_code = status_code
    resp.headers = headers or {}
    resp.json.return_value = payload or {}
    if status_code >= 400:
        err = requests.exceptions.HTTPError(f"HTTP {status_code}", response=resp)
        resp.raise_for_status.side_effect = err
    else:
        resp.raise_for_status = MagicMock()
    return resp


class TestFetchEvents:
    @patch("scripts.fetch.time.sleep")
    @patch("scripts.fetch.requests.get")
    def test_single_day_no_sleep(self, mock_get: MagicMock, mock_sleep: MagicMock):
        """1日分・1ページならスリープせずに終了する。"""
        mock_get.return_value = _make_response({
            "events": [{"id": 1, "title": "Event 1"}],
            "results_returned": 1,
            "results_available": 1,
        })

        result = fetch_events("dummy-key", days=1)

        assert [e["id"] for e in result] == [1]
        mock_sleep.assert_not_called()

    @patch("scripts.fetch.time.sleep")
    @patch("scripts.fetch.requests.get")
    def test_sleeps_interval_between_days_and_pages(
        self, mock_get: MagicMock, mock_sleep: MagicMock
    ):
        """複数日・複数ページのリクエスト間にのみ REQUEST_INTERVAL_SECONDS スリープする。"""
        mock_get.side_effect = [
            _make_response({
                "events": [{"id": 1}],
                "results_returned": 1,
                "results_available": 2,
            }),
            _make_response({
                "events": [{"id": 2}],
                "results_returned": 1,
                "results_available": 2,
            }),
            _make_response({
                "events": [{"id": 2}, {"id": 3}],
                "results_returned": 2,
                "results_available": 2,
            }),
        ]

        result = fetch_events("dummy-key", days=2)

        assert {e["id"] for e in result} == {1, 2, 3}
        assert mock_sleep.call_count == 2
        mock_sleep.assert_called_with(REQUEST_INTERVAL_SECONDS)

    @patch("scripts.fetch.time.sleep")
    @patch("scripts.fetch.requests.get")
    def test_retries_on_429_and_succeeds(
        self, mock_get: MagicMock, mock_sleep: MagicMock
    ):
        """429 発生時は待機してリトライし、成功レスポンスを返す。"""
        mock_get.side_effect = [
            _make_response(status_code=429, headers={"Retry-After": "20"}),
            _make_response({
                "events": [{"id": 10}],
                "results_returned": 1,
                "results_available": 1,
            }),
        ]

        result = fetch_events("dummy-key", days=1)

        assert [e["id"] for e in result] == [10]
        mock_sleep.assert_called_once_with(20.0)

    @patch("scripts.fetch.time.sleep")
    @patch("scripts.fetch.requests.get")
    def test_raises_after_429_retries_exhausted(
        self, mock_get: MagicMock, mock_sleep: MagicMock
    ):
        """429 が MAX_RETRIES を超えて続いた場合は HTTPError を送出する。"""
        mock_get.side_effect = [
            _make_response(status_code=429) for _ in range(MAX_RETRIES + 1)
        ]

        with pytest.raises(requests.exceptions.HTTPError):
            fetch_events("dummy-key", days=1)

        assert mock_get.call_count == MAX_RETRIES + 1
        assert mock_sleep.call_count == MAX_RETRIES

    @patch("scripts.fetch.time.sleep")
    @patch("scripts.fetch.requests.get")
    def test_raises_immediately_on_401(
        self, mock_get: MagicMock, mock_sleep: MagicMock
    ):
        """401 など 429 以外のエラーはリトライせず即座に HTTPError を送出する。"""
        mock_get.return_value = _make_response(status_code=401)

        with pytest.raises(requests.exceptions.HTTPError):
            fetch_events("dummy-key", days=1)

        mock_get.assert_called_once()
        mock_sleep.assert_not_called()
