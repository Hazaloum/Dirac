"""
registry_counts.py — the MOHAP / UPP counts shown on molecule cards, from the master registry.

A count = company groups with an active registration of exactly this molecule or
combination (SQL `registry_uae_counts`): MOHAP = registry `ae_mohap`, UPP = `ae_doh`
(UPP is DoH Abu Dhabi's drug list). The registry matches ingredients to INNs, so
"AMLODIPINE" no longer counts amlodipine combinations and "ESTRADIOL" no longer counts
ethinylestradiol, and companies spelt several ways count once.

Resolving a name costs ~25 ms in SQL, so counts are worked out for every IQVIA
molecule in the background at startup and refreshed every 6 hours, kept in memory.
`counts(name)` returns (mohap, upp), or None when the registry has no key for the
name (e.g. IQVIA's lumped "IRON FERRIC") or the cache isn't ready and the live call
fails — callers then keep the old text-match counts.
"""
from __future__ import annotations

import logging
import threading
import time
from concurrent.futures import ThreadPoolExecutor

from supabase_client import get_client

logger = logging.getLogger(__name__)

CHUNK = 15             # names per SQL call (~0.4 s each)
WORKERS = 4
REFRESH_SECONDS = 6 * 3600

_cache: dict[str, tuple[int, int] | None] = {}   # upper-case name -> (mohap, upp) | None (no key)
_lock = threading.Lock()


def _fetch(names: list[str]) -> dict[str, tuple[int, int] | None]:
    rows = get_client().rpc("registry_uae_counts", {"p_names": names}).execute().data or []
    out: dict[str, tuple[int, int] | None] = {}
    for r in rows:
        key = str(r["name"]).upper()
        if r.get("combo_key") is None or r.get("mohap_groups") is None:
            out[key] = None
        else:
            out[key] = (int(r["mohap_groups"]), int(r.get("upp_groups") or 0))
    return out


def prefetch(names: list[str]) -> None:
    """Fill the cache for these names (chunked, in parallel). Errors are logged, not raised."""
    todo = sorted({n.strip().upper() for n in names if n and n.strip()})
    chunks = [todo[i:i + CHUNK] for i in range(0, len(todo), CHUNK)]
    if not chunks:
        return

    def run(chunk: list[str]) -> None:
        try:
            got = _fetch(chunk)
        except Exception as e:  # noqa: BLE001 — one bad chunk mustn't stop the rest
            logger.warning("registry_uae_counts failed for %d names: %s", len(chunk), e)
            return
        with _lock:
            _cache.update(got)

    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        list(pool.map(run, chunks))


def counts(name: str) -> tuple[int, int] | None:
    key = (name or "").strip().upper()
    if not key:
        return None
    with _lock:
        if key in _cache:
            return _cache[key]
    prefetch([key])
    with _lock:
        return _cache.get(key)


def start_background_refresh(molecules: list[str]) -> None:
    """Warm the cache for every IQVIA molecule now, then every REFRESH_SECONDS."""
    def loop() -> None:
        while True:
            t = time.time()
            prefetch(molecules)
            with _lock:
                n = len(_cache)
            logger.info("registry counts: %d names cached in %.0f s", n, time.time() - t)
            time.sleep(REFRESH_SECONDS)

    threading.Thread(target=loop, name="registry-counts", daemon=True).start()
