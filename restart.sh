#!/usr/bin/env bash
# Reload MAGI after editing magi.config.json:
# apply config, back up, import and publish the workflow, restart n8n.
# Usage: ./restart.sh [--dry-run]
set -e
cd "$(dirname "$0")"
exec node scripts/restart.mjs "$@"
