from tests.test_phase1_e2e import _register_and_login, _setup_agency_with_admin


def test_invite_code_supports_verified_alternate_email_and_sequential_replay_is_hidden(client):
    org_id, admin_headers = _setup_agency_with_admin(client, "InvitePolicyAgency", "admin@invite-policy.in")
    invite = client.post(
        "/api/invites/create",
        headers=admin_headers,
        json={"email": "work@invite-policy.in", "role": "team_member", "grants": []},
    ).json()
    alternate_headers, alternate = _register_and_login(client, "personal@invite-policy.in", "Personal")

    accepted = client.post(
        f"/api/auth/invite/{invite['token']}",
        headers=alternate_headers,
        json={"verification_code": invite["verification_code"]},
    )
    assert accepted.status_code == 200, accepted.text
    assert accepted.json()["org_id"] == org_id

    replay = client.post(
        f"/api/auth/invite/{invite['token']}",
        headers=alternate_headers,
        json={"verification_code": invite["verification_code"]},
    )
    # Sequential replay is rejected by the initial non-pending lookup. 409 is
    # reserved for a request that loses the atomic claim race after reading pending.
    assert replay.status_code == 404
    assert alternate["user"]["email"] == "personal@invite-policy.in"


def test_invite_code_attempts_are_limited(client):
    _org_id, admin_headers = _setup_agency_with_admin(client, "InviteRateAgency", "admin@invite-rate.in")
    invite = client.post(
        "/api/invites/create",
        headers=admin_headers,
        json={"email": "work@invite-rate.in", "role": "team_member", "grants": []},
    ).json()
    alternate_headers, _ = _register_and_login(client, "personal@invite-rate.in", "Personal")

    for _ in range(5):
        response = client.post(
            f"/api/auth/invite/{invite['token']}",
            headers=alternate_headers,
            json={"verification_code": "000000"},
        )
        assert response.status_code == 403

    limited = client.post(
        f"/api/auth/invite/{invite['token']}",
        headers=alternate_headers,
        json={"verification_code": invite["verification_code"]},
    )
    assert limited.status_code == 429
    assert limited.headers["Retry-After"]


def test_stale_invite_claim_loses_atomic_compare_and_set(client):
    from fastapi import HTTPException
    from sqlalchemy import select

    from backend.api.auth import _claim_pending_invite
    from backend.core.security import utcnow
    from backend.database import SessionLocal
    from backend.models import Invite

    _org_id, admin_headers = _setup_agency_with_admin(client, "InviteRaceAgency", "admin@invite-race.in")
    invite_data = client.post(
        "/api/invites/create",
        headers=admin_headers,
        json={"email": "person@invite-race.in", "role": "team_member", "grants": []},
    ).json()

    stale_reader = SessionLocal()
    stale_invite = stale_reader.scalar(select(Invite).where(Invite.token == invite_data["token"]))
    assert stale_invite is not None and stale_invite.status == "pending"
    stale_reader.expunge(stale_invite)
    stale_reader.close()

    winner = SessionLocal()
    current_invite = winner.scalar(select(Invite).where(Invite.token == invite_data["token"]))
    assert current_invite is not None
    _claim_pending_invite(winner, current_invite, utcnow())
    winner.commit()
    winner.close()

    loser = SessionLocal()
    try:
        try:
            _claim_pending_invite(loser, stale_invite, utcnow())
            raise AssertionError("stale pending invite claim unexpectedly succeeded")
        except HTTPException as exc:
            assert exc.status_code == 409
    finally:
        loser.rollback()
        loser.close()


def test_superadmin_login_limits_fourth_attempt_after_three_failures(client):
    for _ in range(3):
        response = client.post(
            "/api/superadmin/login",
            json={"email": "wrong@example.test", "password": "wrong-password"},
        )
        assert response.status_code == 401

    limited = client.post(
        "/api/superadmin/login",
        json={"email": "superadmin@dam.dev", "password": "SuperAdmin@12345"},
    )
    assert limited.status_code == 429
    assert limited.headers["Retry-After"] == "90"


def test_successful_superadmin_login_clears_failed_attempts(client):
    credentials = {"email": "superadmin@dam.dev", "password": "SuperAdmin@12345"}
    for _ in range(2):
        assert client.post(
            "/api/superadmin/login",
            json={"email": "wrong@example.test", "password": "wrong-password"},
        ).status_code == 401
    assert client.post("/api/superadmin/login", json=credentials).status_code == 200
    for _ in range(3):
        assert client.post(
            "/api/superadmin/login",
            json={"email": "wrong@example.test", "password": "wrong-password"},
        ).status_code == 401
    assert client.post(
        "/api/superadmin/login",
        json={"email": "wrong@example.test", "password": "wrong-password"},
    ).status_code == 429


def test_superadmin_delete_route_is_registered_once(client):
    from fastapi.routing import APIRoute
    from backend.api.superadmin import router

    matching = [
        route
        for route in router.routes
        if isinstance(route, APIRoute)
        and getattr(route, "path", None) == "/api/superadmin/agencies/{org_id}"
        and "DELETE" in getattr(route, "methods", set())
    ]
    assert len(matching) == 1


def test_cross_org_file_ids_and_deactivated_membership_are_blocked(client):
    org_a, admin_a = _setup_agency_with_admin(client, "IsolationAgencyA", "admin@isolation-a.in")
    vertical_a = next(v for v in client.get("/api/verticals", headers=admin_a).json() if v["name"] == "Real Estate")
    company_a = client.post(
        "/api/companies", headers=admin_a, json={"vertical_id": vertical_a["id"], "name": "Scope A"}
    ).json()
    project_a = client.post("/api/projects", headers=admin_a, json={"company_id": company_a["id"], "name": "Project A"}).json()
    file_a = client.post(
        "/api/files/upload",
        headers=admin_a,
        data={"parent_id": project_a["folder_id"], "data_set": "Creative", "description": "fixture"},
        files={"file": ("fixture.txt", b"fixture bytes", "text/plain")},
    )
    assert file_a.status_code == 200, file_a.text
    file_a_id = file_a.json()["file"]["id"]

    member_headers, member_data = _register_and_login(client, "member@isolation.in", "Member")
    invite = client.post(
        "/api/invites/create",
        headers=admin_a,
        json={
            "email": "member@isolation.in",
            "role": "team_member",
            "grants": [{"scope_type": "project", "scope_id": project_a["id"]}],
        },
    ).json()
    accepted = client.post(f"/api/auth/invite/{invite['token']}", headers=member_headers, json={})
    assert accepted.status_code == 200, accepted.text
    member_headers = {"Authorization": f"Bearer {accepted.json()['access_token']}", "X-Org-Id": org_a}

    _org_b, admin_b = _setup_agency_with_admin(client, "IsolationAgencyB", "admin@isolation-b.in")
    vertical_b = next(v for v in client.get("/api/verticals", headers=admin_b).json() if v["name"] == "Real Estate")
    company_b = client.post(
        "/api/companies", headers=admin_b, json={"vertical_id": vertical_b["id"], "name": "Scope B"}
    ).json()
    project_b = client.post("/api/projects", headers=admin_b, json={"company_id": company_b["id"], "name": "Project B"}).json()
    file_b = client.post(
        "/api/files/upload",
        headers=admin_b,
        data={"parent_id": project_b["folder_id"], "data_set": "Creative", "description": "fixture"},
        files={"file": ("fixture.txt", b"other org bytes", "text/plain")},
    )
    assert file_b.status_code == 200, file_b.text
    file_b_id = file_b.json()["file"]["id"]

    assert client.get(f"/api/files/{file_b_id}/preview", headers=member_headers).status_code == 404
    assert client.get(f"/api/files/{file_b_id}/download", headers=member_headers).status_code == 404
    upload_other_org = client.post(
        "/api/files/upload",
        headers=member_headers,
        data={"parent_id": project_b["folder_id"], "data_set": "Creative", "description": "attack"},
        files={"file": ("attack.txt", b"attack", "text/plain")},
    )
    assert upload_other_org.status_code == 404

    deactivated = client.post(
        f"/api/users/{member_data['user']['id']}/deactivate",
        headers=admin_a,
        json={"moving_teams": False, "handover_to_user_ids": []},
    )
    assert deactivated.status_code == 200, deactivated.text
    assert client.get("/api/files/list", headers=member_headers).status_code == 403
    assert client.get(f"/api/files/{file_a_id}/download", headers=member_headers).status_code == 403
    re_login = client.post(
        "/api/auth/login",
        json={"email": "member@isolation.in", "password": "SecretPass123", "org_id": org_a},
    )
    assert re_login.status_code == 403
    assert re_login.json()["detail"] == "Membership status is 'deactivated'"


def test_intern_can_download_within_an_explicit_project_grant(client):
    org_id, admin_headers = _setup_agency_with_admin(client, "InternDownloadAgency", "admin@intern-download.in")
    vertical = next(v for v in client.get("/api/verticals", headers=admin_headers).json() if v["name"] == "Real Estate")
    company = client.post(
        "/api/companies", headers=admin_headers, json={"vertical_id": vertical["id"], "name": "Intern Client"}
    ).json()
    project = client.post(
        "/api/projects", headers=admin_headers, json={"company_id": company["id"], "name": "Intern Project"}
    ).json()
    uploaded = client.post(
        "/api/files/upload",
        headers=admin_headers,
        data={"parent_id": project["folder_id"], "data_set": "Creative", "description": "intern download"},
        files={"file": ("asset.txt", b"in-scope intern asset", "text/plain")},
    )
    assert uploaded.status_code == 200, uploaded.text

    intern_headers, _ = _register_and_login(client, "intern@intern-download.in", "Intern")
    invite = client.post(
        "/api/invites/create",
        headers=admin_headers,
        json={
            "email": "intern@intern-download.in",
            "role": "intern",
            "grants": [{"scope_type": "project", "scope_id": project["id"]}],
        },
    ).json()
    accepted = client.post(f"/api/auth/invite/{invite['token']}", headers=intern_headers, json={})
    assert accepted.status_code == 200, accepted.text
    scoped_headers = {
        "Authorization": f"Bearer {accepted.json()['access_token']}",
        "X-Org-Id": org_id,
    }
    file_id = uploaded.json()["file"]["id"]
    assert client.get(f"/api/files/{file_id}/download", headers=scoped_headers).status_code == 200

