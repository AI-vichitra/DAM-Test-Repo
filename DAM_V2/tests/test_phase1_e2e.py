from datetime import datetime, timedelta, timezone
from backend.core.mailer import DEV_OUTBOX


def _superadmin_headers(client):
    r = client.post(
        "/api/superadmin/login",
        json={"email": "superadmin@dam.dev", "password": "SuperAdmin@12345"},
    )
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def _register_and_login(client, email: str, name: str, password: str = "SecretPass123", func: str = "Creative"):
    r = client.post(
        "/api/auth/register",
        json={"email": email, "password": password, "name": name, "function_name": func},
    )
    assert r.status_code == 201, r.text
    # Grab verification code from DEV_OUTBOX
    code = DEV_OUTBOX[-1]["body"].split(":")[-1].strip()
    vr = client.post("/api/auth/verify-email", json={"email": email, "code": code})
    assert vr.status_code == 200, vr.text

    lr = client.post("/api/auth/login", json={"email": email, "password": password})
    assert lr.status_code == 200, lr.text
    data = lr.json()
    return {"Authorization": f"Bearer {data['access_token']}"}, data


def _setup_agency_with_admin(client, agency_name: str = "CogCulture", admin_email: str = "admin@cog.in"):
    sa_hdr = _superadmin_headers(client)
    ar = client.post(
        "/api/superadmin/agencies",
        headers=sa_hdr,
        json={"name": agency_name, "admin_email": admin_email},
    )
    assert ar.status_code == 201, ar.text
    ag = ar.json()
    invite_token = ag["admin_invite"]["token"]

    adm_hdr, _ = _register_and_login(client, admin_email, "Agency Admin", func="Ops")
    acc = client.post(f"/api/auth/invite/{invite_token}", headers=adm_hdr, json={})
    assert acc.status_code == 200, acc.text
    adm_hdr = {"Authorization": f"Bearer {acc.json()['access_token']}", "X-Org-Id": ag["id"]}
    return ag["id"], adm_hdr


def test_m1_m2_agency_setup_and_structure(client):
    assert client.get("/api/health").status_code == 200
    org_id, adm_hdr = _setup_agency_with_admin(client)

    # Check seeded verticals + vocabulary
    verts = client.get("/api/verticals", headers=adm_hdr).json()
    re_vert = next(v for v in verts if v["name"] == "Real Estate")
    vocab = client.get("/api/vocabulary", headers=adm_hdr).json()
    assert any(v["value"] == "Creative" for v in vocab)

    # Create M3M -> Aurora
    c_res = client.post("/api/companies", headers=adm_hdr, json={"vertical_id": re_vert["id"], "name": "M3M"})
    assert c_res.status_code == 201, c_res.text
    m3m = c_res.json()

    p_res = client.post("/api/projects", headers=adm_hdr, json={"company_id": m3m["id"], "name": "Aurora"})
    assert p_res.status_code == 201, p_res.text
    aurora = p_res.json()

    struct = client.get("/api/orgs/structure", headers=adm_hdr).json()
    assert struct["org_id"] == org_id
    re_node = next(v for v in struct["verticals"] if v["id"] == re_vert["id"])
    assert any(c["name"] == "M3M" and any(p["id"] == aurora["id"] for p in c["projects"]) for c in re_node["companies"])


def test_m3_invite_email_hijack_fix_and_pending_user(client):
    org_id, adm_hdr = _setup_agency_with_admin(client)
    verts = client.get("/api/verticals", headers=adm_hdr).json()
    re_vert = next(v for v in verts if v["name"] == "Real Estate")
    m3m = client.post("/api/companies", headers=adm_hdr, json={"vertical_id": re_vert["id"], "name": "M3M"}).json()

    inv = client.post(
        "/api/invites/create",
        headers=adm_hdr,
        json={
            "email": "tanu@cog.in",
            "role": "team_member",
            "function_name": "Creative",
            "grants": [{"scope_type": "company", "scope_id": m3m["id"]}],
        },
    ).json()

    # Attacker with different email tries to accept Tanu's invite -> 403 Forbidden
    attacker_hdr, _ = _register_and_login(client, "attacker@evil.com", "Attacker")
    bad = client.post(f"/api/auth/invite/{inv['token']}", headers=attacker_hdr, json={})
    assert bad.status_code == 403

    # Tanu signs in with invited email -> succeeds and sees M3M
    tanu_hdr, _ = _register_and_login(client, "tanu@cog.in", "Tanu")
    ok = client.post(f"/api/auth/invite/{inv['token']}", headers=tanu_hdr, json={})
    assert ok.status_code == 200
    tanu_hdr = {"Authorization": f"Bearer {ok.json()['access_token']}", "X-Org-Id": org_id}
    assert client.get("/api/companies", headers=tanu_hdr).json()[0]["name"] == "M3M"

    # Self-signup pending user sees nothing until approved
    pending_hdr, p_data = _register_and_login(client, "newbie@cog.in", "Newbie")
    client.post(
        "/api/auth/complete-profile",
        headers=pending_hdr,
        json={"name": "Newbie", "function_name": "Design", "org_id": org_id},
    )
    assert client.get("/api/companies", headers={**pending_hdr, "X-Org-Id": org_id}).status_code == 403

    # Approve newbie
    app_r = client.post(
        f"/api/users/{p_data['user']['id']}/approve",
        headers=adm_hdr,
        json={"role": "team_member", "grants": [{"scope_type": "company", "scope_id": m3m["id"]}]},
    )
    assert app_r.status_code == 200
    assert client.get("/api/companies", headers={**pending_hdr, "X-Org-Id": org_id}).status_code == 200


def test_m4_access_scope_restricted_project_handover_and_expiry(client):
    org_id, adm_hdr = _setup_agency_with_admin(client)
    re_vert = next(v for v in client.get("/api/verticals", headers=adm_hdr).json() if v["name"] == "Real Estate")
    b2b_vert = next(v for v in client.get("/api/verticals", headers=adm_hdr).json() if v["name"] == "B2B")

    m3m = client.post("/api/companies", headers=adm_hdr, json={"vertical_id": re_vert["id"], "name": "M3M"}).json()
    aurora_open = client.post("/api/projects", headers=adm_hdr, json={"company_id": m3m["id"], "name": "Aurora"}).json()
    aurora_nda = client.post(
        "/api/projects", headers=adm_hdr, json={"company_id": m3m["id"], "name": "Aurora NDA", "restricted": True}
    ).json()

    # Invite Dept Head with Real Estate vertical only
    dh_inv = client.post(
        "/api/invites/create",
        headers=adm_hdr,
        json={"email": "head@cog.in", "role": "dept_head", "grants": [{"scope_type": "vertical", "scope_id": re_vert["id"]}]},
    ).json()
    dh_hdr, _ = _register_and_login(client, "head@cog.in", "Dept Head")
    dh_acc = client.post(f"/api/auth/invite/{dh_inv['token']}", headers=dh_hdr, json={}).json()
    dh_hdr = {"Authorization": f"Bearer {dh_acc['access_token']}", "X-Org-Id": org_id}

    # Dept Head CANNOT grant B2B (outside their scope) -> 403
    tushar_hdr, tushar_data = _register_and_login(client, "tushar@cog.in", "Tushar")
    client.post("/api/auth/complete-profile", headers=tushar_hdr, json={"name": "Tushar", "function_name": "CS", "org_id": org_id})
    client.post(f"/api/users/{tushar_data['user']['id']}/approve", headers=adm_hdr, json={"role": "team_member", "grants": []})

    bad_grant = client.post(
        "/api/access/grants",
        headers=dh_hdr,
        json={"principal_type": "user", "principal_ids": [tushar_data["user"]["id"]], "scope_type": "vertical", "scope_id": b2b_vert["id"]},
    )
    assert bad_grant.status_code == 403

    # Dept Head grants M3M company -> Tushar sees Aurora (open) but NOT Aurora NDA (restricted)!
    ok_grant = client.post(
        "/api/access/grants",
        headers=dh_hdr,
        json={"principal_type": "user", "principal_ids": [tushar_data["user"]["id"]], "scope_type": "company", "scope_id": m3m["id"]},
    )
    assert ok_grant.status_code == 201
    tushar_org_hdr = {**tushar_hdr, "X-Org-Id": org_id}
    projs = client.get("/api/projects", headers=tushar_org_hdr).json()
    assert [p["id"] for p in projs] == [aurora_open["id"]]

    # Tushar requests access to Aurora NDA; Admin approves -> now Tushar sees Aurora NDA
    req_r = client.post(
        "/api/access/requests",
        headers=tushar_org_hdr,
        json={"scope_type": "project", "scope_id": aurora_nda["id"], "reason": "Assigned to NDA pitch"},
    )
    assert req_r.status_code == 201

    # Requests must refer to a real, same-org scope and valid datasets.
    assert client.post(
        "/api/access/requests",
        headers=tushar_org_hdr,
        json={"scope_type": "unknown", "scope_id": aurora_nda["id"], "reason": "Invalid scope type"},
    ).status_code == 400
    assert client.post(
        "/api/access/requests",
        headers=tushar_org_hdr,
        json={"scope_type": "company", "scope_id": "missing-company", "reason": "Missing scope"},
    ).status_code == 404
    assert client.post(
        "/api/access/requests",
        headers=tushar_org_hdr,
        json={"scope_type": "project", "scope_id": aurora_open["id"], "data_sets": ["NotARealDataset"], "reason": "Invalid dataset"},
    ).status_code == 422

    # Department Heads must not expose inactive users to the Access picker.
    assert client.get("/api/users/list?status_filter=deactivated", headers=dh_hdr).json() == []

    # A Department Head cannot decline a request outside their own vertical.
    outside_req = client.post(
        "/api/access/requests",
        headers=tushar_org_hdr,
        json={"scope_type": "vertical", "scope_id": b2b_vert["id"], "reason": "Outside Real Estate"},
    )
    assert outside_req.status_code == 201
    assert client.post(
        f"/api/access/requests/{outside_req.json()['id']}/decline",
        headers=dh_hdr,
        json={"note": "Outside scope"},
    ).status_code == 403

    # A Department Head may decline a request within their own scope.
    in_scope_req = client.post(
        "/api/access/requests",
        headers=tushar_org_hdr,
        json={"scope_type": "company", "scope_id": m3m["id"], "reason": "No longer needed"},
    )
    assert in_scope_req.status_code == 201
    assert client.post(
        f"/api/access/requests/{in_scope_req.json()['id']}/decline",
        headers=dh_hdr,
        json={"note": "Declined within scope"},
    ).status_code == 200

    client.post(f"/api/access/requests/{req_r.json()['id']}/approve", headers=adm_hdr, json={"note": "Approved"})
    projs_after = client.get("/api/projects", headers=tushar_org_hdr).json()
    assert {p["id"] for p in projs_after} == {aurora_open["id"], aurora_nda["id"]}

    # Expired grant immediately inactive
    client.post(
        "/api/access/grants",
        headers=adm_hdr,
        json={
            "principal_type": "user",
            "principal_ids": [tushar_data["user"]["id"]],
            "scope_type": "vertical",
            "scope_id": b2b_vert["id"],
            "expires_at": (datetime.now(timezone.utc) - timedelta(days=1)).isoformat(),
        },
    )
    assert b2b_vert["id"] not in client.get("/api/auth/me", headers=tushar_org_hdr).json()["scope"]["vertical_ids"]


def test_m5_m6_m7_upload_search_isolation_sharing_trash_audit(client):
    org1_id, adm1_hdr = _setup_agency_with_admin(client, "AgencyOne", "adm1@a1.com")
    org2_id, adm2_hdr = _setup_agency_with_admin(client, "AgencyTwo", "adm2@a2.com")

    re1 = next(v for v in client.get("/api/verticals", headers=adm1_hdr).json() if v["name"] == "Real Estate")
    m3m = client.post("/api/companies", headers=adm1_hdr, json={"vertical_id": re1["id"], "name": "M3M"}).json()
    dlf = client.post("/api/companies", headers=adm1_hdr, json={"vertical_id": re1["id"], "name": "DLF"}).json()
    aurora = client.post("/api/projects", headers=adm1_hdr, json={"company_id": m3m["id"], "name": "Aurora"}).json()

    # Invite User A (M3M only) and User B (DLF only)
    inv_a = client.post(
        "/api/invites/create",
        headers=adm1_hdr,
        json={"email": "usera@a1.com", "role": "team_lead", "grants": [{"scope_type": "company", "scope_id": m3m["id"]}]},
    ).json()
    hdr_a, _ = _register_and_login(client, "usera@a1.com", "User A")
    acc_a = client.post(f"/api/auth/invite/{inv_a['token']}", headers=hdr_a, json={}).json()
    hdr_a = {"Authorization": f"Bearer {acc_a['access_token']}", "X-Org-Id": org1_id}

    inv_b = client.post(
        "/api/invites/create",
        headers=adm1_hdr,
        json={"email": "userb@a1.com", "role": "team_lead", "grants": [{"scope_type": "company", "scope_id": dlf["id"]}]},
    ).json()
    hdr_b, _ = _register_and_login(client, "userb@a1.com", "User B")
    acc_b = client.post(f"/api/auth/invite/{inv_b['token']}", headers=hdr_b, json={}).json()
    hdr_b = {"Authorization": f"Bearer {acc_b['access_token']}", "X-Org-Id": org1_id}

    # 1. Invalid custom filename -> 422
    bad_up = client.post(
        "/api/files/upload",
        headers=hdr_a,
        data={"parent_id": aurora["folder_id"], "data_set": "Creative", "description": "launch banner", "custom_filename": "BAD_NAME.png"},
        files={"file": ("banner.png", b"png-bytes-123", "image/png")},
    )
    assert bad_up.status_code == 422

    # 2. Valid upload -> auto-built name M3M_Aurora_Creative_launch-banner_v1.png
    up1 = client.post(
        "/api/files/upload",
        headers=hdr_a,
        data={"parent_id": aurora["folder_id"], "data_set": "Creative", "description": "launch banner", "tags": "hero,q1"},
        files={"file": ("banner.png", b"png-bytes-123", "image/png")},
    )
    assert up1.status_code == 200, up1.text
    file1 = up1.json()["file"]
    assert file1["name"] == "M3M_Aurora_Creative_launch-banner_v1.png"

    # 3. Visible duplicate -> duplicate_warning with existing_folder_path
    dup_up = client.post(
        "/api/files/upload",
        headers=hdr_a,
        data={"parent_id": aurora["folder_id"], "data_set": "Creative", "description": "launch banner"},
        files={"file": ("banner.png", b"png-bytes-123", "image/png")},
    ).json()
    assert dup_up["status"] == "duplicate_warning"
    assert "Creative" in dup_up["existing_folder_path"]

    # 4. Hidden duplicate (User B uploads identical bytes to DLF) -> allowed silently, admin alerted
    DEV_OUTBOX.clear()
    dup_hidden = client.post(
        "/api/files/upload",
        headers=hdr_b,
        data={"parent_id": dlf["folder_id"], "data_set": "Creative", "description": "dlf logo"},
        files={"file": ("logo.png", b"png-bytes-123", "image/png")},
    ).json()
    assert dup_hidden["status"] == "uploaded"
    assert any("Duplicate content uploaded" in m["subject"] for m in DEV_OUTBOX)

    # 5. Same name in folder with new bytes -> naming_conflict -> confirm new_version -> v2
    conf = client.post(
        "/api/files/upload",
        headers=hdr_a,
        data={"parent_id": aurora["folder_id"], "data_set": "Creative", "description": "launch banner"},
        files={"file": ("banner.png", b"png-bytes-v2-updated", "image/png")},
    ).json()
    assert conf["status"] == "naming_conflict"

    up_v2 = client.post(
        "/api/files/upload",
        headers=hdr_a,
        data={
            "parent_id": aurora["folder_id"],
            "data_set": "Creative",
            "description": "launch banner",
            "conflict_resolution": "new_version",
        },
        files={"file": ("banner.png", b"png-bytes-v2-updated", "image/png")},
    ).json()
    assert up_v2["file"]["version"] == 2
    assert up_v2["file"]["name"] == "M3M_Aurora_Creative_launch-banner_v2.png"

    # 6. Resumable chunked upload
    payload_bytes = b"0123456789" * 5
    init = client.post(
        "/api/files/upload-init",
        headers=hdr_a,
        json={
            "parent_id": aurora["folder_id"],
            "data_set": "Creative",
            "description": "video cut",
            "original_filename": "cut.mp4",
            "mime_type": "video/mp4",
            "total_size": len(payload_bytes),
            "chunk_size": 25,
        },
    ).json()
    client.post(f"/api/files/upload-chunk/{init['upload_id']}?chunk_index=0", headers=hdr_a, files={"chunk": ("c0", payload_bytes[:25])})
    st_r = client.get(f"/api/files/upload-status/{init['upload_id']}", headers=hdr_a).json()
    assert st_r["received_chunks"] == [0]
    client.post(f"/api/files/upload-chunk/{init['upload_id']}?chunk_index=1", headers=hdr_a, files={"chunk": ("c1", payload_bytes[25:])})
    comp_r = client.post(f"/api/files/upload-complete/{init['upload_id']}", headers=hdr_a).json()
    assert comp_r["status"] == "uploaded"
    assert comp_r["file"]["name"] == "M3M_Aurora_Creative_video-cut_v1.mp4"

    # 7. Scoped search + Cross-Org Isolation (404 not 403!)
    s_a = client.get("/api/search?q=M3M", headers=hdr_a).json()
    assert s_a["total"] == 2
    s_b = client.get("/api/search?q=M3M", headers=hdr_b).json()
    assert s_b["total"] == 0
    assert client.get(f"/api/files/{file1['id']}", headers=hdr_b).status_code == 404
    assert client.get(f"/api/files/{file1['id']}", headers=adm2_hdr).status_code == 404

    # 8. HTTP 206 Range preview + Single-company Collection rule
    prev_r = client.get(f"/api/files/{comp_r['file']['id']}/preview", headers={**hdr_a, "Range": "bytes=0-9"})
    assert prev_r.status_code == 206
    assert prev_r.content == b"0123456789"

    col = client.post("/api/collections", headers=hdr_a, json={"company_id": m3m["id"], "name": "M3M Launch Set"}).json()
    assert client.post(f"/api/collections/{col['id']}/items", headers=hdr_a, json={"file_id": file1["id"]}).status_code == 200
    # Cross-company collection attempt -> 422 (User A can't even see DLF file -> 404; admin tries mixing -> 422)
    dlf_file = dup_hidden["file"]
    assert client.post(f"/api/collections/{col['id']}/items", headers=adm1_hdr, json={"file_id": dlf_file["id"]}).status_code == 422

    # 9. External share link: view-only blocks download (403), revoke immediately makes it 404
    exp = (datetime.now(timezone.utc) + timedelta(hours=24)).isoformat()
    link = client.post(
        "/api/shares/link",
        headers=hdr_a,
        json={"resource_type": "file", "resource_id": file1["id"], "expires_at": exp, "allow_download": False},
    ).json()
    pub = client.get(f"/s/{link['token']}")
    assert pub.status_code == 200
    assert client.get(f"/s/{link['token']}/download").status_code == 403
    client.post(f"/api/shares/{link['id']}/revoke", headers=hdr_a)
    assert client.get(f"/s/{link['token']}").status_code == 404

    # 10. Trash -> disappears from search (404), restore puts it back; Audit log captures actions
    client.post(f"/api/files/{file1['id']}/delete", headers=hdr_a)
    assert client.get(f"/api/files/{file1['id']}", headers=hdr_a).status_code == 404
    client.post(f"/api/files/{file1['id']}/restore", headers=hdr_a)
    assert client.get(f"/api/files/{file1['id']}", headers=hdr_a).status_code == 200

    # Company rename automatically updates generated file names
    ren_comp = client.patch(f"/api/companies/{m3m['id']}", headers=adm1_hdr, json={"name": "M3M India"}).json()
    assert ren_comp["files_renamed"] == 2
    updated_f = client.get(f"/api/files/{file1['id']}", headers=hdr_a).json()
    assert updated_f["name"].startswith("M3M-India_Aurora_Creative_")

    logs = client.get("/api/audit/logs", headers=adm1_hdr).json()
    actions = {l["action"] for l in logs}
    assert {"upload", "upload_version", "preview", "share_link_create", "share_revoke", "delete", "restore"}.issubset(actions)
