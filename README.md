# variable-virtual-scroll

[![CI](https://github.com/crashrip/variable-virtual-scroll/actions/workflows/ci.yml/badge.svg)](https://github.com/crashrip/variable-virtual-scroll/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/variable-virtual-scroll)](https://www.npmjs.com/package/variable-virtual-scroll)
[![license](https://img.shields.io/npm/l/variable-virtual-scroll)](LICENSE)

Workspace for the Angular library **`variable-virtual-scroll`**: a virtual scroll strategy for the Angular CDK (`dynamicHeight`) for tables and lists whose items have different, unknown heights, with millions of rows. It also offers resizable, reorderable and sortable columns, load more, and search with highlighting.

**Library documentation:** [projects/variable-virtual-scroll/README.md](projects/variable-virtual-scroll/README.md) (German: [README.de.md](projects/variable-virtual-scroll/README.de.md))

```bash
npm install variable-virtual-scroll
```

## Repository layout

| Path | Content |
|---|---|
| `projects/variable-virtual-scroll` | the library (published to npm) |
| `projects/demo` | demo app for local testing (not published): table, card list and load-more views |
| `e2e/demo.e2e.mjs` | browser checks against the demo (Chrome or Edge through `playwright-core`) |
| `e2e/columns.e2e.mjs` | column width, drag and drop, keyboard, persistence, all row variants, rightmost column filling, sorting |
| `e2e/list.e2e.mjs` | card list with 1M and 5M items: placeholders, sticky head, jumps, ARIA |
| `e2e/search.e2e.mjs` | search: Ctrl+F, counter, highlighting, jumps, several matches inside one tall item |
| `e2e/infinite.e2e.mjs` | load more: exactly one call, loading row only after the delay, position stays, stops at `hasMore = false` |
| `e2e/drag.e2e.mjs` | frame-exact checks while dragging the scrollbar and scrolling fast (DOM state) |
| `e2e/end.e2e.mjs`, `e2e/end-screencast.e2e.mjs` | behavior at the end of the list (DOM or painted frames) |
| `e2e/screencast.e2e.mjs` | checks the frames that are actually painted (Chrome screencast), including frames the compositor paints without the main thread |

## Commands

```bash
npm start            # demo at http://localhost:4200; library changes apply directly
npm test             # unit tests of the library (Vitest)
npm run build:lib    # build the package into dist/variable-virtual-scroll
npm run e2e          # browser checks; expect the demo at http://localhost:4321
                     #   (npx ng serve demo --port 4321; E2E_URL / E2E_BROWSER=msedge|firefox / HEADED=1)
                     #   Firefox once: npx playwright-core install firefox
npm run e2e:columns  # columns: resize, reorder, persistence, filling, sorting
npm run e2e:list     # card list
npm run e2e:search   # search and highlighting
npm run e2e:infinite # load more and loading row
HEADED=1 npm run e2e:drag        # drag the scrollbar / wheel in a small window, checks every frame
                                 #   for the sticky header and gapless rows (needs a visible window)
HEADED=1 npm run e2e:screencast  # evaluates the painted frames pixel by pixel
HEADED=1 npm run e2e:end         # nothing may move when scrolling on at the end of the list
                                 #   (DPR=1.25 for display scaling, PAGE_SCROLLABLE=1 for a scrollable page)
```

The CI workflow (`.github/workflows/ci.yml`) runs the unit tests, both builds, a package check and the headless browser checks in Chrome.

## Testing in another project

```bash
npm run build:lib
cd dist/variable-virtual-scroll && npm pack
# in the target project:
npm i <path>/variable-virtual-scroll-0.2.1.tgz
```

Note: npm 8.6 fails with this workspace (`Cannot read properties of null (reading 'edgesOut')`). Use npm 10 or later, for example `npx npm@11 install`.

## Releasing

1. Update the version in `projects/variable-virtual-scroll/package.json` and the entry in `projects/variable-virtual-scroll/CHANGELOG.md`.
2. Commit, then tag and push: `git tag v0.2.1 && git push origin main v0.2.1`.
3. The workflow `.github/workflows/publish.yml` checks that the tag matches the version, runs the tests, builds and publishes with provenance. Versions with a suffix such as `0.2.0-rc.1` are published under the `next` tag.

Authentication for publishing: set up npm trusted publishing for this repository and the workflow `publish.yml` on npmjs.com (no token needed), or add a granular npm access token as the repository secret `NPM_TOKEN`. The very first version of a new package usually has to exist before trusted publishing can be configured: publish it once locally (`npm run build:lib`, then `npm publish --access public` in `dist/variable-virtual-scroll`) or with the token.

## License

[MIT](LICENSE)
