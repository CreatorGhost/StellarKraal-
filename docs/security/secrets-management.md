# Secrets Management

This document describes how sensitive configuration and credentials are stored, rotated, and accessed across the platform. All application secrets are centralised in **AWS Secrets Manager**; no long-lived AWS credentials are stored in GitHub or in the repository.

## Scope

The following secrets are managed in AWS Secrets Manager:

| Secret | Purpose | Consumers |
| --- | --- | --- |
| `JWT_SECRET` | Signs and verifies application JWTs | API service (ECS tasks) |
| `DATABASE_URL` | Connection string for the primary database | API service, migration jobs |
| RPC credentials | Authenticated access to blockchain RPC providers | Indexer / worker services |

Secrets are stored per environment (`dev`, `staging`, `production`) under a consistent naming convention:

```
<app>/<environment>/jwt-secret
<app>/<environment>/database-url
<app>/<environment>/rpc-credentials
```

Each secret is a JSON key/value document (for example, `{"JWT_SECRET": "..."}`) so that related values can be rotated together.

## Rotation policy

All secrets are configured with **automatic rotation** via a Lambda rotation function attached to the secret. Rotation is scheduled with a rotation window and a grace period so that in-flight tasks continue to work while new tasks pick up the rotated value.

| Secret | Rotation cadence | Notes |
| --- | --- | --- |
| `JWT_SECRET` | Every 90 days | Rotation invalidates previously issued tokens; clients re-authenticate. |
| `DATABASE_URL` | Every 30 days | Uses the Secrets Manager database rotation template; the old credential remains valid during the grace period. |
| RPC credentials | Every 90 days | Rotated in coordination with the RPC provider; the previous key is revoked after the grace period. |

Policy requirements:

- **Automatic rotation is mandatory.** Manual rotation is only permitted as an emergency procedure and must be followed by a rotation schedule re-enablement.
- **Grace period:** At least 24 hours between generating a new secret version and revoking the previous one, so running ECS tasks are not disrupted.
- **Immediate rotation** is required if a secret is suspected to be compromised. In that case, revoke the old version immediately and force an ECS service redeployment.
- **Audit trail:** All secret access and rotation events are recorded in AWS CloudTrail. Rotation Lambda executions are logged to CloudWatch Logs.
- **Least privilege:** Only the ECS task execution role and the rotation Lambda role have `secretsmanager:GetSecretValue` permission on the relevant secret ARNs. Human access is restricted to break-glass roles and is audited.

## Runtime retrieval in ECS

ECS tasks do **not** receive secrets as plain environment variables baked into task definitions. Instead, the task definition references the secret by ARN in the `secrets` block, and the ECS agent injects the value at container start using the task execution role:

```json
{
  "containerDefinitions": [
    {
      "name": "api",
      "secrets": [
        {
          "name": "JWT_SECRET",
          "valueFrom": "arn:aws:secretsmanager:us-east-1:123456789012:secret:app/production/jwt-secret-AbCdEf:JWT_SECRET::"
        },
        {
          "name": "DATABASE_URL",
          "valueFrom": "arn:aws:secretsmanager:us-east-1:123456789012:secret:app/production/database-url-DATABASE_URL::"
        },
        {
          "name": "RPC_CREDENTIALS",
          "valueFrom": "arn:aws:secretsmanager:us-east-1:123456789012:secret:app/production/rpc-credentials:RPC_CREDENTIALS::"
        }
      ]
    }
  ]
}
```

Key points:

- The `valueFrom` field uses the **full secret ARN** (including the `:key::` suffix for JSON keys), not a plain environment variable.
- The **task execution role** must have an IAM policy granting `secretsmanager:GetSecretValue` on the specific secret ARNs for that environment. The application task role does not need direct Secrets Manager access.
- Because values are resolved at task start, a rotated secret takes effect on the next deployment or task replacement. Rolling deployments are used to pick up rotated values without downtime.
- Secrets are never written to logs, task definition environment variables, or the repository.

## GitHub Actions authentication via OIDC

CI/CD workflows authenticate to AWS using **GitHub OIDC** through `aws-actions/configure-aws-credentials`. No static AWS access keys are stored in GitHub Actions secrets.

Example workflow step:

```yaml
permissions:
  id-token: write
  contents: read

jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - name: Configure AWS credentials
        uses: aws-actions/configure-aws-credentials@v4
        with:
          role-to-assume: arn:aws:iam::123456789012:role/github-actions-deploy
          aws-region: us-east-1
          role-session-name: github-actions-${{ github.run_id }}
```

Requirements:

- The IAM role's trust policy must restrict `sts:AssumeRoleWithWebIdentity` to the specific GitHub repository and branch/environment (`token.actions.githubusercontent.com` OIDC provider, with `sub` conditions such as `repo:<org>/<repo>:ref:refs/heads/main` or `repo:<org>/<repo>:environment:production`).
- Workflows must declare `permissions: id-token: write` to request the OIDC token.
- Static AWS access keys (`AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY`) must not be added to repository or organisation secrets. Any existing static keys should be removed and revoked.
- The assumed role should be scoped to the minimum permissions required for deployment (for example, updating ECS services and task definitions), not broad administrator access.

## Operational checklist

- [ ] Secrets created in AWS Secrets Manager for each environment.
- [ ] Rotation Lambda attached and schedule enabled for every secret.
- [ ] ECS task definitions reference secrets by ARN; task execution role has least-privilege access.
- [ ] GitHub Actions workflows use OIDC; static AWS keys removed and revoked.
- [ ] CloudTrail and CloudWatch logging verified for secret access and rotation events.
- [ ] Break-glass access procedure documented and restricted.