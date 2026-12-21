#!/usr/bin/env sh
# Start the Token Monitor dashboard. Any arguments are passed through to
# token_monitor.py (for example: ./start-token-monitor.sh --host 0.0.0.0)
cd "$(dirname "$0")" || exit 1
exec python3 token_monitor.py "$@"
