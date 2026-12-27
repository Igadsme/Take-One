#!/usr/bin/env bash
set -euo pipefail
container="${1:?pass PostgreSQL service ID}"
docker exec "$container" createdb -U takeone takeone_image_test
export DATABASE_URL=postgresql://takeone:localtest@127.0.0.1:5432/takeone_image_test
npm run db:deploy
docker build -t take-one-ci .
docker run --rm -d --name take-one-image-smoke --network host \
 -e NODE_ENV=production -e PORT=3100 -e DATABASE_URL -e REDIS_URL=redis://127.0.0.1:6379 \
 -e JWT_SECRET="$(openssl rand -base64 48)" -e S3_BUCKET=take-one-ci-private -e S3_REGION=us-east-1 \
 -e EMAIL_WEBHOOK_URL=https://email.invalid/send -e EMAIL_WEBHOOK_TOKEN="$(openssl rand -hex 24)" \
 -e EMAIL_OUTBOX_KEY="$(openssl rand -base64 32)" -e PUSH_WEBHOOK_URL=https://push.invalid/send \
 -e PUSH_WEBHOOK_TOKEN="$(openssl rand -hex 24)" take-one-ci
trap 'docker logs take-one-image-smoke 2>/dev/null || true; docker stop take-one-image-smoke >/dev/null 2>&1 || true' EXIT
for _ in $(seq 1 30); do if curl -fsS http://127.0.0.1:3100/ready; then break; fi; sleep 2; done
curl -fsS http://127.0.0.1:3100/health
curl -fsS http://127.0.0.1:3100/ready
test "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3100/docs)" = 404
test "$(docker exec take-one-image-smoke id -u)" != 0
echo "Production image startup, non-root, Redis readiness and disabled docs verified"
