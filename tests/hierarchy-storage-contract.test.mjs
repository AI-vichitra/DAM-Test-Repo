import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("local uploads validate dataset destination and persist dataset association", () => {
  for (const path of [
    "server/api/files/[bucket]/local-upload.post.ts",
    "server/api/files/[bucket]/local-upload-chunk.post.ts",
  ]) {
    const source = read(path);
    assert.match(source, /validateDatasetUploadTarget/u, `${path} should validate the dataset's storage boundary`);
    assert.match(source, /hierarchyDatasetId:\s*datasetId/u, `${path} should retain the dataset association`);
  }
});

test("Google Drive dataset scope is enforced for browsing, search, and uploads", () => {
  const browse = read("server/api/gdrive/list/[id].get.ts");
  const search = read("server/api/gdrive/search.get.ts");
  const upload = read("server/api/gdrive/upload-session.post.ts");

  assert.match(browse, /authorizeDatasetScope/u);
  assert.match(browse, /getAuthorizedGDriveFolder\(token,\s*targetId,\s*new Set\(\[datasetFolderId\]\)\)/u);
  assert.match(search, /getAuthorizedGDriveFolder\(token,\s*parentId,\s*new Set\(\[dataset\.folderId\]\)\)/u);
  assert.match(upload, /validateDatasetUploadTarget\([^\n]+"gdrive",\s*token\)/u);
});

test("dataset storage link is provider-specific and persisted in schema and migration", () => {
  const hierarchySchema = read("server/database/schema.ts");
  const hierarchyUpdate = read("server/api/admin/hierarchy/[id].put.ts");
  const sqlite = read("server/utils/sqlite.ts");
  const migration = read("server/database/migrations/0033_add_hierarchy_gdrive_folder.sql");

  assert.match(hierarchySchema, /gdriveFolderId:\s*text\("gdrive_folder_id"\)/u);
  assert.match(hierarchyUpdate, /Only datasets can be linked to a Google Drive folder/u);
  assert.match(sqlite, /gdrive_folder_id:\s*"TEXT"/u);
  assert.match(migration, /ADD `gdrive_folder_id` text/u);
});

test("Drive dataset navigation carries the dataset id through browse and search", () => {
  const filesComposable = read("app/composables/useFiles.ts");
  const searchComponent = read("app/components/Search.vue");

  assert.match(filesComposable, /datasetId:\s*typeof route\.query\.datasetId/u);
  assert.match(searchComponent, /"\/api\/gdrive\/search"/u);
  assert.match(searchComponent, /\?datasetId=\$\{encodeURIComponent\(datasetId\.value\)\}/u);
});
