#!/usr/bin/env bash
# Deploys the backend to Cloud Run and the web app to Firebase Hosting.
# Run it in Google Cloud Shell (gcloud, firebase and node are already installed there):
#   PROJECT_ID=ajarin-aku-12345 bash scripts/deploy.sh
# First run: also set GEMINI_API_KEY=... so the key is stored in Secret Manager.
set -euo pipefail
cd "$(dirname "$0")/.."

: "${PROJECT_ID:?Isi PROJECT_ID, contoh: PROJECT_ID=ajarin-aku-12345 bash scripts/deploy.sh}"
REGION="${REGION:-asia-southeast2}"   # Jakarta
SERVICE="ajarin-aku-api"

gcloud config set project "$PROJECT_ID" >/dev/null
PROJECT_NUMBER="$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')"
RUNTIME_SA="${PROJECT_NUMBER}-compute@developer.gserviceaccount.com"

echo "== 1/5 Mengaktifkan layanan Google Cloud"
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com \
  firestore.googleapis.com secretmanager.googleapis.com firebasehosting.googleapis.com

echo "== 2/5 Menyiapkan Firestore di $REGION (dilewati kalau sudah ada)"
if ! gcloud firestore databases describe --database="(default)" >/dev/null 2>&1; then
  gcloud firestore databases create --location="$REGION" --type=firestore-native
fi

echo "== 3/5 Menyimpan GEMINI_API_KEY di Secret Manager"
if ! gcloud secrets describe gemini-api-key >/dev/null 2>&1; then
  : "${GEMINI_API_KEY:?Deploy pertama butuh GEMINI_API_KEY=... di depan perintah}"
  printf '%s' "$GEMINI_API_KEY" | gcloud secrets create gemini-api-key --data-file=-
elif [[ -n "${GEMINI_API_KEY:-}" ]]; then
  printf '%s' "$GEMINI_API_KEY" | gcloud secrets versions add gemini-api-key --data-file=-
fi
gcloud secrets add-iam-policy-binding gemini-api-key \
  --member="serviceAccount:$RUNTIME_SA" --role=roles/secretmanager.secretAccessor >/dev/null
gcloud projects add-iam-policy-binding "$PROJECT_ID" \
  --member="serviceAccount:$RUNTIME_SA" --role=roles/datastore.user --condition=None >/dev/null

echo "== 4/5 Deploy backend ke Cloud Run (dibangun oleh Cloud Build, bukan di laptop)"
gcloud run deploy "$SERVICE" --source backend --region "$REGION" --allow-unauthenticated \
  --set-env-vars "STORE=firestore,GOOGLE_CLOUD_PROJECT=$PROJECT_ID" \
  --set-secrets "GEMINI_API_KEY=gemini-api-key:latest" \
  --min-instances 0 --max-instances 3 --memory 512Mi

echo "== 5/5 Build frontend dan pasang aturan Firestore"
command -v firebase >/dev/null || npm install -g firebase-tools
npm --prefix frontend ci
npm --prefix frontend run build
# Firebase Hosting currently serves landing/ (the public preview with the "segera hadir" page).
# When the web app is ready, point firebase.json "hosting.public" back to frontend/dist,
# add the /api/** rewrite to this Cloud Run service, and deploy with --only hosting,firestore:rules.
firebase deploy --only firestore:rules --project "$PROJECT_ID"

echo
echo "Selesai. API: $(gcloud run services describe "$SERVICE" --region "$REGION" --format='value(status.url)')"
echo "Landing page di-deploy terpisah: PROJECT_ID=$PROJECT_ID bash scripts/deploy-landing.sh"
