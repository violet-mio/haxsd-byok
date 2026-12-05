import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export function validateReleaseInputs({ repository, tag, version, sha }) {
  if (repository !== "violet-mio/haxsd-byok") {
    throw new Error("Portable publication is restricted to violet-mio/haxsd-byok");
  }
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version ?? "")) {
    throw new Error("Invalid application version");
  }
  const match = /^portable-v(.+)-([1-9]\d*)$/.exec(tag ?? "");
  if (!match || match[1] !== version) {
    throw new Error(`Tag must be portable-v${version}-<positive build number>`);
  }
  if (!/^[0-9a-f]{40}$/.test(sha ?? "")) {
    throw new Error("A full source commit SHA is required");
  }
}

function runGh(args) {
  return execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

export function publishPortableRelease(options, gh = runGh) {
  validateReleaseInputs(options);
  const { repository, tag, version, sha, directory } = options;
  const asset = `haxsd-byok-${version}-windows-x64.zip`;
  const zip = resolve(directory, asset);
  const checksum = `${zip}.sha256`;
  const digest = createHash("sha256").update(readFileSync(zip)).digest("hex");
  if (readFileSync(checksum, "utf8") !== `${digest}  ${asset}\n`) {
    throw new Error("ZIP checksum does not match");
  }

  if (gh(["api", `repos/${repository}`, "--jq", ".private"]).trim() !== "false") {
    throw new Error("Anonymous downloads require a public repository");
  }
  const refs = JSON.parse(gh([
    "api", `repos/${repository}/git/matching-refs/tags/${tag}`,
  ]));
  const pages = JSON.parse(gh([
    "api", "--paginate", "--slurp", `repos/${repository}/releases?per_page=100`,
  ]));
  if (refs.some((ref) => ref.ref === `refs/tags/${tag}`) ||
      pages.flat().some((release) => release.tag_name === tag)) {
    throw new Error("Tag or release already exists; choose a new build number");
  }

  const repo = ["--repo", repository];
  gh([
    "release", "create", tag, zip, checksum, ...repo,
    "--target", sha, "--draft", "--latest=false",
    "--title", `haxsd byok ${version} Windows portable (${tag})`,
    "--notes", `Windows x64 免安装包。解压后启动，需要安装 WebView2 Runtime。\n\n源码提交：${sha}\n\n数据目录与应用内更新机制沿用上游；本 ZIP 不支持原地自动更新。附带 SHA-256 校验文件。本发布不提供安装包或 latest.json。`,
  ]);

  const release = JSON.parse(gh([
    "release", "view", tag, ...repo,
    "--json", "isDraft,isPrerelease,targetCommitish,assets",
  ]));
  const names = release.assets.map((item) => item.name).sort();
  if (!release.isDraft || release.isPrerelease || release.targetCommitish !== sha ||
      JSON.stringify(names) !== JSON.stringify([asset, basename(checksum)].sort()) ||
      release.assets.some((item) => item.size <= 0)) {
    throw new Error("Draft metadata or assets are invalid; keeping release unpublished");
  }

  const downloaded = mkdtempSync(join(tmpdir(), "portable-release-"));
  try {
    gh(["release", "download", tag, ...repo, "--dir", downloaded]);
    const remoteDigest = createHash("sha256")
      .update(readFileSync(join(downloaded, asset))).digest("hex");
    if (remoteDigest !== digest ||
        readFileSync(join(downloaded, basename(checksum)), "utf8") !== `${digest}  ${asset}\n`) {
      throw new Error("Uploaded assets differ from the verified build; keeping release unpublished");
    }
  } finally {
    rmSync(downloaded, { recursive: true, force: true });
  }

  gh(["release", "edit", tag, ...repo, "--draft=false", "--prerelease=false", "--latest=false"]);
  const published = JSON.parse(gh(["release", "view", tag, ...repo, "--json", "isDraft,isPrerelease,url"]));
  if (published.isDraft || published.isPrerelease) {
    throw new Error("Release publication could not be confirmed");
  }
  return published.url;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const url = publishPortableRelease({
    repository: process.env.GITHUB_REPOSITORY,
    tag: process.env.RELEASE_TAG,
    version: process.env.APP_VERSION,
    sha: process.env.SOURCE_SHA,
    directory: process.env.ASSET_DIRECTORY,
  });
  console.log(url);
}
