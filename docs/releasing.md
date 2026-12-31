# Releasing UXMate

UXMate is released in numbered versions. Day-to-day work merges into `dev`. A release is a pull request from `dev` into `main`, and merging it is what ships the release: a GitHub Action tags the commit and publishes the release notes. Nobody tags by hand.

## Branches

| Branch or tag | What it holds | Who installs from it |
|---|---|---|
| `main` (the default branch) | The latest release only | Everyone: `npx skills add s3anstanz/UXMate` |
| `dev` | Every merged pull request | Maintainers and testers: `npx skills add s3anstanz/UXMate#dev` |
| `vX.Y.Z` tags | One release each, never moved or deleted | Anyone pinning a version: `npx skills add s3anstanz/UXMate#vX.Y.Z` |

## Version numbers

UXMate uses [Semantic Versioning](https://semver.org/), judged by what a UXMate user would notice:

- **Major:** an existing setup or saved work stops working. For example, the `.uxmate/` files change without an automatic migration, a `uxmate` command or flag is removed or renamed, or the minimum Node version rises. While UXMate is on 0.x, these raise the minor number instead (0.2 to 0.3).
- **Minor:** something new a user can do, and existing projects still work. A new command, a board feature, a new platform.
- **Patch:** fixes and wording only.

The version is written in two places, and a test keeps them the same: `package.json` and `skills/uxmate/scripts/lib/version.mjs`. The second one is what an installed copy reports with `uxmate version`, because the installer copies only the `skills/uxmate` folder.

## Cut a release

An agent can do steps 1 and 2 when asked to "prepare release X.Y.Z".

1. **Version pull request into `dev`.** On a branch from `dev` named for the version, such as `release/0.5.0`:
    - Set the version in `package.json`, `package-lock.json` (run `npm version X.Y.Z --no-git-tag-version`) and `skills/uxmate/scripts/lib/version.mjs`.
    - In `CHANGELOG.md`, add `## X.Y.Z (YYYY-MM-DD)` with today's date above the last release. Fill it from the "Changelog" section of each pull request merged into `dev` since that release (`git log --oneline main..dev` lists them). Tidy the notes so they read well for users: lead with the biggest change, group them under `### Added`, `### Changed`, `### Fixed` and `### Removed`. Day-to-day pull requests never edit the changelog, so they do not conflict with each other.
    - Title it `Release X.Y.Z` and merge it into `dev` after review.
2. **Release pull request from `dev` into `main`.** Title it `Release X.Y.Z`, and put that version's changelog section in the description. The usual tests run on it.
3. **Merge it with "Create a merge commit"**, not "Squash and merge". A merge commit keeps `main` and `dev` on the same history, so nothing has to be merged back.
4. **The Release action takes over.** The push to `main` runs the tests. When they pass, `.github/workflows/release.yml` checks that the two version numbers agree, creates the tag `vX.Y.Z` on that exact commit, and publishes a GitHub Release with the changelog section as its notes. If the tests fail, nothing is tagged.
5. **Users get it** on their next `uxmate update`.

If the version on `main` already has a release, the action does nothing, so merging other changes into `main` never makes a second release. If another pull request merges into `main` before the tests finish, the action waits for the newer commit's tests and releases from there. GitHub only lets the action tag a commit that is still the tip of its branch when that commit changes a workflow file.

## Pre-releases

To have people try a bigger change before everyone gets it, give `dev` a version with a suffix, such as `0.3.0-rc.1`, through a version pull request as in step 1. When the tests pass on `dev`, the action publishes it as a pre-release. Testers install it with `npx skills add s3anstanz/UXMate#v0.3.0-rc.1`, and `main` does not move.

## Urgent fixes

For a fix that cannot wait for the rest of `dev`:

1. Branch from `main` with a `fix/` name, make the fix, raise the patch number and add its changelog section.
2. Open the pull request into `main`, and merge it once the tests pass. The action releases it.
3. Merge `main` into `dev` straight away with a merge commit, so `dev` has the fix and the new version.

## If something goes wrong

- **A release has a bad bug.** Fix it on `dev` (or as an urgent fix) and release the next patch version. Never move or delete a published tag, because pinned installs depend on it.
- **The action failed.** Read its log under the repository's Actions tab. Once the cause is fixed on `main`, re-run the failed Tests run or push the fix; the action releases any version on `main` that has no release yet.

## Repository settings

These are set once, on GitHub:

- `main` stays the default branch.
- Branch protection on both `main` and `dev`: require a pull request, and require the "Tests (ubuntu-latest, Node 22)", "Tests (macos-latest, Node 24)" and "Commit rules" checks.
- Merge methods: allow squash merging for normal pull requests into `dev`, and merge commits for release pull requests into `main`.
- Set the default commit title to the pull request title for both merge methods. Use the pull request description as the body for regular merges.
