# Notes for Claude

## Preview after every change

The owner works from cloud sessions and previews the site without cloning it. After any change
to the page (anything under `src/`, `index.html` or `public/`), before reporting the work done:

Each branch has its own preview, so sessions working on different branches at the same time
don't overwrite each other's.

1. `npm run build` (writes `dist/`).
2. Publish `dist/` with the claude-artifacts `publish_files` tool, one entry per file in `dist/`,
   with `as` its path relative to `dist/` (e.g. `index.html`, `assets/index-….js`) and `path` its
   absolute path, and `label`: the branch name.
   - **First publish on a branch:** no slug; title "Diffraction spikes (preview: <what the branch
     does>)", icon `star`. Note the slug and link in your reply, and use them for the rest of the
     session.
   - **Later publishes on the branch:** that slug, `base_version` from `get_artifact` on it, and
     `mode: "replace"`, because the asset file names are content-hashed and change each build.
     (In a new session on an existing branch, find its preview with `list_artifacts`, query
     "Diffraction spikes (preview", and check a version's label against the branch name; if none
     matches, publish a new one.)
3. Give the owner the branch's preview link.

Never publish a branch to another branch's preview. The shared preview, slug
`5b5ad730-3691-4fda-9c94-6c0a420ce1c6` (title "Diffraction spikes (preview)", link
https://claude.ai/artifact/CHHuCdDvoqu4SVzZvr2o33), shows `main`: republish it the same way
(`base_version` from `get_artifact`, `mode: "replace"`, `label` `main`) only from `main` after a
merge, or when the owner asks.

The page must keep its `<meta name="claude:search">` tag in `index.html` (the artifact host
expects it), and must keep working in a sandboxed frame: no requests to other hosts (fetching the page's own
bundled files, such as the Roman tab's model, is fine), and URL changes wrapped in try/catch (as
`setTab` does).

## Checks

`npm run check` (typecheck, unit tests, build) and `npm run build && npm run smoke` (browser
smoke test with Playwright) before committing.
