#!/usr/bin/env bash
# Starts the API (port 8000) and the web app (port 5173) together. Ctrl+C stops both.
# Run inside the Codespace: bash scripts/dev.sh
set -euo pipefail
cd "$(dirname "$0")/.."
[[ -f "$HOME/.ajarin-aku-env" ]] && source "$HOME/.ajarin-aku-env"

on() { [[ -n "${!1:-}" ]] && echo ada || echo kosong; }
echo "Mode: STORE=${STORE:-memory} · Claude $(on ANTHROPIC_API_KEY) · laptop $(on LOCAL_BASE_URL) · Gemini $(on GEMINI_API_KEY)"
echo "Tanpa kunci apa pun, Bobo dan Evaluator jalan dalam mode offline. Cek /api/health untuk provider tiap agen."

(cd backend && python -m uvicorn app.main:app --reload --port 8000) &
API_PID=$!
trap 'kill $API_PID 2>/dev/null' EXIT
npm --prefix frontend run dev
