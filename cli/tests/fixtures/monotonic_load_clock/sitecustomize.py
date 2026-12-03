"""Have Beancount time each load on the monotonic clock (w1/462).

Put on a child's `PYTHONPATH` by the cache tests that slow a load with a ledger
plugin; see `MONOTONIC_LOAD_CLOCK` in `tests/conftest.py`. Only the clock the
loader reads changes: the threshold and the caching decision stay upstream's.
"""

import time
import types

try:
    from beancount import loader
except ImportError:
    pass
else:
    loader.time = types.SimpleNamespace(time=time.monotonic)
