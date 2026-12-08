import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const desktop = path.resolve(import.meta.dirname, "..");
const view = readFileSync(path.join(desktop, "src/features/models/provider-keys/ProviderKeysTab.tsx"), "utf8");
const api = readFileSync(path.join(desktop, "src/shared/api.ts"), "utf8");

test("provider-key view shows address and keys without rendering model names", () => {
  assert.match(view, /服务商地址/);
  assert.match(view, /API Key/);
  assert.doesNotMatch(view, /display_name|model_id/);
  assert.match(view, /api\.providerKeyGroups\(controller\.signal\)/);
  assert.match(view, /api\.revealProviderKey\(id, controller\.signal\)/);
});

test("provider-key reveal is on demand, one-at-a-time, and non-cacheable", () => {
  assert.match(view, /setRevealedKey\(\{ id, value \}\)/);
  assert.match(view, /clearReveal\(\)/);
  assert.match(view, /60_000/);
  assert.match(view, /window\.clearInterval/);
  assert.match(api, /cache: "no-store"/);
});

test("copy is available only while a key is revealed and uses the desktop clipboard helper", () => {
  assert.match(view, /isRevealed && <button/);
  assert.match(view, /api\.copyCursorText\(value\)/);
  assert.match(view, /aria-label=\{t\("复制"\)\}/);
});
