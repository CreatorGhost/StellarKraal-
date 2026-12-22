# Terraform / Infrastructure consolidation (issue #1758)

## Decision

`infrastructure/` is the single IaC root. The legacy `terraform/` directory is
deprecated and must not receive new resources. All new Terraform work goes into
`infrastructure/` (root module + `infrastructure/modules/*` + `infrastructure/bootstrap`).

## Why

Two parallel roots (`terraform/` and `infrastructure/`) declared overlapping AWS
resources (VPC, ECS, RDS, S3, backups, SNS alerts) with two different remote
state backends, so `terraform apply` in either directory could drift or destroy
resources owned by the other.

## Target layout

```
infrastructure/
├── backend.tf          # single S3 + DynamoDB remote state (workspace_key_prefix = "env")
├── main.tf             # root module wiring child modules
├── variables.tf
├── outputs.tf
├── modules/            # networking, alb, compute, database, storage, monitoring
├── bootstrap/          # one-time state bucket + lock table provisioning
└── envs/               # <workspace>.tfvars
```

## State migration

The legacy root used a per-environment key
(`stellarkraal/<env>/terraform.tfstate`); the consolidated root uses
`env:/<workspace>/stellar-kraal/terraform.tfstate`.

1. Freeze CI: disable any pipeline that runs `terraform` in `terraform/`.
2. Back up both states:
   ```bash
   aws s3 cp s3://<bucket>/stellarkraal/production/terraform.tfstate ./legacy-production.tfstate
   aws s3 cp s3://<bucket>/env:/production/stellar-kraal/terraform.tfstate ./new-production.tfstate
   ```
3. Pull the legacy state into the new root and move each resource to its new
   address (module-qualified) with `terraform state mv`:
   ```bash
   cd infrastructure
   terraform workspace select production
   terraform state pull > /dev/null   # verify backend reachable
   terraform state mv aws_vpc.main module.networking.aws_vpc.this
   terraform state mv aws_ecs_cluster.main module.compute.aws_ecs_cluster.this
   # ...repeat per resource listed by `terraform state list` in the legacy root
   ```
   For resources that already exist in the new state, delete the duplicate
   entry from the legacy state first (`terraform state rm <addr>` run from the
   legacy root) so only one root owns each object.
4. Verify no changes are planned:
   ```bash
   terraform plan -var-file="envs/production.tfvars"   # expect: No changes
   ```
5. Only after a clean plan, delete the legacy state objects and remove the
   `terraform/` directory in a follow-up PR.

## Rollback

Keep `legacy-<env>.tfstate` backups until one full apply cycle succeeds. To roll
back, restore the backup to the legacy key and re-enable the old pipeline.

## Remaining work

- Move the unique resources still declared only in `terraform/*.tf`
  (`alb.tf`, `alerts.tf`, `backup.tf`, `compute.tf`, `database.tf`,
  `monitoring.tf`, `networking.tf`, `s3.tf`, `storage.tf`, `modules/rds`) into
  `infrastructure/modules/*` and wire them from `infrastructure/main.tf`.
- Delete `terraform/` once the migration above has been executed in every
  environment.
