// End-to-end API check of structure, datasets and file management as Admin.
// Run against a dev server that uses a throwaway DB and storage folder:
//   node tests/runtime/dam-file-management.e2e.mjs [baseUrl] [pdfPath]
// Signs in through /api/auth/dev-login (first user in the DB must be an admin).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const BASE = process.argv[2] || process.env.DAM_E2E_BASE || "http://127.0.0.1:3100";
const PDF_PATH = process.argv[3] || fileURLToPath(new URL("../fixtures/sample.pdf", import.meta.url));
let cookie = "";
const results = [];
const T = Date.now().toString(36);

async function call(method, path, { json, raw, form, headers = {} } = {}) {
  const h = { cookie, ...headers };
  let body;
  if (json !== undefined) { h["content-type"] = "application/json"; body = JSON.stringify(json); }
  else if (raw !== undefined) { body = raw; }
  else if (form) { body = form; }
  const res = await fetch(BASE + path, { method, headers: h, body, redirect: "manual" });
  const sc = res.headers.get("set-cookie"); if (sc) cookie = sc.split(";")[0];
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, headers: res.headers };
}
function rec(step, ok, detail) { results.push({ step, ok, detail }); console.log(`${ok ? "PASS" : "FAIL"} | ${step} | ${detail}`); }
const msg = (r) => typeof r.data === "string" ? r.data.slice(0, 160) : (r.data?.message || JSON.stringify(r.data).slice(0, 160));
async function step(name, fn) { try { await fn(); } catch (e) { rec(name, false, "EXC " + e.message); } }

const flat = (tree) => { const out = []; const v = (l) => l.forEach((n) => { out.push(n); v(n.children || []); }); v(tree); return out; };
const ctx = {};

await step("login (dev-login)", async () => { const r = await call("POST", "/api/auth/dev-login"); rec("login (dev-login)", r.status === 200, `${r.status} role=${r.data?.user?.role}`); });

// ---------- STRUCTURE ----------
await step("hierarchy: list", async () => { const r = await call("GET", "/api/admin/hierarchy"); ctx.tree = r.data; rec("hierarchy: list", r.status === 200 && Array.isArray(r.data), `${r.status} nodes=${Array.isArray(r.data) ? flat(r.data).length : msg(r)}`); });
await step("client group: create", async () => { const r = await call("POST", "/api/admin/client-groups", { json: { name: `QA Group ${T}` } }); ctx.cg = r.data?.id; rec("client group: create", r.status === 200 && !!ctx.cg, `${r.status} ${msg(r)}`); });
await step("client group: list", async () => { const r = await call("GET", "/api/admin/client-groups"); rec("client group: list", r.status === 200 && r.data.some?.((g) => g.id === ctx.cg), `${r.status} count=${r.data?.length}`); });
await step("vertical: create", async () => { const r = await call("POST", "/api/admin/hierarchy", { json: { nodeType: "vertical", name: `QA Vertical ${T}`, parentId: null } }); ctx.vert = r.data; rec("vertical: create", r.status === 200 && !!r.data?.folderId, `${r.status} folderId=${r.data?.folderId} ${r.status !== 200 ? msg(r) : ""}`); });
await step("vocab: seeded for vertical", async () => { const r = await call("GET", `/api/admin/dataset-vocabulary?verticalId=${ctx.vert?.id}`); ctx.vocab = r.data; rec("vocab: seeded for vertical", r.status === 200 && r.data?.length > 0, `${r.status} values=${Array.isArray(r.data) ? r.data.map((v) => v.label).join(",") : msg(r)}`); });
await step("vocab: add value", async () => { const r = await call("POST", "/api/admin/dataset-vocabulary", { json: { verticalId: ctx.vert?.id, value: `qa_${T}`, label: `QA Set ${T}` } }); ctx.vocabNew = r.data; rec("vocab: add value", r.status === 200, `${r.status} ${msg(r)}`); });
await step("company: create", async () => { const r = await call("POST", "/api/admin/hierarchy", { json: { nodeType: "company", name: `QA Company ${T}`, parentId: ctx.vert?.id } }); ctx.comp = r.data; rec("company: create", r.status === 200 && !!r.data?.folderId, `${r.status} ${r.status !== 200 ? msg(r) : "folderId=" + r.data.folderId}`); });
await step("project: create", async () => { const r = await call("POST", "/api/admin/hierarchy", { json: { nodeType: "project", name: `QA Project ${T}`, parentId: ctx.comp?.id } }); ctx.proj = r.data; rec("project: create", r.status === 200 && !!r.data?.folderId, `${r.status} ${r.status !== 200 ? msg(r) : "folderId=" + r.data.folderId}`); });
await step("datasets: auto-created under project", async () => {
  const r = await call("GET", "/api/admin/hierarchy"); const nodes = flat(r.data || []);
  const ds = nodes.filter((n) => n.parentId === ctx.proj?.id && n.nodeType === "dataset");
  const dsC = nodes.filter((n) => n.parentId === ctx.comp?.id && n.nodeType === "dataset");
  ctx.ds = ds.find((d) => d.folderId) || ds[0]; ctx.ds2 = ds.find((d) => d !== ctx.ds);
  rec("datasets: none auto-created under company", dsC.length === 0, `company datasets=${dsC.length}`);
  rec("datasets: auto-created under project", ds.length > 0 && ds.every((d) => d.folderId), `project datasets=${ds.map((d) => d.name).join(",")} (company datasets=${dsC.length}); all have folders=${ds.every((d) => d.folderId)}; new vocab value included=${ds.some((d) => d.name === `QA Set ${T}`)}`);
});
await step("dataset: manual create", async () => { const r = await call("POST", "/api/admin/hierarchy", { json: { nodeType: "dataset", name: `Manual DS ${T}`, parentId: ctx.proj?.id } }); ctx.dsManual = r.data; rec("dataset: manual create", r.status === 200 && !!r.data?.folderId, `${r.status} ${msg(r).slice(0, 80)}`); });
await step("company: metadata+client group", async () => {
  const meta = { accountOwnerEmail: "owner@example.com", contractRef: "CTR-1", startDate: "2026-01-01", endDate: "2026-12-31" };
  const r1 = await call("PUT", `/api/admin/hierarchy/${ctx.comp?.id}`, { json: { metadata: meta, clientGroupId: ctx.cg } });
  const r2 = await call("GET", "/api/admin/hierarchy");
  const n = flat(r2.data || []).find((x) => x.id === ctx.comp?.id);
  rec("company: metadata+client group", r1.status === 200 && n?.clientGroupId === ctx.cg && (n?.contractRef === "CTR-1" || n?.metadata?.contractRef === "CTR-1"), `${r1.status}/${r2.status} clientGroupId=${n?.clientGroupId} contractRef=${n?.contractRef ?? n?.metadata?.contractRef} accountOwnerEmail=${n?.accountOwnerEmail ?? n?.metadata?.accountOwnerEmail}`);
});
await step("project: mark restricted", async () => {
  const r1 = await call("PUT", `/api/admin/hierarchy/${ctx.proj?.id}`, { json: { metadata: { restricted: true } } });
  const r2 = await call("GET", "/api/admin/hierarchy"); const n = flat(r2.data || []).find((x) => x.id === ctx.proj?.id);
  rec("project: mark restricted", r1.status === 200 && (n?.restricted === true || n?.metadata?.restricted === true), `${r1.status} restricted=${n?.restricted}`);
});
await step("company: rename (folder follows?)", async () => {
  const newName = `QA Company R ${T}`;
  const r = await call("PUT", `/api/admin/hierarchy/${ctx.comp?.id}`, { json: { name: newName } });
  const f = await call("GET", `/api/folder/org/${ctx.comp?.folderId}`);
  const folderName = f.data?.folder?.name || f.data?.name;
  rec("company: rename (folder follows?)", r.status === 200 && folderName === newName, `${r.status} node renamed; storage folder name=${folderName} ${r.status !== 200 ? msg(r) : ""}`);
});
await step("hierarchy: sync folders", async () => { const r = await call("POST", "/api/admin/hierarchy/sync-folders"); rec("hierarchy: sync folders", r.status === 200, `${r.status} ${msg(r)}`); });
await step("hierarchy: folders list", async () => { const r = await call("GET", "/api/admin/hierarchy/folders"); rec("hierarchy: folders list", r.status === 200, `${r.status} count=${r.data?.length}`); });

// The org may enforce its own default naming rule; give the test vertical a
// non-enforced rule so the file tests below are independent of it.
await step("naming rule: isolate test vertical", async () => { const r = await call("PUT", `/api/admin/naming-rules/${ctx.vert?.id}`, { json: { template: "{company}_{project}_{dataset}_{file_name}_v{version}", maxDescriptionLen: 60, enforce: false } }); rec("naming rule: isolate test vertical", r.status === 200, `${r.status}`); });

// ---------- FILES ----------
const pdf = readFileSync(PDF_PATH);
const folderId = ctx.ds?.folderId;
const upload = async (name, buf, parentId = folderId, datasetId = ctx.ds?.id) =>
  call("POST", `/api/files/org/local-upload?parentId=${parentId}&datasetId=${datasetId || ""}&relativePath=${encodeURIComponent(name)}`, { raw: buf, headers: { "content-type": "application/pdf" } });

await step("upload: into dataset folder", async () => { const r = await upload(`qa_${T}.pdf`, pdf); ctx.file = r.data?.file || r.data; rec("upload: into dataset folder", r.status === 200 && !!ctx.file?.id, `${r.status} id=${ctx.file?.id} datasetId=${ctx.file?.hierarchyDatasetId} ${r.status !== 200 ? msg(r) : JSON.stringify(Object.keys(r.data || {})).slice(0, 120)}`); ctx.uploadRaw = r.data; });
await step("upload: file tagged with dataset", async () => {
  const r = await call("GET", `/api/files/org/file/${ctx.file?.id}`);
  const f = r.data?.file || r.data; rec("upload: file tagged with dataset", r.status === 200 && f?.hierarchyDatasetId === ctx.ds?.id, `${r.status} hierarchyDatasetId=${f?.hierarchyDatasetId} expected=${ctx.ds?.id}`);
});
await step("upload: duplicate content detected", async () => { const r = await upload(`qa_dup_${T}.pdf`, pdf); const d = r.data; rec("upload: duplicate content detected", r.status === 409 || !!(d?.duplicate || d?.contentMatch || d?.duplicateOfId || d?.file?.duplicateOfId), `${r.status} ${JSON.stringify(d).slice(0, 200)}`); ctx.dup = d?.file || d; });
const uploadQ = async (name, buf, extra) =>
  call("POST", `/api/files/org/local-upload?parentId=${folderId}&datasetId=${ctx.ds?.id || ""}&relativePath=${encodeURIComponent(name)}&${extra}`, { raw: buf, headers: { "content-type": "application/pdf" } });
const pdfV2 = Buffer.concat([pdf, Buffer.from(`\n%v2 ${T}`)]);
await step("upload: same name + ask -> 409 naming_conflict", async () => { const r = await uploadQ(`qa_${T}.pdf`, pdfV2, "conflict=ask&interactive=1"); rec("upload: same name + ask -> 409 naming_conflict", r.status === 409 && r.data?.data?.status === "naming_conflict" && r.data?.data?.existing?.id === ctx.file?.id, `${r.status} ${JSON.stringify(r.data?.data).slice(0, 140)}`); });
await step("upload: same name + new_version -> v2", async () => { const r = await uploadQ(`qa_${T}.pdf`, pdfV2, "conflict=new_version&interactive=1"); rec("upload: same name + new_version -> v2", r.status === 200 && r.data?.file?.id === ctx.file?.id && r.data?.file?.version === 2 && r.data?.storage?.newVersion === true, `${r.status} id=${r.data?.file?.id} version=${r.data?.file?.version} ${r.status !== 200 ? msg(r) : ""}`); });
await step("upload: same name + keep_both -> numbered copy", async () => { const r = await uploadQ(`qa_${T}.pdf`, Buffer.concat([pdf, Buffer.from(`\n%kb ${T}`)]), "conflict=keep_both&interactive=1"); ctx.keepBoth = r.data?.file; rec("upload: same name + keep_both -> numbered copy", r.status === 200 && /\(1\)\.pdf$/.test(r.data?.file?.name || ""), `${r.status} name=${r.data?.file?.name}`); });
await step("upload: duplicate + interactive -> 409 duplicate_warning", async () => { const r = await uploadQ(`qa_dup2_${T}.pdf`, pdfV2, "conflict=ask&interactive=1"); rec("upload: duplicate + interactive -> 409 duplicate_warning", r.status === 409 && r.data?.data?.status === "duplicate_warning", `${r.status} ${JSON.stringify(r.data?.data).slice(0, 140)}`); });
await step("upload: duplicate + confirmDuplicate -> saved", async () => { const r = await uploadQ(`qa_dup2_${T}.pdf`, pdfV2, "conflict=ask&interactive=1&confirmDuplicate=1"); rec("upload: duplicate + confirmDuplicate -> saved", r.status === 200 && !!r.data?.file?.duplicateOfId, `${r.status} duplicateOfId=${r.data?.file?.duplicateOfId}`); });
await step("version on shared blob keeps the other record intact", async () => {
  // qa_dup2 shares qa_<T>'s blob; versioning qa_dup2 must not change qa_<T>.
  const before = await call("GET", `/api/files/org/download/${ctx.file?.id}`);
  const r = await uploadQ(`qa_dup2_${T}.pdf`, Buffer.concat([pdf, Buffer.from(`\n%v3 ${T}`)]), "conflict=new_version&interactive=1");
  const after = await call("GET", `/api/files/org/download/${ctx.file?.id}`);
  rec("version on shared blob keeps the other record intact", r.status === 200 && before.data === after.data, `${r.status} version=${r.data?.file?.version} otherUnchanged=${before.data === after.data}`);
});
const chunk = (name, buf, extra = "") => call("POST", `/api/files/org/local-upload-chunk?sessionKey=s_${T}_${name.length}&rangeStart=0&rangeEnd=${buf.length - 1}&totalSize=${buf.length}&isFinalChunk=1&parentId=${folderId}&datasetId=${ctx.ds?.id || ""}&relativePath=${encodeURIComponent(name)}&${extra}`, { raw: buf, headers: { "content-type": "application/octet-stream" } });
await step("chunked: conflict held, then committed as new version", async () => {
  const body = Buffer.concat([pdf, Buffer.from(`\n%chunk ${T}`)]);
  const r1 = await chunk(`qa_${T}.pdf`, body, "conflict=ask&interactive=1");
  const key = r1.data?.data?.sessionKey;
  const r2 = await call("POST", `/api/files/org/local-upload-chunk?sessionKey=${key}&rangeStart=0&rangeEnd=${body.length - 1}&totalSize=${body.length}&isFinalChunk=1&commit=1&parentId=${folderId}&datasetId=${ctx.ds?.id || ""}&relativePath=${encodeURIComponent(`qa_${T}.pdf`)}&conflict=new_version&interactive=1`, { raw: Buffer.alloc(0), headers: { "content-type": "application/octet-stream" } });
  rec("chunked: conflict held, then committed as new version", r1.status === 409 && r1.data?.data?.held === true && r2.status === 200 && r2.data?.file?.version === 3, `hold=${r1.status} commit=${r2.status} version=${r2.data?.file?.version} ${r2.status !== 200 ? msg(r2) : ""}`);
});
await step("chunked: held upload discarded on skip", async () => {
  const body = Buffer.concat([pdf, Buffer.from(`\n%skip ${T}`)]);
  const r1 = await chunk(`qa_${T}.pdf`, body, "conflict=ask&interactive=1");
  const key = r1.data?.data?.sessionKey;
  const d = await call("POST", `/api/files/org/local-upload-chunk?sessionKey=${key}&relativePath=${encodeURIComponent(`qa_${T}.pdf`)}&discard=1`);
  const r3 = await call("POST", `/api/files/org/local-upload-chunk?sessionKey=${key}&rangeStart=0&rangeEnd=${body.length - 1}&totalSize=${body.length}&isFinalChunk=1&commit=1&parentId=${folderId}&relativePath=${encodeURIComponent(`qa_${T}.pdf`)}&conflict=keep_both`, { raw: Buffer.alloc(0) });
  rec("chunked: held upload discarded on skip", r1.status === 409 && d.status === 200 && r3.status === 410, `hold=${r1.status} discard=${d.status} commitAfterDiscard=${r3.status}`);
});
await step("upload: default (no flags) keeps legacy auto-rename", async () => { const r = await upload(`qa_${T}.pdf`, Buffer.concat([pdf, Buffer.from(`\n%legacy ${T}`)])); rec("upload: default (no flags) keeps legacy auto-rename", r.status === 200 && r.data?.storage?.renamed === true, `${r.status} name=${r.data?.file?.name}`); });
// ---------- HIERARCHY NAMING (Phase 3) ----------
await step("naming rule: invalid template rejected", async () => { const r = await call("PUT", "/api/admin/naming-rules/default", { json: { template: "{company}_{oops}" } }); rec("naming rule: invalid template rejected", r.status === 400, `${r.status} ${msg(r).slice(0, 100)}`); });
await step("naming rule: save vertical rule", async () => { const r = await call("PUT", `/api/admin/naming-rules/${ctx.vert?.id}`, { json: { template: "{company}_{project}_{dataset}_{file_name}_v{version}", maxDescriptionLen: 40, enforce: true } }); rec("naming rule: save vertical rule", r.status === 200 && r.data?.verticalId === ctx.vert?.id, `${r.status} ${msg(r).slice(0, 100)}`); });
await step("naming rule: listed", async () => { const r = await call("GET", "/api/admin/naming-rules"); rec("naming rule: listed", r.status === 200 && r.data?.rules?.some((x) => x.verticalId === ctx.vert?.id), `${r.status} rules=${r.data?.rules?.length} verticals=${r.data?.verticals?.length}`); });
await step("naming preview: suggests compliant name", async () => {
  const r = await call("POST", "/api/nomenclature/hierarchy-preview", { json: { parentId: folderId, fileName: "DAM How We Will Store.pdf" } });
  ctx.suggested = r.data?.suggestedName;
  rec("naming preview: suggests compliant name", r.status === 200 && r.data?.applies === true && r.data?.valid === false && /_v1\.pdf$/.test(ctx.suggested || ""), `${r.status} suggested=${ctx.suggested}`);
});
await step("upload: bad name -> 422 nomenclature_warning", async () => { const r = await uploadQ("DAM How We Will Store.pdf", Buffer.concat([pdf, Buffer.from(`\n%nm ${T}`)]), "conflict=ask&interactive=1"); rec("upload: bad name -> 422 nomenclature_warning", r.status === 422 && r.data?.data?.status === "nomenclature_warning" && r.data?.data?.suggestedName === ctx.suggested, `${r.status} ${JSON.stringify(r.data?.data).slice(0, 160)}`); });
await step("upload: suggested name accepted", async () => { const r = await uploadQ(ctx.suggested || "x.pdf", Buffer.concat([pdf, Buffer.from(`\n%nm ${T}`)]), "conflict=ask&interactive=1"); ctx.namedFile = r.data?.file; rec("upload: suggested name accepted", r.status === 200 && r.data?.file?.name === ctx.suggested, `${r.status} name=${r.data?.file?.name} ${r.status !== 200 ? msg(r) : ""}`); });
await step("chunked: bad name rejected on first chunk", async () => { const r = await chunk("Big Bad Name.pdf", Buffer.concat([pdf, Buffer.from(`\n%big ${T}`)]), "conflict=ask&interactive=1"); rec("chunked: bad name rejected on first chunk", r.status === 422 && r.data?.data?.status === "nomenclature_warning", `${r.status} ${msg(r).slice(0, 100)}`); });
await step("naming rule: outside datasets not enforced", async () => { const r = await call("POST", "/api/nomenclature/hierarchy-preview", { json: { parentId: ctx.vert?.folderId, fileName: "anything.pdf" } }); rec("naming rule: outside datasets not enforced", r.status === 200 && r.data?.applies === false, `${r.status} applies=${r.data?.applies}`); });
await step("naming rule: enforce off restores old behaviour", async () => {
  const d = await call("PUT", `/api/admin/naming-rules/${ctx.vert?.id}`, { json: { template: "{company}_{project}_{dataset}_{file_name}_v{version}", maxDescriptionLen: 60, enforce: false } });
  const r = await call("POST", "/api/nomenclature/hierarchy-preview", { json: { parentId: folderId, fileName: "DAM How We Will Store.pdf" } });
  rec("naming rule: enforce off restores old behaviour", d.status === 200 && r.data?.applies === false, `put=${d.status} applies=${r.data?.applies}`);
});
await step("ui: structure page uses registered components", async () => {
  const src = readFileSync(fileURLToPath(new URL("../../app/pages/admin/hierarchy.vue", import.meta.url)), "utf8");
  rec("ui: structure page uses registered components", !/<HierarchyNodeRow[\s/>]/.test(src) && src.includes("<AppHierarchyNodeRow"), "tag names");
});
await step("upload: wrong dataset/parent pair rejected", async () => { const r = await upload(`qa_bad_${T}.pdf`, pdf, folderId, ctx.ds2?.id); rec("upload: wrong dataset/parent pair rejected", r.status >= 400, `${r.status} ${msg(r)}`); });
await step("list: dataset folder", async () => { const r = await call("GET", `/api/files/list/org/${folderId}`); const names = (r.data?.data || []).map((f) => f.name); rec("list: dataset folder", r.status === 200 && names.includes(`qa_${T}.pdf`), `${r.status} items=${names.join(",")}`); });
await step("list: filter by datasetId", async () => { const r = await call("GET", `/api/files/list/org/${folderId}?datasetId=${ctx.ds?.id}`); rec("list: filter by datasetId", r.status === 200 && (r.data?.data || []).length > 0, `${r.status} n=${(r.data?.data || []).length}`); });
await step("folder: breadcrumb", async () => { const r = await call("GET", `/api/folder/org/${folderId}`); rec("folder: breadcrumb", r.status === 200, `${r.status} ${JSON.stringify(r.data?.breadcrumb || r.data).slice(0, 160)}`); });
await step("folder: create subfolder", async () => { const r = await call("POST", `/api/folder/org/${folderId}`, { json: { name: `Sub_${T}`, type: "folder" } }); ctx.sub = r.data; rec("folder: create subfolder", r.status === 200 && !!r.data?.id, `${r.status} ${msg(r).slice(0, 120)}`); });
await step("subfolder inherits dataset", async () => { const r = await call("GET", `/api/files/list/org/${folderId}`); const f = (r.data?.data || []).find((x) => x.id === ctx.sub?.id); rec("subfolder inherits dataset", f?.hierarchyDatasetId === ctx.ds?.id, `${r.status} hierarchyDatasetId=${f?.hierarchyDatasetId}`); });
// ---------- DAM STRUCTURE WORKFLOW (All assets follows the hierarchy) ----------
const is409 = (r, status = "structure_required") => r.status === 409 && (r.data?.data?.status === status || r.data?.status === status);
await step("structure: root lists vertical folder tagged", async () => { const r = await call("GET", "/api/files/list/org/root"); const v = (r.data?.data || []).find((x) => x.id === ctx.vert?.folderId); rec("structure: root lists vertical folder tagged", r.status === 200 && v?.hierarchyNodeType === "vertical", `${r.status} tag=${v?.hierarchyNodeType}`); });
await step("structure: company lists project tagged", async () => { const r = await call("GET", `/api/files/list/org/${ctx.comp?.folderId}`); const rows = r.data?.data || []; const p = rows.find((x) => x.id === ctx.proj?.folderId); rec("structure: company lists project tagged", r.status === 200 && p?.hierarchyNodeType === "project" && !rows.some((x) => x.hierarchyNodeType === "dataset"), `${r.status} kinds=${[...new Set(rows.map((x) => x.hierarchyNodeType || "plain"))].join(",")}`); });

// ---------- COMPANY DATA SETS ON DEMAND ----------
const nodesAll = async () => flat((await call("GET", "/api/admin/hierarchy")).data || []);
await step("company: placement offers standard suggestions", async () => {
  const r = await call("GET", `/api/files/org/placement?folderId=${ctx.comp?.folderId}`); ctx.compSug = r.data?.suggestions || [];
  rec("company: placement offers standard suggestions", r.data?.level === "company" && r.data?.canCreateDataset === true && ctx.compSug.length >= 6 && (r.data?.datasets || []).length === 0 && r.data?.canUpload === false, `level=${r.data?.level} canCreateDataset=${r.data?.canCreateDataset} suggestions=${ctx.compSug.map((x) => x.label).join(",")} datasets=${r.data?.datasets?.length}`);
});
await step("company: suggestion creates the data set", async () => {
  const pick = ctx.compSug[0];
  const r = await call("POST", "/api/files/org/structure-datasets", { json: { companyId: ctx.comp?.id, vocabularyValue: pick?.value } }); ctx.compDs = r.data;
  const pl = await call("GET", `/api/files/org/placement?folderId=${ctx.comp?.folderId}`);
  const node = (await nodesAll()).find((n) => n.id === ctx.compDs?.id);
  rec("company: suggestion creates the data set", r.status === 200 && !!r.data?.folderId && node?.parentId === ctx.comp?.id && node?.metadata?.vocabularyValue === pick?.value && !(pl.data?.suggestions || []).some((x) => x.value === pick?.value) && (pl.data?.datasets || []).some((d) => d.id === ctx.compDs?.id), `${r.status} ${r.status !== 200 ? msg(r) : ""} name=${r.data?.name} stillSuggested=${(pl.data?.suggestions || []).some((x) => x.value === pick?.value)}`);
});
await step("company: same suggestion twice refused", async () => { const r = await call("POST", "/api/files/org/structure-datasets", { json: { companyId: ctx.comp?.id, vocabularyValue: ctx.compSug[0]?.value } }); rec("company: same suggestion twice refused", r.status === 409, `${r.status} ${msg(r)}`); });
await step("company: New folder makes a custom data set", async () => {
  const a = await call("POST", "/api/files/org/structure-datasets", { json: { companyId: ctx.comp?.id, name: `Legal ${T}` } }); ctx.compCustom = a.data;
  const b = await call("POST", "/api/files/org/structure-datasets", { json: { companyId: ctx.comp?.id, name: `legal ${T}` } });
  const c = await call("POST", "/api/files/org/structure-datasets", { json: { companyId: ctx.comp?.id, name: "a/b" } });
  const node = (await nodesAll()).find((n) => n.id === ctx.compCustom?.id);
  rec("company: New folder makes a custom data set", a.status === 200 && node?.nodeType === "dataset" && !node?.metadata?.vocabularyValue && b.status === 409 && c.status === 400, `create=${a.status} duplicate=${b.status} badName=${c.status}`);
});
await step("company: typed standard name counts as that standard set", async () => {
  const pick = ctx.compSug[1];
  const r = await call("POST", "/api/files/org/structure-datasets", { json: { companyId: ctx.comp?.id, name: pick?.label?.toLowerCase() } });
  const node = (await nodesAll()).find((n) => n.id === r.data?.id);
  rec("company: typed standard name counts as that standard set", r.status === 200 && node?.metadata?.vocabularyValue === pick?.value, `${r.status} vocabularyValue=${node?.metadata?.vocabularyValue} expected=${pick?.value}`);
});
await step("company: upload into a company data set", async () => {
  const r = await upload(`qa_company_${T}.pdf`, Buffer.concat([pdf, Buffer.from(`\n%co ${T}`)]), ctx.compDs?.folderId, ""); const f = r.data?.file || r.data;
  rec("company: upload into a company data set", r.status === 200 && f?.hierarchyDatasetId === ctx.compDs?.id, `${r.status} ${r.status !== 200 ? msg(r) : ""} dataset=${f?.hierarchyDatasetId === ctx.compDs?.id}`);
});
await step("company: non-company target refused", async () => { const r = await call("POST", "/api/files/org/structure-datasets", { json: { companyId: ctx.proj?.id, name: `X ${T}` } }); rec("company: non-company target refused", r.status === 404, `${r.status}`); });
await step("company: no data sets -> upload dialog pre-selects its project", async () => {
  const co = await call("POST", "/api/admin/hierarchy", { json: { nodeType: "company", name: `Bare Co ${T}`, parentId: ctx.vert?.id } }); ctx.bareCo = co.data;
  const pr = await call("POST", "/api/admin/hierarchy", { json: { nodeType: "project", name: `Bare P ${T}`, parentId: ctx.bareCo?.id } }); ctx.bareP = pr.data;
  const r = await call("GET", `/api/files/org/upload-destinations?folderId=${ctx.bareCo?.folderId}`);
  rec("company: no data sets -> upload dialog pre-selects its project", r.data?.current?.companyWithoutDatasets?.id === ctx.bareCo?.id && r.data?.current?.containerId === ctx.bareP?.id && !(r.data?.containers || []).some((c) => c.id === ctx.bareCo?.id), `hint=${r.data?.current?.companyWithoutDatasets?.name} preselect=${r.data?.current?.containerId === ctx.bareP?.id}`);
});
await step("placement: root browse-only", async () => { const r = await call("GET", "/api/files/org/placement?folderId=root"); rec("placement: root browse-only", r.status === 200 && r.data?.level === "root" && r.data?.canUpload === false && r.data?.hasStructure === true, `${r.status} level=${r.data?.level} canUpload=${r.data?.canUpload}`); });
await step("placement: project lists datasets", async () => { const r = await call("GET", `/api/files/org/placement?folderId=${ctx.proj?.folderId}`); rec("placement: project lists datasets", r.data?.level === "project" && !r.data?.canUpload && r.data?.datasets?.some((d) => d.id === ctx.ds?.id), `level=${r.data?.level} datasets=${r.data?.datasets?.length}`); });
await step("placement: dataset + subfolder allow", async () => { const a = await call("GET", `/api/files/org/placement?folderId=${folderId}`); const b = await call("GET", `/api/files/org/placement?folderId=${ctx.sub?.id}`); rec("placement: dataset + subfolder allow", a.data?.level === "dataset" && a.data?.canUpload && b.data?.level === "inside_dataset" && b.data?.canUpload && b.data?.dataset?.id === ctx.ds?.id && b.data?.trail?.length >= 4, `ds=${a.data?.level}/${a.data?.canUpload} sub=${b.data?.level}/${b.data?.canUpload} trail=${(b.data?.trail || []).map((t) => t.nodeType).join(">")}`); });
for (const [label, where] of [["root", "root"], ["vertical", () => ctx.vert?.folderId], ["company", () => ctx.comp?.folderId], ["project", () => ctx.proj?.folderId]]) {
  await step(`structure: upload at ${label} blocked`, async () => { const id = typeof where === "function" ? where() : where; const r = await upload(`qa_blocked_${label}_${T}.pdf`, pdf, id, ""); rec(`structure: upload at ${label} blocked`, is409(r), `${r.status} ${msg(r).slice(0, 110)}`); });
}
await step("structure: chunked upload at project blocked", async () => { const r = await call("POST", `/api/files/org/local-upload-chunk?sessionKey=s_blk_${T}&rangeStart=0&rangeEnd=${pdf.length - 1}&totalSize=${pdf.length}&isFinalChunk=1&parentId=${ctx.proj?.folderId}&relativePath=${encodeURIComponent(`qa_blkc_${T}.pdf`)}`, { raw: pdf, headers: { "content-type": "application/octet-stream" } }); rec("structure: chunked upload at project blocked", is409(r), `${r.status}`); });
await step("structure: new folder at root/company blocked", async () => { const a = await call("POST", "/api/folder/org/root", { json: { name: `Loose_${T}`, type: "folder" } }); const b = await call("POST", `/api/folder/org/${ctx.comp?.folderId}`, { json: { name: `Loose_${T}`, type: "folder" } }); rec("structure: new folder at root/company blocked", is409(a) && is409(b), `${a.status}/${b.status}`); });
await step("structure: folder tree upload at root blocked", async () => { const r = await call("POST", "/api/folder/upload-tree", { json: { paths: [`Tree_${T}`], destinationFolderId: "root", storageTarget: "local", bucket: "org" } }); rec("structure: folder tree upload at root blocked", is409(r), `${r.status}`); });
await step("structure: upload without datasetId gets tagged", async () => { const r = await upload(`qa_notag_${T}.pdf`, Buffer.concat([pdf, Buffer.from(`\n%nt ${T}`)]), ctx.sub?.id, ""); const f = r.data?.file || r.data; rec("structure: upload without datasetId gets tagged", r.status === 200 && f?.hierarchyDatasetId === ctx.ds?.id, `${r.status} datasetId=${f?.hierarchyDatasetId}`); });
await step("structure: structure folders protected", async () => {
  const ren = await call("POST", "/api/files/org/rename", { json: { file: { id: ctx.proj?.folderId }, name: `X_${T}` } });
  const mv = await call("POST", "/api/files/org/move", { json: { file: { id: ctx.ds?.folderId }, parentId: ctx.comp?.folderId } });
  const del = await call("POST", "/api/files/org/delete", { json: [ctx.vert?.folderId] });
  rec("structure: structure folders protected", is409(ren, "structure_folder") && is409(mv, "structure_folder") && is409(del, "structure_folder"), `rename=${ren.status} move=${mv.status} delete=${del.status}`);
});
await step("structure: move file out of dataset blocked", async () => { const r = await call("POST", "/api/files/org/move", { json: { file: { id: ctx.file?.id }, parentId: ctx.proj?.folderId } }); rec("structure: move file out of dataset blocked", is409(r), `${r.status}`); });
await step("structure: move file between datasets ok", async () => {
  if (!ctx.ds2?.folderId) return rec("structure: move file between datasets ok", true, "only one dataset (skipped)");
  const up = await upload(`qa_mv_${T}.pdf`, Buffer.concat([pdf, Buffer.from(`\n%mv ${T}`)])); const id = (up.data?.file || up.data)?.id;
  const r = await call("POST", "/api/files/org/move", { json: { file: { id }, parentId: ctx.ds2.folderId } });
  const l = await call("GET", `/api/files/list/org/${ctx.ds2.folderId}`); const moved = (l.data?.data || []).find((x) => x.id === id);
  rec("structure: move file between datasets ok", r.status === 200 && moved?.hierarchyDatasetId === ctx.ds2.id, `${r.status} datasetId=${moved?.hierarchyDatasetId === ctx.ds2.id ? "ds2" : moved?.hierarchyDatasetId}`);
});

await step("preview: get file", async () => { const r = await call("GET", `/api/files/org/file/${ctx.file?.id}`); rec("preview: get file", r.status === 200, `${r.status} ct=${r.headers.get("content-type")}`); });
await step("download", async () => { const r = await call("GET", `/api/files/org/download/${ctx.file?.id}`); rec("download", r.status === 200 && (typeof r.data === "string" ? r.data.length : 1) > 100, `${r.status} ct=${r.headers.get("content-type")} len=${typeof r.data === "string" ? r.data.length : "json"}`); });
await step("rename", async () => { const r = await call("POST", "/api/files/org/rename", { json: { file: { id: ctx.file?.id }, name: `qa_renamed_${T}.pdf` } }); rec("rename", r.status === 200, `${r.status} ${msg(r).slice(0, 120)}`); });
await step("metadata: tags/description/custom", async () => {
  const r = await call("PATCH", `/api/files/org/metadata/${ctx.file?.id}`, { json: { tags: ["qa", "brief"], description: "QA desc", customMetadata: { campaign: "X" } } });
  rec("metadata: tags/description/custom", r.status === 200 && r.data?.description === "QA desc", `${r.status} tags=${JSON.stringify(r.data?.tags)} desc=${r.data?.description}`);
});
await step("metadata: source/derivative link", async () => { if (!ctx.dup?.id) return rec("metadata: source/derivative link", false, "no second file"); const r = await call("PATCH", `/api/files/org/metadata/${ctx.dup.id}`, { json: { sourceFileId: ctx.file?.id } }); rec("metadata: source/derivative link", r.status === 200, `${r.status} ${msg(r).slice(0, 100)}`); });
await step("copy", async () => { const r = await call("POST", "/api/files/org/copy", { json: { file: { id: ctx.file?.id }, name: `qa_copy_${T}.pdf` } }); ctx.copy = r.data?.file || r.data; rec("copy", r.status === 200, `${r.status} ${msg(r).slice(0, 120)}`); });
await step("move-preview -> other dataset", async () => { const r = await call("POST", "/api/files/org/move-preview", { json: { fileId: ctx.file?.id, parentId: ctx.ds2?.folderId } }); rec("move-preview -> other dataset", r.status === 200, `${r.status} ${JSON.stringify(r.data).slice(0, 220)}`); });
await step("move -> other dataset (dataset retagged?)", async () => {
  const r = await call("POST", "/api/files/org/move", { json: { file: { id: ctx.file?.id }, parentId: ctx.ds2?.folderId } });
  const g = await call("GET", `/api/files/org/file/${ctx.file?.id}`); const f = g.data?.file || g.data;
  rec("move -> other dataset (dataset retagged?)", r.status === 200 && f?.hierarchyDatasetId === ctx.ds2?.id, `${r.status} ${r.status !== 200 ? msg(r) : ""} now datasetId=${f?.hierarchyDatasetId} expected=${ctx.ds2?.id}`);
});
// ---------- NAMING FOLLOWS THE FILE ON MOVE / COPY / RENAME ----------
const is422 = (r) => r.status === 422 && r.data?.data?.status === "nomenclature_warning";
const fileRow = async (id) => { const g = await call("GET", `/api/files/org/file/${id}`); return g.data?.file || g.data; };
const compliantUpload = async (stem, parentId, datasetId, tag) => {
  const s = await call("POST", "/api/nomenclature/hierarchy-preview", { json: { parentId, datasetId, fileName: `${stem}.pdf` } });
  const r = await upload(s.data?.suggestedName, Buffer.concat([pdf, Buffer.from(`\n%${tag} ${T}`)]), parentId, datasetId);
  return r.data?.file || r.data;
};
if (ctx.ds2?.folderId) {
  await call("PUT", `/api/admin/naming-rules/${ctx.vert?.id}`, { json: { template: "{company}_{project}_{dataset}_{file_name}_v{version}", maxDescriptionLen: 60, enforce: true } });
  const nm = {};
  await step("naming move: preview shows from, to and the new name", async () => {
    nm.a = await compliantUpload(`Launch Film ${T}`, ctx.ds.folderId, ctx.ds.id, "nma");
    const r = await call("POST", "/api/files/org/move-preview", { json: { fileId: nm.a?.id, parentId: ctx.ds2.folderId } });
    nm.expected = r.data?.renames?.[0]?.newName;
    rec("naming move: preview shows from, to and the new name", r.status === 200 && r.data?.renamedCount === 1 && r.data?.renames?.[0]?.oldName === nm.a?.name && nm.expected?.includes(`_launch-film-${T}_v1.pdf`) && r.data?.from?.endsWith(ctx.ds.name) && r.data?.to?.endsWith(ctx.ds2.name), `${r.status} from=${r.data?.from} to=${r.data?.to} ${nm.a?.name} -> ${nm.expected}`);
  });
  await step("naming move: file renamed to match the new data set", async () => {
    const r = await call("POST", "/api/files/org/move", { json: { file: { id: nm.a?.id }, parentId: ctx.ds2.folderId } }); nm.undo = r.data?.undoToken;
    const f = await fileRow(nm.a?.id);
    rec("naming move: file renamed to match the new data set", r.status === 200 && r.data?.renamed === 1 && f?.name === nm.expected && f?.hierarchyDatasetId === ctx.ds2.id && !!nm.undo, `${r.status} ${msg(r)} name=${f?.name}`);
  });
  await step("naming move: renamed file still downloads", async () => { const r = await call("GET", `/api/files/org/download/${nm.a?.id}`); rec("naming move: renamed file still downloads", r.status === 200, `${r.status}`); });
  await step("naming move: audit says it was renamed", async () => {
    const r = await call("GET", "/api/admin/audit-log?action=asset_move"); const e = (r.data || []).find((x) => x.resourceId === nm.a?.id);
    rec("naming move: audit says it was renamed", /renamed to/.test(e?.summary || ""), e?.summary || "no event");
  });
  await step("naming move: undo restores place and exact old name", async () => {
    const r = await call("POST", "/api/files/org/move-undo", { json: { token: nm.undo } }); const f = await fileRow(nm.a?.id);
    const again = await call("POST", "/api/files/org/move-undo", { json: { token: nm.undo } });
    rec("naming move: undo restores place and exact old name", r.status === 200 && f?.name === nm.a?.name && f?.parentId === ctx.ds.folderId && f?.hierarchyDatasetId === ctx.ds.id && again.status === 410, `${r.status} name=${f?.name} parentBack=${f?.parentId === ctx.ds.folderId} secondUndo=${again.status}`);
  });
  await step("naming move: name taken in the data set gets -2", async () => {
    nm.b = await compliantUpload(`Launch Film ${T}`, ctx.ds2.folderId, ctx.ds2.id, "nmb");
    const r = await call("POST", "/api/files/org/move", { json: { file: { id: nm.a?.id }, parentId: ctx.ds2.folderId } }); const f = await fileRow(nm.a?.id);
    rec("naming move: name taken in the data set gets -2", r.status === 200 && nm.b?.name === nm.expected && f?.name?.includes(`_launch-film-${T}-2_v1.pdf`), `${r.status} ${msg(r)} existing=${nm.b?.name} moved=${f?.name}`);
  });
  await step("naming move: files inside a moved folder renamed", async () => {
    const sub = await call("POST", `/api/folder/org/${ctx.ds.folderId}`, { json: { name: `Pack_${T}`, type: "folder" } });
    const inner = await compliantUpload(`Deck ${T}`, sub.data?.id, ctx.ds.id, "nmc");
    const p = await call("POST", "/api/files/org/move-preview", { json: { fileId: sub.data?.id, parentId: ctx.ds2.folderId } });
    const r = await call("POST", "/api/files/org/move", { json: { file: { id: sub.data?.id }, parentId: ctx.ds2.folderId } });
    const f = await fileRow(inner?.id);
    const u = await call("POST", "/api/files/org/move-undo", { json: { token: r.data?.undoToken } }); const back = await fileRow(inner?.id);
    rec("naming move: files inside a moved folder renamed", p.data?.renamedCount === 1 && r.status === 200 && f?.name === p.data?.renames?.[0]?.newName && f?.hierarchyDatasetId === ctx.ds2.id && u.status === 200 && back?.name === inner?.name, `preview=${p.data?.renamedCount} move=${r.status} inner=${f?.name} undo=${u.status} back=${back?.name === inner?.name}`);
  });
  await step("naming copy: suggestion follows the rule", async () => {
    const r = await call("POST", "/api/files/org/copy-name", { json: { fileId: nm.b?.id } }); nm.copyName = r.data?.suggestedName;
    rec("naming copy: suggestion follows the rule", r.status === 200 && nm.copyName?.includes(`_launch-film-${T}-copy_v1.pdf`) && /<name>/.test(r.data?.example || ""), `${r.status} ${nm.copyName} example=${r.data?.example}`);
  });
  await step("naming copy: bad name refused, suggestion accepted", async () => {
    const bad = await call("POST", "/api/files/org/copy", { json: { file: { id: nm.b?.id }, name: `whatever ${T}.pdf` } });
    const ok = await call("POST", "/api/files/org/copy", { json: { file: { id: nm.b?.id }, name: nm.copyName } });
    rec("naming copy: bad name refused, suggestion accepted", is422(bad) && ok.status === 200 && (ok.data?.file || ok.data)?.name === nm.copyName, `bad=${bad.status} ok=${ok.status} ${msg(ok)}`);
  });
  await step("naming rename: must follow the rule when enforced", async () => {
    const bad = await call("POST", "/api/files/org/rename", { json: { file: { id: nm.b?.id }, name: `final-final ${T}.pdf` } });
    const good = nm.b?.name.replace(`launch-film-${T}`, `teaser-${T}`);
    const ok = await call("POST", "/api/files/org/rename", { json: { file: { id: nm.b?.id }, name: good } });
    const hint = await call("POST", "/api/nomenclature/hierarchy-preview", { json: { parentId: ctx.ds2.folderId, datasetId: ctx.ds2.id, fileName: good } });
    rec("naming rename: must follow the rule when enforced", is422(bad) && ok.status === 200 && /<name>/.test(hint.data?.example || ""), `bad=${bad.status} ok=${ok.status} ${msg(ok)} example=${hint.data?.example}`);
  });
  await call("PUT", `/api/admin/naming-rules/${ctx.vert?.id}`, { json: { template: "{company}_{project}_{dataset}_{file_name}_v{version}", maxDescriptionLen: 60, enforce: false } });
  await step("naming: enforce off leaves free names alone", async () => {
    const r = await call("POST", "/api/files/org/rename", { json: { file: { id: nm.b?.id }, name: `free name ${T}.pdf` } });
    const m = await call("POST", "/api/files/org/move", { json: { file: { id: nm.b?.id }, parentId: ctx.ds.folderId } }); const f = await fileRow(nm.b?.id);
    rec("naming: enforce off leaves free names alone", r.status === 200 && m.status === 200 && m.data?.renamed === 0 && f?.name === `free name ${T}.pdf`, `rename=${r.status} move=${m.status} renamed=${m.data?.renamed} name=${f?.name}`);
  });
  await step("naming: enforce off still renames names that followed the rule", async () => {
    const m = await call("POST", "/api/files/org/move", { json: { file: { id: nm.a?.id }, parentId: ctx.ds.folderId } }); const f = await fileRow(nm.a?.id);
    rec("naming: enforce off still renames names that followed the rule", m.status === 200 && m.data?.renamed === 1 && f?.name?.includes(`_${(ctx.ds.name || "").replace(/[^A-Za-z0-9]+/g, "-")}_launch-film-${T}`), `move=${m.status} renamed=${m.data?.renamed} name=${f?.name}`);
  });
}

await step("favorite: add", async () => { const r = await call("POST", "/api/files/org/favorite", { json: { file: ctx.file?.id, add: true } }); rec("favorite: add", r.status === 200, `${r.status} ${msg(r).slice(0, 100)}`); });
await step("favorites: list", async () => { const r = await call("GET", "/api/files/org/favorites"); const ids = (r.data?.data || r.data || []).map?.((f) => f.id) || []; rec("favorites: list", r.status === 200 && ids.includes(ctx.file?.id), `${r.status} n=${ids.length}`); });
await step("recent: list", async () => { const r = await call("GET", "/api/files/org/recent"); const ids = (r.data?.data || r.data || []).map?.((f) => f.id) || []; rec("recent: list", r.status === 200 && ids.includes(ctx.file?.id), `${r.status} n=${ids.length}`); });
await step("search: keyword", async () => { const r = await call("GET", `/api/files/org/search?q=qa_renamed_${T}`); const arr = r.data?.data || r.data || []; rec("search: keyword", r.status === 200 && arr.length > 0, `${r.status} n=${arr.length ?? msg(r)}`); });
await step("search: facet by dataset", async () => { const r = await call("GET", `/api/files/org/facet-search?q=qa&datasetId=${ctx.ds2?.id}`); const arr = r.data?.data || r.data?.files || []; rec("search: facet by dataset", r.status === 200 && arr.length > 0, `${r.status} n=${arr.length} keys=${Object.keys(r.data || {}).join(",")}`); });
await step("search: facet by tag", async () => { const r = await call("GET", `/api/files/org/facet-search?tags=brief`); const arr = r.data?.data || r.data?.files || []; rec("search: facet by tag", r.status === 200 && arr.length > 0, `${r.status} n=${arr.length}`); });

// versions
await step("version: upload v2", async () => { const fd = new FormData(); fd.append("file", new Blob([Buffer.concat([pdf, Buffer.from("\n%v2")])], { type: "application/pdf" }), "v2.pdf"); fd.append("note", "second"); const r = await call("POST", `/api/files/org/versions/${ctx.file?.id}`, { form: fd }); ctx.verBefore = r.data?.version; rec("version: upload v2", r.status === 200 && r.data?.version >= 2, `${r.status} version=${r.data?.version} ${r.status !== 200 ? msg(r) : ""}`); });
await step("version: list", async () => { const r = await call("GET", `/api/files/org/versions/${ctx.file?.id}`); const arr = r.data?.versions || r.data || []; ctx.ver = arr.find?.((v) => v.version === 1 && !String(v.id).startsWith("current:")); rec("version: list", r.status === 200 && !!ctx.ver, `${r.status} ${JSON.stringify(arr).slice(0, 160)}`); });
await step("version: restore v1", async () => { const r = await call("POST", `/api/files/org/versions/${ctx.file?.id}/${ctx.ver?.id}`); const d = await call("GET", `/api/files/org/download/${ctx.file?.id}`); rec("version: restore v1", r.status === 200 && r.data?.version === ctx.verBefore + 1 && d.data.length === pdf.toString().length, `${r.status} version=${r.data?.version} restoredSizeMatchesV1=${typeof d.data === "string" && d.data.length === pdf.toString().length}`); });

// collections
await step("collection: create", async () => { const r = await call("POST", "/api/collections", { json: { name: `QA Coll ${T}`, companyId: ctx.comp?.id } }); ctx.coll = r.data?.collection || r.data; rec("collection: create", r.status === 200 && !!ctx.coll?.id, `${r.status} ${msg(r).slice(0, 120)}`); });
await step("collection: add item", async () => { const r = await call("POST", `/api/collections/${ctx.coll?.id}/items`, { json: { fileId: ctx.file?.id } }); rec("collection: add item", r.status === 200, `${r.status} ${msg(r).slice(0, 120)}`); });
await step("collection: get", async () => { const r = await call("GET", `/api/collections/${ctx.coll?.id}`); const items = r.data?.items || []; rec("collection: get", r.status === 200 && items.some((i) => (i.id || i.fileId) === ctx.file?.id), `${r.status} items=${items.length}`); });
await step("collection: available files", async () => { const r = await call("GET", `/api/collections/available?companyId=${ctx.comp?.id}`); rec("collection: available files", r.status === 200, `${r.status} n=${(r.data?.data || r.data || []).length}`); });
await step("collection: rename", async () => { const r = await call("PUT", `/api/collections/${ctx.coll?.id}`, { json: { name: `QA Coll R ${T}` } }); rec("collection: rename", r.status === 200, `${r.status}`); });
await step("collection: remove item", async () => { const r = await call("DELETE", `/api/collections/${ctx.coll?.id}/items/${ctx.file?.id}`); rec("collection: remove item", r.status === 200, `${r.status} ${msg(r).slice(0, 80)}`); });

// sharing
await step("asset group: create", async () => { const r = await call("POST", "/api/admin/asset-groups", { json: { name: `QA Team ${T}`, description: "qa" } }); ctx.grp = r.data?.group || r.data; rec("asset group: create", r.status === 200 && !!ctx.grp?.id, `${r.status} ${msg(r).slice(0, 100)}`); });
await step("internal share: file -> group", async () => { const r = await call("POST", "/api/asset-shares", { json: { resourceType: "file", resourceId: ctx.file?.id, groupIds: [ctx.grp?.id], role: "view" } }); ctx.share = r.data; rec("internal share: file -> group", r.status === 200, `${r.status} ${msg(r).slice(0, 140)}`); });
await step("internal share: list outgoing", async () => { const r = await call("GET", `/api/asset-shares?resourceType=file&resourceId=${ctx.file?.id}`); rec("internal share: list outgoing", r.status === 200, `${r.status} ${JSON.stringify(r.data).slice(0, 140)}`); });
await step("share link: create (pw)", async () => { const r = await call("POST", "/api/asset-share-links", { json: { resourceType: "file", resourceId: ctx.file?.id, password: "secretpass1", allowDownload: true } }); ctx.link = r.data; rec("share link: create (pw)", r.status === 200 && !!r.data?.token, `${r.status} ${msg(r).slice(0, 120)}`); });
await step("public share: no pw -> 401", async () => { const r = await fetch(`${BASE}/api/public-shares/${ctx.link?.token}`); rec("public share: no pw -> 401", r.status === 401, `${r.status}`); });
await step("public share: with pw", async () => { const r = await fetch(`${BASE}/api/public-shares/${ctx.link?.token}?password=secretpass1`); rec("public share: with pw", r.status === 200, `${r.status}`); });
await step("public share: download", async () => { const r = await fetch(`${BASE}/api/public-shares/${ctx.link?.token}/download/${ctx.file?.id}?password=secretpass1`); rec("public share: download", r.status === 200, `${r.status} ct=${r.headers.get("content-type")}`); });
await step("share link: list + revoke", async () => {
  const l = await call("GET", `/api/asset-share-links?resourceType=file&resourceId=${ctx.file?.id}`); const arr = l.data?.links || l.data || []; const link = arr.find?.((x) => x.token === ctx.link?.token) || arr[0];
  const r = await call("DELETE", `/api/asset-share-links/${link?.id}`); const p = await fetch(`${BASE}/api/public-shares/${ctx.link?.token}?password=secretpass1`);
  rec("share link: list + revoke", r.status === 200 && p.status === 404, `list=${l.status} views=${link?.viewCount} downloads=${link?.downloadCount} revoke=${r.status} afterRevoke=${p.status}`);
});
await step("shared page: list", async () => { const r = await call("GET", "/api/files/org/shared"); rec("shared page: list", r.status === 200, `${r.status} ${JSON.stringify(r.data).slice(0, 120)}`); });

// ---------- SEARCH FILTERS (Phase 4) ----------
const searchIds = async (qs) => { const r = await call("GET", `/api/files/org/search?${qs}`); return { r, ids: (Array.isArray(r.data) ? r.data : r.data?.data || []).map((f) => f.id), rows: Array.isArray(r.data) ? r.data : [] }; };
await step("search: by company", async () => { const { r, ids, rows } = await searchIds(`companyId=${ctx.comp?.id}`); rec("search: by company", r.status === 200 && ids.includes(ctx.file?.id) && rows.every((f) => f.type !== "folder"), `${r.status} n=${ids.length} hasFile=${ids.includes(ctx.file?.id)}`); });
await step("search: by vertical", async () => { const { r, ids } = await searchIds(`verticalId=${ctx.vert?.id}`); rec("search: by vertical", r.status === 200 && ids.includes(ctx.file?.id), `${r.status} n=${ids.length}`); });
await step("search: by client group", async () => { const { r, ids } = await searchIds(`clientGroupId=${ctx.cg}`); rec("search: by client group", r.status === 200 && ids.includes(ctx.file?.id), `${r.status} n=${ids.length}`); });
await step("search: by project", async () => { const { r, ids } = await searchIds(`projectId=${ctx.proj?.id}`); rec("search: by project", r.status === 200 && ids.includes(ctx.file?.id), `${r.status} n=${ids.length}`); });
await step("search: type pdf vs image", async () => { const a = await searchIds(`companyId=${ctx.comp?.id}&type=pdf`); const b = await searchIds(`companyId=${ctx.comp?.id}&type=image`); rec("search: type pdf vs image", a.ids.includes(ctx.file?.id) && !b.ids.includes(ctx.file?.id), `pdf=${a.ids.length} image=${b.ids.length}`); });
await step("search: date range", async () => {
  const today = new Date().toISOString().slice(0, 10); const tomorrow = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
  const a = await searchIds(`companyId=${ctx.comp?.id}&dateFrom=${today}&dateTo=${today}`); const b = await searchIds(`companyId=${ctx.comp?.id}&dateFrom=${tomorrow}`);
  rec("search: date range", a.ids.includes(ctx.file?.id) && b.ids.length === 0, `today=${a.ids.length} fromTomorrow=${b.ids.length}`);
});
await step("search: other company excludes file", async () => { const other = flat(ctx.tree || []).find((n) => n.nodeType === "company" && n.id !== ctx.comp?.id); if (!other) return rec("search: other company excludes file", true, "no other company (skipped)"); const { ids } = await searchIds(`companyId=${other.id}`); rec("search: other company excludes file", !ids.includes(ctx.file?.id), `n=${ids.length}`); });
await step("search: invalid date -> 400", async () => { const { r } = await searchIds("dateFrom=nope"); rec("search: invalid date -> 400", r.status === 400, `${r.status}`); });
await step("search: no query no filter -> []", async () => { const { r, ids } = await searchIds(""); rec("search: no query no filter -> []", r.status === 200 && ids.length === 0, `${r.status} n=${ids.length}`); });

// ---------- AUDIT + RECENT (Phase 5) ----------
await step("audit: preview + download logged", async () => {
  await call("GET", `/api/files/org/download/${ctx.file?.id}?inline=true`); await call("GET", `/api/files/org/download/${ctx.file?.id}`);
  const a = await call("GET", "/api/admin/audit-log?action=asset_preview"); const b = await call("GET", "/api/admin/audit-log?action=asset_download");
  const hit = (x) => (x.data || []).some((e) => e.resourceId === ctx.file?.id);
  rec("audit: preview + download logged", hit(a) && hit(b), `preview=${hit(a)} download=${hit(b)}`);
});
await step("audit: download throttled", async () => {
  await call("GET", `/api/files/org/download/${ctx.file?.id}`); const b = await call("GET", "/api/admin/audit-log?action=asset_download");
  const n = (b.data || []).filter((e) => e.resourceId === ctx.file?.id).length; rec("audit: download throttled", n === 1, `entries=${n}`);
});
for (const action of ["asset_upload", "asset_copy", "asset_version_upload", "folder_create", "external_preview", "external_download", "naming_rule_update"]) {
  await step(`audit: ${action}`, async () => { const r = await call("GET", `/api/admin/audit-log?action=${action}`); rec(`audit: ${action}`, r.status === 200 && (r.data || []).length > 0, `${r.status} n=${(r.data || []).length}`); });
}
await step("recent: has file, no hierarchy folders", async () => {
  const r = await call("GET", "/api/files/org/recent"); const arr = r.data?.data || [];
  const hierFolders = new Set(flat(ctx.tree2 || ctx.tree || []).map((n) => n.folderId).filter(Boolean));
  [ctx.vert, ctx.comp, ctx.proj, ctx.ds].forEach((n) => n?.folderId && hierFolders.add(n.folderId));
  rec("recent: has file, no hierarchy folders", r.status === 200 && arr.some((f) => f.id === ctx.file?.id) && !arr.some((f) => hierFolders.has(f.id)), `${r.status} n=${arr.length}`);
});

// ---------- FILE SETTINGS (Phase 6) ----------
await step("settings: read defaults", async () => { const r = await call("GET", "/api/organizations/file-settings"); ctx.fs0 = r.data; rec("settings: read defaults", r.status === 200 && r.data?.trashRetentionDays >= 0 && r.data?.maxUploadBytes > 0, `${r.status} ${JSON.stringify(r.data)}`); });
await step("settings: invalid rejected", async () => { const a = await call("PUT", "/api/organizations/file-settings", { json: { trashRetentionDays: -1 } }); const b = await call("PUT", "/api/organizations/file-settings", { json: { maxUploadBytes: 10 } }); rec("settings: invalid rejected", a.status === 400 && b.status === 400, `${a.status}/${b.status}`); });
await step("settings: max upload 1 MB enforced", async () => {
  const s1 = await call("PUT", "/api/organizations/file-settings", { json: { maxUploadBytes: 1024 * 1024 } });
  const big = Buffer.concat([pdf, Buffer.alloc(1024 * 1024 + 10, 32)]);
  const small = await upload(`qa_big_${T}.pdf`, big);
  const ch = await chunk(`qa_bigc_${T}.pdf`, big);
  const ok = await upload(`qa_small_${T}.pdf`, Buffer.concat([pdf, Buffer.from(`\n%small ${T}`)]));
  await call("PUT", "/api/organizations/file-settings", { json: { maxUploadBytes: ctx.fs0?.maxUploadBytes || 5 * 1024 ** 3 } });
  rec("settings: max upload 1 MB enforced", s1.status === 200 && small.status === 413 && ch.status === 413 && ok.status === 200, `set=${s1.status} small=${small.status} chunk=${ch.status} underLimit=${ok.status}`);
});
await step("settings: retention purge keeps fresh trash", async () => {
  await call("PUT", "/api/organizations/file-settings", { json: { trashRetentionDays: 30 } });
  const up = await upload(`qa_ret_${T}.pdf`, Buffer.concat([pdf, Buffer.from(`\n%ret ${T}`)])); ctx.ret = up.data?.file || up.data;
  await call("POST", "/api/files/org/delete", { json: [ctx.ret?.id] });
  const p = await call("POST", "/api/files/org/trash-purge-expired");
  const t = await call("GET", "/api/files/org/trash"); const inTrash = (t.data?.data || []).some((f) => f.id === ctx.ret?.id);
  rec("settings: retention purge keeps fresh trash", p.status === 200 && inTrash, `${p.status} purged=${p.data?.purged} stillInTrash=${inTrash}`);
});
if (process.env.DAM_E2E_DB) {
  // Only against a throwaway test DB: backdate the trashed item past retention.
  await step("settings: retention purge removes expired", async () => {
    const { default: Database } = await import("better-sqlite3");
    const db = new Database(process.env.DAM_E2E_DB); db.prepare("UPDATE files SET deleted_at = ? WHERE id = ?").run(new Date(Date.now() - 40 * 864e5).toISOString(), ctx.ret?.id); db.close();
    const p = await call("POST", "/api/files/org/trash-purge-expired"); const g = await call("GET", `/api/files/org/file/${ctx.ret?.id}`);
    const a = await call("GET", "/api/admin/audit-log?action=trash_retention_purge");
    rec("settings: retention purge removes expired", p.status === 200 && p.data?.purged >= 1 && g.status === 404 && (a.data || []).length > 0, `${p.status} purged=${p.data?.purged} afterGet=${g.status} audit=${(a.data || []).length}`);
  });
}

// trash
await step("trash: delete", async () => { const r = await call("POST", "/api/files/org/delete", { json: [ctx.copy?.id || ctx.file?.id] }); rec("trash: delete", r.status === 200, `${r.status} ${msg(r).slice(0, 100)}`); });
await step("trash: list", async () => { const r = await call("GET", "/api/files/org/trash"); const arr = r.data?.data || r.data || []; ctx.trashItem = arr.find?.((f) => f.id === ctx.copy?.id) || arr[0]; rec("trash: list", r.status === 200 && !!ctx.trashItem, `${r.status} n=${arr.length}`); });
await step("trash: restore", async () => { const r = await call("POST", "/api/files/org/restore", { json: [ctx.trashItem?.id] }); const g = await call("GET", `/api/files/org/file/${ctx.trashItem?.id}`); rec("trash: restore", r.status === 200 && g.status === 200, `${r.status} afterRestore get=${g.status} ${msg(r).slice(0, 100)}`); });
await step("trash: bulk delete folder (cascade)", async () => { const r = await call("POST", "/api/files/org/delete", { json: [ctx.sub?.id] }); rec("trash: bulk delete folder (cascade)", r.status === 200, `${r.status} ${msg(r).slice(0, 100)}`); });

await step("trash: permanent delete logs asset_purge", async () => {
  const up = await upload(`qa_purge_${T}.pdf`, Buffer.concat([pdf, Buffer.from(`\n%purge ${T}`)])); const id = (up.data?.file || up.data)?.id;
  await call("POST", "/api/files/org/delete", { json: [id] }); const r = await call("POST", "/api/files/org/delete", { json: [id] });
  const a = await call("GET", "/api/admin/audit-log?action=asset_purge"); const hit = (a.data || []).some((e) => (e.details?.fileIds || []).includes(id));
  rec("trash: permanent delete logs asset_purge", r.status === 200 && hit, `${r.status} logged=${hit}`);
});

// structure delete
await step("hierarchy: delete manual dataset", async () => { const r = await call("DELETE", `/api/admin/hierarchy/${ctx.dsManual?.id}`); rec("hierarchy: delete manual dataset", r.status === 200, `${r.status} ${msg(r).slice(0, 100)}`); });
await step("hierarchy: delete with files needs verification", async () => { const r = await call("DELETE", `/api/admin/hierarchy/${ctx.comp?.id}`); const t = await call("GET", "/api/admin/hierarchy"); rec("hierarchy: delete with files needs verification", r.status === 403 && r.data?.data?.status === "verification_required" && flat(t.data || []).some((n) => n.id === ctx.comp?.id), `${r.status} ${msg(r).slice(0, 100)}`); });
await step("vocab: deactivate", async () => { const r = await call("PATCH", `/api/admin/dataset-vocabulary/${ctx.vocabNew?.id}`, { json: { active: false } }); rec("vocab: deactivate", r.status === 200, `${r.status}`); });

// audit
await step("audit log: records actions", async () => { const r = await call("GET", "/api/admin/audit-log"); const arr = r.data?.events || r.data?.data || r.data || []; const acts = [...new Set((arr.map ? arr : []).map((e) => e.action))]; rec("audit log: records actions", r.status === 200, `${r.status} actions=${acts.join(",")}`); });

// ---------- OPTION A: upload/new folder from any level (DAM_V2 dialogs) ----------
await step("destinations: root lists company + project with datasets", async () => {
  const r = await call("GET", "/api/files/org/upload-destinations?folderId=root"); const list = r.data?.containers || [];
  const c = list.find((x) => x.id === ctx.comp?.id); const p = list.find((x) => x.id === ctx.proj?.id);
  rec("destinations: root lists company + project with datasets", r.status === 200 && c?.nodeType === "company" && p?.nodeType === "project" && p?.datasets?.some((d) => d.id === ctx.ds?.id) && p?.label?.includes("▸"), `${r.status} containers=${list.length} projectDatasets=${p?.datasets?.length}`);
});
await step("destinations: preselect from project, dataset, sub-folder", async () => {
  const a = await call("GET", `/api/files/org/upload-destinations?folderId=${ctx.proj?.folderId}`);
  const b = await call("GET", `/api/files/org/upload-destinations?folderId=${ctx.ds?.folderId}`);
  const sub = await call("POST", `/api/folder/org/${ctx.ds?.folderId}`, { json: { name: `Dlg_${T}`, type: "folder" } }); ctx.dlgSub = sub.data;
  const c = await call("GET", `/api/files/org/upload-destinations?folderId=${ctx.dlgSub?.id}`);
  const v = await call("GET", `/api/files/org/upload-destinations?folderId=${ctx.vert?.folderId}`);
  rec("destinations: preselect from project, dataset, sub-folder", a.data?.current?.containerId === ctx.proj?.id && b.data?.current?.datasetId === ctx.ds?.id && c.data?.current?.folder?.id === ctx.dlgSub?.id && c.data?.current?.folder?.datasetId === ctx.ds?.id && !!v.data?.current?.containerId,
    `project=${a.data?.current?.containerId === ctx.proj?.id} dataset=${b.data?.current?.datasetId === ctx.ds?.id} subfolder=${c.data?.current?.folder?.name} vertical->${v.data?.current?.containerId ? "first container" : "none"}`);
});
await step("dialog upload: description, tags, source link saved", async () => {
  const src = await upload(`qa_src_${T}.pdf`, Buffer.concat([pdf, Buffer.from(`\n%src ${T}`)])); ctx.src = src.data?.file || src.data;
  const qs = `description=${encodeURIComponent("Launch banner")}&tags=${encodeURIComponent("Q1, Hero , q1")}&sourceFileId=${ctx.src?.id}`;
  const r = await call("POST", `/api/files/org/local-upload?parentId=${ctx.ds2?.folderId || folderId}&relativePath=${encodeURIComponent(`qa_exp_${T}.pdf`)}&${qs}`, { raw: Buffer.concat([pdf, Buffer.from(`\n%exp ${T}`)]), headers: { "content-type": "application/pdf" } });
  ctx.exp = r.data?.file || r.data;
  const g = await call("GET", `/api/files/org/file/${ctx.exp?.id}`);
  rec("dialog upload: description, tags, source link saved", r.status === 200 && g.data?.description === "Launch banner" && JSON.stringify((g.data?.tags || []).slice(0, 2)) === JSON.stringify(["q1", "hero"]) && (g.data?.tags || []).filter((t) => t === "q1").length === 1 && g.data?.sourceFileId === ctx.src?.id, `${r.status} desc=${g.data?.description} tags=${JSON.stringify(g.data?.tags)} source=${g.data?.sourceFileId === ctx.src?.id}`);
});
await step("exports: source lists its export", async () => { const r = await call("GET", `/api/files/org/exports/${ctx.src?.id}`); rec("exports: source lists its export", r.status === 200 && (r.data || []).some((x) => x.id === ctx.exp?.id), `${r.status} n=${(r.data || []).length}`); });
await step("dialog upload: unknown source file -> 404", async () => { const r = await call("POST", `/api/files/org/local-upload?parentId=${folderId}&relativePath=${encodeURIComponent(`qa_nosrc_${T}.pdf`)}&sourceFileId=nope`, { raw: Buffer.concat([pdf, Buffer.from(`\n%ns ${T}`)]), headers: { "content-type": "application/pdf" } }); rec("dialog upload: unknown source file -> 404", r.status === 404, `${r.status}`); });
await step("naming: suggested name built from the file name, not the description", async () => {
  const r = await call("POST", "/api/nomenclature/hierarchy-preview", { json: { parentId: folderId, datasetId: ctx.ds?.id, fileName: "Launch Banner FINAL.pdf", description: "A long free-text description that must not end up in the file name" } });
  rec("naming: suggested name built from the file name, not the description", r.status === 200 && /_launch-banner-final_v1\.pdf$/.test(r.data?.suggestedName || "") && !/free-text/.test(r.data?.suggestedName || "") && r.data?.compliant === false, `${r.status} suggested=${r.data?.suggestedName} applies=${r.data?.applies}`);
});
await step("file record exposes author/description", async () => { const r = await call("GET", `/api/files/list/org/${ctx.ds2?.folderId || folderId}`); const f = (r.data?.data || []).find((x) => x.id === ctx.exp?.id); rec("file record exposes author/description", !!f?.authorId && f?.description === "Launch banner", `author=${!!f?.authorId} desc=${f?.description}`); });

// ---------- STRUCTURE EDITING: move and deactivate ----------
await step("structure: move project to another company (folder follows)", async () => {
  const co = await call("POST", "/api/admin/hierarchy", { json: { nodeType: "company", name: `Move Co ${T}`, parentId: ctx.vert?.id } }); ctx.moveCo = co.data;
  const pr = await call("POST", "/api/admin/hierarchy", { json: { nodeType: "project", name: `Move P ${T}`, parentId: ctx.comp?.id } }); ctx.moveP = pr.data;
  const tree = await call("GET", "/api/admin/hierarchy"); ctx.moveDs = flat(tree.data || []).find((n) => n.parentId === ctx.moveP?.id && n.nodeType === "dataset" && n.folderId);
  const up = await upload(`qa_moved_${T}.pdf`, Buffer.concat([pdf, Buffer.from(`\n%moved ${T}`)]), ctx.moveDs?.folderId, ""); ctx.movedFile = up.data?.file || up.data;
  const r = await call("PUT", `/api/admin/hierarchy/${ctx.moveP?.id}`, { json: { parentId: ctx.moveCo?.id } });
  const folder = await call("GET", `/api/folder/org/${ctx.moveP?.folderId}`); const path = folder.data?.folder?.path || folder.data?.path || "";
  const list = await call("GET", `/api/files/list/org/${ctx.moveDs?.folderId}`); const still = (list.data?.data || []).find((x) => x.id === ctx.movedFile?.id);
  const dl = await call("GET", `/api/files/org/download/${ctx.movedFile?.id}`);
  const audit = await call("GET", "/api/admin/audit-log?action=project_move");
  rec("structure: move project to another company (folder follows)", up.status === 200 && r.status === 200 && path.includes(`Move Co ${T}`) && still?.hierarchyDatasetId === ctx.moveDs?.id && dl.status === 200 && (audit.data || []).length > 0,
    `upload=${up.status} move=${r.status} path=${path} fileKeptDataset=${still?.hierarchyDatasetId === ctx.moveDs?.id} download=${dl.status} audit=${(audit.data || []).length}`);
});
await step("structure: move into wrong level rejected", async () => { const r = await call("PUT", `/api/admin/hierarchy/${ctx.moveP?.id}`, { json: { parentId: ctx.vert?.id } }); rec("structure: move into wrong level rejected", r.status >= 400 && r.status < 500, `${r.status}`); });
await step("structure: inactive project blocks its datasets", async () => {
  const off = await call("PUT", `/api/admin/hierarchy/${ctx.moveP?.id}`, { json: { status: "inactive" } });
  const pl = await call("GET", `/api/files/org/placement?folderId=${ctx.moveDs?.folderId}`);
  const up = await upload(`qa_inactive_${T}.pdf`, Buffer.concat([pdf, Buffer.from(`\n%off ${T}`)]), ctx.moveDs?.folderId, "");
  const dest = await call("GET", "/api/files/org/upload-destinations?folderId=root"); const listed = (dest.data?.containers || []).some((x) => x.id === ctx.moveP?.id);
  const on = await call("PUT", `/api/admin/hierarchy/${ctx.moveP?.id}`, { json: { status: "active" } });
  const up2 = await upload(`qa_reactive_${T}.pdf`, Buffer.concat([pdf, Buffer.from(`\n%on ${T}`)]), ctx.moveDs?.folderId, "");
  rec("structure: inactive project blocks its datasets", off.status === 200 && pl.data?.canUpload === false && up.status === 409 && !listed && on.status === 200 && up2.status === 200, `off=${off.status} canUpload=${pl.data?.canUpload} upload=${up.status} inDestinations=${listed} reactivated upload=${up2.status}`);
});

// ---------- VOCABULARY: one name at a time, projects only, deliberate removals stick ----------
const projectDatasets = async (projectId) => (await nodesAll()).filter((n) => n.parentId === projectId && n.nodeType === "dataset");
const addVocab = async (value, label) => call("POST", "/api/admin/dataset-vocabulary", { json: { verticalId: ctx.vert?.id, value, label } });
await step("vocab: new name goes to projects only", async () => {
  const before = (await nodesAll()).filter((n) => n.parentId === ctx.comp?.id && n.nodeType === "dataset").length;
  const r = await addVocab(`qa2_${T}`, `Legal Docs ${T}`); ctx.vocab2 = r.data;
  const nodes = await nodesAll();
  const inProject = nodes.some((n) => n.parentId === ctx.proj?.id && n.metadata?.vocabularyValue === `qa2_${T}`);
  const inCompany = nodes.filter((n) => n.parentId === ctx.comp?.id && n.nodeType === "dataset").length;
  rec("vocab: new name goes to projects only", r.status === 200 && r.data?.foldersCreated >= 1 && inProject && inCompany === before, `${r.status} created=${r.data?.foldersCreated} inProject=${inProject} companyDatasets ${before}->${inCompany}`);
});
await step("vocab: deleted standard set stays deleted", async () => {
  const ds = await projectDatasets(ctx.proj?.id);
  const victim = ds.find((d) => d.name === "Reference") || ds.find((d) => d.id !== ctx.ds?.id && d.id !== ctx.ds2?.id && d.metadata?.vocabularyValue);
  ctx.victim = victim;
  const d = await call("DELETE", `/api/admin/hierarchy/${victim?.id}`); ctx.victimDeletion = d.data?.deletionId;
  const add = await addVocab(`qa3_${T}`, `Archive ${T}`); ctx.vocab3 = add.data;
  const off = await call("PATCH", `/api/admin/dataset-vocabulary/${ctx.vocab3?.id}`, { json: { active: false } });
  const on = await call("PATCH", `/api/admin/dataset-vocabulary/${ctx.vocab3?.id}`, { json: { active: true } });
  const sync = await call("POST", "/api/admin/hierarchy/sync-folders");
  const after = await projectDatasets(ctx.proj?.id);
  const back = after.some((n) => n.metadata?.vocabularyValue === victim?.metadata?.vocabularyValue || n.name === victim?.name);
  const proj = (await nodesAll()).find((n) => n.id === ctx.proj?.id);
  rec("vocab: deleted standard set stays deleted", d.status === 200 && add.status === 200 && off.status === 200 && on.status === 200 && sync.status === 200 && !back && after.some((n) => n.metadata?.vocabularyValue === `qa3_${T}`) && (proj?.metadata?.removedVocabulary || []).includes(victim?.metadata?.vocabularyValue), `deleted=${victim?.name}:${d.status} cameBack=${back} removedList=${JSON.stringify(proj?.metadata?.removedVocabulary)}`);
});
await step("vocab: renamed standard set not duplicated", async () => {
  const ds = await projectDatasets(ctx.proj?.id);
  const target = ds.find((d) => d.name === "Creative") || ds.find((d) => d.metadata?.vocabularyValue && d.id !== ctx.ds?.id && d.id !== ctx.victim?.id);
  const r = await call("PUT", `/api/admin/hierarchy/${target?.id}`, { json: { name: `${target?.name} Renamed` } });
  const add = await addVocab(`qa4_${T}`, `Press ${T}`);
  const after = await projectDatasets(ctx.proj?.id);
  rec("vocab: renamed standard set not duplicated", r.status === 200 && add.status === 200 && !after.some((n) => n.name === target?.name), `renamed=${target?.name}:${r.status} duplicateCreated=${after.some((n) => n.name === target?.name)}`);
});
await step("vocab: restoring a deleted set clears the removal", async () => {
  const r = await call("POST", `/api/admin/hierarchy/deleted/${ctx.victimDeletion}/restore`);
  const proj = (await nodesAll()).find((n) => n.id === ctx.proj?.id);
  rec("vocab: restoring a deleted set clears the removal", r.status === 200 && !(proj?.metadata?.removedVocabulary || []).includes(ctx.victim?.metadata?.vocabularyValue), `${r.status} ${r.status !== 200 ? msg(r) : ""} removedList=${JSON.stringify(proj?.metadata?.removedVocabulary)}`);
});
if (process.env.DAM_E2E_DB) {
  await step("cleanup: one-time removal of empty automatic company data sets", async () => {
    const { default: Database } = await import("better-sqlite3"); const db = new Database(process.env.DAM_E2E_DB, { readonly: true });
    const row = db.prepare("SELECT details FROM organization_migrations WHERE name = 'company_datasets_on_demand_v1'").get();
    const auto = db.prepare("SELECT d.id, d.folder_id FROM org_hierarchy_nodes d JOIN org_hierarchy_nodes c ON c.id = d.parent_id WHERE d.node_type = 'dataset' AND c.node_type = 'company' AND d.metadata LIKE '%vocabularyValue%' AND d.created_at < (SELECT ran_at FROM organization_migrations WHERE name = 'company_datasets_on_demand_v1')").all();
    const emptyLeft = auto.filter((d) => !db.prepare("SELECT 1 FROM files WHERE parent_id = ?").get(d.folder_id)).length; db.close();
    rec("cleanup: one-time removal of empty automatic company data sets", !!row && emptyLeft === 0, `ran=${!!row} removed=${row ? JSON.parse(row.details || "{}").removed?.length : "-"} emptyAutoLeft=${emptyLeft}`);
  });
}

// ---------- STRUCTURE DELETION (GitHub-style) ----------
const nodesNow = async () => flat((await call("GET", "/api/admin/hierarchy")).data || []);
// The code limit is one per minute per admin: on the throwaway test DB, age the old codes instead of waiting.
const ageCodes = async () => {
  if (process.env.DAM_E2E_DB) { const { default: Database } = await import("better-sqlite3"); const db = new Database(process.env.DAM_E2E_DB); db.prepare("UPDATE structure_delete_challenges SET created_at = ?").run(new Date(Date.now() - 2 * 3600e3).toISOString()); db.close(); }
  else await new Promise((r) => setTimeout(r, 61_000));
};
await step("delete: empty company goes at once with its datasets", async () => {
  const co = await call("POST", "/api/admin/hierarchy", { json: { nodeType: "company", name: `Empty Co ${T}`, parentId: ctx.vert?.id } }); ctx.emptyCo = co.data;
  await call("POST", "/api/files/org/structure-datasets", { json: { companyId: ctx.emptyCo?.id, name: `Spare ${T}` } });
  const pv = await call("GET", `/api/admin/hierarchy/${ctx.emptyCo?.id}/delete-preview`);
  const d = await call("DELETE", `/api/admin/hierarchy/${ctx.emptyCo?.id}`);
  const left = (await nodesNow()).filter((n) => n.id === ctx.emptyCo?.id || n.parentId === ctx.emptyCo?.id);
  const folder = await call("GET", `/api/files/list/org/${ctx.vert?.folderId}`); const stillListed = (folder.data?.data || []).some((x) => x.id === ctx.emptyCo?.folderId);
  rec("delete: empty company goes at once with its datasets", co.status === 200 && pv.data?.requiresVerification === false && pv.data?.counts?.datasets === 1 && d.status === 200 && !left.length && !stillListed, `create=${co.status} verify=${pv.data?.requiresVerification} datasets=${pv.data?.counts?.datasets} delete=${d.status} ${d.status !== 200 ? msg(d) : ""} left=${left.length} folderListed=${stillListed}`);
});
await step("delete: preview counts files, levels and share links", async () => {
  const link = await call("POST", "/api/asset-share-links", { json: { resourceType: "file", resourceId: ctx.movedFile?.id, allowDownload: true } }); ctx.delLink = link.data;
  const r = await call("GET", `/api/admin/hierarchy/${ctx.moveCo?.id}/delete-preview`); ctx.delPreview = r.data;
  rec("delete: preview counts files, levels and share links", r.status === 200 && r.data?.requiresVerification === true && r.data?.counts?.files >= 2 && r.data?.counts?.projects === 1 && r.data?.counts?.shareLinks >= 1 && r.data?.byDataset?.length > 0 && r.data?.confirmPhrase === `Move Co ${T}` && /\*/.test(r.data?.email || ""), `${r.status} ${JSON.stringify(r.data?.counts)} byDataset=${JSON.stringify(r.data?.byDataset)} phrase=${r.data?.confirmPhrase} email=${r.data?.email}`);
});
await step("delete: without code refused, nothing removed", async () => {
  const r = await call("DELETE", `/api/admin/hierarchy/${ctx.moveCo?.id}`, { json: { confirmName: `Move Co ${T}` } });
  const still = (await nodesNow()).some((n) => n.id === ctx.moveCo?.id); const f = await call("GET", `/api/files/org/file/${ctx.movedFile?.id}`);
  rec("delete: without code refused, nothing removed", r.status === 403 && r.data?.data?.status === "verification_required" && still && f.status === 200, `${r.status} stillThere=${still} file=${f.status}`);
});
await step("delete: code refused for a wrong name", async () => { const r = await call("POST", `/api/admin/hierarchy/${ctx.moveCo?.id}/delete-challenge`, { json: { confirmName: `move co ${T}` } }); rec("delete: code refused for a wrong name", r.status === 400 && r.data?.data?.status === "confirm_mismatch", `${r.status} ${msg(r)}`); });
await step("delete: code sent to the admin", async () => {
  await ageCodes();
  const r = await call("POST", `/api/admin/hierarchy/${ctx.moveCo?.id}/delete-challenge`, { json: { confirmName: `Move Co ${T}` } }); ctx.ch = r.data;
  rec("delete: code sent to the admin", r.status === 200 && !!r.data?.challengeId && /^\d{6}$/.test(r.data?.devCode || ""), `${r.status} delivery=${r.data?.delivery} sentTo=${r.data?.sentTo} devCode=${r.data?.devCode ? "yes" : "missing (start the server with DAM_DEV_EXPOSE_DELETE_CODE=1)"} ${r.status !== 200 ? msg(r) : ""}`);
});
await step("delete: second code within a minute refused", async () => { const r = await call("POST", `/api/admin/hierarchy/${ctx.moveCo?.id}/delete-challenge`, { json: { confirmName: `Move Co ${T}` } }); rec("delete: second code within a minute refused", r.status === 429 && r.data?.data?.retryAfter > 0, `${r.status} ${msg(r)}`); });
const wrongCode = () => String((Number(ctx.ch?.devCode || 0) + 1) % 1e6).padStart(6, "0");
await step("delete: wrong code counted", async () => { const r = await call("DELETE", `/api/admin/hierarchy/${ctx.moveCo?.id}`, { json: { confirmName: `Move Co ${T}`, challengeId: ctx.ch?.challengeId, code: wrongCode() } }); rec("delete: wrong code counted", r.status === 400 && /4 attempts left/.test(msg(r)), `${r.status} ${msg(r)}`); });
await step("delete: right code with a wrong name refused", async () => { const r = await call("DELETE", `/api/admin/hierarchy/${ctx.moveCo?.id}`, { json: { confirmName: "Move Co", challengeId: ctx.ch?.challengeId, code: ctx.ch?.devCode } }); rec("delete: right code with a wrong name refused", r.status === 400 && r.data?.data?.status === "confirm_mismatch", `${r.status} ${msg(r)}`); });
await step("delete: verified delete moves files to Trash", async () => {
  const r = await call("DELETE", `/api/admin/hierarchy/${ctx.moveCo?.id}`, { json: { confirmName: `Move Co ${T}`, challengeId: ctx.ch?.challengeId, code: ctx.ch?.devCode } }); ctx.delResult = r.data;
  const nodes = await nodesNow(); const gone = ![ctx.moveCo?.id, ctx.moveP?.id, ctx.moveDs?.id].some((id) => nodes.some((n) => n.id === id));
  const trash = await call("GET", "/api/files/org/trash"); const inTrash = (trash.data?.data || trash.data || []).some?.((f) => f.id === ctx.moveCo?.folderId); // Trash lists the top-level folder
  const share = await fetch(`${BASE}/api/public-shares/${ctx.delLink?.token}`);
  const dl = await call("GET", `/api/files/org/download/${ctx.movedFile?.id}`);
  const audit = await call("GET", "/api/admin/audit-log?action=company_delete");
  rec("delete: verified delete moves files to Trash", r.status === 200 && r.data?.counts?.files >= 2 && gone && inTrash && share.status === 404 && dl.status !== 200 && (audit.data || []).length > 0, `${r.status} ${r.status !== 200 ? msg(r) : ""} files=${r.data?.counts?.files} nodesGone=${gone} inTrash=${inTrash} shareLink=${share.status} download=${dl.status} audit=${(audit.data || []).length}`);
});
await step("delete: used code cannot be reused", async () => { const r = await call("POST", `/api/admin/hierarchy/${ctx.moveCo?.id}/delete-challenge`, { json: { confirmName: `Move Co ${T}` } }); rec("delete: used code cannot be reused", r.status === 404, `${r.status} ${msg(r)}`); });
await step("delete: listed in Recently deleted", async () => { const r = await call("GET", "/api/admin/hierarchy/deleted"); ctx.delRow = (r.data || []).find?.((x) => x.id === ctx.delResult?.deletionId); rec("delete: listed in Recently deleted", r.status === 200 && ctx.delRow?.name === `Move Co ${T}` && !!ctx.delRow?.purgeAt && !!ctx.delRow?.deletedBy?.name, `${r.status} row=${JSON.stringify(ctx.delRow).slice(0, 200)}`); });
await step("delete: Trash restore/erase of its files blocked", async () => {
  const a = await call("POST", "/api/files/org/restore", { json: [ctx.movedFile?.id] }); const b = await call("POST", "/api/files/org/delete", { json: [ctx.movedFile?.id] });
  rec("delete: Trash restore/erase of its files blocked", a.status === 409 && a.data?.data?.status === "structure_deleted" && b.status === 409 && b.data?.data?.status === "structure_deleted", `restore=${a.status} erase=${b.status} ${msg(a).slice(0, 120)}`);
});
await step("restore: company, project, datasets and files come back", async () => {
  const r = await call("POST", `/api/admin/hierarchy/deleted/${ctx.delResult?.deletionId}/restore`);
  const nodes = await nodesNow(); const back = [ctx.moveCo?.id, ctx.moveP?.id, ctx.moveDs?.id].every((id) => nodes.some((n) => n.id === id && n.status === "active"));
  const list = await call("GET", `/api/files/list/org/${ctx.moveDs?.folderId}`); const f = (list.data?.data || []).find((x) => x.id === ctx.movedFile?.id);
  const dl = await call("GET", `/api/files/org/download/${ctx.movedFile?.id}`); const share = await fetch(`${BASE}/api/public-shares/${ctx.delLink?.token}`);
  const after = await call("GET", "/api/admin/hierarchy/deleted"); const stillListed = (after.data || []).some?.((x) => x.id === ctx.delResult?.deletionId);
  const audit = await call("GET", "/api/admin/audit-log?action=company_restore");
  rec("restore: company, project, datasets and files come back", r.status === 200 && back && f?.hierarchyDatasetId === ctx.moveDs?.id && dl.status === 200 && share.status === 200 && !stillListed && (audit.data || []).length > 0, `${r.status} ${r.status !== 200 ? msg(r) : ""} nodesBack=${back} fileDataset=${f?.hierarchyDatasetId === ctx.moveDs?.id} download=${dl.status} shareLink=${share.status} stillListed=${stillListed}`);
});
await step("restore: second restore refused", async () => { const r = await call("POST", `/api/admin/hierarchy/deleted/${ctx.delResult?.deletionId}/restore`); rec("restore: second restore refused", r.status === 409, `${r.status} ${msg(r)}`); });
await step("restore: refused when the name is taken again", async () => {
  const a = await call("POST", "/api/admin/hierarchy", { json: { nodeType: "company", name: `Clash Co ${T}`, parentId: ctx.vert?.id } });
  const d = await call("DELETE", `/api/admin/hierarchy/${a.data?.id}`);
  const b = await call("POST", "/api/admin/hierarchy", { json: { nodeType: "company", name: `Clash Co ${T}`, parentId: ctx.vert?.id } });
  const r = await call("POST", `/api/admin/hierarchy/deleted/${d.data?.deletionId}/restore`);
  await call("DELETE", `/api/admin/hierarchy/${b.data?.id}`);
  rec("restore: refused when the name is taken again", d.status === 200 && b.status === 200 && r.status === 409 && /already exists/.test(msg(r)), `delete=${d.status} recreate=${b.status} restore=${r.status} ${msg(r)}`);
});
await step("delete: deleted datasets are not re-added by sync", async () => {
  const co = await call("POST", "/api/admin/hierarchy", { json: { nodeType: "project", name: `Seed P ${T}`, parentId: ctx.comp?.id } });
  const ds = (await nodesNow()).filter((n) => n.parentId === co.data?.id && n.nodeType === "dataset");
  const dels = []; for (const d of ds) dels.push((await call("DELETE", `/api/admin/hierarchy/${d.id}`)).status);
  const sync = await call("POST", "/api/admin/hierarchy/sync-folders");
  const after = (await nodesNow()).filter((n) => n.parentId === co.data?.id && n.nodeType === "dataset");
  await call("DELETE", `/api/admin/hierarchy/${co.data?.id}`);
  rec("delete: deleted datasets are not re-added by sync", co.status === 200 && ds.length > 0 && dels.every((s) => s === 200) && sync.status === 200 && after.length === 0, `datasets=${ds.length} deletes=${dels.join(",")} sync=${sync.status} after=${after.length}`);
});
if (process.env.DAM_E2E_DB) {
  await step("delete: expired code refused", async () => {
    await ageCodes();
    const c = await call("POST", `/api/admin/hierarchy/${ctx.moveCo?.id}/delete-challenge`, { json: { confirmName: `Move Co ${T}` } });
    const { default: Database } = await import("better-sqlite3"); const db = new Database(process.env.DAM_E2E_DB); db.prepare("UPDATE structure_delete_challenges SET expires_at = ? WHERE id = ?").run(new Date(Date.now() - 60e3).toISOString(), c.data?.challengeId); db.close();
    const r = await call("DELETE", `/api/admin/hierarchy/${ctx.moveCo?.id}`, { json: { confirmName: `Move Co ${T}`, challengeId: c.data?.challengeId, code: c.data?.devCode } });
    rec("delete: expired code refused", c.status === 200 && r.status === 400 && /expired/.test(msg(r)), `code=${c.status} delete=${r.status} ${msg(r)}`);
  });
  await step("delete: five wrong codes lock the code", async () => {
    await ageCodes();
    const c = await call("POST", `/api/admin/hierarchy/${ctx.moveCo?.id}/delete-challenge`, { json: { confirmName: `Move Co ${T}` } });
    const bad = String((Number(c.data?.devCode || 0) + 1) % 1e6).padStart(6, "0"); const statuses = [];
    for (let i = 0; i < 5; i++) statuses.push((await call("DELETE", `/api/admin/hierarchy/${ctx.moveCo?.id}`, { json: { confirmName: `Move Co ${T}`, challengeId: c.data?.challengeId, code: bad } })).status);
    const r = await call("DELETE", `/api/admin/hierarchy/${ctx.moveCo?.id}`, { json: { confirmName: `Move Co ${T}`, challengeId: c.data?.challengeId, code: c.data?.devCode } });
    const still = (await nodesNow()).some((n) => n.id === ctx.moveCo?.id);
    rec("delete: five wrong codes lock the code", c.status === 200 && statuses.every((s) => s === 400) && r.status === 400 && still, `code=${c.status} wrong=${statuses.join(",")} rightAfterLock=${r.status} ${msg(r)} stillThere=${still}`);
  });
}

await step("naming rule: delete vertical rule", async () => { const d = await call("DELETE", `/api/admin/naming-rules/${ctx.vert?.id}`); rec("naming rule: delete vertical rule", d.status === 200 && d.data?.deleted === 1, `${d.status}`); });

console.log("\nSUMMARY", results.filter((r) => r.ok).length, "pass /", results.length);
