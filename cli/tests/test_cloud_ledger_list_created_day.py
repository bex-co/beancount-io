"""`bea cloud ledger list` shows CREATED as the reader's day, not the UTC one (w1/547).

The server's `createdAt` is UTC. The column was its first ten characters, so
a ledger created at 22:50 on 2026-11-02 in California listed as 2026-11-03,
while `add` and `init` read a calendar date as the user's own day.
"""

from __future__ import annotations

import json
import time
from collections.abc import Callable, Iterator

import pytest
from pytest_httpx import HTTPXMock
from typer.testing import CliRunner

from cli.main import app

runner = CliRunner()

# 22:50 on 2026-11-02 and 21:20 on 2025-11-25 in Los Angeles; 08:30 on
# 2026-11-03 in Tokyo, where a morning is still yesterday in UTC.
STAMPS = ["2026-11-03T06:50:05Z", "2025-11-26T05:20:33Z", "2026-11-02T23:30:00Z"]


@pytest.fixture
def time_zone(monkeypatch: pytest.MonkeyPatch) -> Iterator[Callable[[str], None]]:
    """Switch the process time zone for one test, restoring it afterwards."""
    if not hasattr(time, "tzset"):
        pytest.skip("time.tzset is POSIX-only")

    def switch(zone: str) -> None:
        monkeypatch.setenv("TZ", zone)
        time.tzset()

    yield switch
    monkeypatch.undo()
    time.tzset()


def _ledger(index: int, created_at: str) -> dict[str, object]:
    return {
        "id": str(index),
        "name": f"books-{index}",
        "fullName": f"alice/books-{index}",
        "httpUrl": f"https://example.test/alice/books-{index}.git",
        "sshUrl": f"git@example.test:alice/books-{index}.git",
        "private": True,
        "empty": False,
        "createdAt": created_at,
        "updatedAt": created_at,
        "size": index,
    }


def _list(httpx_mock: HTTPXMock, stamps: list[str], *args: str) -> list[str]:
    httpx_mock.add_response(
        method="GET",
        url="https://api.example/api-gateway/v1/ledgers?page=1&limit=50",
        json=[_ledger(index, stamp) for index, stamp in enumerate(stamps, 1)],
    )
    result = runner.invoke(app, [*args, "cloud", "ledger", "list"])
    assert result.exit_code == 0, result.output
    assert result.stderr == ""
    return result.stdout.splitlines()


@pytest.fixture(autouse=True)
def cloud_credentials(logged_in: None, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("BEA_API_URL", "https://api.example")


@pytest.mark.parametrize(
    ("zone", "days"),
    [
        ("America/Los_Angeles", ["2026-11-02", "2025-11-25", "2026-11-02"]),
        ("UTC", ["2026-11-03", "2025-11-26", "2026-11-02"]),
        ("Asia/Tokyo", ["2026-11-03", "2025-11-26", "2026-11-03"]),
    ],
)
def test_created_is_the_day_in_the_readers_time_zone(
    httpx_mock: HTTPXMock, time_zone: Callable[[str], None], zone: str, days: list[str]
) -> None:
    time_zone(zone)

    lines = _list(httpx_mock, STAMPS)

    assert lines[0].split() == ["NAME", "FULLNAME", "PRIVATE", "CREATED"]
    assert [line.split() for line in lines[2:]] == [
        [f"books-{index}", f"alice/books-{index}", "yes", day] for index, day in enumerate(days, 1)
    ]


def test_json_keeps_the_servers_timestamp(httpx_mock: HTTPXMock, time_zone: Callable[[str], None]) -> None:
    time_zone("America/Los_Angeles")

    envelope = json.loads("\n".join(_list(httpx_mock, STAMPS, "--json")))

    assert [row["created_at"] for row in envelope["data"]] == STAMPS


def test_show_keeps_the_servers_timestamp(httpx_mock: HTTPXMock, time_zone: Callable[[str], None]) -> None:
    time_zone("America/Los_Angeles")
    httpx_mock.add_response(
        method="GET", url="https://api.example/api-gateway/v1/ledgers/alice/books-1", json=_ledger(1, STAMPS[0])
    )

    result = runner.invoke(app, ["cloud", "ledger", "show", "alice/books-1"])

    assert result.exit_code == 0, result.output
    assert "created_at: 2026-11-03T06:50:05Z\n" in result.stdout


def test_a_value_that_is_no_timestamp_is_listed_as_given(
    httpx_mock: HTTPXMock, time_zone: Callable[[str], None]
) -> None:
    time_zone("America/Los_Angeles")

    lines = _list(httpx_mock, ["sometime in November", STAMPS[0]])

    assert lines[2].split()[-3:] == ["sometime", "in", "November"]
    assert lines[3].split()[-1] == "2026-11-02"


@pytest.mark.parametrize(
    ("stamp", "day"),
    [
        # An offset other than Z names the same instant.
        ("2026-11-03T15:50:05+09:00", "2026-11-02"),
        ("2026-11-03T06:50:05.123456Z", "2026-11-02"),
        # No offset names no instant: the stamp's own day, as before.
        ("2026-11-03T06:50:05", "2026-11-03"),
        ("2026-11-03", "2026-11-03"),
        # Outside the platform clock's range once converted: still a day, not a crash.
        ("0001-01-01T00:00:00Z", "0001-01-01"),
        ("", ""),
        ("None", "None"),
    ],
)
def test_local_day_edges(time_zone: Callable[[str], None], stamp: str, day: str) -> None:
    from cli.output import local_day

    time_zone("America/Los_Angeles")

    assert local_day(stamp) == day
