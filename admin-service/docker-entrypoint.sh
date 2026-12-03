#!/bin/sh
set -e
echo "Waiting for MySQL schema (admin)..."
npx prisma db push --skip-generate
node prisma/backfill-cnic.js
exec node src/server.js
