# DHLIncidentRPA UiPath Project

Open this folder in UiPath Studio and run `Main.xaml`.

## What is implemented

- `ReadDriveFiles.xaml` calls an executable PowerShell workflow that reads supported files from a Google Drive desktop-sync folder or a Drive-exported folder.
- `DuplicateCheck.xaml` uses SHA-256 and `State/processed_hashes.json` to skip files processed in the last 14 days.
- `CreateIncident.xaml` posts structured JSON to the secured web API and uploads the original source file as an attachment.
- `UpdateStatus.xaml` patches the incident status to `reviewed` so editors can continue Draft -> Reviewed -> Published.
- `Main.xaml` wraps the run in Try/Catch and calls screenshot capture when a component fails.
- `WriteExecutionLog.xaml` writes JSON/text logs and posts totals to `/api/automation/log`.
- `SendSummaryEmail.xaml` sends the admin summary email with created, updated, duplicate and failed totals, and attaches logs when SMTP is configured.

## Configuration

Edit `DataConfig.json` before running:

- `WebBaseUrl`: web API base URL, for example `http://localhost:4000`.
- `BotEmail` and `BotPassword`: bot user login used by `/api/auth/login`.
- `DriveFolderPath`: local Google Drive synced folder or exported inbox folder.
- `DuplicateWindowDays`: set to `14` for the assignment requirement.
- `AdminEmail`, `SmtpServer`, `SmtpPort`, `SmtpUser`, `SmtpPassword`: summary email settings.

## Test run

1. Start the backend API and frontend web app.
2. Confirm the bot account exists in `backend/db.json` or `backend/src/data/db.json`.
3. Put sample `.txt`, `.pdf`, `.docx`, `.png`, or `.jpg` files into the configured Drive folder.
4. Run `Main.xaml` in UiPath Studio.
5. Check the web app for created incidents, `Logs/` for run logs, `State/processed_hashes.json` for duplicate tracking, and email inbox for the summary.

## Notes

The UiPath XAML files invoke `Scripts/DHLIncidentRPA.ps1` for the concrete automation steps. This keeps the workflow realistic and testable while still exposing each required RPA stage as a separate UiPath workflow file.


## v17 Real UiPath Evidence Upgrade
- XAML workflows explicitly show Use Application/Browser, HTTP Request, Google Drive Activity, Read Range, SHA-256 duplicate checking, Take Screenshot -> Save Image, and Send Outlook Mail Message / SMTP summary email.
- Manager Automation Dashboard displays the same activity evidence, Drive binding, Excel manifest path, duplicate result, screenshot link, log link, and email summary.
- Incident Detail displays RPA GENERATED, Duplicate Check, Conflict/Outdated Information Alerts, and Linked Knowledge Base Evidence.

## Real Google OAuth / Drive API Mode

This version supports a real Google Drive connection in addition to the local demo folder.

1. Create a Google Cloud OAuth Client for a Web application.
2. Add this redirect URI: `http://localhost:4000/api/automation/google/callback`.
3. Set these environment variables in `backend/.env`:
   - `GOOGLE_CLIENT_ID`
   - `GOOGLE_CLIENT_SECRET`
   - `GOOGLE_REDIRECT_URI=http://localhost:4000/api/automation/google/callback`
4. Start the backend and log in as a manager.
5. Open Automation Dashboard, enter the Google Drive folder URL / folder ID, then click **Connect Google Drive OAuth**.
6. Click **Test Real Drive Sync**. The dashboard will call the backend Drive API integration and display the live files returned from Google Drive.
7. UiPath Studio can open `ReadDriveFiles.xaml`; the workflow documents the matching production activity chain: **Google Drive Scope -> For Each File/Folder -> Download File -> Read Range -> HTTP Request**. The PowerShell-backed `GoogleDriveApiSync` mode calls the same secured backend API used by the web UI.

Recommended UiPath production mapping:
- `Use Application/Browser`: open the DHL Incident web app and validate the run trigger.
- `HTTP Request`: authenticate bot user and call `/api/automation/settings`, `/api/automation/google/sync`, `/api/incidents` and status endpoints.
- `Google Drive Scope`: OAuth connection to Google Drive.
- `For Each File/Folder` + `Download File`: ingest Drive files.
- `Read Range Workbook`: read `intake-manifest.xlsx` when provided.
- `Invoke Code` or `Get-FileHash`: calculate SHA-256 and compare the 14-day ledger.
- `Take Screenshot` + `Save Image`: save failure evidence.
- `Send Outlook Mail Message` or `Send SMTP Mail Message`: send summary email with logs attached.
