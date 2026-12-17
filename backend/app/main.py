"""FastAPI entrypoint. Dev base URL is http://localhost:8000/api (see api-contract.md)."""

from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.config import cors_origins
from app.db import close_pool
from app.routers import races, simulate


@asynccontextmanager
async def lifespan(_: FastAPI):
    # The connection pool opens lazily on the first query, not here, so a database
    # that's briefly unreachable doesn't stop the server from starting.
    yield
    close_pool()


# A simulate request with the maximum 10 stops is well under 1 KB.
MAX_BODY_BYTES = 32 * 1024


class BodySizeLimit:
    """413 for a request body over MAX_BODY_BYTES, by Content-Length or as it streams in.

    Reads the body up front (it is tiny) and replays it to the app, so a chunked body
    with no Content-Length is held to the limit too.
    """

    def __init__(self, app) -> None:
        self.app = app

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        too_large = JSONResponse({"detail": "Request body too large."}, status_code=413)
        length = dict(scope["headers"]).get(b"content-length", b"0").strip()
        if not length.isdigit() or int(length) > MAX_BODY_BYTES:
            return await too_large(scope, receive, send)
        body, more = b"", True
        while more:
            message = await receive()
            if message["type"] != "http.request":  # client went away
                return
            body += message.get("body", b"")
            more = message.get("more_body", False)
            if len(body) > MAX_BODY_BYTES:
                return await too_large(scope, receive, send)
        replayed = False

        async def replay():
            nonlocal replayed
            if replayed:
                return await receive()
            replayed = True
            return {"type": "http.request", "body": body, "more_body": False}

        await self.app(scope, replay, send)


app = FastAPI(
    title="Strategy Room API",
    description="Re-simulates F1 pit strategies against real past races.",
    version="0.1.0",
    lifespan=lifespan,
)

# Added before CORS so CORS wraps it and a 413 still carries the CORS headers.
app.add_middleware(BodySizeLimit)

# The Vite dev server runs on 5173; `npm run preview` serves builds on 4173.
# CORS_ORIGINS adds deployed origins on top of these.
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:4173",
        "http://127.0.0.1:4173",
        "http://localhost:5174",
        "http://127.0.0.1:5174",
        *cors_origins(),
    ],
    # No cookies or auth headers are used, so no credentialed requests.
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(races.router)
app.include_router(simulate.router)


@app.get("/health", tags=["meta"])
async def health() -> dict[str, str]:
    return {"status": "ok"}
