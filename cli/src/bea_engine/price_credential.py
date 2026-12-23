"""The bearer the frontend relays for managed price fetches, held outside the environment.

The helper runs code that is not bea's: a ledger's plugins, a Python importer
configuration, and the programs those start. None of them fetches managed
prices, so `python -m bea_engine` takes the bearer out of the environment
before any of it runs. This prevents accidental exposure, such as a script
that logs its environment; it is no sandbox, since that code runs as the user.

A module of its own because it is imported on every start, and the fetcher's
network modules are needed only by commands that load a ledger.
"""

from __future__ import annotations

import os

ENV = "BEA_MANAGED_PRICE_TOKEN"

_token = ""


def take_from_environment() -> None:
    """Move the relayed bearer from the environment into this module."""
    global _token
    _token = os.environ.pop(ENV, "")


def token() -> str:
    """The bearer taken at start, or an empty string when the frontend relayed none."""
    return _token
