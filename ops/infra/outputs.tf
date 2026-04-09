output "region_count" {
  description = "Number of configured rollout regions"
  value       = length(var.regions)
}
