# Smart Pyramids Lab — Cloud Run Deployment Script
$ErrorActionPreference = "Stop"
$PROJECT_ID = "teak-fin-484712-d7"
$SERVICE_NAME = "smart-pyramids-lab"
$REGION = "us-central1"

Write-Host "Deploying $SERVICE_NAME to Cloud Run ($PROJECT_ID / $REGION)..." -ForegroundColor Cyan
gcloud config set project $PROJECT_ID
gcloud run deploy $SERVICE_NAME `
  --source . `
  --project $PROJECT_ID `
  --region $REGION `
  --platform managed `
  --allow-unauthenticated `
  --memory 1Gi `
  --min-instances 0 `
  --max-instances 5

Write-Host "Deployment complete! Remember to verify your Cloud Run URL in Firebase Auth Authorized Domains." -ForegroundColor Green
