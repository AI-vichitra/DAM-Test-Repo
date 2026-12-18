"""Create an isolated DAM_V2 local UAT database and sample asset storage.

Run from DAM_V2 with: python scripts/seed_test_data.py
Use --reset only when you want to replace dam_v2_test.db and storage_test/.
"""

from __future__ import annotations

import argparse
import hashlib
import os
from pathlib import Path
import shutil
import sys
from datetime import timedelta

ROOT = Path(__file__).resolve().parents[1]
DB_PATH = ROOT / "dam_v2_test.db"
STORAGE_ROOT = ROOT / "storage_test"
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--reset", action="store_true", help="replace only the named UAT DB and storage directory")
    return parser.parse_args()


def make_minimal_pdf(text: str) -> bytes:
    """Build a tiny valid one-page PDF without requiring an extra package."""
    safe_text = text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
    stream = f"BT /F1 16 Tf 48 150 Td ({safe_text}) Tj ET".encode("ascii", errors="replace")
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        b"<< /Length " + str(len(stream)).encode("ascii") + b" >>\nstream\n" + stream + b"\nendstream",
    ]
    output = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets = [0]
    for number, body in enumerate(objects, start=1):
        offsets.append(len(output))
        output.extend(f"{number} 0 obj\n".encode("ascii"))
        output.extend(body)
        output.extend(b"\nendobj\n")
    xref_offset = len(output)
    output.extend(f"xref\n0 {len(offsets)}\n".encode("ascii"))
    output.extend(b"0000000000 65535 f \n")
    for offset in offsets[1:]:
        output.extend(f"{offset:010d} 00000 n \n".encode("ascii"))
    output.extend(
        f"trailer\n<< /Size {len(offsets)} /Root 1 0 R >>\nstartxref\n{xref_offset}\n%%EOF\n".encode("ascii")
    )
    return bytes(output)


def main() -> None:
    args = parse_args()
    if (DB_PATH.exists() or STORAGE_ROOT.exists()) and not args.reset:
        raise SystemExit("UAT seed targets already exist. Re-run with --reset to replace only the DAM_V2 UAT targets.")
    if args.reset:
        if DB_PATH.parent.resolve() != ROOT.resolve() or STORAGE_ROOT.parent.resolve() != ROOT.resolve():
            raise SystemExit("Refusing to reset paths outside the DAM_V2 directory")
        if DB_PATH.exists():
            DB_PATH.unlink()
        if STORAGE_ROOT.exists():
            shutil.rmtree(STORAGE_ROOT)

    os.environ["DATABASE_URL"] = f"sqlite:///{DB_PATH.as_posix()}"
    os.environ["LOCAL_STORAGE_PATH"] = str(STORAGE_ROOT)
    os.environ["APP_ENV"] = "test"

    from sqlalchemy import create_engine, event
    from sqlalchemy.orm import sessionmaker

    from backend.core.audit import write_audit_log
    from backend.core.bootstrap import seed_org_defaults
    from backend.core.security import generate_token, hash_password, utcnow
    from backend.core.ulid import generate_id
    from backend.database import Base
    from backend.models import (
        AccessGrant, AccessRequest, AgencyMembership, ClientGroup, Collection,
        CollectionItem, Company, Favourite, FileEntry, FileVersion, FolderRequest, Group,
        GroupMember, InternalShare, Invite, Organization,
        Project, ShareLink, SignInMethod, UploadSession, User, Vertical,
    )

    engine = create_engine(
        f"sqlite:///{DB_PATH.as_posix()}",
        connect_args={"check_same_thread": False},
        future=True,
    )

    @event.listens_for(engine, "connect")
    def _sqlite_pragmas(connection, _record):
        cursor = connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.execute("PRAGMA journal_mode=WAL")
        cursor.close()

    Base.metadata.create_all(engine)
    Session = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)
    STORAGE_ROOT.mkdir(parents=True, exist_ok=True)
    db = Session()
    try:
        now = utcnow()
        org_id = generate_id()
        org = Organization(
            id=org_id, name="CogCulture Agency (Test)", slug="cogculture-test", status="active",
            external_links_enabled=True, external_link_min_role="team_lead",
        )
        db.add(org)
        db.flush()

        persona_specs = [
            ("admin@test.dam", "Admin", "admin", "active"),
            ("depthead@test.dam", "Creative Lead", "dept_head", "active"),
            ("teamlead@test.dam", "Account Lead", "team_lead", "active"),
            ("member@test.dam", "Designer", "team_member", "active"),
            ("intern@test.dam", "Intern", "intern", "active"),
            ("offboarded@test.dam", "Designer", "team_member", "deactivated"),
        ]
        users: dict[str, User] = {}
        memberships: dict[str, AgencyMembership] = {}
        for email, function_name, role, status in persona_specs:
            user = User(
                id=generate_id(), email=email, name=email.split("@")[0].replace(".", " ").title(),
                function_name=function_name, email_verified=True, password_hash=hash_password("Test@1234"),
            )
            db.add(user)
            users[email] = user
            db.flush()
            db.add(SignInMethod(
                id=generate_id(), user_id=user.id, provider="password", provider_uid=email, verified=True,
            ))
            membership = AgencyMembership(
                id=generate_id(), org_id=org_id, user_id=user.id, role=role,
                approval_status=status, function_name=function_name,
            )
            db.add(membership)
            memberships[email] = membership
        db.flush()

        # Seed the same default verticals, vocabulary and naming rules as a live org.
        seed_org_defaults(db, org_id, actor_user_id=users["admin@test.dam"].id)
        db.flush()
        verticals = {
            v.name: v for v in db.query(Vertical).filter(Vertical.org_id == org_id).all()
        }
        real_estate = verticals["Real Estate"]
        b2b = verticals["B2B"]
        client_group = ClientGroup(id=generate_id(), org_id=org_id, name="DLF Group", slug="dlf-group")
        db.add(client_group)
        db.flush()

        companies: dict[str, Company] = {}
        for name, vertical, group in (
            ("DLF Residential", real_estate, client_group),
            ("DLF Commercial", real_estate, client_group),
            ("TechCorp", b2b, None),
        ):
            folder_id = generate_id()
            company = Company(
                id=generate_id(), org_id=org_id, vertical_id=vertical.id,
                client_group_id=group.id if group else None, name=name,
                slug=name.lower().replace(" ", "-"), folder_id=folder_id,
            )
            db.add(company)
            db.flush()
            companies[name] = company
            db.add(FileEntry(
                id=folder_id, org_id=org_id, parent_id=vertical.folder_id or "root",
                type="folder", name=name, vertical_id=vertical.id, company_id=company.id,
                author_id=users["admin@test.dam"].id, custodian_id=users["admin@test.dam"].id,
            ))

        projects: dict[str, Project] = {}
        for name, company_name, restricted in (
            ("Aurora", "DLF Residential", False),
            ("Aurora NDA", "DLF Residential", True),
            ("CyberHub", "DLF Commercial", False),
            ("Launch2026", "TechCorp", False),
        ):
            company = companies[company_name]
            project = Project(
                id=generate_id(), org_id=org_id, company_id=company.id,
                name=name, slug=name.lower().replace(" ", "-"), restricted=restricted,
                folder_id=generate_id(),
            )
            db.add(project)
            projects[name] = project
        db.flush()
        for name, project in projects.items():
            company = next(value for value in companies.values() if value.id == project.company_id)
            db.add(FileEntry(
                id=project.folder_id, org_id=org_id, parent_id=company.folder_id or "root",
                type="folder", name=name, vertical_id=company.vertical_id,
                company_id=company.id, project_id=project.id,
                author_id=users["admin@test.dam"].id, custodian_id=users["admin@test.dam"].id,
            ))
        db.flush()

        data_sets = ["Brief", "Creative", "Reference", "Reports", "Strategy", "Work"]
        dataset_folders: dict[tuple[str, str], FileEntry] = {}
        for project_name, project in projects.items():
            company = companies[next(name for name, value in companies.items() if value.id == project.company_id)]
            for data_set in data_sets:
                folder = FileEntry(
                    id=generate_id(), org_id=org_id, parent_id=project.folder_id,
                    type="folder", name=data_set, vertical_id=company.vertical_id,
                    company_id=company.id, project_id=project.id, data_set=data_set,
                    author_id=users["admin@test.dam"].id, custodian_id=users["admin@test.dam"].id,
                )
                db.add(folder)
                dataset_folders[(project_name, data_set)] = folder

        db.flush()
        samples = [
            ("Aurora", "Brief", "creative-brief.txt", b"Sample creative brief for Aurora."),
            ("Aurora", "Creative", "launch-banner.txt", b"Sample launch banner asset."),
            ("Aurora", "Strategy", "campaign-plan.txt", b"Sample campaign strategy."),
            ("Aurora NDA", "Brief", "confidential-pitch.pdf", make_minimal_pdf("Confidential UAT PDF preview sample")),
            ("CyberHub", "Creative", "cyberhub-banner.txt", b"Sample CyberHub creative asset."),
            ("Launch2026", "Strategy", "launch-plan.txt", b"Sample TechCorp strategy asset."),
        ]
        sample_entries: dict[str, FileEntry] = {}
        for project_name, data_set, filename, content in samples:
            project = projects[project_name]
            company = next(value for value in companies.values() if value.id == project.company_id)
            entry_id = generate_id()
            storage_key = f"orgs/{org_id}/{company.id}/{project.id}/{entry_id}_v1{Path(filename).suffix}"
            target = STORAGE_ROOT / Path(storage_key)
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(content)
            entry = FileEntry(
                id=entry_id, org_id=org_id, parent_id=dataset_folders[(project_name, data_set)].id,
                type="file", name=filename, description=f"UAT sample for {project_name}",
                tags=["uat", data_set.lower()], vertical_id=company.vertical_id,
                company_id=company.id, project_id=project.id, data_set=data_set,
                author_id=users["admin@test.dam"].id, custodian_id=users["admin@test.dam"].id,
                content_hash=hashlib.sha256(content).hexdigest(), md5_hash=hashlib.md5(content).hexdigest(),
                mime_type="application/pdf" if filename.endswith(".pdf") else "text/plain",
                size=len(content), storage_path=storage_key, version=1,
            )
            db.add(entry)
            sample_entries[project_name + ":" + data_set] = entry
            db.add(FileVersion(
                id=generate_id(), org_id=org_id, file_id=entry_id, version=1,
                file_name=filename, storage_path=storage_key, size=len(content),
                content_hash=entry.content_hash, uploaded_by=users["admin@test.dam"].id,
                note="Seeded UAT sample",
            ))

        group = Group(id=generate_id(), org_id=org_id, name="Design Team", description="UAT design group", created_by=users["admin@test.dam"].id)
        db.add(group)
        db.flush()
        db.add(GroupMember(id=generate_id(), org_id=org_id, group_id=group.id, user_id=users["member@test.dam"].id, added_by=users["admin@test.dam"].id))

        grant_specs = [
            ("depthead@test.dam", "vertical", real_estate.id, None),
            ("teamlead@test.dam", "company", companies["DLF Residential"].id, None),
            ("member@test.dam", "project", projects["Aurora NDA"].id, ["Brief"]),
            ("member@test.dam", "project", projects["Aurora"].id, ["Creative", "Brief"]),
            ("offboarded@test.dam", "company", companies["DLF Residential"].id, None),
        ]
        for email, scope_type, scope_id, allowed_sets in grant_specs:
            db.add(AccessGrant(
                id=generate_id(), org_id=org_id, principal_type="user", principal_id=users[email].id,
                scope_type=scope_type, scope_id=scope_id, data_sets=allowed_sets,
                source="explicit", granted_by=users["admin@test.dam"].id,
                revoked_at=now if email == "offboarded@test.dam" else None,
                revoked_by=users["admin@test.dam"].id if email == "offboarded@test.dam" else None,
            ))

        # Pending workflow rows make the approval screens testable; do not seed an incomplete upload.
        db.add(AccessRequest(
            id=generate_id(), org_id=org_id, requester_id=users["intern@test.dam"].id,
            scope_type="company", scope_id=companies["DLF Residential"].id,
            reason="UAT request for internship work", status="pending",
        ))
        db.add(FolderRequest(
            id=generate_id(), org_id=org_id, requester_id=users["member@test.dam"].id,
            parent_folder_id=projects["Aurora"].folder_id, requested_name="UAT Campaign Assets",
            reason="Test folder approval", status="pending",
        ))
        db.add(Invite(
            id=generate_id(), org_id=org_id, email="newhire@test.dam", role="team_member",
            function_name="Designer", grants_json=[], token=generate_token(24),
            verification_code="731946", status="pending", invited_by=users["admin@test.dam"].id,
            expires_at=now + timedelta(days=7),
        ))

        collection = Collection(
            id=generate_id(), org_id=org_id, owner_id=users["admin@test.dam"].id,
            company_id=companies["DLF Residential"].id, name="DLF Launch Set",
        )
        db.add(collection)
        db.flush()
        collection_file = sample_entries["Aurora:Creative"]
        db.add(CollectionItem(id=generate_id(), collection_id=collection.id, file_id=collection_file.id))
        db.add(InternalShare(
            id=generate_id(), org_id=org_id, resource_type="collection", resource_id=collection.id,
            target_type="user", target_id=users["teamlead@test.dam"].id, role="view",
            shared_by=users["admin@test.dam"].id,
        ))
        db.add(InternalShare(
            id=generate_id(), org_id=org_id, resource_type="collection", resource_id=collection.id,
            target_type="user", target_id=users["member@test.dam"].id, role="edit",
            shared_by=users["admin@test.dam"].id,
        ))
        db.add(Favourite(
            id=generate_id(), org_id=org_id, user_id=users["teamlead@test.dam"].id,
            file_id=collection_file.id,
        ))
        db.add(ShareLink(
            id=generate_id(), org_id=org_id, resource_type="file", resource_id=collection_file.id,
            created_by=users["admin@test.dam"].id, token=generate_token(24),
            expires_at=now + timedelta(days=7), allow_download=False,
        ))
        db.add(UploadSession(
            id=generate_id(), org_id=org_id, user_id=users["admin@test.dam"].id,
            parent_id=dataset_folders[("Aurora", "Creative")].id, data_set="Creative",
            description="Completed seeded upload", original_filename="seeded-complete.txt",
            mime_type="text/plain", total_size=0, chunk_size=5 * 1024 * 1024,
            received_chunks=[], status="completed",
        ))

        write_audit_log(
            db, org_id=org_id, user_id=users["admin@test.dam"].id,
            action="uat_seed", resource_type="organization", resource_id=org_id,
            resource_name=org.name, metadata={"sample_files": len(sample_entries)},
        )
        db.commit()
        print(f"Created UAT database: {DB_PATH}")
        print(f"Created sample storage: {STORAGE_ROOT}")
        print("Test accounts (password for each: Test@1234):")
        for email, _function, role, status in persona_specs:
            print(f"  {email:28} {role:12} {status}")
        print("ClientGroup id for B7: " + client_group.id)
        print("Note: internal collection shares use the current resource_type=collection API behavior.")
    finally:
        db.close()
        engine.dispose()


if __name__ == "__main__":
    main()
