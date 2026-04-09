terraform {
  required_version = ">= 1.6.0"
}

locals {
  relay_regions = var.regions
}

output "relay_regions" {
  description = "Configured relay regions for staged rollout planning"
  value       = local.relay_regions
}

output "relay_instance_type" {
  description = "Requested instance type for relay nodes"
  value       = var.instance_type
}

output "relay_jito_url" {
  description = "Jito endpoint configured for relay rollout"
  value       = var.jito_url
}
