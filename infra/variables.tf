variable "project_name" {
  type        = string
  description = "Prefixo usado nos recursos Docker locais."
  default     = "auction-engine-prototype"
}

variable "auction_engine_port" {
  type        = number
  description = "Porta exposta localmente para a Auction Engine."
  default     = 3001
}

variable "auth_mock_port" {
  type        = number
  description = "Porta exposta localmente para o auth-mock."
  default     = 3002
}

variable "dynamodb_port" {
  type        = number
  description = "Porta exposta localmente para o DynamoDB Local."
  default     = 8000
}

variable "aws_region" {
  type        = string
  description = "Região fake usada localmente."
  default     = "us-east-1"
}

variable "dynamodb_image" {
  type        = string
  description = "Imagem Docker do DynamoDB Local."
  default     = "amazon/dynamodb-local:latest"
}

variable "aws_cli_image" {
  type        = string
  description = "Imagem Docker do AWS CLI para bootstrap das tabelas."
  default     = "amazon/aws-cli:latest"
}