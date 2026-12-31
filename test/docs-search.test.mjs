import { test } from "node:test";
import assert from "node:assert/strict";
import { searchGuides } from "../dist/docs.js";
const guide = (name, text) => ({ name, title: name, summary: "", text });
const guides = [
  guide("Payments", "## Escrow\nUse escrow payments for requests."),
  guide("Rankings", "## Ranking\nEach miner is ranked by measured quality."),
  guide("Tools", "## Direct requests\nUse telegraph_ask and CODE_PATCH_VERIFY_GENERAL.")
];
test("docs search accepts punctuation around a standalone keyword", () => {
  assert.equal(searchGuides(guides, "escrow?"), searchGuides(guides, "escrow"));
  assert.match(searchGuides(guides, "\"escrow\""), /Escrow/);
});
test("search preserves canonical tool and intent identifiers", () => {
  assert.match(searchGuides(guides, "`telegraph_ask`"), /Direct requests/);
  assert.match(searchGuides(guides, "CODE_PATCH_VERIFY_GENERAL."), /Direct requests/);
});
test("repeated query words do not bias a tie", () => {
  assert.equal(searchGuides(guides, "escrow miner miner", 1), searchGuides(guides, "escrow miner", 1));
});
test("plain, case-insensitive and unmatched searches are unchanged", () => {
  assert.match(searchGuides(guides, "RANKED"), /Ranking/);
  assert.equal(searchGuides(guides, "missing"), "");
  assert.equal(searchGuides(guides, "?!"), "");
});
