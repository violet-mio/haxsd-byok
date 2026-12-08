import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const desktop = path.resolve(import.meta.dirname, "..");
const repository = path.resolve(desktop, "../..");
const view = readFileSync(path.join(desktop, "src/features/models/provider-keys/ProviderKeysTab.tsx"), "utf8");
const api = readFileSync(path.join(desktop, "src/shared/api.ts"), "utf8");
const keyService = readFileSync(path.join(repository, "server/src/control/service/provider_keys.rs"), "utf8");
const keyAuth = readFileSync(path.join(repository, "server/src/control/service/mod.rs"), "utf8");
const keyRoute = readFileSync(path.join(repository, "server/src/control/provider_keys.rs"), "utf8");
const desktopShell = readFileSync(path.join(desktop, "src-tauri/src/desktop.rs"), "utf8");

test("provider-key view shows address and keys without rendering model names", () => {
  assert.match(view, /服务商地址/);
  assert.match(view, /API Key/);
  assert.match(view, /address_redacted/);
  assert.doesNotMatch(view, /display_name|model_id/);
  assert.match(view, /api\.providerKeyGroups\(controller\.signal\)/);
  assert.match(view, /api\.revealProviderKey\(id, controller\.signal\)/);
});

test("provider-key reveal is on demand, one-at-a-time, and non-cacheable", () => {
  assert.match(view, /setRevealedKey\(\{ id, value \}\)/);
  assert.match(view, /clearReveal\(\)/);
  assert.match(view, /60_000/);
  assert.match(view, /window\.clearInterval/);
  assert.match(api, /providerKeyGroups: \(signal\?: AbortSignal\) => request<unknown>\("\/provider-keys", \{ signal, cache: "no-store" \}\)/);
  assert.match(api, /cache: "no-store"/);
  assert.match(api, /x-haxsd-byok-provider-key-access/);
});

test("secret reveal requires the desktop session capability and exposes only redacted group addresses", () => {
  assert.match(keyService, /display_address/);
  assert.match(keyService, /address_redacted/);
  assert.match(keyService, /id: model\.model_hash\.clone\(\)/);
  assert.match(keyAuth, /Uuid::new_v4\(\)\.simple\(\)\.to_string\(\)/);
  assert.match(keyAuth, /authorizes_provider_key_access/);
  assert.match(keyRoute, /authorizes_provider_key_access/);
  assert.match(keyRoute, /StatusCode::FORBIDDEN/);
  assert.match(keyRoute, /match service\.provider_key_groups\(\)\.await[\s\S]*no_store_json\(groups\)/);
  assert.match(desktopShell, /__HAXSD_BYOK_PROVIDER_KEY_ACCESS__/);
  assert.match(desktopShell, /provider_key_access_token/);
});

test("copy is available only while a key is revealed and uses the desktop clipboard helper", () => {
  assert.match(view, /isRevealed && <button/);
  assert.match(view, /api\.copyCursorText\(value\)/);
  assert.match(view, /aria-label=\{t\("复制"\)\}/);
});
