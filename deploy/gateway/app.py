"""Mark deployment gateway.

- Accounts: fastapi-users (ready-made register / login / logout with a `user` table in Postgres).
- Tenancy: every account gets its own container running the Mark backend, with its own
  volume for that user's sessions, workflows and drawings. The gateway starts it on login,
  proxies the user's `/api/*` calls to it, and stops it after a period of inactivity.
- Serves the built frontend.
"""

from __future__ import annotations

import asyncio
import logging
import mimetypes
import os
import time
import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import AsyncGenerator

import docker
import httpx
from docker.errors import APIError, NotFound
from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from fastapi_users import BaseUserManager, FastAPIUsers, UUIDIDMixin, schemas
from fastapi_users.authentication import AuthenticationBackend, CookieTransport, JWTStrategy
from fastapi_users.db import SQLAlchemyBaseUserTableUUID, SQLAlchemyUserDatabase
from sqlalchemy import DateTime, ForeignKey, String, func, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

mimetypes.add_type("text/javascript", ".mjs")
mimetypes.add_type("application/wasm", ".wasm")
mimetypes.add_type("application/octet-stream", ".data")
mimetypes.add_type("application/octet-stream", ".onnx")

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("mark.gateway")

DATABASE_URL = os.environ["DATABASE_URL"]
AUTH_SECRET = os.environ["AUTH_SECRET"]
CONTAINER_SOCKET = os.getenv("CONTAINER_SOCKET", "unix:///run/container.sock")
TENANT_IMAGE = os.getenv("TENANT_IMAGE", "localhost/mark-tenant:latest")
TENANT_NETWORK = os.getenv("TENANT_NETWORK", "mark-net")
TENANT_PORT = int(os.getenv("TENANT_PORT", "8001"))
TENANT_MEMORY = os.getenv("TENANT_MEMORY", "512m")
TENANT_IDLE_MINUTES = float(os.getenv("TENANT_IDLE_MINUTES", "30"))
TENANT_ENV_KEYS = [key.strip() for key in os.getenv(
    "TENANT_ENV_KEYS",
    "JARVIS_LLM_PROVIDER,GEMINI_API_KEY,GEMINI_MODEL,OPENROUTER_API_KEY,OPENROUTER_URL,OPENROUTER_MODEL,JARVIS_LLM_MODEL,ELEVENLABS_API_KEY,STT_PROVIDER,ELEVENLABS_STT_MODEL",
).split(",") if key.strip()]
MAX_USERS = int(os.getenv("MAX_USERS", "50"))
SIGNUP_CODE = os.getenv("SIGNUP_CODE", "").strip()
COOKIE_SECURE = os.getenv("COOKIE_SECURE", "true").lower() != "false"
STATIC_DIR = Path(os.getenv("STATIC_DIR", "/app/static"))


# ---------------------------------------------------------------- database
class Base(DeclarativeBase):
    pass


class User(SQLAlchemyBaseUserTableUUID, Base):
    pass


class Tenant(Base):
    """One private container (and data volume) per user."""

    __tablename__ = "tenant"
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("user.id", ondelete="CASCADE"), primary_key=True)
    container_name: Mapped[str] = mapped_column(String(80), unique=True)
    volume_name: Mapped[str] = mapped_column(String(100), unique=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    last_started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


engine = create_async_engine(DATABASE_URL, pool_pre_ping=True)
session_maker = async_sessionmaker(engine, expire_on_commit=False)


async def get_session() -> AsyncGenerator[AsyncSession, None]:
    async with session_maker() as session:
        yield session


async def get_user_db(session: AsyncSession = Depends(get_session)):
    yield SQLAlchemyUserDatabase(session, User)


# ---------------------------------------------------------------- accounts
class UserRead(schemas.BaseUser[uuid.UUID]):
    pass


class UserCreate(schemas.BaseUserCreate):
    pass


class UserManager(UUIDIDMixin, BaseUserManager[User, uuid.UUID]):
    reset_password_token_secret = AUTH_SECRET
    verification_token_secret = AUTH_SECRET

    async def validate_password(self, password: str, user) -> None:  # type: ignore[override]
        from fastapi_users.exceptions import InvalidPasswordException

        if len(password) < 8:
            raise InvalidPasswordException(reason="Password must be at least 8 characters.")
        if user.email and user.email.split("@")[0].lower() in password.lower():
            raise InvalidPasswordException(reason="Password must not contain your email name.")


async def get_user_manager(user_db=Depends(get_user_db)):
    yield UserManager(user_db)


cookie_transport = CookieTransport(cookie_name="mark_auth", cookie_max_age=7 * 24 * 3600, cookie_secure=COOKIE_SECURE, cookie_samesite="lax")


def get_jwt_strategy() -> JWTStrategy:
    return JWTStrategy(secret=AUTH_SECRET, lifetime_seconds=7 * 24 * 3600)


auth_backend = AuthenticationBackend(name="cookie", transport=cookie_transport, get_strategy=get_jwt_strategy)
fastapi_users = FastAPIUsers[User, uuid.UUID](get_user_manager, [auth_backend])
current_user = fastapi_users.current_user(active=True)


async def signup_allowed(request: Request, session: AsyncSession = Depends(get_session)) -> None:
    """Demo guard: optional access code and a cap on accounts, so the public URL can't be farmed."""
    if SIGNUP_CODE and request.headers.get("X-Access-Code", "").strip() != SIGNUP_CODE:
        raise HTTPException(status_code=403, detail="A valid access code is required to create an account.")
    count = (await session.execute(select(func.count()).select_from(User))).scalar_one()
    if count >= MAX_USERS:
        raise HTTPException(status_code=403, detail="The demo is full. Please contact the Vocus team.")


# ---------------------------------------------------------------- per-user containers
class TenantManager:
    def __init__(self) -> None:
        self.client = docker.DockerClient(base_url=CONTAINER_SOCKET, timeout=60)
        self.locks: dict[uuid.UUID, asyncio.Lock] = {}
        self.last_seen: dict[str, float] = {}
        self.healthy: set[str] = set()

    @staticmethod
    def names_for(user_id: uuid.UUID) -> tuple[str, str]:
        short = user_id.hex[:12]
        return f"mark-tenant-{short}", f"mark-tenant-{short}-data"

    def _tenant_env(self) -> dict[str, str]:
        env = {key: os.environ[key] for key in TENANT_ENV_KEYS if os.environ.get(key)}
        env["MARK_DATA_DIR"] = "/data"
        return env

    def _ensure_running_sync(self, container_name: str, volume_name: str, user_id: uuid.UUID) -> bool:
        """Returns True when a container had to be created or started."""
        try:
            container = self.client.containers.get(container_name)
        except NotFound:
            log.info("Creating tenant container %s", container_name)
            self.client.containers.run(
                TENANT_IMAGE,
                name=container_name,
                detach=True,
                network=TENANT_NETWORK,
                environment=self._tenant_env(),
                volumes={volume_name: {"bind": "/data", "mode": "rw"}},
                mem_limit=TENANT_MEMORY,
                nano_cpus=1_000_000_000,
                labels={"mark.tenant": "true", "mark.user": str(user_id)},
            )
            return True
        if container.status != "running":
            log.info("Starting tenant container %s", container_name)
            container.start()
            return True
        return False

    def _status_sync(self, container_name: str) -> str:
        try:
            return self.client.containers.get(container_name).status
        except NotFound:
            return "missing"

    async def _wait_healthy(self, container_name: str, timeout: float = 45.0) -> None:
        deadline = time.monotonic() + timeout
        async with httpx.AsyncClient(timeout=3.0) as client:
            while time.monotonic() < deadline:
                try:
                    response = await client.get(f"http://{container_name}:{TENANT_PORT}/api/health")
                    if response.status_code == 200:
                        return
                except httpx.HTTPError:
                    pass
                if await asyncio.to_thread(self._status_sync, container_name) in {"exited", "dead", "missing"}:
                    log.error("Tenant container %s stopped while starting", container_name)
                    break
                await asyncio.sleep(0.5)
        raise HTTPException(status_code=503, detail="Your private workspace is taking too long to start. Please try again.")

    async def ensure(self, user: User, session: AsyncSession) -> str:
        lock = self.locks.setdefault(user.id, asyncio.Lock())
        async with lock:
            tenant = await session.get(Tenant, user.id)
            container_name, volume_name = self.names_for(user.id)
            if tenant is None:
                tenant = Tenant(user_id=user.id, container_name=container_name, volume_name=volume_name)
                session.add(tenant)
            try:
                started = await asyncio.to_thread(self._ensure_running_sync, tenant.container_name, tenant.volume_name, user.id)
            except APIError as error:
                log.exception("Tenant container error for %s", user.id)
                raise HTTPException(status_code=503, detail="Your private workspace could not be started.") from error
            if started:
                tenant.last_started_at = datetime.now(timezone.utc)
            await session.commit()
            self.last_seen[tenant.container_name] = time.monotonic()
            if started or tenant.container_name not in self.healthy:
                await self._wait_healthy(tenant.container_name)
                self.healthy.add(tenant.container_name)
            return tenant.container_name

    def _stop_idle_sync(self) -> None:
        cutoff = time.monotonic() - TENANT_IDLE_MINUTES * 60
        for container in self.client.containers.list(filters={"label": "mark.tenant=true", "status": "running"}):
            seen = self.last_seen.setdefault(container.name, time.monotonic())
            if seen < cutoff:
                log.info("Stopping idle tenant container %s", container.name)
                self.healthy.discard(container.name)
                try:
                    container.stop(timeout=10)
                except APIError:
                    log.warning("Could not stop %s", container.name)

    async def reaper(self) -> None:
        while True:
            await asyncio.sleep(60)
            try:
                await asyncio.to_thread(self._stop_idle_sync)
            except Exception:  # noqa: BLE001 - keep the reaper alive
                log.exception("Idle reaper failed")


tenants = TenantManager()
proxy_client: httpx.AsyncClient | None = None


# ---------------------------------------------------------------- app
@asynccontextmanager
async def lifespan(_app: FastAPI):
    global proxy_client
    for attempt in range(30):
        try:
            async with engine.begin() as connection:
                await connection.run_sync(Base.metadata.create_all)
            break
        except Exception:  # noqa: BLE001 - database may still be starting
            log.info("Waiting for the database (%s)…", attempt + 1)
            await asyncio.sleep(2)
    else:
        raise RuntimeError("Database never became available")
    proxy_client = httpx.AsyncClient(timeout=httpx.Timeout(180.0, connect=10.0))
    reaper = asyncio.create_task(tenants.reaper())
    try:
        yield
    finally:
        reaper.cancel()
        await proxy_client.aclose()


app = FastAPI(title="Mark Gateway", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
app.include_router(fastapi_users.get_auth_router(auth_backend), prefix="/auth")
app.include_router(fastapi_users.get_register_router(UserRead, UserCreate), prefix="/auth", dependencies=[Depends(signup_allowed)])
app.include_router(fastapi_users.get_users_router(UserRead, schemas.BaseUserUpdate), prefix="/auth/users")


@app.get("/healthz")
async def healthz() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/auth/tenant")
async def start_tenant(user: User = Depends(current_user), session: AsyncSession = Depends(get_session)) -> dict[str, str]:
    await tenants.ensure(user, session)
    return {"status": "ready"}


HOP_HEADERS = {"host", "cookie", "content-length", "connection", "keep-alive", "transfer-encoding", "te", "upgrade", "authorization", "proxy-authorization"}
RESPONSE_DROP = {"content-length", "content-encoding", "transfer-encoding", "connection", "keep-alive", "set-cookie"}


@app.api_route("/api/{path:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE"])
async def proxy(path: str, request: Request, user: User = Depends(current_user), session: AsyncSession = Depends(get_session)) -> Response:
    container_name = await tenants.ensure(user, session)
    assert proxy_client is not None
    headers = {key: value for key, value in request.headers.items() if key.lower() not in HOP_HEADERS}
    try:
        upstream = await proxy_client.request(
            request.method,
            f"http://{container_name}:{TENANT_PORT}/api/{path}",
            params=request.query_params,
            content=await request.body(),
            headers=headers,
        )
    except httpx.HTTPError as error:
        tenants.healthy.discard(container_name)
        log.warning("Proxy to %s failed: %s", container_name, error)
        raise HTTPException(status_code=502, detail="Your workspace did not respond. Please try again.") from error
    return Response(
        content=upstream.content,
        status_code=upstream.status_code,
        headers={key: value for key, value in upstream.headers.items() if key.lower() not in RESPONSE_DROP},
    )


if STATIC_DIR.is_dir():
    assets = STATIC_DIR / "assets"
    if assets.is_dir():
        app.mount("/assets", StaticFiles(directory=assets), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    async def frontend(path: str) -> FileResponse:
        candidate = (STATIC_DIR / path).resolve()
        if path and candidate.is_file() and STATIC_DIR.resolve() in candidate.parents:
            return FileResponse(candidate)
        return FileResponse(STATIC_DIR / "index.html", headers={"Cache-Control": "no-store"})
