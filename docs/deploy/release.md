# Releasing the desktop app

The installers are built by GitHub Actions (`.github/workflows/release-desktop.yml`) and served from
Cloudflare R2: bucket `thoth-downloads`, public at `https://download.thothnotes.com/`.

| Platform | Files | Built on |
| --- | --- | --- |
| macOS (Apple silicon and Intel) | `Thoth_<v>_universal.dmg` | `macos-latest` |
| Windows x64 | `Thoth_<v>_x64-setup.exe` (NSIS), `Thoth_<v>_x64_en-US.msi` | `windows-latest` |
| Linux x64 | `Thoth_<v>_amd64.AppImage`, `Thoth_<v>_amd64.deb` | `ubuntu-22.04` (older glibc, so it runs on more distributions) |

Each release lives under `v<version>/` with a `SHA256SUMS` file. `latest.json` at the root names the newest
release. Released files are never replaced: a fix is a new version.

The desktop app reads `latest.json` to tell people a new version is out (ADR-0022, a notice only: nothing is downloaded
or installed by the app). It needs `version` (semver); `date` and an optional `notes` (an `https` link to the release
notes, shown as "What's new") are read when present. Keep `latest.json` served as `application/json` and under 64 KB.
A self-built copy looks elsewhere through `THOTH_UPDATE_URL` at build time (empty: no notice).

**Keep the old host on the bucket.** Installed 0.2.0 apps (and older) read
`https://download.thoth.creaml4tt3.me/latest.json`; 0.2.1 and later read `https://download.thothnotes.com/latest.json`
(ADR-0031). Both hostnames are custom domains of the same `thoth-downloads` bucket, so one `latest.json` serves both.
Leave `download.thoth.creaml4tt3.me` connected until most installs are past 0.2.x; removing it earlier means those
installs never hear of a new version. `publish-downloads.ts` writes the new host into `latest.json` and the
downloads page; nothing needs to change on the old one.

## One-time setup

1. **R2 token.** Cloudflare → R2 → Manage API tokens → Create API token: permission **Object Read & Write**,
   applied to the bucket `thoth-downloads` only. It has no access to anything else in the account.
2. **GitHub secrets**, in the repository's `downloads` environment (Settings → Environments → downloads):
   `R2_ACCOUNT_ID` (the Cloudflare account ID), `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` (from the token).
   Enter them in GitHub only, never in a chat, a file or a terminal log.
3. **The update signing key** (in-app updates, ADR-0034): see "Signing in-app updates" below.

## Releasing a version

A release spans two repositories (ADR-0039): this one holds the changelog, the versions, the tag and the build; the
website's private repository (`Creaml4tt3/thoth-site`) holds the post, its picture and the downloads list.

**Database changes go first, before the merge.** Every push to `main` deploys the demo server (`thoth-api` on Vercel,
`docs/deploy/trial.md`) within minutes, and it runs with `MIGRATE_ON_START=false`, so it never migrates itself. A pull
request that adds a file under `apps/server/migrations/` therefore needs, in this order:

1. Apply the migration to Neon with the direct URL: `scripts/prod-db.sh migrate` (or `node apps/server/src/cli.ts
   migrate`, `docs/deploy/trial.md`), and any backfill the migration's notes name (`backfill-kind`, `backfill-tags`, `backfill-title-keys`).
   Migrations are additive, so the server already running keeps working.
2. Only then merge the pull request (or push to `main`).
3. Check the demo server: `curl -s https://api.thothnotes.com/api/v1/capabilities` reports the new version, and saving a page in the
   web app works.

Merging first means the new server code runs against the old database until someone migrates: for 0.7.0 that was
about 12 hours in which saves could fail. Check before every merge, not only a release merge:
`git diff --name-only origin/main...<branch> -- apps/server/migrations`.

0. **Changelog, before the tag** (ADR-0026; the release job fails without it):
   - In `CHANGELOG.md`, rename `## [Unreleased]` to `## [x.y.z] - yyyy-mm-dd`, keep only what ships, add a new
     `[Unreleased]` only when there is something in it (the parser refuses an empty section), and update the compare links at the bottom.
     Entries are user-facing, one line each, under Added, Changed or Fixed; links only as absolute `https` URLs.
   - Do the same in `CHANGELOG.th.md`: same versions, dates, sections and number of entries (a test checks).
   - Write the version's post and picture in the website's repository, as a draft (its `RELEASING.md`). A small
     update (x.y.z with z > 0) may go without a post; minor and major releases need one, or the website's build fails.
   - Check the notes: `node scripts/release-notes.ts vx.y.z --no-post` prints what the GitHub release will say
     (without `--no-post`, the post link appears once the website serves the post).
1. If anything since the last release added a migration and it is not on Neon yet, apply it now (above), before
   merging the release pull request.
2. Set the version in `apps/desktop/package.json`, `apps/desktop/src-tauri/tauri.conf.json`,
   `apps/desktop/src-tauri/Cargo.toml` (then `cargo update -p thoth-desktop --offline`) and `apps/server/package.json`
   (the version servers report in `GET /capabilities`). `tests/release/versions.test.ts` refuses the four when they
   differ, the publish step refuses installers whose version differs from `tauri.conf.json`, and `server-image.yml`
   refuses a tag that differs from `apps/server/package.json`.
3. Commit, then tag and push: `git tag v0.1.0 && git push origin v0.1.0`. The workflow builds macOS,
   Windows and Linux, runs the Windows host tests (`test-windows`), and uploads the installers only if every
   build and those tests pass. `workflow_dispatch` (Actions → Release desktop → Run workflow) does the same
   without a tag; untick "Upload to R2" to build only. On a tag, the `github-release` job then creates (or edits)
   the GitHub release with `scripts/release-notes.ts` as its body, and `latest.json` carries
   `notes: https://thothnotes.com/changelog/#v<x-y-z>` for the app's "What's new" link.
   The same tag runs `server-image.yml`, which pushes the server image `ghcr.io/creaml4tt3/thoth-server` (`x.y.z`,
   `x.y`, and `latest` unless the tag is a pre-release) for amd64 and arm64. Self-hosters pull it
   (`docs/deploy/self-host.md`). For an older tag: `gh workflow run server-image.yml -f tag=vx.y.z`.

   Faster builds: a tag's run can only use the Rust caches saved on `main`, and only a run on `main` saves them. When
   `Cargo.lock` or the Rust version changed, first warm them: `gh workflow run release-desktop.yml --ref main -f
   publish=false` (it builds and tests, uploads nothing), then tag once it has finished. Otherwise skip that run: the
   tag's run does the same builds and tests, and publishes no installer unless all pass. (The server image, in its own
   workflow, does not wait for them.) The tag need not wait for CI on
   `main` either when the release pull request was green and `git diff <its last commit> origin/main` is empty.
4. **The website**, in its repository, once the workflow has passed: publish the post, copy the published
   `latest.json` into its download manifest, and push; Vercel deploys the website with the new post, the
   changelog entry (read from this repository's `main`) and the feeds. Then tell search engines (IndexNow); the
   steps are in the website's `RELEASING.md`.
5. **Link the post from the GitHub release:** once the post is live, run the `github-release` job again
   (Actions → the tag's run → Re-run jobs → "GitHub release notes", or `gh run rerun <run id> --job <job id>`). It
   edits the release, and the notes now link the post.
6. **winget and the AUR**, once the files are on R2: see "Package managers" below.
7. To rewrite the notes of an earlier release: `node scripts/release-notes.ts v0.1.3 > notes.md && gh release
   edit v0.1.3 --notes-file notes.md`.

## Windows

The Windows build has the same host as macOS and Linux, with its own file layer (`crates/thoth-host/src/win`,
`vault_fs_windows.rs`, `source_windows.rs`). Windows has no `openat`, but the NT API does: every vault and
import-folder path is opened with `NtCreateFile` relative to the directory handle the host opened for the root,
one component at a time, so no absolute path is re-resolved per call. Every open carries
`FILE_OPEN_REPARSE_POINT` and the handle's reparse attribute is checked, so symlinks, junctions and mount points
are reported and never followed, in any component. The root itself is opened by its canonical path and its final
path (`GetFinalPathNameByHandleW`) must still be that path, which refuses a junction swapped into an ancestor.

- Renames go through the source's handle with the target named relative to its directory handle
  (`FileRenameInfoEx`). The compare-and-swap write's temp-to-target replace is atomic, with POSIX semantics, so it
  works while another program has the page open and on a read-only target. No-replace is the volume's own atomic
  no-replace rename; any entry answering to the name (another letter case, NFD) is `EEXIST`.
- Names Windows cannot hold (`CON`, `nul.md`, `a.md:stream`, a trailing dot or space, `<>:"|?*`) are refused when
  creating and are "not found" when reading. Names match case-insensitively (per-folder case sensitivity is
  honoured), and a name stored in NFD (copied from a Mac) is found by its NFC spelling.
- FAT32 and exFAT volumes (USB sticks, SD cards, many external drives) do not support the attribute-tag query
  (`FileAttributeTagInfo`, error 87); there the host reads the attributes from `FileBasicInfo` instead. Those volumes
  hold no reparse points, and one seen without its tag is still refused (`win/nt.rs`, `attr_tag`).
- Long paths work: relative opens have no `MAX_PATH` limit and roots are opened with the `\\?\` prefix. The
  host shows and stores roots without it (`C:\Users\you\Notes`).
- The Agent Hub runs Claude Code in a Job Object (kill-on-close): cancel, timeout and app exit end the whole
  process tree at once. It finds `claude.exe` from the native installer (`%USERPROFILE%\.local\bin`), WinGet, or
  npm's `claude.cmd` (which runs the native `.exe` directly when it is the plain npm shim).
- `vault.reveal` opens File Explorer (`%SystemRoot%\explorer.exe`, the folder as one argument).

Where the guarantees differ from macOS and Linux, and why, is in ADR-0008 ("Windows file layer").

CI: the `Windows x64` build entry makes the NSIS and MSI installers; `test-windows` runs `cargo test -p
thoth-host` (including `tests/windows_fs.rs`, which makes a junction) and the port contract in Vitest
(`tests/ports`). Run both without publishing: Actions → Release desktop → Run workflow with "Upload to R2"
unticked, or `gh workflow run release-desktop.yml --ref <branch> -f publish=false`.

Not covered by CI: Windows on ARM (only x64 is built), FAT/exFAT and network volumes (renames
and deletes fall back to the classic, non-POSIX semantics there), and OneDrive folders (Windows shows cloud
placeholders to apps as plain files, so they should work; if a placeholder is exposed as a reparse point, the host
refuses it like any other).

## Signing in-app updates

In-app updates (ADR-0034) install only files signed with Thoth's updater key (minisign, not a Developer ID). Once:

1. `pnpm --filter @thoth/desktop tauri signer generate -w ~/.tauri/thoth-updater.key`, with a password.
2. Repository secrets (Settings → Secrets → Actions; the `build` job has no environment):
   `gh secret set TAURI_SIGNING_PRIVATE_KEY < ~/.tauri/thoth-updater.key` and
   `gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD` (type the password).
3. The contents of `~/.tauri/thoth-updater.key.pub` go into `apps/desktop/src-tauri/tauri.conf.json` as
   `plugins.updater.pubkey`. A release stops while it is still `THOTH_UPDATER_PUBKEY_PLACEHOLDER`, or while the private
   key secret is missing.
4. **Back up the private key file and its password** (a password manager). If either is lost, installed apps can never
   update in the app again: a new key means a new public key in the app, and everyone installs that version by hand
   once. Never paste either into a chat, a file in the repo or a log.

Each release then uploads, next to the installers, the signed update files (`*.sig`, and the Mac app archive
`Thoth_<version>_universal.app.tar.gz`), and `latest.json` lists them under `platforms`. The website lists only the
installers.

To try an update locally: build two debug versions with `THOTH_UPDATE_URL=http://127.0.0.1:<port>/latest.json`, signed
with a throwaway key (never committed), and serve the newer one's files and `latest.json` from that port. A release
build refuses an `http` address.

## OCR module

OCR (ADR-0055) is a separate download, not part of the installers. `.github/workflows/release-ocr.yml` builds it on an
`ocr-v*` tag (or by hand) and puts it under `https://download.thothnotes.com/modules/`:

- `modules/ocr/<version>/<target>/`: `thoth-ocr` (crates/thoth-ocr, its own Cargo workspace), the ONNX Runtime 1.28.0
  library and `NOTICE.txt`. This is code, so it changes only with an app update: the app has the files' URLs and
  SHA-256 compiled in (`crates/thoth-host/src/modules/runtime.json`). ONNX Runtime comes from Microsoft's NuGet package
  (pinned by SHA-256 in the workflow). Intel Macs get no ONNX Runtime: 1.28.0 has no x86_64 macOS build, so their
  `thoth-ocr` is built with the pure-Rust tract engine (`--features tract`), which needs the patched detectors.
- `modules/models/<id>/<version>/`: the model files, downloaded from Hugging Face at the revisions in
  `tools/ocr-spike/models.lock` and checked against it (`scripts/ocr/stage-models.sh`).
- `modules/models.json` + `models.json.sig`: the model list, from `modules/models.json` (the unsigned source; raise its
  `serial` for every publish), signed with its own key. The app reads it to offer newer models without an app update.

Every file is gzip; the list and `runtime.json` give the size and SHA-256 of the `.gz`. Before anything is published,
each built program reads `modules/ocr-test.png` with both models on its own platform (Intel under Rosetta 2).

**Try it without publishing:** `gh workflow run release-ocr.yml --ref <branch> -f publish=false`. The `runtime-json`
artifact holds what a publish would write.

**Signing key, once** (the owner, not an agent): `pnpm --filter @thoth/desktop tauri signer generate -w
~/.thoth-modules-signing.key` with a password; `gh secret set THOTH_MODULES_SIGNING_KEY < ~/.thoth-modules-signing.key`
and `gh secret set THOTH_MODULES_SIGNING_KEY_PASSWORD`; the public key goes into
`crates/thoth-host/src/modules/modules.pub`. Back both up as for the updater key: the password is in the owner's password manager, the key file in the owner's backup (both made 2026-11-20). The secrets live in the `downloads` environment, next to the R2 ones (`gh secret set … --env downloads`). A lost key is not fatal: the next app
update carries a new public key, and until then apps keep the models they have.

**Publishing:** tag `ocr-v<version>` (the `thoth-ocr` crate version) and push it. Then commit the run's `runtime.json`
as `crates/thoth-host/src/modules/runtime.json` in a pull request: until then the app says "OCR isn't available in this
build". A published file never changes; a new model is a new version folder and a higher `serial`.

## Meaning search module

Meaning search (ADR-0062) is a second module under `https://download.thothnotes.com/modules/`. It shares ONNX Runtime
1.28.0 with OCR (one download for both) and the same signing key, with its own list:

- **The program:** `thoth-embed`, from `crates/thoth-embed` (its own Cargo workspace), with its `NOTICE.txt`.
  - Unlike `thoth-ocr`, its file URLs and SHA-256 are in the signed list, not compiled into the app.
  - Targets: aarch64-apple-darwin, x86_64-pc-windows-msvc and x86_64-unknown-linux-gnu. Intel Macs get none: ONNX
    Runtime 1.28.0 has no x86_64 macOS build.
- **`NOTICE.txt`** is written by `python3 -I scripts/ocr/notice.py --crate thoth-embed <target> <out> ort/LICENSE
  ort/ThirdPartyNotices.txt modules/meaning/NOTICE-voyage-4-nano.txt`. It carries:
  - the licence of every crate built in, among them `ort` (MIT OR Apache-2.0) and `tokenizers` (Apache-2.0);
  - ONNX Runtime's LICENSE and ThirdPartyNotices.txt;
  - the model's Apache-2.0 notice.
- **The model:** `voyage-4-nano`, version `q4-<date>`.
  - Files:
    - `model.onnx`, `model_q4.onnx_data` and `tokenizer.json`, from `onnx-community/voyage-4-nano-ONNX` (Apache-2.0)
      at a pinned revision;
    - `config.json` (prefixes, 2,048 dims, `maxTokens` 1024, mean pooling).
  - About 243 MB in all.
- **The list:** `modules/meaning.json` + `meaning.json.sig`, signed with `THOTH_MODULES_SIGNING_KEY`.
  - `serial` must rise with every publish.
  - Each model entry carries `minApp` (0.15.0 for the first), `protocol`, its files, `testQuery`, `testPassage` and
    `testMin` (0.45).
  - It also carries the thresholds `floor` (0.30), `sure` (0.56) and `k` (60). Tuning these needs only a new list,
    not a new model: the app rewrites the copy that closed mode reads.
  - `models.json` is never touched for meaning. Shipped apps reject unknown ids there.

Before anything is published, each built `thoth-embed` must score the list's test pair above `testMin` on its own
platform. A published file never changes: a new model is a new version folder and a higher `serial`.

**How it is built:** `.github/workflows/release-meaning.yml`, on a `meaning-v*` tag or by hand. Its layout:

- `modules/meaning/program/<version>/<target>/`: `thoth-embed` and `NOTICE.txt`. The program's files are listed per
  target in the signed list (`program.targets`), not compiled into the app, so a new `thoth-embed` needs a new list,
  not an app update. Its `protocol` must still match the app's.
- `modules/meaning/models/voyage-4-nano/<version>/`: the model, downloaded at the revision in
  `modules/meaning/model.lock` and checked against it (`scripts/meaning/stage-model.sh`). Thoth adds `config.json`
  (`modules/meaning/config.json`) and `NOTICE`.
- `modules/meaning.json` + `.sig`: from `modules/meaning.json`, the unsigned source. `program.version` must equal the
  `thoth-embed` crate version, and `serial` rises with every publish. `scripts/publish-modules.ts --meaning` fills in
  the targets, sizes and hashes.

The smoke job (`scripts/meaning/smoke.py`) runs the same check the app runs before it switches a model in.

**Try it without publishing:** `gh workflow run release-meaning.yml --ref <branch> -f publish=false`. The
`meaning-json` artifact holds what a publish would write.

**Publishing:** tag `meaning-v<version>` (the `thoth-embed` crate version) and push it. It uses the OCR module's
signing key and R2 secrets (the `downloads` environment). No commit is needed afterwards: apps from 0.15.0 read the
signed list. Nothing is offered before 0.15.0, because the model's `minApp` is 0.15.0 and older apps don't read
`meaning.json`. Publish it before 0.15.0 goes out, so meaning search can be downloaded on the first day.

## Package managers

Both take the installers straight from `download.thothnotes.com` over HTTPS, at the versioned path, with no redirect.
The hashes are the release's `SHA256SUMS`.

- **winget** (`Creaml4tt3.Thoth`, the NSIS installer, per user): the manifests are in `packaging/winget/manifests/`, in
  the same layout as `microsoft/winget-pkgs`. For a new version, copy the folder to the new version, change
  `PackageVersion`, `InstallerUrl`, `InstallerSha256` (upper case), `ReleaseDate` and `ReleaseNotesUrl`, and open a
  pull request to `microsoft/winget-pkgs` with the three files (or run `wingetcreate update Creaml4tt3.Thoth --version
  x.y.z --urls <installer URL> --submit` on Windows). Microsoft's validation scans the installer and tests a silent
  install and uninstall; a moderator then reviews it. Neither policy page requires a signed installer, but an unsigned,
  new installer is more likely to trip Defender or SmartScreen in that validation.
- **AUR** (`thoth-notes-bin`; `thoth` and `thoth-bin` belong to an unrelated project): `packaging/aur/thoth-notes-bin`
  repackages the `.deb`. For a new version, set `pkgver` (and `pkgrel=1`) and the `.deb`'s hash, run `makepkg
  --printsrcinfo > .SRCINFO`, and push both files to `ssh://aur@aur.archlinux.org/thoth-notes-bin.git` from the
  owner's AUR account. It was built, checked with `namcap` and installed in an Arch container (0.3.1; the 0.6.0 PKGBUILD only changes the version and hash).

## Signing (not yet)

Windows: unsigned. SignPath Foundation declined free signing on 7 December 2026; what it needs is in `signpath.md`.

The builds are not signed with a Developer ID. The macOS app is ad-hoc signed (a sealed bundle, so macOS does
not call it damaged), but Gatekeeper still says it cannot check the app until the user chooses Open Anyway
once; the website's download section says how. The Windows installers are unsigned: SmartScreen warns about an
unknown publisher until the user chooses More info → Run anyway (the website says so too), and the MSI shows
"Unknown publisher" in its UAC prompt. Signing needs an Apple Developer ID (99 USD a year, plus notarization) and a Windows code-signing certificate. Both plug into
the same workflow through Tauri's signing environment variables.

## Cost

GitHub Actions builds this public repository for free (ADR-0039). While it was private, macOS minutes counted 10×
and Windows 2× against the free plan's 2,000 a month.
R2 has no charge for downloads (egress); storage is free up to 10 GB a month.
