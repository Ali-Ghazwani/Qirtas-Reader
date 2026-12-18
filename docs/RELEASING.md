# Releasing

How a maintainer builds and publishes a release.
For how to build the installers, see [Build from source](BUILD.md).

GitHub Actions is disabled on this repository, and there is no release pipeline.
Releases are built and published by hand, so every gate a pipeline would enforce is your job.

## Contents

- [What a release contains](#what-a-release-contains)
- [Release checklist](#release-checklist)
- [What the preflight checks](#what-the-preflight-checks)
- [Rotate the TLS pins](#rotate-the-tls-pins)
- [Signing](#signing)
- [Tag and publish](#tag-and-publish)

## What a release contains

### Public artifact contract

Version 1.0.0 publishes exactly these 9 files, plus the generated checksum manifest:

```text
Qirtas-Reader-1.0.0-Windows-NSIS-x64.exe
Qirtas-Reader-1.0.0-Windows-NSIS-arm64.exe
Qirtas-Reader-1.0.0-Windows-Portable-multiarch.exe
Qirtas-Reader-1.0.0-Windows-Inno-x64.exe
Qirtas-Reader-1.0.0-Windows-Inno-x64.source-manifest.json
Qirtas-Reader-1.0.0-Linux-x86_64.AppImage
Qirtas-Reader-1.0.0-Linux-arm64.AppImage
Qirtas-Reader-1.0.0-Linux-amd64.deb
Qirtas-Reader-1.0.0-Linux-arm64.deb
```

The allowlist lives in `scripts/release-artifacts.js`.

Every release also attaches the **Hunspell source tarball**, `hunspell-1.7.2.tar.gz`, exactly as upstream publishes it (SHA-256 `11ddfa39afe28c28539fe65fc4f1592d410c1e9b6dd7d8a91ca25d85e9ec65b8`, also in `resources/spell/SOURCES.json`).
The app ships Hunspell compiled to WebAssembly under the MPL-1.1, and the MPL asks that the source of the covered files be available where the program is distributed.
It is not one of the 9 artifacts: keep it out of `dist/release`, because `package:checksums` rejects any file it does not know. Attach it to the GitHub release on its own.
The NSIS installer is built once per architecture (`buildUniversalInstaller` is off), so an x64 user does not download the ARM64 payload. The `multiarch` portable file contains both builds.
32-bit Windows (`ia32`) is not built, because Electron 44 publishes no `win32-ia32` binary.

**macOS is not built and not tested.**
`package.json` has no `mac` block.
There is no Mac to build on, no Apple Developer certificate, and `build/icons/icon.png` (256 px) is too small for a macOS icon.
Do not attach a macOS file to a release until it has been built, signed, notarized, and tested on a Mac.

**The release is not code-signed**.
The [README](../README.md#download) tells users how to check a download against `SHA256SUMS.txt` and what the SmartScreen warning means.

There is no updater.
`"publish": null` keeps electron-builder from writing `app-update.yml` and `latest*.yml`.
`resources/elevate.exe` still ships in the NSIS build, because electron-builder packs it into every per-machine installation and ignores `packElevateHelper: false` there. It is listed in `THIRD-PARTY-NOTICES.md`.
`appImage.executableArgs: []` removes the `--no-sandbox` that electron-builder otherwise puts in the AppImage's desktop entry.

## Release checklist

Run these in order. The build steps need Windows for the first two and Linux or WSL 2 for the third.

```bash
npm test                              # unit, browser e2e, Electron boundary
npm run lint:security                 # SAST against the reviewed baseline
npm run lint:tests                    # undefined and unused names in tests
npm run dupcheck                      # duplicate code, fails above 1 %
npm run vendor:check                  # vendored assets match their manifest
npm run license:inventory             # dependency-license summary is current
npm run tls:verify                    # TLS pins against the LIVE api.github.com chain
npm run audit:deps                    # every npm advisory fixed or reviewed
npm run scan:deps                     # syft SBOM and osv-scanner report, recorded with
                                      # the SHA-256 of package-lock.json
npm run dist                          # Windows NSIS and portable installers
pwsh -File build/installer/build-installer.ps1   # Inno x64 installer
npm run dist:linux                    # on Linux or WSL: AppImage and deb, x64 and ARM64
npm run package:verify                # archive contents and Electron fuses
                                      # (with no dist/ it FAILS unless
                                      # VERIFY_FUSES_ALLOW_NO_BINARIES=1)
```

Then copy the 9 files into `dist/release` and finish:

```bash
npm run package:checksums             # rejects missing, extra, duplicate, or case-colliding
                                      # names, then writes SHA256SUMS.txt
npm run package:checksums:verify      # rechecks the allowlist and every hash
node scripts/release-preflight.js     # version, changelog, scans, and the artifact set
```

Do not invent placeholders for a file this machine cannot build.
Leave the checksum file out until the full set exists.

Before you assemble `dist/release`, you can run the preflight early with `--skip-artifact-check`.
If the dependency scans are stale and you accept that, pass `--skip-sbom-staleness` and say so in the release notes.

## What the preflight checks

`scripts/release-preflight.js` fails the release when:

- `package.json` does not hold a stable SemVer version.
- The repository slug (`GITHUB_REPOSITORY`, or `package.json` when it is unset) is not `Ali-Ghazwani/Qirtas-Reader`.
- `CHANGELOG.md` does not hold exactly one non-empty section for that version.
- The SBOM and OSV reports are missing, were made from another `package-lock.json`, were changed after the scan, or name an advisory that is not reviewed in `config/audit-acceptance.json` (`--skip-sbom-staleness` skips this).
- `dist/release` is missing, differs from the allowlist, or has checksums that do not match the bytes (`--skip-artifact-check` skips this).

`package:verify` reads the fuse wire out of each packaged binary instead of trusting configuration.
`tls:verify` exists because a wrong pin looks like a valid one: only a live check shows that it matches.
Never skip it: a pin that looks right but matches nothing silently kills the update check, which then fails closed.

## Rotate the TLS pins

The update check accepts GitHub's answer only over a certificate chain that contains a pinned public key.
The pin list in `src/main/github-tls.js` holds the four keys of the chain GitHub presents (leaf to root) and six backup roots of other certificate authorities.
`npm run tls:verify` prints each presented key as `LIVE` or `BACKUP`:

| Result | Meaning | What to do |
| ------ | ------- | ---------- |
| Exit 1, nothing matched | The update check would fail on every install | Do not release. Re-mint `LIVE_CHAIN_PINS` from the live chain |
| Warning: the leaf pin no longer matches | GitHub re-issued its leaf with a new key (it expires 2027-01-25 at the latest) | The CA pins still carry the check. Replace the leaf pin |
| Warning: only backup roots match | GitHub changed its certificate authority | Replace all four live pins |

A root pin must be the public key of the root it names in Node's bundled root store. `tests/unit/github-tls.test.js` fails otherwise.
An installed copy whose pins match nothing tells the user that the check was not made, and offers the Releases page.

## Signing

Releases are published unsigned (see [What a release contains](#what-a-release-contains)).
The signing support in the build is kept for the day a certificate exists.
With `WIN_CSC_LINK` (the path to a PFX) and `WIN_CSC_KEY_PASSWORD` set, `npm run dist` signs the Windows files.

A release build of the Inno installer is fail-closed.
It needs an Ali Ghazwani code-signing certificate already imported into `Cert:\CurrentUser\My`, a trusted Windows SDK `signtool.exe`, and the same two variables:

```powershell
$env:WIN_CSC_LINK = 'C:\secure\qirtas-reader-code-signing.pfx'
$env:WIN_CSC_KEY_PASSWORD = '<secret>'
pwsh -File build/installer/build-installer.ps1 -RequireSigned `
  -CertificateSha1 '<40-hex-thumbprint>' `
  -SignToolPath 'C:\Program Files (x86)\Windows Kits\10\bin\10.0.26100.0\x64\signtool.exe'
```

The script verifies the signer, the exact certificate thumbprint, and the timestamp on the application payload and on the generated installer.
The release VM gate separately verifies the installed uninstaller.
Neither path silently downgrades a requested signed build to unsigned output.

## Tag and publish

Tag the release on `main` once the artifacts verify, then push the branch and the tag together:

```bash
git tag -a vX.Y.Z -m "Qirtas Reader X.Y.Z" main
git push origin main vX.Y.Z
```

Then create a GitHub Release and attach `SHA256SUMS.txt`, all 9 allowlisted files, and `hunspell-1.7.2.tar.gz` (see [What a release contains](#what-a-release-contains)).
Use the changelog section of the version as the release notes.

```bash
gh release create vX.Y.Z --repo Ali-Ghazwani/Qirtas-Reader --title "Qirtas Reader X.Y.Z" \
  --notes-file release-notes.md dist/release/* /path/to/hunspell-1.7.2.tar.gz
```

Repository settings that a release relies on:

- Private vulnerability reporting is on (**Settings → Advanced Security**). [SECURITY.md](../SECURITY.md) and the Code of Conduct send reports to it.
- Pull requests are turned off, as [CONTRIBUTING.md](../CONTRIBUTING.md) says.
- GitHub Actions are turned off. Turn them on when the CI should run.
- Dependabot version updates are paused: `.github/dependabot.yml` sets `open-pull-requests-limit: 0` for every ecosystem, and `tests/unit/dependency-policy.test.js` keeps it so. To resume them, raise the limits and update the test with them.
