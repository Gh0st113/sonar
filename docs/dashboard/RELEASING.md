# Releasing

How to publish a new version of `conso-tokens` to npm. Summary in [`plugin/dashboard/AGENTS.md`](../../plugin/dashboard/AGENTS.md)
("Releasing"). Files are named from `plugin/dashboard/`, except `.github/`, at the root of the repository.

1. A PR that bumps `version` in `package.json` and moves the `[Unreleased]` entries of `CHANGELOG.md` under a new
   `## [1.2.3] - YYYY-MM-DD` heading (English, Keep a Changelog). It also updates the compare links at the bottom:
   `[Unreleased]` compares from `conso-tokens-v1.2.3`, and a new `[1.2.3]` link compares the previous tag with
   `conso-tokens-v1.2.3`. Merge it on "ok merge".
2. Tag `main` and push the tag: `git tag conso-tokens-v1.2.3 <merge commit>`, then `git push origin conso-tokens-v1.2.3`.
   `.github/workflows/publish-dashboard.yml` checks that the tag matches `package.json`, runs the tests on simulated data
   and publishes with npm trusted publishing (no token on any PC, provenance attached). If it fails on an external setting
   before publishing (e.g. trusted publisher not set up on npmjs.com), fix that setting and use "Re-run jobs" on that
   run ("Re-run" reuses the tagged commit's workflow and files); never move a published tag. Any fix to a tracked file
   (workflow, tests, `package.json`, code) means a new version.
3. Copy the version's CHANGELOG section (without its heading) to a file in the scratchpad, append an `## Update`
   block (`npm install -g conso-tokens@1.2.3`, refresh data, and restart `conso-tokens serve` if running), then run
   `gh release create conso-tokens-v1.2.3 --title "conso-tokens v1.2.3 — <summary>" --notes-file <that file>`.

Do not publish from a PC: a local `npm publish` needs a one-time password, attaches no provenance, and can stop
half-way without anyone noticing. Always verify publication with `npm view conso-tokens dist-tags.latest`.
