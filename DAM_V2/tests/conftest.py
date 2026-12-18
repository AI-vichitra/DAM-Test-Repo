import os
from pathlib import Path
import sys
import pytest
from fastapi.testclient import TestClient

DAM_V2_ROOT = Path(__file__).resolve().parent.parent
if str(DAM_V2_ROOT) not in sys.path:
    sys.path.insert(0, str(DAM_V2_ROOT))


@pytest.fixture(scope="function")
def client(tmp_path: Path):
    db_file = tmp_path / "test_dam.db"
    storage_dir = tmp_path / "storage"

    os.environ["DATABASE_URL"] = f"sqlite:///{db_file.as_posix()}"
    os.environ["LOCAL_STORAGE_PATH"] = str(storage_dir)
    os.environ["APP_ENV"] = "test"

    # Re-bind settings & engine for isolated test database
    from sqlalchemy import create_engine, event
    from sqlalchemy.orm import sessionmaker
    from backend import config, database, main
    from backend.core.mailer import DEV_OUTBOX
    from backend.api import auth as auth_api, superadmin as superadmin_api

    DEV_OUTBOX.clear()
    auth_api._invite_attempts.clear_all()
    superadmin_api._superadmin_attempts.clear_all()
    config.settings.DATABASE_URL = os.environ["DATABASE_URL"]
    config.settings.LOCAL_STORAGE_PATH = os.environ["LOCAL_STORAGE_PATH"]
    config.settings.APP_ENV = "test"
    config.settings.SMTP_HOST = ""

    test_engine = create_engine(
        config.settings.DATABASE_URL,
        connect_args={"check_same_thread": False},
        future=True,
    )

    @event.listens_for(test_engine, "connect")
    def _pragma(dbapi_connection, _record):
        cur = dbapi_connection.cursor()
        cur.execute("PRAGMA foreign_keys=ON;")
        cur.close()

    database.engine = test_engine
    main.engine = test_engine
    database.SessionLocal = sessionmaker(
        bind=test_engine, autoflush=False, autocommit=False, expire_on_commit=False
    )
    database.Base.metadata.create_all(bind=test_engine)

    app = main.create_app()
    with TestClient(app) as tc:
        yield tc

    test_engine.dispose()
