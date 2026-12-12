# Notes for Claude

## Preview after every change

The owner works from cloud sessions and previews the site without cloning it. After any change
to the page (anything under `src/`, `index.html` or `public/`), before reporting the work done:

1. `npm run build` (writes `dist/`).
2. Republish `dist/` to the preview artifact with the claude-artifacts `publish_files` tool:
   - slug `5b5ad730-3691-4fda-9c94-6c0a420ce1c6` (title "Diffraction spikes (preview)");
   - `base_version` from `get_artifact` on that slug;
   - one entry per file in `dist/`, with `as` its path relative to `dist/` (e.g. `index.html`,
     `assets/index-….js`) and `path` its absolute path;
   - `mode: "replace"`, because the asset file names are content-hashed and change each build;
   - `label`: the branch name.
3. Give the owner the preview link: https://claude.ai/artifact/CHHuCdDvoqu4SVzZvr2o33

If the artifact is gone or can't be republished, publish a new one the same way (no slug) and
update this file.

The page must keep its `<meta name="claude:search">` tag in `index.html` (the artifact host
expects it), and must keep working in a sandboxed frame: no requests to other hosts (fetching the page's own
bundled files, such as the Roman tab's model, is fine), and URL changes wrapped in try/catch (as
`setTab` does).

## Checks

`npm run check` (typecheck, unit tests, build) and `npm run build && npm run smoke` (browser
smoke test with Playwright) before committing.
