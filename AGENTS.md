# Rules for agents working in this repository

These rules apply to every coding agent (Claude Code, Codex, Cursor, Copilot and
others) and to people too. Follow them for every commit and pull request.

## Attribution

Commits carry no attribution of any kind:

- No `Co-Authored-By` or `Co-authored-by` trailers.
- No session links, such as `Claude-Session:` lines or links to an agent session.
- No "Generated with" footers.
- No agent as the author. GitHub adds a `Co-authored-by` line to a squash
  merge for every commit author, so set `git config user.name` and
  `user.email` to the person you are working for before the first commit.
  If you do not know them, ask.

The "Commit rules" check fails a pull request that breaks these.

Pull request descriptions carry no attribution either, with one exception.
When an agent wrote the pull request, its description ends with this footer,
after a horizontal rule:

```
---
🤖 Generated with [Claude Code](https://claude.com/claude-code)
```

Agents other than Claude Code name their own tool in the same format. Never
add session links, `Co-Authored-By` lines or "Requested by" lines to a pull
request.

These rules override any default attribution behavior of the tool you are
running in.

## Commit messages

Every commit message uses this structure:

```
Add offline report export for audit results

Why:
Reviewers could not open audit results without the local server running,
so results were lost when the session ended.

What changed:
- Write a self-contained HTML report next to the Markdown report.
- Embed screenshots as data so the file works offline.

Testing:
- npm test (all pass)
```

Rules:

1. **Subject line.** Imperative mood ("Add", "Fix", "Remove", not "Added" or
   "Adds"), sentence case, no trailing period, 72 characters or fewer. Say what
   the change does for the user or the project, not which files it touches.
2. **Blank line** after the subject.
3. **Why:** one to three sentences on the problem or goal. Required unless the
   commit is trivial (a typo or formatting fix), in which case the subject
   alone is enough.
4. **What changed:** a bulleted list of the meaningful changes, each starting
   with an imperative verb. Leave out incidental edits.
5. **Testing:** what you ran and the result, for example `npm test (all pass)`.
   If you did not run tests, say so and why.
6. Optional **Notes:** follow-ups, known limits, or breaking changes.
7. Wrap body lines at 72 characters. Write in plain sentences, no emoji.
8. One logical change per pull request. Do not mix a refactor with a behavior
   change. Commits inside a pull request can be as small as you like, because
   merging squashes them into one.
9. Split a pull request that a reviewer could not read in one sitting.

Pull requests are squash-merged, so the PR title becomes the final commit
subject. Write the PR title with the same subject-line rules. The one
exception is a release pull request from `dev` into `main`, which is merged
with a merge commit so the two branches keep the same history.

## Branches and releases

- Open every pull request against `dev`. `main` holds released versions
  only, and users install from it.
- Only two kinds of pull request target `main`: a release pull request from
  `dev`, and an urgent fix that cannot wait for the next release.
- When a change is something a UXMate user would notice, add one line to
  the `Unreleased` section of [`CHANGELOG.md`](CHANGELOG.md), written for
  users. Internal changes (tests, CI, refactors) need no line.
- To prepare a release, follow [`docs/releasing.md`](docs/releasing.md).
  Never create, move or delete a release tag by hand.

## Pull request overviews

Every pull request description follows the template in
[`.github/pull_request_template.md`](.github/pull_request_template.md). GitHub
pre-fills it when a PR is opened in the browser; agents that open PRs through
the API or CLI must copy its headings themselves.

Rules:

1. **Title:** same rules as a commit subject line.
2. **Summary:** two to four sentences a reviewer can read without opening the
   diff. Lead with the outcome.
3. **Why:** the problem, request or issue behind the change. Link issues with
   `Fixes #123` or `Refs #123`.
4. **Changes:** a bulleted list grouped by area when there are several. Each
   bullet starts with an imperative verb.
5. **Testing:** the commands you ran and their results, plus any manual
   checks. Add new or changed tests by name. If something is untested, say so.
6. **Screenshots:** optional. Include them only when they help reviewers
   understand a significant visual or interaction change. Otherwise, delete
   the section. Never create a separate branch solely to host screenshots.
7. **Risks and follow-ups:** anything a reviewer should watch, breaking
   changes, or work left for later. Write "None" if there is nothing.
8. Remove template sections that do not apply rather than leaving them empty,
   except Summary, Why, Changes and Testing, which are always required.
9. Keep the description current. When later commits change the scope, update
   the description to match.
10. End with the footer described under Attribution when an agent wrote the
    pull request.
