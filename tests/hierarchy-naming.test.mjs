import assert from "node:assert/strict";
import test from "node:test";

import {
  buildHierarchyFileName,
  parseHierarchyFileName,
  renameForLocation,
  DEFAULT_NAMING_TEMPLATE,
  slugifySegment,
  validateHierarchyFileName,
  validateNamingTemplate,
} from "../shared/utils/hierarchy-naming.ts";

const rule = { template: DEFAULT_NAMING_TEMPLATE, maxDescriptionLen: 40 };
const withProject = { company: "DLF Residential", project: "Aurora", dataset: "Creative" };
const noProject = { company: "TechCorp", project: null, dataset: "Strategy" };

test("slugifySegment keeps case when asked and never returns empty", () => {
  assert.equal(slugifySegment("Café Résumé!", 40, true), "Cafe-Resume");
  assert.equal(slugifySegment("Launch Film 2026"), "launch-film-2026");
  assert.equal(slugifySegment("***"), "asset");
});

test("buildHierarchyFileName fills the template from the destination", () => {
  assert.equal(
    buildHierarchyFileName({ context: withProject, rule, originalFileName: "DAM How We Will Store.PDF" }),
    "DLF-Residential_Aurora_Creative_dam-how-we-will-store_v1.pdf",
  );
});

test("buildHierarchyFileName drops the project segment when there is no project", () => {
  assert.equal(
    buildHierarchyFileName({ context: noProject, rule, originalFileName: "Q3 plan.docx" }),
    "TechCorp_Strategy_q3-plan_v1.docx",
  );
});

test("validateHierarchyFileName accepts compliant names with any version", () => {
  assert.equal(validateHierarchyFileName("DLF-Residential_Aurora_Creative_launch-film_v1.mp4", withProject, rule).valid, true);
  assert.equal(validateHierarchyFileName("DLF-Residential_Aurora_Creative_launch-film_v7.mp4", withProject, rule).valid, true);
  assert.equal(validateHierarchyFileName("TechCorp_Strategy_q3-plan_v1.docx", noProject, rule).valid, true);
});

test("validateHierarchyFileName rejects wrong destination, casing and missing version", () => {
  assert.equal(validateHierarchyFileName("DAM How We Will Store.pdf", withProject, rule).valid, false);
  assert.equal(validateHierarchyFileName("DLF-Residential_Aurora_Brief_launch-film_v1.mp4", withProject, rule).valid, false);
  assert.equal(validateHierarchyFileName("DLF-Residential_Aurora_Creative_Launch-Film_v1.mp4", withProject, rule).valid, false);
  assert.equal(validateHierarchyFileName("DLF-Residential_Aurora_Creative_launch-film.mp4", withProject, rule).valid, false);
});

test("a built name always passes validation", () => {
  const built = buildHierarchyFileName({ context: withProject, rule, originalFileName: "Some Very Long Description Of The Asset That Keeps Going.png" });
  assert.equal(validateHierarchyFileName(built, withProject, rule).valid, true);
});

test("custom templates are validated and honoured", () => {
  const custom = { template: "{dataset}-{company}-{file_name}-v{version}", maxDescriptionLen: 20 };
  const built = buildHierarchyFileName({ context: noProject, rule: custom, originalFileName: "Board deck.pptx" });
  assert.equal(built, "Strategy-TechCorp-board-deck-v1.pptx");
  assert.equal(validateHierarchyFileName(built, noProject, custom).valid, true);
  assert.deepEqual(validateNamingTemplate("{company}_{oops}"), [
    "Template must include {file_name}.",
    "Template must include {version}.",
    "Unknown token(s): {oops}.",
  ]);
  assert.deepEqual(validateNamingTemplate(DEFAULT_NAMING_TEMPLATE), []);
});

test("parses the name part and version back out of a compliant name", () => {
  const context = { company: "Emaar", project: "Aurora", dataset: "Brief" };
  assert.deepEqual(parseHierarchyFileName("Emaar_Aurora_Brief_launch-film_v3.mp4", context, rule), { fileName: "launch-film", version: 3, ext: ".mp4" });
  assert.equal(parseHierarchyFileName("final-final.mp4", context, rule), null);
  assert.equal(parseHierarchyFileName("Emaar_Aurora_Reports_launch-film_v3.mp4", context, rule), null);
});

test("renames for a new location without nesting the old prefix", () => {
  const from = { context: { company: "Emaar", project: "Aurora", dataset: "Brief" }, rule };
  const to = { context: { company: "Emaar", project: "Aurora", dataset: "Reports" }, rule };
  assert.equal(renameForLocation({ fileName: "Emaar_Aurora_Brief_launch-film_v3.mp4", from, to }), "Emaar_Aurora_Reports_launch-film_v3.mp4");
  assert.equal(renameForLocation({ fileName: "Final Cut.MP4", from, to }), "Emaar_Aurora_Reports_final-cut_v1.mp4");
  assert.equal(renameForLocation({ fileName: "Emaar_Aurora_Brief_launch-film_v3.mp4", from, to, suffix: "-2" }), "Emaar_Aurora_Reports_launch-film-2_v3.mp4");
  const noProject = { context: { company: "Emaar", project: null, dataset: "Legal" }, rule };
  assert.equal(renameForLocation({ fileName: "Emaar_Aurora_Brief_launch-film_v3.mp4", from, to: noProject }), "Emaar_Legal_launch-film_v3.mp4");
  const short = { context: to.context, rule: { ...rule, maxDescriptionLen: 8 } };
  assert.equal(renameForLocation({ fileName: "a-very-long-name.pdf", to: short, suffix: "-copy" }), "Emaar_Aurora_Reports_a-v-copy_v1.pdf");
});
