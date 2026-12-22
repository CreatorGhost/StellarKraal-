###############################################################################
# Remote State Backend
#
# NOTE: This file must be bootstrapped ONCE before any other `terraform` command.
# Run: cd infrastructure/bootstrap && terraform apply
# Then update the bucket/table names below to match the bootstrap outputs.
###############################################################################

terraform {
  backend "s3" {
    # ── Replace these with your bootstrap outputs ──────────────────────────────
    bucket         = "stellarkraal-tfstate-prod" # created by bootstrap module
    region         = "us-east-1"
    encrypt        = true
    kms_key_id     = "alias/stellarkraal-tfstate" # created by bootstrap module
    dynamodb_table = "stellarkraal-tfstate-lock"  # created by bootstrap module

    # Generic key — never include the workspace name here.
    # Terraform automatically resolves the full S3 path as:
    #   env:/<workspace>/stellar-kraal/terraform.tfstate
    # e.g.  env:/staging/stellar-kraal/terraform.tfstate
    #        env:/production/stellar-kraal/terraform.tfstate
    key                  = "stellar-kraal/terraform.tfstate"
    workspace_key_prefix = "env"
  }
}

###############################################################################
# Database Migrations — One-off ECS Task
#
# Runs the application's migration command (e.g. `npm run db:migrate`) as a
# one-off ECS task BEFORE the new service version is deployed. The deployment
# pipeline invokes this task and gates the ECS service update on its exit code,
# so a failed migration aborts the deployment and the service is NOT updated.
#
# Migration history is tracked in the database (the migration tool's own
# history table) and the full migration output is streamed to CloudWatch Logs.
###############################################################################

# ── CloudWatch Log Group for migration output ─────────────────────────────────
resource "aws_cloudwatch_log_group" "db_migration" {
  name              = "/ecs/${var.project_name}-${terraform.workspace}-db-migration"
  retention_in_days = var.log_retention_days

  tags = merge(var.common_tags, {
    Name        = "${var.project_name}-${terraform.workspace}-db-migration-logs"
    Environment = terraform.workspace
    Component   = "db-migration"
  })
}

# ── IAM: Task Execution Role (pull image, write logs) ─────────────────────────
data "aws_iam_policy_document" "db_migration_task_execution_assume_role" {
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["ecs-tasks.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "db_migration_task_execution" {
  name               = "${var.project_name}-${terraform.workspace}-db-migration-exec"
  assume_role_policy = data.aws_iam_policy_document.db_migration_task_execution_assume_role.json

  tags = merge(var.common_tags, {
    Name        = "${var.project_name}-${terraform.workspace}-db-migration-exec"
    Environment = terraform.workspace
    Component   = "db-migration"
  })
}

resource "aws_iam_role_policy_attachment" "db_migration_task_execution_managed" {
  role       = aws_iam_role.db_migration_task_execution.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

# Allow the execution role to read DB credentials from SSM/Secrets Manager.
data "aws_iam_policy_document" "db_migration_task_execution_secrets" {
  statement {
    effect = "Allow"
    actions = [
      "secretsmanager:GetSecretValue",
      "ssm:GetParameters",
      "ssm:GetParameter",
      "kms:Decrypt",
    ]
    resources = [
      var.db_credentials_secret_arn,
      var.db_credentials_kms_key_arn,
    ]
  }
}

resource "aws_iam_role_policy" "db_migration_task_execution_secrets" {
  name   = "${var.project_name}-${terraform.workspace}-db-migration-secrets"
  role   = aws_iam_role.db_migration_task_execution.id
  policy = data.aws_iam_policy_document.db_migration_task_execution_secrets.json
}

# Allow the migration execution role to inject the centralised application
# secrets (JWT_SECRET, DATABASE_URL, RPC credentials) into the task.
data "aws_iam_policy_document" "db_migration_task_execution_app_secrets" {
  statement {
    effect = "Allow"
    actions = [
      "secretsmanager:GetSecretValue",
      "secretsmanager:DescribeSecret",
    ]
    resources = [for s in aws_secretsmanager_secret.app : s.arn]
  }

  statement {
    effect    = "Allow"
    actions   = ["kms:Decrypt"]
    resources = [aws_kms_key.app_secrets.arn]
  }
}

resource "aws_iam_role_policy" "db_migration_task_execution_app_secrets" {
  name   = "${var.project_name}-${terraform.workspace}-db-migration-app-secrets"
  role   = aws_iam_role.db_migration_task_execution.id
  policy = data.aws_iam_policy_document.db_migration_task_execution_app_secrets.json
}

# ── IAM: Task Role (application-level permissions during migration) ───────────
data "aws_iam_policy_document" "db_migration_task_assume_role" {
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["ecs-tasks.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "db_migration_task" {
  name               = "${var.project_name}-${terraform.workspace}-db-migration-task"
  assume_role_policy = data.aws_iam_policy_document.db_migration_task_assume_role.json

  tags = merge(var.common_tags, {
    Name        = "${var.project_name}-${terraform.workspace}-db-migration-task"
    Environment = terraform.workspace
    Component   = "db-migration"
  })
}

# The migration task role may read the centralised application secrets.
resource "aws_iam_role_policy" "db_migration_task_app_secrets" {
  name   = "${var.project_name}-${terraform.workspace}-db-migration-task-secrets"
  role   = aws_iam_role.db_migration_task.id
  policy = data.aws_iam_policy_document.app_task_secrets.json
}

# ── Security Group for the migration task ─────────────────────────────────────
resource "aws_security_group" "db_migration" {
  name        = "${var.project_name}-${terraform.workspace}-db-migration"
  description = "Security group for one-off database migration ECS tasks"
  vpc_id      = var.vpc_id

  egress {
    description = "Allow outbound to database and AWS APIs"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  tags = merge(var.common_tags, {
    Name        = "${var.project_name}-${terraform.workspace}-db-migration"
    Environment = terraform.workspace
    Component   = "db-migration"
  })
}

# Allow the migration task to reach the database.
resource "aws_security_group_rule" "db_migration_to_db" {
  description              = "Allow migration task to reach the database"
  type                     = "ingress"
  from_port                = var.db_port
  to_port                  = var.db_port
  protocol                 = "tcp"
  security_group_id        = var.db_security_group_id
  source_security_group_id = aws_security_group.db_migration.id
}

# ── ECS Task Definition for migrations ────────────────────────────────────────
resource "aws_ecs_task_definition" "db_migration" {
  family                   = "${var.project_name}-${terraform.workspace}-db-migration"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = var.db_migration_cpu
  memory                   = var.db_migration_memory
  execution_role_arn       = aws_iam_role.db_migration_task_execution.arn
  task_role_arn            = aws_iam_role.db_migration_task.arn

  container_definitions = jsonencode([
    {
      name      = "db-migration"
      image     = var.app_image
      essential = true

      # Override the container command to run migrations instead of the server.
      command = ["sh", "-c", var.db_migration_command]

      # Wire the task to the staging/production database env vars.
      environment = [
        { name = "NODE_ENV", value = terraform.workspace },
        { name = "APP_ENV", value = terraform.workspace },
        { name = "DB_HOST", value = var.db_host },
        { name = "DB_PORT", value = tostring(var.db_port) },
        { name = "DB_NAME", value = var.db_name },
        { name = "DB_SSL", value = tostring(var.db_ssl) },
        # Migration history table used by the migration tool.
        { name = "DB_MIGRATION_TABLE", value = var.db_migration_table },
      ]

      # DB credentials pulled from Secrets Manager at task start.
      secrets = [
        { name = "DB_USER", valueFrom = "${var.db_credentials_secret_arn}:username::" },
        { name = "DB_PASSWORD", valueFrom = "${var.db_credentials_secret_arn}:password::" },
        { name = "DATABASE_URL", valueFrom = aws_secretsmanager_secret.app["database_url"].arn },
        { name = "JWT_SECRET", valueFrom = aws_secretsmanager_secret.app["jwt_secret"].arn },
        { name = "RPC_CREDENTIALS", valueFrom = aws_secretsmanager_secret.app["rpc_credentials"].arn },
      ]

      # Stream migration output (including migration history) to CloudWatch.
      logConfiguration = {
        logDriver = "awslogs"
        options = {
          "awslogs-group"         = aws_cloudwatch_log_group.db_migration.name
          "awslogs-region"        = var.aws_region
          "awslogs-stream-prefix" = "db-migration"
        }
      }
    }
  ])

  tags = merge(var.common_tags, {
    Name        = "${var.project_name}-${terraform.workspace}-db-migration"
    Environment = terraform.workspace
    Component   = "db-migration"
  })
}

# ── Outputs consumed by the deployment pipeline ───────────────────────────────
output "db_migration_task_definition_arn" {
  description = "ARN of the one-off ECS task definition that runs database migrations"
  value       = aws_ecs_task_definition.db_migration.arn
}

output "db_migration_task_definition_family" {
  description = "Family of the database migration task definition"
  value       = aws_ecs_task_definition.db_migration.family
}

output "db_migration_log_group_name" {
  description = "CloudWatch log group that receives migration output and history"
  value       = aws_cloudwatch_log_group.db_migration.name
}

output "db_migration_security_group_id" {
  description = "Security group attached to the database migration task"
  value       = aws_security_group.db_migration.id
}

###############################################################################
# Centralised Secrets Management — AWS Secrets Manager
#
# Application secrets (JWT_SECRET, DATABASE_URL, RPC credentials) are stored in
# AWS Secrets Manager instead of GitHub Actions secrets. ECS tasks receive them
# at runtime via `secrets` ARN references, so no secret value is ever baked into
# an image, task definition, or CI environment variable.
#
# Rotation: each secret is attached to a rotation schedule (see
# docs/security/secrets-management.md). The rotation Lambda ARN is optional —
# when `var.secrets_rotation_lambda_arn` is empty the secret is still created
# and managed, and rotation is enabled once a Lambda is supplied.
###############################################################################

locals {
  secrets_prefix = "${var.project_name}/${terraform.workspace}"

  # Logical name -> description for every application secret.
  app_secrets = {
    jwt_secret = {
      name        = "${local.secrets_prefix}/jwt-secret"
      description = "JWT signing secret for ${var.project_name} (${terraform.workspace})"
    }
    database_url = {
      name        = "${local.secrets_prefix}/database-url"
      description = "Full database connection URL for ${var.project_name} (${terraform.workspace})"
    }
    rpc_credentials = {
      name        = "${local.secrets_prefix}/rpc-credentials"
      description = "RPC provider credentials for ${var.project_name} (${terraform.workspace})"
    }
  }
}

# ── KMS key used to encrypt application secrets at rest ───────────────────────
resource "aws_kms_key" "app_secrets" {
  description             = "KMS key encrypting ${var.project_name} application secrets"
  enable_key_rotation     = true
  deletion_window_in_days = 30

  tags = merge(var.common_tags, {
    Name        = "${var.project_name}-${terraform.workspace}-app-secrets"
    Environment = terraform.workspace
    Component   = "secrets"
  })
}

resource "aws_kms_alias" "app_secrets" {
  name          = "alias/${var.project_name}-${terraform.workspace}-app-secrets"
  target_key_id = aws_kms_key.app_secrets.key_id
}

# ── Secrets Manager entries ───────────────────────────────────────────────────
resource "aws_secretsmanager_secret" "app" {
  for_each = local.app_secrets

  name                    = each.value.name
  description             = each.value.description
  kms_key_id              = aws_kms_key.app_secrets.arn
  recovery_window_in_days = var.secrets_recovery_window_in_days

  tags = merge(var.common_tags, {
    Name        = each.value.name
    Environment = terraform.workspace
    Component   = "secrets"
    SecretKey   = each.key
  })
}

# Initial secret values. These are only written on creation; subsequent
# rotations are performed by Secrets Manager and are not overwritten by
# Terraform (ignore_changes below).
resource "aws_secretsmanager_secret_version" "app" {
  for_each = local.app_secrets

  secret_id = aws_secretsmanager_secret.app[each.key].id
  secret_string = jsonencode({
    value = lookup(var.app_secret_values, each.key, "REPLACE_ME")
  })

  lifecycle {
    ignore_changes = [secret_string]
  }
}

# ── Rotation configuration ────────────────────────────────────────────────────
resource "aws_secretsmanager_secret_rotation" "app" {
  for_each = var.secrets_rotation_lambda_arn == "" ? {} : local.app_secrets

  secret_id           = aws_secretsmanager_secret.app[each.key].id
  rotation_lambda_arn = var.secrets_rotation_lambda_arn

  rotation_rules {
    automatically_after_days = var.secrets_rotation_days
  }

  depends_on = [aws_secretsmanager_secret_version.app]
}

# ── IAM: allow the application ECS task role to read the secrets ──────────────
data "aws_iam_policy_document" "app_task_secrets" {
  statement {
    effect = "Allow"
    actions = [
      "secretsmanager:GetSecretValue",
      "secretsmanager:DescribeSecret",
    ]
    resources = [for s in aws_secretsmanager_secret.app : s.arn]
  }

  statement {
    effect    = "Allow"
    actions   = ["kms:Decrypt"]
    resources = [aws_kms_key.app_secrets.arn]
  }
}

resource "aws_iam_role_policy" "app_task_secrets" {
  count = var.app_task_role_name == "" ? 0 : 1

  name   = "${var.project_name}-${terraform.workspace}-app-task-secrets"
  role   = var.app_task_role_name
  policy = data.aws_iam_policy_document.app_task_secrets.json
}

# ── Outputs ───────────────────────────────────────────────────────────────────
output "app_secret_arns" {
  description = "Map of logical secret name to Secrets Manager ARN"
  value       = { for k, s in aws_secretsmanager_secret.app : k => s.arn }
}

output "app_secrets_kms_key_arn" {
  description = "ARN of the KMS key encrypting application secrets"
  value       = aws_kms_key.app_secrets.arn
}

###############################################################################
# GitHub Actions OIDC — keyless AWS authentication for CI/CD
#
# Workflows assume `github_actions_deploy_role_arn` via
# aws-actions/configure-aws-credentials with `role-to-assume`, using the
# short-lived OIDC token issued by GitHub. No static AWS access keys are stored
# in repository secrets.
###############################################################################

data "aws_iam_policy_document" "github_actions_assume_role" {
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRoleWithWebIdentity"]

    principals {
      type        = "Federated"
      identifiers = [aws_iam_openid_connect_provider.github_actions.arn]
    }

    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }

    condition {
      test     = "StringLike"
      variable = "token.actions.githubusercontent.com:sub"
      values   = [for ref in var.github_oidc_allowed_subjects : "repo:${var.github_repository}:${ref}"]
    }
  }
}

resource "aws_iam_openid_connect_provider" "github_actions" {
  url             = "https://token.actions.githubusercontent.com"
  client_id_list  = ["sts.amazonaws.com"]
  thumbprint_list = var.github_oidc_thumbprints

  tags = merge(var.common_tags, {
    Name        = "${var.project_name}-${terraform.workspace}-github-oidc"
    Environment = terraform.workspace
    Component   = "ci-cd"
  })
}

resource "aws_iam_role" "github_actions_deploy" {
  name               = "${var.project_name}-${terraform.workspace}-github-actions-deploy"
  assume_role_policy = data.aws_iam_policy_document.github_actions_assume_role.json

  tags = merge(var.common_tags, {
    Name        = "${var.project_name}-${terraform.workspace}-github-actions-deploy"
    Environment = terraform.workspace
    Component   = "ci-cd"
  })
}

# Deployment role permissions: push images, update ECS services, run migrations.
data "aws_iam_policy_document" "github_actions_deploy" {
  statement {
    effect = "Allow"
    actions = [
      "ecr:GetAuthorizationToken",
      "ecr:BatchCheckLayerAvailability",
      "ecr:GetDownloadUrlForLayer",
      "ecr:BatchGetImage",
      "ecr:PutImage",
      "ecr:InitiateLayerUpload",
      "ecr:UploadLayerPart",
      "ecr:CompleteLayerUpload",
    ]
    resources = ["*"]
  }

  statement {
    effect = "Allow"
    actions = [
      "ecs:DescribeServices",
      "ecs:DescribeTaskDefinition",
      "ecs:RegisterTaskDefinition",
      "ecs:UpdateService",
      "ecs:RunTask",
      "ecs:DescribeTasks",
      "ecs:StopTask",
    ]
    resources = ["*"]
  }

  statement {
    effect    = "Allow"
    actions   = ["iam:PassRole"]
    resources = ["*"]

    condition {
      test     = "StringEquals"
      variable = "iam:PassedToService"
      values   = ["ecs-tasks.amazonaws.com"]
    }
  }

  statement {
    effect = "Allow"
    actions = [
      "logs:GetLogEvents",
      "logs:FilterLogEvents",
      "logs:DescribeLogStreams",
    ]
    resources = ["*"]
  }
}

resource "aws_iam_role_policy" "github_actions_deploy" {
  name   = "${var.project_name}-${terraform.workspace}-github-actions-deploy"
  role   = aws_iam_role.github_actions_deploy.id
  policy = data.aws_iam_policy_document.github_actions_deploy.json
}

output "github_actions_deploy_role_arn" {
  description = "IAM role ARN assumed by GitHub Actions via OIDC (no static keys)"
  value       = aws_iam_role.github_actions_deploy.arn
}

output "github_actions_oidc_provider_arn" {
  description = "ARN of the GitHub Actions OIDC identity provider"
  value       = aws_iam_openid_connect_provider.github_actions.arn
}

###############################################################################
# Secrets Management Variables
###############################################################################

variable "secrets_recovery_window_in_days" {
  description = "Recovery window (days) before a deleted secret is permanently removed"
  type        = number
  default     = 30
}

variable "secrets_rotation_days" {
  description = "Number of days between automatic secret rotations"
  type        = number
  default     = 30
}

variable "secrets_rotation_lambda_arn" {
  description = "ARN of the Lambda function used to rotate application secrets (empty disables rotation)"
  type        = string
  default     = ""
}

variable "app_secret_values" {
  description = "Initial values for application secrets (jwt_secret, database_url, rpc_credentials). Only applied on creation."
  type        = map(string)
  default     = {}
  sensitive   = true
}

variable "app_task_role_name" {
  description = "Name of the application ECS task role granted read access to application secrets (empty skips the policy)"
  type        = string
  default     = ""
}

variable "github_repository" {
  description = "GitHub repository in owner/name form allowed to assume the deploy role via OIDC"
  type        = string
}

variable "github_oidc_allowed_subjects" {
  description = "Allowed OIDC subject suffixes (e.g. ref:refs/heads/main, environment:production)"
  type        = list(string)
  default     = ["ref:refs/heads/main"]
}

variable "github_oidc_thumbprints" {
  description = "Thumbprints for the GitHub Actions OIDC provider"
  type        = list(string)
  default     = ["6938fd4d98bab03faadb97b34396831e3780aea1"]
}

###############################################################################
# Deployment Pipeline — Pre-deploy Migration Step
#
# The pipeline runs the migration task above and gates the ECS service update
# on its exit code. If the migration task exits non-zero, the pipeline fails
# and the ECS service is NOT updated (no new task definition is deployed).
#
# Rollback procedure (reverting the last migration):
#   1. Identify the last applied migration from the migration history table
#      (also visible in the CloudWatch log group above).
#   2. Run the migration task with the rollback command, e.g.:
#        aws ecs run-task \
#          --cluster <cluster> \
#          --task-definition <db_migration_task_definition_arn> \
#          --launch-type FARGATE \
#          --network 'awsvpcConfiguration={subnets=[...],securityGroups=[<db_migration_security_group_id>]}' \
#          --overrides '{"containerOverrides":[{"name":"db-migration","command":["sh","-c","npm run db:migrate:down"]}]}'
#   3. Verify the migration history table reflects the reverted state.
#   4. Re-deploy the previous application version if needed.
###############################################################################