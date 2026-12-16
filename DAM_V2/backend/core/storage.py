from __future__ import annotations

from abc import ABC, abstractmethod
from pathlib import Path
import shutil

from backend.config import settings


class StorageAdapter(ABC):
    """Pluggable storage interface (local disk in dev; extensible to S3/R2/GCS in Phase 2)."""

    @abstractmethod
    def save_bytes(self, storage_key: str, data: bytes) -> str: ...

    @abstractmethod
    def save_file(self, storage_key: str, src_path: Path) -> str: ...

    @abstractmethod
    def get_local_path(self, storage_key: str) -> Path: ...

    @abstractmethod
    def read_bytes(self, storage_key: str) -> bytes: ...

    @abstractmethod
    def exists(self, storage_key: str) -> bool: ...

    @abstractmethod
    def delete(self, storage_key: str) -> None: ...


class LocalStorageAdapter(StorageAdapter):
    def __init__(self, root_dir: str | Path) -> None:
        self.root = Path(root_dir).resolve()
        self.root.mkdir(parents=True, exist_ok=True)

    def _resolve(self, storage_key: str) -> Path:
        clean = storage_key.lstrip("/\\")
        target = (self.root / clean).resolve()
        if self.root != target and self.root not in target.parents:
            raise ValueError("Invalid storage path traversal")
        target.parent.mkdir(parents=True, exist_ok=True)
        return target

    def save_bytes(self, storage_key: str, data: bytes) -> str:
        target = self._resolve(storage_key)
        target.write_bytes(data)
        return storage_key

    def save_file(self, storage_key: str, src_path: Path) -> str:
        target = self._resolve(storage_key)
        shutil.copyfile(src_path, target)
        return storage_key

    def get_local_path(self, storage_key: str) -> Path:
        return self._resolve(storage_key)

    def read_bytes(self, storage_key: str) -> bytes:
        return self._resolve(storage_key).read_bytes()

    def exists(self, storage_key: str) -> bool:
        return self._resolve(storage_key).is_file()

    def delete(self, storage_key: str) -> None:
        p = self._resolve(storage_key)
        if p.is_file():
            p.unlink()


def get_storage_adapter() -> StorageAdapter:
    return LocalStorageAdapter(settings.LOCAL_STORAGE_PATH)


def build_storage_key(
    *,
    org_id: str,
    vertical_id: str | None,
    company_id: str | None,
    project_id: str | None,
    file_id: str,
    version: int,
    ext: str = "",
) -> str:
    parts = [
        "orgs",
        org_id,
        vertical_id or "_unassigned",
        company_id or "_general",
        project_id or "_root",
        f"{file_id}_v{version}{ext}",
    ]
    return "/".join(parts)
