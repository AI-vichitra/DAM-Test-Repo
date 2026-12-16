from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from backend.api import (
    access,
    audit,
    auth,
    collections,
    favourites,
    files,
    folders,
    invites,
    nomenclature,
    orgs,
    search,
    shares,
    structure,
    superadmin,
    users,
)
from backend.config import settings
from backend.database import Base, engine


@asynccontextmanager
async def lifespan(_app: FastAPI):
    Base.metadata.create_all(bind=engine)
    yield


def create_app() -> FastAPI:
    app = FastAPI(
        title="DAM V2 — Phase 1 API",
        version="1.0.0",
        description="Governed Digital Asset Management backend (Phase 1: Storage, Structure, Access, Search, Sharing)",
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=[settings.FRONTEND_URL, "http://localhost:3000", "http://localhost:5173", "http://localhost:8501"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.get("/api/health")
    def health():
        return {"status": "ok", "service": settings.APP_NAME}

    app.include_router(auth.router)
    app.include_router(superadmin.router)
    app.include_router(orgs.router)
    app.include_router(structure.router)
    app.include_router(invites.router)
    app.include_router(users.router)
    app.include_router(access.router)
    app.include_router(nomenclature.router)
    app.include_router(files.router)
    app.include_router(folders.router)
    app.include_router(search.router)
    app.include_router(favourites.router)
    app.include_router(collections.router)
    app.include_router(shares.router)
    app.include_router(audit.router)
    return app


app = create_app()
