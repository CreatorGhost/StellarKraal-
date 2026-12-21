# #1750 Pin GitHub Actions to commit SHAs

## Status

Dependabot is configured for `github-actions` updates (`.github/dependabot.yml`,
`package-ecosystem: "github-actions"`, weekly, grouped, with a `ci` commit prefix).
The workflow files themselves still reference mutable tags and must be rewritten.

## Approach

Replace every `uses: <owner>/<repo>@<tag>` in `.github/workflows/*.yml` with
`uses: <owner>/<repo>@<40-char-sha> # <tag>`. Local reusable workflows
(`uses: ./.github/workflows/...`) are not third-party and stay unchanged.

Resolve each tag to its commit SHA with:

```bash
git ls-remote https://github.com/<owner>/<repo> refs/tags/<tag> 'refs/tags/<tag>^{}'
```

Use the peeled (`^{}`) SHA for annotated tags.

## Files to change

All files under `.github/workflows/` that contain a third-party `uses:`:

- accessibility.yml, backend-ci.yml, backend-docs.yml, benchmark-comparison.yml
- container-registry.yml, contract-errors-check.yml, contracts-ci.yml
- db-restore-test.yml, db-sync.yml, deploy-production.yml, deploy-staging.yml
- deploy.yml, docker-digest-check.yml, docker-security-scan.yml, e2e.yml
- environment-parity.yml, frontend-ci.yml, fuzz.yml, integration-tests.yml
- npm-audit.yml, openapi-check.yml, performance-tests.yml, provision-staging.yml
- release-please.yml, reusable-docker-build.yml, reusable-node-setup.yml
- rollback.yml, rust-ci.yml, rust-docs.yml, secret-scan.yml
- terraform-check.yml, terraform.yml, uptime-static.yml, uptime.yml
- validate-env-example.yml

## Actions to pin (tag -> SHA)

| Action | Tag |
| --- | --- |
| actions/checkout | v4 |
| actions/setup-node | v4 |
| actions/upload-artifact | v4 |
| actions/github-script | v7 |
| actions/cache | v3, v4 |
| actions-rs/toolchain | v1 |
| dtolnay/rust-toolchain | stable |
| docker/login-action | v3 |
| docker/setup-buildx-action | v3 |
| sigstore/cosign-installer | v3 |
| anchore/sbom-action | v0 |
| aquasecurity/trivy-action | 0.28.0, v0.36.0 |
| aws-actions/configure-aws-credentials | v4 |
| aws-actions/amazon-ecr-login | v2 |
| aws-actions/amazon-ecs-render-task-definition | v1 |
| aws-actions/amazon-ecs-deploy-task-definition | v2 |
| hashicorp/setup-terraform | v3 |
| terraform-linters/setup-tflint | v4 |
| google-github-actions/release-please-action | v4 |
| softprops/action-gh-release | v2 |
| peaceiris/actions-gh-pages | v4 |
| gitleaks/gitleaks-action | v2 |
| upptime/uptime-monitor | v2 |

## Order

1. Resolve SHAs for the table above.
2. Rewrite each workflow file, keeping the tag as a trailing comment.
3. Run `npx prettier --check .github` and a YAML parse of every workflow.
4. Add a `[Unreleased]` bullet to `CHANGELOG.md`.

## Done when

- `grep -rE 'uses: [^.]' .github/workflows` shows only `@<40-hex> # <tag>` refs.
- Dependabot's `github-actions` entry remains present and valid.
