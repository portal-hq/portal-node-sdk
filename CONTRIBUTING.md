# Contributing

## Layout

| Path | Holds |
| --- | --- |
| `specs/<api>.yaml` | The API's OpenAPI spec, copied unchanged from `documentation/openapi/`. Fix spec problems in `documentation`, never here. |
| `sdk-names/<api>.yaml` | The SDK name of every operation, keyed by HTTP method and path. |
| `scripts/generate.mjs` | The generator: openapi-typescript writes the types, its templates write one method per operation. |
| `src/<api>/generated/` | Generated code. Committed, never edited by hand. |
| `api-surface/<api>.txt` | Snapshot of every method and request/response field, plus the entry points' hand-written exports (options, `PortalApiError`, `version`), for the breaking-change check (`scripts/surface.mjs`, walker in `scripts/surface-walk.mjs`, rules in `scripts/surface-compare.mjs`). |
| `src/runtime.ts`, `src/types.ts`, `src/errors.ts` | The hand-written layer: requests, retries, timeouts, type helpers and `PortalApiError`. |
| `src/<api>/index.ts` | The API's entry point (`@portal-hq/server/<api>`): its client factory and exports. |
| `smoke/` | Runs the built package on Node, Bun, Deno and Workers against a local mock server. |

## Commands

```sh
npm run generate        # regenerate every API from specs/ and sdk-names/
npm run surface         # fail on a breaking change against api-surface/
npm run surface:update  # record the current surface
npm run typecheck       # src without Node types, then src and tests
npm test                # Vitest; no type checking, so run typecheck too
npm run build && node smoke/run.mjs <node|bun|deno|workerd>
npm run docs            # TypeDoc into docs-site/
```

## Names

Method names come from `sdk-names/<api>.yaml`, never from `operationId`s, so a docs edit can't rename a method. Names are flat under the API (`createClient`); only partner integrations get a namespace (`integrations.due.createWebhookEndpoint`). An operation the SDK leaves out is marked `{ skip: <reason> }`; the generated types leave it out too, with any schema only it uses, so nothing about it ships in the package. Skip anything not in the public API reference.

Generation stops when the spec has an operation with no entry, or an entry's operation is gone (removed, or its path or method changed). Pick the name in review: once released, renaming it is a breaking change.

Schema names in the specs become exported types, so renaming a schema in `documentation` is a breaking change too.

The "Supported chains" list in the spec's `chain` parameter description (`- \`ethereum\` (\`eip155:1\`)`) becomes the `Chain` type: each friendly name and CAIP-2 ID, plus `(string & {})` so other chains still compile. Generation stops if that list can't be read.

## Regenerating

The "Regenerate from documentation" workflow copies each API's spec from `documentation` main, regenerates, and opens or updates a PR with the surface check in its description. `documentation` starts it on every push to main that touches `openapi/`, and it can also be run by hand from the Actions tab. When pushes come quickly, the newest run cancels the one in progress, since both write the same PR branch.

- If generation stops (an operation has no name, or a named operation is gone), the workflow fails and opens no PR. Add or fix the names in `sdk-names/` on a branch, then run the workflow from that branch.
- If the surface check finds a breaking change (a method or field removed or changed, a new required request field, or a new member in a response union), CI fails on the PR. It needs a changeset with the right bump, then `npm run surface:update`.

## Tests

Tests go through the package's public exports (`@portal-hq/server`, `@portal-hq/server/custodian-api`) with a fake `fetch` passed to the client (`test/fake-fetch.ts`). No module mocking and no spying on exports. A test that reaches the real `fetch` fails. Retry and timeout tests use fake timers.

## Workflows

Every action in `.github/workflows/` is pinned to a commit SHA, with its version in a comment. To update one, change the SHA and the comment together.

## Releasing

Add a changeset (`npx changeset`) to every PR that changes what customers get. On `main`, the release workflow keeps a "Version packages" PR open; merging it publishes to npm with trusted publishing and provenance, tags the release and updates the TypeDoc reference on GitHub Pages.

The release workflow needs the `GH_PAT` secret (so CI runs on the Version packages PR) and a GitHub Actions trusted publisher for `release.yml` on the `@portal-hq/server` npm package. GitHub Pages must be set to deploy from GitHub Actions.
