# Releasing

Publishing is a deliberate act: a pushed `v<version>` tag (or a published
GitHub release, or a manual run of the workflow) starts
`.github/workflows/publish.yml`, which tests the package and publishes it to
npm. The version always comes from `package.json`, and the workflow skips a
version that npm already has.

## One-time setup

1. **Create the repository and push.**

   ```bash
   git remote add origin git@github.com:5alex52/dsh-session-timer.git
   git push -u origin main
   git push origin v0.1.0
   ```

2. **Publish the first version once, by hand.** Trusted publishing is
   configured on a package that already exists, so the name must be claimed
   first. Either publish locally:

   ```bash
   npm login          # account with 2FA
   npm publish --access public
   ```

   or create a granular npm token scoped to `dsh-session-timer` with **2FA
   bypass**, add it as the `NPM_TOKEN` repository secret, and run the
   **publish** workflow once (`workflow_dispatch`).

3. **Configure trusted publishing.** On
   <https://www.npmjs.com/package/dsh-session-timer> open **Settings →
   Trusted Publisher → GitHub Actions** and set:

   | Field | Value |
   | --- | --- |
   | Organization or user | `5alex52` |
   | Repository | `dsh-session-timer` |
   | Workflow filename | `publish.yml` |
   | Environment | *(empty)* |

   After this, `.github/workflows/publish.yml` exchanges GitHub's OIDC token for
   a short-lived npm credential (`id-token: write`) and publishes with
   provenance. No long-lived npm token is needed.

4. **Optional fallback.** If the OIDC exchange ever starts failing, keep the
   granular token from step 2 in the `NPM_TOKEN` secret: the workflow falls back
   to it automatically, while a missing secret keeps the trusted-publishing
   path.

## Every release after that

1. Bump `version` in `package.json` and add the section to `CHANGELOG.md`.
2. Commit and tag the same commit; the tag must name the version:

   ```bash
   npm test
   git add -A
   git commit -m "chore: release 0.1.1"
   git tag -a v0.1.1 -m "v0.1.1"
   git push origin main --tags
   ```

3. Watch the **publish** workflow. It verifies that the tag matches
   `package.json`, runs `npm ci && npm test`, skips the version if it is
   already on npm, and publishes with `--provenance`.
4. Check the result:

   ```bash
   npm view dsh-session-timer version
   npm view dsh-session-timer dist-tags
   ```

   and confirm the provenance badge on the npm package page.

A tag that does not match `package.json` fails the workflow before publishing,
so a mistaken tag cannot ship a stale version.

## Local checks before tagging

```bash
npm ci
npm test
npm pack --dry-run     # inspect exactly what npm will upload
```

`npm pack --dry-run` must list `lib/`, `cordis.patch.yml`, `icon.svg`,
`README.md`, `README.ru.md`, `CHANGELOG.md`, `LICENSE` and `package.json` —
and nothing from `src/`, `test/` or `scripts/`.

## GitHub repository presentation

**Description** (GitHub → About):

> Session header chip for DeepSeek Harness: active time and token totals for a Session and all of its subagents.

**Topics** (GitHub → About → gears; 20 maximum):

`deepseek-harness`, `dsh`, `dsh-plugin`, `dsh-web`, `cordis`,
`cordis-plugin`, `session-timer`, `timer`, `active-time`, `token-usage`,
`tokens`, `usage-metrics`, `observability`, `web-ui`, `subagents`,
`agent-teams`, `nodejs`

## Troubleshooting

| Symptom | Cause / fix |
| --- | --- |
| `E404` on publish | The package name is free; the workflow needs npm credentials. Complete the one-time setup. |
| `E403` "cannot publish over previously published version" | Bump `version` and tag again; npm never allows overwriting a version. |
| Tag/version mismatch error | The tag does not name the `package.json` version; retag the right commit. |
| OIDC exchange refused | Add the `NPM_TOKEN` secret; the workflow has a token fallback. |
