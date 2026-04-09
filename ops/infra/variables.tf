variable "regions" {
  description = "List of regions to deploy relay nodes"
  type        = list(string)
  default     = ["us-east-1", "eu-west-1", "ap-southeast-1"]
}

variable "instance_type" {
  description = "Instance shape for relay nodes"
  type        = string
  default     = "t3.small"
}

variable "jito_url" {
  description = "Jito block engine endpoint"
  type        = string
  default     = "https://mainnet.block-engine.jito.wtf/api/v1/transactions"
}
