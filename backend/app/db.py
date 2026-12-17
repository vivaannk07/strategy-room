"""Postgres connection helpers.

Deliberately synchronous. The ingest path is a lazy, one-off cache fill rather than
something on the hot request path, and psycopg's async mode needs a non-default
event loop policy on Windows. FastAPI routes should call into ingest via
`fastapi.concurrency.run_in_threadpool` rather than awaiting it directly.

Connections come from a pool. The database is remote (Neon, us-east-2), where opening
a fresh connection costs ~1.4s against ~0.4s for a query - so on a read path that is
otherwise a handful of indexed lookups, connection setup was the entire response time.
The pool is created lazily so importing this module never touches the network, which
keeps the CLI scripts and tests cheap.
"""

from __future__ import annotations

import logging
from contextlib import contextmanager
from functools import lru_cache
from typing import Callable, Iterator, TypeVar

import psycopg
from psycopg_pool import ConnectionPool

from app.config import database_url

# Tables the cache owns, in dependency order (parents first).
CACHE_TABLES = ("drivers", "races", "race_results", "laps", "pit_stops")

# Sized for uvicorn's default threadpool rather than for load: every DB call runs in a
# worker thread, so the pool only needs to cover the threads that can be busy at once.
POOL_MIN_SIZE = 1
POOL_MAX_SIZE = 8
# Retire idle connections well before the server hangs up on them. This replaces a
# per-checkout liveness ping, which would be free on a local database but costs a full
# round trip (~0.4s here) on every single request against a remote one.
POOL_MAX_IDLE_SECONDS = 120.0
# Neon suspends an idle compute after 5 minutes, which kills every open connection.
# A connection is retired when it goes back to the pool past this age, so none outlives
# a suspend by much; one that was already dead is caught by `run`'s retry.
POOL_MAX_LIFETIME_SECONDS = 240.0

logger = logging.getLogger(__name__)
T = TypeVar("T")


@lru_cache
def pool() -> ConnectionPool:
    """The process-wide connection pool, opened on first use."""
    return ConnectionPool(
        database_url(),
        min_size=POOL_MIN_SIZE,
        max_size=POOL_MAX_SIZE,
        max_idle=POOL_MAX_IDLE_SECONDS,
        max_lifetime=POOL_MAX_LIFETIME_SECONDS,
        # Don't block startup on the first connection; the first caller waits instead.
        open=True,
    )


def close_pool() -> None:
    """Shut the pool down. Called from the FastAPI lifespan; a no-op if never opened."""
    if pool.cache_info().currsize:
        pool().close()
        pool.cache_clear()


@contextmanager
def connect() -> Iterator[psycopg.Connection]:
    """Check out a pooled connection, committing on clean exit and rolling back on error."""
    with pool().connection() as conn:
        yield conn


def run(fn: Callable[..., T], *args) -> T:
    """`fn(conn, *args)` on a pooled connection, retried once if the connection was dead.

    A pooled connection the server closed while it sat idle (a Neon suspend, a dropped
    TCP session) only fails when it is next used, with psycopg.OperationalError. Pool
    errors (PoolTimeout, PoolClosed) subclass it. On one, the pool's idle connections are
    checked and the broken ones replaced, and `fn` runs again on a fresh connection.
    That costs a round trip per idle connection, but only after a failure: there is no
    ping on the normal path. Only for reads and idempotent writes.
    """
    try:
        with connect() as conn:
            return fn(conn, *args)
    except psycopg.errors.QueryCanceled:
        raise  # a statement timeout, not a dead connection: running it again won't help
    except psycopg.OperationalError as exc:
        logger.warning("database call failed, retrying on a fresh connection: %s", exc)
        pool().check()
    with connect() as conn:
        return fn(conn, *args)


def missing_tables(conn: psycopg.Connection) -> list[str]:
    """Which of the cache tables don't exist yet - i.e. schema.sql hasn't been run."""
    with conn.cursor() as cur:
        cur.execute(
            "SELECT table_name FROM information_schema.tables "
            "WHERE table_schema = current_schema() AND table_name = ANY(%s)",
            (list(CACHE_TABLES),),
        )
        present = {row[0] for row in cur.fetchall()}
    return [name for name in CACHE_TABLES if name not in present]
