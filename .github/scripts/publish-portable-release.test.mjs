import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import test from "node:test";
import { publishPortableRelease, validateReleaseInputs } from "./publish-portable-release.mjs";

const inputs = {
  repository: "violet-mio/haxsd-byok",
  version: "1.9.1",
  tag: "portable-v1.9.1-1",
  sha: "a".repeat(40),
};

function fixture(t, changes = {}) {
  const directory = mkdtempSync(join(tmpdir(), "portable-publication-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const asset = "haxsd-byok-1.9.1-windows-x64.zip";
  const zip = join(directory, asset);
  // Archive structure is covered by the packager tests and workflow CRC check.
  writeFileSync(zip, "verified build artifact");
  const digest = createHash("sha256").update(readFileSync(zip)).digest("hex");
  writeFileSync(`${zip}.sha256`, `${digest}  ${asset}\n`);
  const calls = [];
  const draft = {
    isDraft: true,
    isPrerelease: false,
    targetCommitish: inputs.sha,
    assets: [{ name: asset, size: 23 }, { name: `${asset}.sha256`, size: 100 }],
  };
  const gh = (args) => {
    calls.push(args);
    if (args[0] === "api") {
      if (changes.apiError) throw new Error("GitHub unavailable");
      if (args.includes(".private")) return changes.private ? "true\n" : "false\n";
      if (args.some((arg) => arg.includes("matching-refs"))) {
        return JSON.stringify(changes.refs ?? []);
      }
      return JSON.stringify(changes.pages ?? [[]]);
    }
    if (args[1] === "view") {
      if (args.includes("isDraft,isPrerelease,targetCommitish,assets")) {
        return JSON.stringify({ ...draft, ...changes.draft });
      }
      return JSON.stringify({ isDraft: false, isPrerelease: false, url: "https://github.com/violet-mio/haxsd-byok/releases/tag/portable-v1.9.1-1" });
    }
    if (args[1] === "download") {
      const output = args[args.indexOf("--dir") + 1];
      for (const source of [zip, `${zip}.sha256`]) {
        copyFileSync(source, join(output, basename(source)));
      }
      if (changes.corruptDownload) writeFileSync(join(output, asset), "corrupt");
    }
    return "";
  };
  return { options: { ...inputs, directory }, calls, gh, zip };
}

function assertUnpublished(calls) {
  assert.equal(calls.some((args) => args[0] === "release" && args[1] === "edit"), false);
}

test("validates fork, version-specific tag and immutable source SHA", () => {
  validateReleaseInputs(inputs);
  validateReleaseInputs({ ...inputs, version: "1.9.1-beta.1", tag: "portable-v1.9.1-beta.1-2" });
  for (const change of [
    { repository: "haxsd/haxsd-byok" },
    { tag: "haxsd-byok-v1.9.1" },
    { tag: "portable-v1.9.2-1" },
    { tag: "portable-v1.9.1-0" },
    { tag: "portable-v1.9.1-1;echo injected" },
    { version: "../escape" },
    { sha: "green-version" },
  ]) {
    assert.throws(() => validateReleaseInputs({ ...inputs, ...change }));
  }
});

test("uploads a draft pinned to the source SHA and publishes only after download verification", (t) => {
  const { options, calls, gh } = fixture(t);
  const url = publishPortableRelease(options, gh);
  assert.match(url, /\/releases\/tag\/portable-v1\.9\.1-1$/);
  const create = calls.find((args) => args[1] === "create");
  assert.ok(create.includes("--draft"));
  assert.ok(create.includes("--latest=false"));
  assert.equal(create[create.indexOf("--target") + 1], inputs.sha);
  assert.equal(calls.some((args) => args.includes("--clobber")), false);
  const downloaded = calls.findIndex((args) => args[1] === "download");
  const edited = calls.findIndex((args) => args[1] === "edit");
  assert.ok(downloaded >= 0 && downloaded < edited);
  assert.ok(calls[edited].includes("--draft=false"));
  assert.ok(calls[edited].includes("--prerelease=false"));
  assert.ok(calls[edited].includes("--latest=false"));
  for (const args of calls.filter((args) => args[0] === "release")) {
    assert.equal(args[args.indexOf("--repo") + 1], inputs.repository);
  }
});

for (const [name, changes] of [
  ["existing tag", { refs: [{ ref: `refs/tags/${inputs.tag}` }] }],
  ["existing draft on a later API page", { pages: [[], [{ tag_name: inputs.tag, draft: true }]] }],
  ["private repository", { private: true }],
  ["API failure", { apiError: true }],
]) {
  test(`rejects ${name} without creating or editing a release`, (t) => {
    const { options, calls, gh } = fixture(t, changes);
    assert.throws(() => publishPortableRelease(options, gh));
    assert.equal(calls.some((args) => args[0] === "release"), false);
  });
}

test("checks the exact tag, not another tag sharing its prefix", (t) => {
  const { options, gh } = fixture(t, { refs: [{ ref: `refs/tags/${inputs.tag}0` }] });
  assert.ok(publishPortableRelease(options, gh));
});

test("rejects a modified local ZIP before making API calls", (t) => {
  const { options, calls, gh, zip } = fixture(t);
  writeFileSync(zip, "stale or corrupted artifact");
  assert.throws(() => publishPortableRelease(options, gh), /checksum/);
  assert.equal(calls.length, 0);
});

for (const [name, changes] of [
  ["wrong target", { draft: { targetCommitish: "main" } }],
  ["missing assets", { draft: { assets: [] } }],
  ["empty asset", { draft: { assets: [{ name: "haxsd-byok-1.9.1-windows-x64.zip", size: 0 }, { name: "haxsd-byok-1.9.1-windows-x64.zip.sha256", size: 100 }] } }],
  ["prerelease draft", { draft: { isPrerelease: true } }],
  ["corrupted downloaded ZIP", { corruptDownload: true }],
]) {
  test(`keeps the draft unpublished on ${name}`, (t) => {
    const { options, calls, gh } = fixture(t, changes);
    assert.throws(() => publishPortableRelease(options, gh));
    assertUnpublished(calls);
  });
}

test("manual fork workflow separates read-only builds from publication", () => {
  const workflow = readFileSync(new URL("../workflows/portable-release.yml", import.meta.url), "utf8");
  assert.match(workflow, /on:\n  workflow_dispatch:/);
  assert.doesNotMatch(workflow, /\n  (push|pull_request):/);
  assert.match(workflow, /github\.repository == 'violet-mio\/haxsd-byok'/);
  assert.match(workflow, /github\.actor == github\.repository_owner/);
  assert.match(workflow, /github\.triggering_actor == github\.repository_owner/);
  assert.match(workflow, /github\.ref == 'refs\/heads\/green-version'/);
  assert.match(workflow, /permissions:\n  contents: read/);
  assert.match(workflow, /publish:\n    needs: build[\s\S]*?permissions:\n      contents: write/);
  assert.match(workflow, /--no-bundle --config .*tauri-build-unsigned\.json -- --locked/);
  assert.match(workflow, /z\.testzip\(\) is None/);
  assert.match(workflow, /ref: \$\{\{ github\.sha \}\}/);
  assert.match(workflow, /GH_TOKEN: \$\{\{ secrets\.GITHUB_TOKEN \}\}/);
  assert.doesNotMatch(workflow, /TAURI_SIGNING_PRIVATE_KEY|--clobber|latest\.json/);
});
