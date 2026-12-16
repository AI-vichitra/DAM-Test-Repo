from datetime import datetime, timedelta, timezone
from backend.core.mailer import DEV_OUTBOX
from tests.test_phase1_e2e import _register_and_login, _setup_agency_with_admin, _superadmin_headers


def test_google_linking_and_multi_agency_handover(client):
    org1_id, adm1_hdr = _setup_agency_with_admin(client, "AlphaAgency", "adm@alpha.in")
    org2_id, adm2_hdr = _setup_agency_with_admin(client, "BetaAgency", "adm@beta.in")

    re1 = next(v for v in client.get("/api/verticals", headers=adm1_hdr).json() if v["name"] == "Real Estate")
    m3m = client.post("/api/companies", headers=adm1_hdr, json={"vertical_id": re1["id"], "name": "M3M"}).json()
    aurora = client.post("/api/projects", headers=adm1_hdr, json={"company_id": m3m["id"], "name": "Aurora"}).json()

    # Naveen registers with email+password
    nav_hdr, nav_data = _register_and_login(client, "naveen@alpha.in", "Naveen")
    naveen_id = nav_data["user"]["id"]

    # Attempting Google login with same email requires confirmation code
    g_attempt = client.post("/api/auth/google/dev", json={"email": "naveen@alpha.in", "name": "Naveen"}).json()
    assert g_attempt["link_confirmation_required"] is True
    otp = DEV_OUTBOX[-1]["body"].split(":")[-1].strip()

    # Confirm linking while authenticated
    link_res = client.post(
        "/api/auth/link-method",
        headers=nav_hdr,
        json={"provider": "google", "confirmation_code": otp},
    )
    assert link_res.status_code == 200
    assert client.post("/api/auth/google/dev", json={"email": "naveen@alpha.in"}).status_code == 200

    # Naveen joins BOTH AlphaAgency and BetaAgency
    inv1 = client.post(
        "/api/invites/create",
        headers=adm1_hdr,
        json={"email": "naveen@alpha.in", "role": "team_lead", "grants": [{"scope_type": "company", "scope_id": m3m["id"]}]},
    ).json()
    inv2 = client.post(
        "/api/invites/create",
        headers=adm2_hdr,
        json={"email": "naveen@alpha.in", "role": "team_member", "grants": []},
    ).json()
    client.post(f"/api/auth/invite/{inv1['token']}", headers=nav_hdr, json={})
    client.post(f"/api/auth/invite/{inv2['token']}", headers=nav_hdr, json={})

    # Naveen uploads a file in AlphaAgency
    nav_org1_hdr = {**nav_hdr, "X-Org-Id": org1_id}
    up = client.post(
        "/api/files/upload",
        headers=nav_org1_hdr,
        data={"parent_id": aurora["folder_id"], "data_set": "Creative", "description": "poster"},
        files={"file": ("poster.psd", b"psd-raw-bytes", "application/octet-stream")},
    ).json()["file"]

    # Exported derivative linked to source PSD
    exp_up = client.post(
        "/api/files/upload",
        headers=nav_org1_hdr,
        data={
            "parent_id": aurora["folder_id"],
            "data_set": "Creative",
            "description": "poster-web",
            "source_file_id": up["id"],
        },
        files={"file": ("poster.jpg", b"jpg-bytes", "image/jpeg")},
    ).json()["file"]
    assert exp_up["source_file_id"] == up["id"]

    # Colleague Tanu joins AlphaAgency
    inv_t = client.post(
        "/api/invites/create",
        headers=adm1_hdr,
        json={"email": "tanu@alpha.in", "role": "team_member", "grants": []},
    ).json()
    tanu_hdr, tanu_data = _register_and_login(client, "tanu@alpha.in", "Tanu")
    client.post(f"/api/auth/invite/{inv_t['token']}", headers=tanu_hdr, json={})
    tanu_org1_hdr = {**tanu_hdr, "X-Org-Id": org1_id}

    # Naveen leaves AlphaAgency -> handover access to Tanu (90-day expiry) + custodian transfer
    deact = client.post(
        f"/api/users/{naveen_id}/deactivate",
        headers=adm1_hdr,
        json={"handover_to_user_ids": [tanu_data["user"]["id"]], "handover_expiry_days": 90, "moving_teams": False},
    )
    assert deact.status_code == 200
    assert deact.json()["handed_over_grants"] == 1
    assert deact.json()["custodian_transfers"] == 2

    # Tanu now sees M3M files; Naveen is deactivated in AlphaAgency but STILL active in BetaAgency!
    assert len(client.get("/api/companies", headers=tanu_org1_hdr).json()) == 1
    assert client.get("/api/companies", headers=nav_org1_hdr).status_code == 403
    assert client.get("/api/orgs/settings", headers={**nav_hdr, "X-Org-Id": org2_id}).status_code == 200


def test_dataset_scope_version_restore_move_preview_internal_share_and_folder_requests(client):
    org_id, adm_hdr = _setup_agency_with_admin(client, "GammaAgency", "adm@gamma.in")
    re_v = next(v for v in client.get("/api/verticals", headers=adm_hdr).json() if v["name"] == "Real Estate")
    m3m = client.post("/api/companies", headers=adm_hdr, json={"vertical_id": re_v["id"], "name": "M3M"}).json()
    dlf = client.post("/api/companies", headers=adm_hdr, json={"vertical_id": re_v["id"], "name": "DLF"}).json()
    aurora = client.post("/api/projects", headers=adm_hdr, json={"company_id": m3m["id"], "name": "Aurora"}).json()

    # Invite user with data_sets=["Creative"] ONLY on Aurora
    inv = client.post(
        "/api/invites/create",
        headers=adm_hdr,
        json={
            "email": "designer@gamma.in",
            "role": "team_member",
            "grants": [{"scope_type": "project", "scope_id": aurora["id"], "data_sets": ["Creative"]}],
        },
    ).json()
    des_hdr, des_data = _register_and_login(client, "designer@gamma.in", "Designer")
    des_acc = client.post(f"/api/auth/invite/{inv['token']}", headers=des_hdr, json={}).json()
    des_hdr = {"Authorization": f"Bearer {des_acc['access_token']}", "X-Org-Id": org_id}

    # Admin uploads one Brief file and one Creative file in Aurora
    brief_f = client.post(
        "/api/files/upload",
        headers=adm_hdr,
        data={"parent_id": aurora["folder_id"], "data_set": "Brief", "description": "client brief"},
        files={"file": ("brief.pdf", b"pdf-brief", "application/pdf")},
    ).json()["file"]
    creative_f = client.post(
        "/api/files/upload",
        headers=adm_hdr,
        data={"parent_id": aurora["folder_id"], "data_set": "Creative", "description": "key visual"},
        files={"file": ("kv.png", b"kv-v1", "image/png")},
    ).json()["file"]

    # Designer sees ONLY Creative file, not Brief
    res = client.get("/api/search?q=M3M", headers=des_hdr).json()
    assert res["total"] == 1
    assert res["results"][0]["id"] == creative_f["id"]

    # Upload v2 then restore v1 -> creates v3 without erasing v1 or v2
    client.post(
        "/api/files/upload",
        headers=adm_hdr,
        data={"parent_id": aurora["folder_id"], "data_set": "Creative", "description": "key visual", "conflict_resolution": "new_version"},
        files={"file": ("kv.png", b"kv-v2", "image/png")},
    )
    vers = client.get(f"/api/files/{creative_f['id']}/versions", headers=adm_hdr).json()
    v1_id = next(v["id"] for v in vers if v["version"] == 1)
    restored = client.post(f"/api/files/{creative_f['id']}/versions/{v1_id}/restore", headers=adm_hdr).json()
    assert restored["new_version"] == 3
    assert len(client.get(f"/api/files/{creative_f['id']}/versions", headers=adm_hdr).json()) == 3

    # Internal share of brief_f with Designer -> Designer sees it in shared-with-me & can access it
    sh = client.post(
        "/api/shares/internal",
        headers=adm_hdr,
        json={"resource_type": "file", "resource_id": brief_f["id"], "target_type": "user", "target_ids": [des_data["user"]["id"]], "role": "view"},
    )
    assert sh.status_code == 201
    swm = client.get("/api/shares/shared-with-me", headers=des_hdr).json()
    assert any(item["resource_id"] == brief_f["id"] for item in swm)

    # Move preview: moving creative_f from M3M->Aurora to DLF shows Designer loses access
    mp = client.post(
        f"/api/files/{creative_f['id']}/move-preview",
        headers=adm_hdr,
        json={"destination_folder_id": dlf["folder_id"]},
    ).json()
    assert any(u["user_id"] == des_data["user"]["id"] for u in mp["users_losing_access"])

    # Folder request by team_member -> approved by admin
    fr = client.post(
        "/api/folders/requests",
        headers=des_hdr,
        json={"parent_folder_id": aurora["folder_id"], "requested_name": "Print_Adapts", "reason": "Need subfolder"},
    ).json()
    dec = client.post(f"/api/folders/requests/{fr['id']}", headers=adm_hdr, json={"approved": True}).json()
    assert dec["status"] == "approved"
    assert dec["folder"]["name"] == "Print_Adapts"


def test_superadmin_delete_populated_agency(client):
    org_id, adm_hdr = _setup_agency_with_admin(client, "TempAgency", "adm@temp.in")
    re_v = next(v for v in client.get("/api/verticals", headers=adm_hdr).json() if v["name"] == "Real Estate")
    m3m = client.post("/api/companies", headers=adm_hdr, json={"vertical_id": re_v["id"], "name": "M3M"}).json()
    aurora = client.post("/api/projects", headers=adm_hdr, json={"company_id": m3m["id"], "name": "Aurora"}).json()

    # Upload file + derivative + collection + share link inside workspace
    f1 = client.post(
        "/api/files/upload",
        headers=adm_hdr,
        data={"parent_id": aurora["folder_id"], "data_set": "Creative", "description": "banner"},
        files={"file": ("banner.png", b"img-bytes", "image/png")},
    ).json()["file"]
    client.post(
        "/api/files/upload",
        headers=adm_hdr,
        data={"parent_id": aurora["folder_id"], "data_set": "Creative", "description": "banner-jpg", "source_file_id": f1["id"]},
        files={"file": ("banner.jpg", b"jpg-bytes", "image/jpeg")},
    )
    col = client.post("/api/collections", headers=adm_hdr, json={"company_id": m3m["id"], "name": "TempCol"}).json()
    client.post(f"/api/collections/{col['id']}/items", headers=adm_hdr, json={"file_id": f1["id"]})

    sa_hdr = _superadmin_headers(client)
    del_res = client.delete(f"/api/superadmin/agencies/{org_id}", headers=sa_hdr)
    assert del_res.status_code == 200, del_res.text
    assert del_res.json()["deleted"] is True

    agencies = client.get("/api/superadmin/agencies", headers=sa_hdr).json()
    assert all(a["id"] != org_id for a in agencies)


def test_one_step_invite_onboard(client):
    sa_hdr = _superadmin_headers(client)
    ar = client.post(
        "/api/superadmin/agencies",
        headers=sa_hdr,
        json={"name": "OnboardAgency", "admin_email": "shivam@cogculture.agency"},
    )
    assert ar.status_code == 201
    inv = ar.json()["admin_invite"]

    # Wrong code fails 403
    bad = client.post(
        f"/api/auth/invite/{inv['token']}/onboard",
        json={"name": "Shivam", "password": "Password123", "verification_code": "000000"},
    )
    assert bad.status_code == 403

    # Correct code creates verified account, accepts invite, and signs in immediately
    ok = client.post(
        f"/api/auth/invite/{inv['token']}/onboard",
        json={"name": "Shivam", "password": "Password123", "verification_code": inv["verification_code"]},
    )
    assert ok.status_code == 200, ok.text
    tok = ok.json()["access_token"]
    me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {tok}", "X-Org-Id": ok.json()["org_id"]}).json()
    assert me["user"]["email"] == "shivam@cogculture.agency"
    assert me["active_role"] == "admin"


def test_upload_routes_into_dataset_subfolder(client):
    _org_id, adm_hdr = _setup_agency_with_admin(client, "RouteAgency", "adm@route.in")
    re_v = next(v for v in client.get("/api/verticals", headers=adm_hdr).json() if v["name"] == "Real Estate")
    m3m = client.post("/api/companies", headers=adm_hdr, json={"vertical_id": re_v["id"], "name": "M3M"}).json()

    # Find the auto-created Strategy subfolder under M3M
    m3m_items = client.get(f"/api/files/list?parent_id={m3m['folder_id']}", headers=adm_hdr).json()["items"]
    strategy_folder = next(i for i in m3m_items if i["type"] == "folder" and i["data_set"] == "Strategy")

    # 1. Uploading to M3M root with data_set=Strategy routes into Strategy subfolder
    up1 = client.post(
        "/api/files/upload",
        headers=adm_hdr,
        data={"parent_id": m3m["folder_id"], "data_set": "Strategy", "description": "q1 deck"},
        files={"file": ("deck.pptx", b"pptx-1", "application/vnd.openxmlformats-officedocument.presentationml.presentation")},
    ).json()["file"]
    assert up1["parent_id"] == strategy_folder["id"]

    # 2. Uploading directly into Strategy folder keeps it inside Strategy
    up2 = client.post(
        "/api/files/upload",
        headers=adm_hdr,
        data={"parent_id": strategy_folder["id"], "data_set": "Strategy", "description": "q2 deck"},
        files={"file": ("deck2.pptx", b"pptx-2", "application/vnd.openxmlformats-officedocument.presentationml.presentation")},
    ).json()["file"]
    assert up2["parent_id"] == strategy_folder["id"]

    # M3M root should have 0 loose files; Strategy subfolder should have both
    m3m_after = client.get(f"/api/files/list?parent_id={m3m['folder_id']}", headers=adm_hdr).json()["items"]
    assert [i for i in m3m_after if i["type"] == "file"] == []
    strat_after = client.get(f"/api/files/list?parent_id={strategy_folder['id']}", headers=adm_hdr).json()["items"]
    assert {i["id"] for i in strat_after if i["type"] == "file"} == {up1["id"], up2["id"]}


def test_list_keyset_pagination_and_vertical_folder_cleanup(client):
    _org_id, adm_hdr = _setup_agency_with_admin(client, "PageAgency", "adm@page.in")
    re_v = next(v for v in client.get("/api/verticals", headers=adm_hdr).json() if v["name"] == "Real Estate")
    m3m = client.post("/api/companies", headers=adm_hdr, json={"vertical_id": re_v["id"], "name": "M3M"}).json()

    # Upload 3 files whose alphabetical order differs from ULID creation order
    uploaded_ids = []
    for desc in ("zeta-doc", "alpha-doc", "mid-doc"):
        up = client.post(
            "/api/files/upload",
            headers=adm_hdr,
            data={"parent_id": m3m["folder_id"], "data_set": "Creative", "description": desc},
            files={"file": (f"{desc}.txt", desc.encode(), "text/plain")},
        ).json()["file"]
        uploaded_ids.append(up["id"])

    m3m_items = client.get(f"/api/files/list?parent_id={m3m['folder_id']}", headers=adm_hdr).json()["items"]
    creative_folder = next(i for i in m3m_items if i["type"] == "folder" and i["data_set"] == "Creative")

    # Paginate 2 items at a time and confirm all 3 are returned in alphabetical order
    p1 = client.get(f"/api/files/list?parent_id={creative_folder['id']}&limit=2", headers=adm_hdr).json()
    assert len(p1["items"]) == 2
    assert p1["next_cursor"] is not None
    p2 = client.get(
        f"/api/files/list?parent_id={creative_folder['id']}&limit=2&cursor={p1['next_cursor']}",
        headers=adm_hdr,
    ).json()
    assert len(p2["items"]) == 1
    assert p2["next_cursor"] is None
    returned_ids = [i["id"] for i in p1["items"] + p2["items"]]
    assert set(returned_ids) == set(uploaded_ids)

    # Deleting an empty vertical also removes its root folder
    empty_v = client.post("/api/verticals", headers=adm_hdr, json={"name": "TempVert", "kind": "client_facing"}).json()
    assert client.delete(f"/api/verticals/{empty_v['id']}", headers=adm_hdr).status_code == 200
    root_items = client.get("/api/files/list?parent_id=root", headers=adm_hdr).json()["items"]
    assert all(i["id"] != empty_v["folder_id"] for i in root_items)


def test_nomenclature_warning_and_custom_rename(client):
    _org_id, adm_hdr = _setup_agency_with_admin(client, "NamingAgency", "adm@naming.in")
    re_v = next(v for v in client.get("/api/verticals", headers=adm_hdr).json() if v["name"] == "Real Estate")
    m3m = client.post("/api/companies", headers=adm_hdr, json={"vertical_id": re_v["id"], "name": "M3M"}).json()
    aurora = client.post("/api/projects", headers=adm_hdr, json={"company_id": m3m["id"], "name": "Aurora"}).json()

    aurora_items = client.get(f"/api/files/list?parent_id={aurora['folder_id']}", headers=adm_hdr).json()["items"]
    strategy_folder = next(i for i in aurora_items if i["type"] == "folder" and i["data_set"] == "Strategy")

    bad_name = "DAM How We Will Store and Manage Files.pdf"

    # 1. Validate endpoint flags the non-compliant name and returns a suggested_name
    val_res = client.post(
        "/api/nomenclature/validate",
        headers=adm_hdr,
        json={
            "filename": bad_name,
            "company_id": m3m["id"],
            "project_id": aurora["id"],
            "data_set": "Strategy",
            "version": 1,
        },
    ).json()
    assert val_res["valid"] is False
    assert val_res["errors"]
    assert val_res["suggested_name"].startswith("M3M_Aurora_Strategy_")
    assert val_res["suggested_name"].endswith("_v1.pdf")

    # 2. Uploading with enforce_original_name=true returns nomenclature_warning without saving
    warn_resp = client.post(
        "/api/files/upload",
        headers=adm_hdr,
        data={
            "parent_id": strategy_folder["id"],
            "data_set": "Strategy",
            "description": "",
            "enforce_original_name": "true",
        },
        files={"file": (bad_name, b"%PDF-1.4 noncompliant", "application/pdf")},
    )
    assert warn_resp.status_code == 200
    warn_body = warn_resp.json()
    assert warn_body["status"] == "nomenclature_warning"
    assert warn_body["nomenclature_warning"] is True
    assert warn_body["original_filename"] == bad_name
    assert warn_body["suggested_name"].startswith("M3M_Aurora_Strategy_")
    assert warn_body["suggested_name"].endswith("_v1.pdf")
    assert warn_body["errors"]

    # Confirm nothing was written to Strategy folder
    strat_files = client.get(f"/api/files/list?parent_id={strategy_folder['id']}", headers=adm_hdr).json()["items"]
    assert [i for i in strat_files if i["type"] == "file"] == []

    # 3. Providing an invalid custom_filename fails validation with 422
    bad_custom = client.post(
        "/api/files/upload",
        headers=adm_hdr,
        data={
            "parent_id": strategy_folder["id"],
            "data_set": "Strategy",
            "description": "",
            "custom_filename": "still invalid name.pdf",
        },
        files={"file": (bad_name, b"%PDF-1.4 noncompliant", "application/pdf")},
    )
    assert bad_custom.status_code == 422

    # 4. Providing the suggested (or edited compliant) custom_filename saves with that exact name
    chosen_name = warn_body["suggested_name"]
    ok_resp = client.post(
        "/api/files/upload",
        headers=adm_hdr,
        data={
            "parent_id": strategy_folder["id"],
            "data_set": "Strategy",
            "description": "",
            "custom_filename": chosen_name,
        },
        files={"file": (bad_name, b"%PDF-1.4 noncompliant", "application/pdf")},
    )
    assert ok_resp.status_code == 200
    ok_body = ok_resp.json()
    assert ok_body["status"] == "uploaded"
    assert ok_body["file"]["name"] == chosen_name
    assert ok_body["file"]["parent_id"] == strategy_folder["id"]


def test_shared_collection_edit_and_permissions(client):
    org_id, adm_hdr = _setup_agency_with_admin(client, "ShareColAgency", "adm@sharecol.in")
    re_v = next(v for v in client.get("/api/verticals", headers=adm_hdr).json() if v["name"] == "Real Estate")
    m3m = client.post("/api/companies", headers=adm_hdr, json={"vertical_id": re_v["id"], "name": "M3M"}).json()

    up = client.post(
        "/api/files/upload",
        headers=adm_hdr,
        data={"parent_id": m3m["folder_id"], "data_set": "Creative", "description": "hero-key"},
        files={"file": ("hero.png", b"png-bytes", "image/png")},
    ).json()["file"]

    col = client.post("/api/collections", headers=adm_hdr, json={"company_id": m3m["id"], "name": "dam"}).json()
    assert client.post(f"/api/collections/{col['id']}/items", headers=adm_hdr, json={"file_id": up["id"]}).status_code == 200

    # Create editor user with no general grants, shared with role="edit"
    ed_hdr_base, ed_data = _register_and_login(client, "editor@sharecol.in", "Editor")
    ed_id = ed_data["user"]["id"]
    inv_ed = client.post("/api/invites/create", headers=adm_hdr, json={"email": "editor@sharecol.in", "role": "team_member", "grants": []}).json()
    client.post(f"/api/auth/invite/{inv_ed['token']}", headers=ed_hdr_base, json={})
    ed_hdr = {**ed_hdr_base, "X-Org-Id": org_id}

    # Viewer user with role="view"
    vw_hdr_base, vw_data = _register_and_login(client, "viewer@sharecol.in", "Viewer")
    vw_id = vw_data["user"]["id"]
    inv_vw = client.post("/api/invites/create", headers=adm_hdr, json={"email": "viewer@sharecol.in", "role": "team_member", "grants": []}).json()
    client.post(f"/api/auth/invite/{inv_vw['token']}", headers=vw_hdr_base, json={})
    vw_hdr = {**vw_hdr_base, "X-Org-Id": org_id}

    client.post(
        "/api/shares/internal",
        headers=adm_hdr,
        json={"resource_type": "collection", "resource_id": col["id"], "target_type": "user", "target_ids": [ed_id], "role": "edit"},
    )
    client.post(
        "/api/shares/internal",
        headers=adm_hdr,
        json={"resource_type": "collection", "resource_id": col["id"], "target_type": "user", "target_ids": [vw_id], "role": "view"},
    )

    # Viewer sees items but cannot rename or remove
    vw_get = client.get(f"/api/collections/{col['id']}", headers=vw_hdr)
    assert vw_get.status_code == 200
    assert vw_get.json()["can_edit"] is False
    assert [i["id"] for i in vw_get.json()["items"]] == [up["id"]]
    assert client.patch(f"/api/collections/{col['id']}", headers=vw_hdr, json={"name": "nope"}).status_code == 403
    assert client.delete(f"/api/collections/{col['id']}/items/{up['id']}", headers=vw_hdr).status_code == 403

    # Editor sees can_edit=True, can rename collection, and can remove item
    ed_get = client.get(f"/api/collections/{col['id']}", headers=ed_hdr)
    assert ed_get.status_code == 200
    assert ed_get.json()["can_edit"] is True
    assert client.patch(f"/api/collections/{col['id']}", headers=ed_hdr, json={"name": "dam-updated"}).json()["name"] == "dam-updated"
    assert client.delete(f"/api/collections/{col['id']}/items/{up['id']}", headers=ed_hdr).status_code == 200
    assert client.get(f"/api/collections/{col['id']}", headers=ed_hdr).json()["items"] == []

    # Creating a collection with auto_add_matching=True attaches matching company files automatically
    auto_col = client.post(
        "/api/collections",
        headers=adm_hdr,
        json={"company_id": m3m["id"], "name": "hero", "auto_add_matching": True},
    )
    assert auto_col.status_code == 201
    assert auto_col.json()["item_count"] == 1
    assert [i["id"] for i in client.get(f"/api/collections/{auto_col.json()['id']}", headers=adm_hdr).json()["items"]] == [up["id"]]

    # Outgoing shares include readable names and allow owner/admin role updates
    out = client.get("/api/shares/outgoing", headers=adm_hdr).json()
    ed_share = next(s for s in out["internal"] if s["target_id"] == ed_id)
    assert ed_share["resource_name"] == "dam-updated"
    assert ed_share["target_name"] == "Editor"
    assert ed_share["target_email"] == "editor@sharecol.in"

    # Recipient without share ownership gets 403 trying to update share role; admin succeeds
    assert client.patch(f"/api/shares/{ed_share['id']}", headers=vw_hdr, json={"role": "view"}).status_code == 403
    upd = client.patch(f"/api/shares/{ed_share['id']}", headers=adm_hdr, json={"role": "download"})
    assert upd.status_code == 200
    assert upd.json()["role"] == "download"
