# Changesets

Every PR that changes what customers get adds a changeset: run `npx changeset`, pick the bump, and describe the change for the changelog. On `main`, the release workflow opens a "Version packages" PR that collects them; merging it publishes to npm.

Before 1.0, a breaking change is a minor bump (0.1.0 → 0.2.0) and everything else is a patch.
