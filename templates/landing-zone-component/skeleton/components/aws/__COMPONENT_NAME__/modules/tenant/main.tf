/**
 * Per-tenant submodule for __COMPONENT_NAME__.
 *
 * Provisions isolated resources per tenant via for_each in the root
 * module. Common patterns: per-tenant S3 bucket, per-tenant SQS queue,
 * per-tenant KMS key (aws_kms_key), and a per-tenant workload IAM role
 * (landing-zone's modules/aws/workload-identity) whose KMS statement
 * names only that tenant's key ARN. See landing-zone's druid, pipeline,
 * governance, and tenant-substrate components for working examples.
 */

# Add tenant-isolated resources here. Reference inputs as:
#   var.tenant_id     — tenant identifier (the for_each key)
#   var.tenant_config — the tenant's config object (the for_each value)
#   var.name_prefix   — "<env>-<component>" prefix for resource names
#   var.environment   — environment name
#   var.common_tags   — base tags to merge into each resource's tags
