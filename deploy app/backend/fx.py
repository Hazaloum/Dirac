"""
fx.py — live exchange rates for showing AED forecasts in USD / EUR.

Rates come from open.er-api.com (free, no key, updated once a day), as
"1 AED = x <currency>". Cached per process for an hour; if the source is
down the last good rates are served, and with none yet only USD is given,
from the AED peg (1 USD = 3.6725 AED).
"""
from __future__ import annotations

import json
import threading
import time
import urllib.request
from datetime import datetime, timezone

SOURCE = "https://open.er-api.com/v6/latest/AED"
CURRENCIES = ("AED", "USD", "EUR")
CACHE_SECONDS = 3600
USD_PEG = 3.6725  # AED per USD, fixed by the UAE Central Bank

_lock = threading.Lock()
_cache: dict = {"at": 0.0, "data": None}


def _fetch() -> dict:
    with urllib.request.urlopen(SOURCE, timeout=10) as r:
        body = json.loads(r.read())
    if body.get("result") != "success":
        raise ValueError(f"rate source said {body.get('result')!r}")
    rates = {c: float(body["rates"][c]) for c in CURRENCIES}
    updated = datetime.fromtimestamp(body["time_last_update_unix"], tz=timezone.utc)
    return {"rates": rates, "updated": updated.isoformat(), "live": True, "source": "open.er-api.com"}


def rates() -> dict:
    """{rates: {AED: 1, USD: …, EUR: …}, updated, live, source} — 1 AED in each currency."""
    with _lock:
        if _cache["data"] and time.time() - _cache["at"] < CACHE_SECONDS:
            return _cache["data"]
        try:
            _cache["data"], _cache["at"] = _fetch(), time.time()
        except Exception as e:
            if _cache["data"]:
                return {**_cache["data"], "stale": str(e)}
            return {"rates": {"AED": 1.0, "USD": 1 / USD_PEG}, "updated": None, "live": False,
                    "source": "AED peg", "error": str(e)}
        return _cache["data"]
