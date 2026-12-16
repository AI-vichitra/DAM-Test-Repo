from typing import Any
from sqlalchemy.orm import Session

from backend.core.ulid import generate_id
from backend.models import AuditLog


def write_audit_log(
    db: Session,
    *,
    org_id: str,
    user_id: str,
    action: str,
    resource_type: str,
    resource_id: str | None = None,
    resource_name: str | None = None,
    metadata: dict[str, Any] | None = None,
) -> AuditLog:
    entry = AuditLog(
        id=generate_id(),
        org_id=org_id,
        user_id=user_id,
        action=action,
        resource_type=resource_type,
        resource_id=resource_id,
        resource_name=resource_name,
        metadata_json=metadata or {},
    )
    db.add(entry)
    return entry
