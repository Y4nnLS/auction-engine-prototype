#!/bin/sh
set -eu

ENDPOINT="${DYNAMODB_ENDPOINT:-http://dynamodb-local:8000}"

echo "Aguardando DynamoDB Local em ${ENDPOINT}..."

until aws dynamodb list-tables --endpoint-url "${ENDPOINT}" >/dev/null 2>&1; do
  sleep 2
done

echo "DynamoDB Local disponível. Garantindo criação das tabelas..."

create_single_key_table() {
  TABLE_NAME="$1"
  HASH_KEY_NAME="$2"

  if aws dynamodb describe-table \
    --table-name "${TABLE_NAME}" \
    --endpoint-url "${ENDPOINT}" >/dev/null 2>&1; then
    echo "Tabela já existe: ${TABLE_NAME}"
  else
    aws dynamodb create-table \
      --table-name "${TABLE_NAME}" \
      --attribute-definitions AttributeName="${HASH_KEY_NAME}",AttributeType=S \
      --key-schema AttributeName="${HASH_KEY_NAME}",KeyType=HASH \
      --billing-mode PAY_PER_REQUEST \
      --endpoint-url "${ENDPOINT}"

    echo "Tabela criada: ${TABLE_NAME}"
  fi

  aws dynamodb wait table-exists \
    --table-name "${TABLE_NAME}" \
    --endpoint-url "${ENDPOINT}"

  echo "Tabela pronta: ${TABLE_NAME}"
}

create_composite_key_table() {
  TABLE_NAME="$1"
  HASH_KEY_NAME="$2"
  RANGE_KEY_NAME="$3"

  if aws dynamodb describe-table \
    --table-name "${TABLE_NAME}" \
    --endpoint-url "${ENDPOINT}" >/dev/null 2>&1; then
    echo "Tabela já existe: ${TABLE_NAME}"
  else
    aws dynamodb create-table \
      --table-name "${TABLE_NAME}" \
      --attribute-definitions \
        AttributeName="${HASH_KEY_NAME}",AttributeType=S \
        AttributeName="${RANGE_KEY_NAME}",AttributeType=S \
      --key-schema \
        AttributeName="${HASH_KEY_NAME}",KeyType=HASH \
        AttributeName="${RANGE_KEY_NAME}",KeyType=RANGE \
      --billing-mode PAY_PER_REQUEST \
      --endpoint-url "${ENDPOINT}"

    echo "Tabela criada: ${TABLE_NAME}"
  fi

  aws dynamodb wait table-exists \
    --table-name "${TABLE_NAME}" \
    --endpoint-url "${ENDPOINT}"

  echo "Tabela pronta: ${TABLE_NAME}"
}

create_composite_key_table "AuctionStateTable" "pk" "sk"
create_composite_key_table "BidLogTable" "pk" "sk"
create_composite_key_table "ConnectionRegistryTable" "pk" "sk"
create_composite_key_table "AutoBidConfigTable" "pk" "sk"

echo "Bootstrap concluído."