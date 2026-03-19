locals {
  repo_root = abspath("${path.module}/..")

  network_name             = "${var.project_name}-network"
  dynamodb_container_name  = "${var.project_name}-dynamodb-local"
  auth_mock_container_name = "${var.project_name}-auth-mock"
  auction_engine_container = "${var.project_name}-auction-engine"

  dynamodb_endpoint_internal = "http://dynamodb-local:8000"
  auth_mock_issuer_public    = "http://localhost:${var.auth_mock_port}"
  auth_mock_jwks_internal    = "http://auth-mock:3002/.well-known/jwks.json"
}

resource "docker_network" "local_stack" {
  name = local.network_name
}

resource "docker_image" "dynamodb_local" {
  name         = var.dynamodb_image
  keep_locally = true
}

resource "docker_image" "aws_cli" {
  name         = var.aws_cli_image
  keep_locally = true
}

resource "docker_image" "auth_mock" {
  name = "${var.project_name}/auth-mock:local"

  build {
    context    = local.repo_root
    dockerfile = "infra/docker/Dockerfile.auth-mock"
  }
}

resource "docker_image" "auction_engine" {
  name = "${var.project_name}/auction-engine:local"

  build {
    context    = local.repo_root
    dockerfile = "infra/docker/Dockerfile.auction-engine"
  }
}

resource "docker_container" "dynamodb_local" {
  name  = local.dynamodb_container_name
  image = docker_image.dynamodb_local.image_id

  command = ["-jar", "DynamoDBLocal.jar", "-sharedDb", "-inMemory"]

  ports {
    internal = 8000
    external = var.dynamodb_port
  }

  networks_advanced {
    name    = docker_network.local_stack.name
    aliases = ["dynamodb-local"]
  }
}

resource "docker_container" "dynamodb_bootstrap" {
  name       = "${var.project_name}-dynamodb-bootstrap"
  image      = docker_image.aws_cli.image_id
  depends_on = [docker_container.dynamodb_local]

  must_run = false
  restart  = "no"

  env = [
    "AWS_ACCESS_KEY_ID=local",
    "AWS_SECRET_ACCESS_KEY=local",
    "AWS_DEFAULT_REGION=${var.aws_region}",
    "DYNAMODB_ENDPOINT=${local.dynamodb_endpoint_internal}",
  ]

  volumes {
    host_path      = "${local.repo_root}/infra/scripts/bootstrap-dynamodb.sh"
    container_path = "/bootstrap-dynamodb.sh"
    read_only      = true
  }

  command = ["sh", "/bootstrap-dynamodb.sh"]

  networks_advanced {
    name = docker_network.local_stack.name
  }
}

resource "docker_container" "auth_mock" {
  name       = local.auth_mock_container_name
  image      = docker_image.auth_mock.image_id
  depends_on = [docker_container.dynamodb_bootstrap]

  env = [
    "PORT=3002",
    "HOST=0.0.0.0",
    "PUBLIC_ISSUER=${local.auth_mock_issuer_public}",
    "AUTH_AUDIENCE=auction-engine",
    "JWT_KID=auth-mock-key-1"
  ]

  ports {
    internal = 3002
    external = var.auth_mock_port
  }

  networks_advanced {
    name    = docker_network.local_stack.name
    aliases = ["auth-mock"]
  }
}

resource "docker_container" "auction_engine" {
  name       = local.auction_engine_container
  image      = docker_image.auction_engine.image_id
  depends_on = [
    docker_container.dynamodb_bootstrap,
    docker_container.auth_mock
  ]

  env = [
    "PORT=3001",
    "HOST=0.0.0.0",
    "AWS_REGION=${var.aws_region}",
    "AWS_ACCESS_KEY_ID=local",
    "AWS_SECRET_ACCESS_KEY=local",
    "DYNAMODB_ENDPOINT=${local.dynamodb_endpoint_internal}",
    "AUTH_ISSUER=${local.auth_mock_issuer_public}",
    "AUTH_AUDIENCE=auction-engine",
    "AUTH_JWKS_URL=${local.auth_mock_jwks_internal}"
  ]

  ports {
    internal = 3001
    external = var.auction_engine_port
  }

  networks_advanced {
    name    = docker_network.local_stack.name
    aliases = ["auction-engine"]
  }
}