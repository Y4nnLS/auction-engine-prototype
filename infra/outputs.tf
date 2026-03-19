output "auction_engine_url" {
  value = "http://localhost:${var.auction_engine_port}"
}

output "auction_engine_ws_url" {
  value = "ws://localhost:${var.auction_engine_port}/ws"
}

output "auth_mock_url" {
  value = "http://localhost:${var.auth_mock_port}"
}

output "dynamodb_local_url" {
  value = "http://localhost:${var.dynamodb_port}"
}

output "network_name" {
  value = docker_network.local_stack.name
}