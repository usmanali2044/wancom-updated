#!/bin/sh
set -e
echo "Waiting for MySQL schema (customer)..."
npx prisma db push --skip-generate
node dist/src/privacy/backfill-cnic.js
exec node dist/src/main
