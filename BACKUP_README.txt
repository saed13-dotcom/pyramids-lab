Smart Pyramids Lab — Full Site Source Code Backup
Exported: 2026-12-25T18:57:56.691Z
Files Included: 115

HOW TO RUN LOCALLY
1. Extract this ZIP archive into a folder.
2. Run: npm install
3. Copy .env.example to .env and fill in your private API keys / SMTP / Drive credentials.
4. Development server: npm run dev
5. Production build: npm run build && npm start

SECURITY NOTE
Private runtime files and secrets (.env, admin-drive-tokens.json, smtp-config.json,
vapid-keys.json, telegram-config.json, push-subscriptions.json, *.key, *.pem)
are excluded from this archive. Reconfigure them securely in your target environment.

DATA BACKUP
Firestore database records are exported separately via "Download Data ZIP" or
"Download Single JSON" inside the Backup & Export dialog.