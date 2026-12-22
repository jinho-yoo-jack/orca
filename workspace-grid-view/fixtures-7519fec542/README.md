# Grid View fixture captures

Source PR: https://github.com/stablyai/orca/pull/30345

Application revision: `7519fec542a6e1cbe1b6d48b57c7f8c13019376a` in `jinho-yoo-jack/orca`.

These are unmodified screenshots of Orca's real Electron renderer at 1440 × 900 CSS pixels. The app ran hidden with `ORCA_BACKGROUND_LAUNCH=1`, using the repository's Playwright Electron fixture and a fresh, isolated application profile and HOME. All projects were generated for this capture; no personal project or existing Orca profile was loaded.

- `before-single-workspace.png`: normal single-workspace view of the fixture API project.
- `after-grid-view.png`: the fixture API project's `main` and `feature/search` workspaces in Grid View.
- `after-cross-project-grid-view.png`: the fixture API and web projects in Grid View.

The before image is the normal single-workspace state of the same application revision, not a separate build of the PR's base revision.

## Fixture data and privacy

The capture script creates disposable Git repositories named `grid-demo-api` and `grid-demo-web`, containing only a fixture README and `src/status.ts`. Git author identity is `Fixture User <user@example.invalid>`.

Terminal launch identity variables are generic (`USER=user`, `LOGNAME=user`, `HOSTNAME=example`). Each shell uses the literal prompt `user@example $ `. The terminal displays the fixture label and the actual output of `git status --short --branch`. Startup output is cleared through the shell before capture. No account names, machine names or home paths are covered with blur or pixelation; no image processing, DOM-text replacement or screenshot masking is used.

The script checks DOM text and terminal contents for the native account name, hostname and home path before writing an image. It also checks the viewport, cell count, horizontal overflow, hidden-window state and renderer errors. The PNGs were then visually inspected. `capture-manifest.json` records the source revision, viewport and SHA-256 for each image.

## Reproduce

Use the source revision above, with its dependencies installed. Copy `capture-fixtures.spec.ts` from this asset directory next to `tests/e2e/layout/workspace-grid-view/workspace-grid-view.spec.ts`, using the temporary name `zz-publication-fixtures.spec.ts`, then run from the source repository:

```sh
ORCA_BACKGROUND_LAUNCH=1 NODE_ENV=test \
  ORCA_PR_FIXTURE_OUT="$PWD/test-results/grid-view-publication" \
  pnpm run test:e2e tests/e2e/layout/workspace-grid-view/zz-publication-fixtures.spec.ts --workers=1
```

Remove the temporary spec afterwards. The fixture closes its hidden Electron instance and removes its temporary profiles and repositories after the run.

The fresh build run passed the two existing Grid View E2E cases and the capture case (3/3). A final capture-only run on that unchanged build passed (1/1), after selecting English through the app's settings and waiting for the migration hint to close.
