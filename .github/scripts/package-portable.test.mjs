import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const script = join(root, ".github/scripts/package-portable.ps1");
const release = await readFile(
  join(root, ".github/workflows/release.yml"),
  "utf8",
);
const ci = await readFile(join(root, ".github/workflows/ci.yml"), "utf8");
const windowsOnly = { skip: process.platform !== "win32" };

function powershell(args, env = {}) {
  const result = spawnSync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", ...args],
    {
      encoding: "utf8",
      timeout: 30_000,
      env: { ...process.env, ...env },
      // Defaults must resolve from the script location, not the caller's directory.
      cwd: tmpdir(),
    },
  );
  if (result.error) throw result.error;
  return result;
}

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), "byok portable [test] "));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const executable = join(directory, "build", "haxsd-byok-desktop.exe");
  const loader = join(directory, "resources", "WebView2Loader.dll");
  const output = join(directory, "output");
  await mkdir(dirname(executable), { recursive: true });
  await mkdir(dirname(loader), { recursive: true });
  await writeFile(executable, "fixture executable bytes");
  await writeFile(loader, "fixture loader bytes");
  await writeFile(join(dirname(executable), "ca.key"), "must not be packaged");
  await writeFile(join(dirname(loader), "settings.db"), "must not be packaged");
  return { directory, executable, loader, output };
}

function pack(files, version = "1.9.1") {
  return powershell([
    "-File",
    script,
    "-Version",
    version,
    "-Executable",
    files.executable,
    "-Loader",
    files.loader,
    "-OutputDirectory",
    files.output,
  ]);
}

function inspectZip(path) {
  const result = powershell(
    [
      "-Command",
      `
    $ErrorActionPreference = 'Stop'
    Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
    $archive = [System.IO.Compression.ZipFile]::OpenRead($env:PORTABLE_TEST_ZIP)
    try {
      $items = @(foreach ($entry in $archive.Entries) {
        $stream = $entry.Open()
        $buffer = [System.IO.MemoryStream]::new()
        try {
          $stream.CopyTo($buffer)
          @{ Name = $entry.FullName; Data = [Convert]::ToBase64String($buffer.ToArray()) }
        } finally { $stream.Dispose(); $buffer.Dispose() }
      })
      ConvertTo-Json -InputObject $items -Compress
    } finally { $archive.Dispose() }
  `,
    ],
    { PORTABLE_TEST_ZIP: path },
  );
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout.trim());
}

test(
  "packages only the EXE and loader at ZIP root, preserving bytes",
  windowsOnly,
  async (t) => {
    const files = await fixture(t);
    const result = pack(files, "1.9.1-beta.2");
    assert.equal(result.status, 0, result.stderr);
    const name = "haxsd-byok-1.9.1-beta.2-windows-x64.zip";
    assert.deepEqual(await readdir(files.output), [name]);
    const entries = inspectZip(join(files.output, name));
    assert.deepEqual(entries.map((entry) => entry.Name).sort(), [
      "WebView2Loader.dll",
      "haxsd-byok-desktop.exe",
    ]);
    for (const [name, source] of [
      ["haxsd-byok-desktop.exe", files.executable],
      ["WebView2Loader.dll", files.loader],
    ]) {
      assert.equal(
        entries.find((entry) => entry.Name === name).Data,
        (await readFile(source)).toString("base64"),
      );
    }
  },
);

test(
  "repacking replaces the previous ZIP without including stale output files",
  windowsOnly,
  async (t) => {
    const files = await fixture(t);
    assert.equal(pack(files).status, 0);
    await writeFile(
      join(files.output, "ca.key"),
      "stale output must stay outside ZIP",
    );
    await writeFile(files.executable, "new executable bytes");
    const result = pack(files);
    assert.equal(result.status, 0, result.stderr);
    const entries = inspectZip(
      join(files.output, "haxsd-byok-1.9.1-windows-x64.zip"),
    );
    assert.equal(entries.length, 2);
    assert.equal(
      entries.find((entry) => entry.Name.endsWith(".exe")).Data,
      Buffer.from("new executable bytes").toString("base64"),
    );
    assert.deepEqual((await readdir(files.output)).sort(), [
      "ca.key",
      "haxsd-byok-1.9.1-windows-x64.zip",
    ]);
  },
);

for (const input of ["executable", "loader"]) {
  test(
    `rejects a missing ${input} instead of producing a partial ZIP`,
    windowsOnly,
    async (t) => {
      const files = await fixture(t);
      await rm(files[input]);
      const result = pack(files);
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /Missing portable package input/);
      await assert.rejects(readdir(files.output), { code: "ENOENT" });
    },
  );
  test(`rejects an empty ${input}`, windowsOnly, async (t) => {
    const files = await fixture(t);
    await writeFile(files[input], "");
    const result = pack(files);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Empty portable package input/);
    await assert.rejects(readdir(files.output), { code: "ENOENT" });
  });
}

test(
  "rejects unsafe version paths before creating output",
  windowsOnly,
  async (t) => {
    const files = await fixture(t);
    const result = pack(files, "../escape");
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Invalid version/);
    await assert.rejects(readdir(files.output), { code: "ENOENT" });
  },
);

test("default package inputs come from cloud build output and the tracked loader", async () => {
  const source = await readFile(script, "utf8");
  assert.match(
    source,
    /\$PSScriptRoot '\.\.\/\.\.\/target\/release\/haxsd-byok-desktop\.exe'/,
  );
  assert.match(
    source,
    /\$PSScriptRoot '\.\.\/\.\.\/apps\/desktop\/src-tauri\/webview2\/WebView2Loader\.dll'/,
  );
  assert.doesNotMatch(
    source,
    /Get-ChildItem|Compress-Archive|\.\.\/\.\.\/免安装包/,
  );
  const loader = await readFile(
    join(root, "apps/desktop/src-tauri/webview2/WebView2Loader.dll"),
  );
  assert.equal(loader.toString("ascii", 0, 2), "MZ");
  const peOffset = loader.readUInt32LE(0x3c);
  assert.equal(loader.toString("ascii", peOffset, peOffset + 4), "PE\0\0");
  assert.equal(
    loader.readUInt16LE(peOffset + 4),
    0x8664,
    "tracked loader must be Windows x64",
  );
});

test("release builds NSIS and packages a separate portable artifact", () => {
  assert.match(release, /args: "--bundles nsis -- --locked"/);
  assert.doesNotMatch(release, /--no-bundle/);
  assert.match(
    release,
    /name: Package Windows portable ZIP[\s\S]*?run: \.\/\.github\/scripts\/package-portable\.ps1 -Version \$env:APP_VERSION/,
  );
  const artifact = release
    .split("- name: Upload Windows portable artifact")[1]
    .split("\n      - name:")[0];
  assert.doesNotMatch(
    artifact,
    /\n\s+if:/,
    "manual and release builds must both expose the ZIP",
  );
  assert.match(artifact, /name: portable-windows-x64/);
  assert.match(
    artifact,
    /path: target\/portable\/haxsd-byok-\$\{\{ needs.prepare.outputs.version \}\}-windows-x64\.zip/,
  );
  assert.match(artifact, /if-no-files-found: error/);
  assert.match(
    release,
    /name: Upload manual installer output[\s\S]*?path: target\/release\/bundle\/nsis\/\*-setup\.exe/,
  );
});

test("manual builds need no signing secret and never upload to a release", async () => {
  const manual = release
    .split("- name: Build without publishing (manual run)")[1]
    .split("\n      - name:")[0];
  assert.match(manual, /if: needs.prepare.outputs.should_publish != 'true'/);
  assert.match(
    manual,
    /--config \.\.\/\.\.\/\.github\/tauri-build-unsigned\.json/,
  );
  const unsigned = JSON.parse(
    await readFile(join(root, ".github/tauri-build-unsigned.json"), "utf8"),
  );
  assert.deepEqual(unsigned, { bundle: { createUpdaterArtifacts: false } });
  assert.doesNotMatch(manual, /TAURI_SIGNING_PRIVATE_KEY/);
  const upload = release
    .split("- name: Upload portable ZIP to the draft release")[1]
    .split("\n      - name:")[0];
  assert.match(upload, /if: needs.prepare.outputs.should_publish == 'true'/);
  assert.match(upload, /GH_REPO: \$\{\{ github.repository \}\}/);
  assert.match(upload, /gh release upload "haxsd-byok-v\$env:APP_VERSION"/);
  assert.match(release, /releaseDraft: true/);
  assert.match(release, /prerelease: false/);
});

test("finalize verifies the portable asset as well as the installer update", () => {
  assert.match(
    release,
    /grep -Fxq "haxsd-byok-\$\{VERSION\}-windows-x64\.zip"/,
  );
  assert.match(release, /name: Verify portable ZIP before publishing/);
  assert.match(release, /sorted\(archive.namelist\(\)\) != expected/);
  assert.match(release, /archive.testzip\(\)/);
  assert.match(release, /name: Verify updater signatures before publishing/);
  assert.ok(
    release.indexOf("Verify portable ZIP before publishing") <
      release.indexOf("- name: Publish the completed release"),
  );
  assert.match(
    ci,
    /name: Portable package \(Windows\)[\s\S]*?runs-on: windows-latest[\s\S]*?run: node --test \.github\/scripts\/package-portable\.test\.mjs/,
  );
});
