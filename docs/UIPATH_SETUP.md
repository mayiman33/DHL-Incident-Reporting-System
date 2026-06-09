# UiPath Setup Guide

This guide explains how to build the RPA component required by the assignment using **UiPath Studio Community Edition**.

## 1. Install UiPath
1. Download **UiPath Studio Community Edition**.
2. Create a new **Process** project named:
   `IncidentIngestionBot`

## 2. Required Workflow Files
Create the following workflow files in UiPath:
- `Main.xaml`
- `LoginApi.xaml`
- `ReadDriveFiles.xaml`
- `GenerateDraft.xaml`
- `CreateIncident.xaml`
- `UpdateStatus.xaml`
- `WriteExecutionLog.xaml`
- `SendSummaryEmail.xaml`

## 3. Suggested Variables
- `baseUrl` = `http://localhost:4000`
- `botEmail` = `bot@dhl-demo.com`
- `botPassword` = `Password123!`
- `token` = String
- `createdCount` = Int32
- `updatedCount` = Int32
- `duplicateCount` = Int32
- `failedCount` = Int32
- `logLines` = List(Of String)

## 4. Recommended Packages
Install these UiPath packages:
- UiPath.System.Activities
- UiPath.WebAPI.Activities
- UiPath.GSuite.Activities (for Google Drive)
- UiPath.Mail.Activities
- UiPath.UIAutomation.Activities

## 5. Main Logic
### Step A: Read files from Google Drive
Use **Google Workspace / Google Drive scope** activities:
- Authenticate to Google
- Read files from the selected folder
- Download target files locally

Alternative if Google Drive is difficult:
- Export email attachments to a local folder
- Let UiPath monitor that folder instead

### Step B: Login to API
Use **HTTP Request** activity:
- Method: `POST`
- URL: `http://localhost:4000/api/auth/login`
- Body:
```json
{
  "email": "bot@dhl-demo.com",
  "password": "Password123!"
}
```
Store the returned JWT token.

### Step C: Duplicate-safe draft generation
For each new file:
1. Read file content or file path
2. Call `POST /api/incidents/draft-from-upload`
3. Attach file as multipart form-data
4. If API returns duplicate response, increase `duplicateCount`

### Step D: Create incident
If not duplicate:
1. Extract fields from API response
2. Call `POST /api/incidents`
3. Save created incident ID
4. Increase `createdCount`

### Step E: Update status
Optionally call:
```http
PATCH /api/incidents/{id}/status
```
You can set the incident to `reviewed` after the bot creates it.

### Step F: Error handling
Wrap file loop in **Try Catch**:
- On error:
  - use **Take Screenshot**
  - save screenshot locally
  - append error message into log list
  - increase `failedCount`

### Step G: Send summary email
At the end of the run, send an email to the manager:
- totals created
- totals updated
- totals duplicates
- totals failed
- attach log file

You may use Gmail SMTP.

## 6. Suggested Main.xaml Sequence
1. Initialize counters
2. Read Google Drive folder files
3. Login to API
4. For each file:
   - download/read file
   - call draft generation endpoint
   - if duplicate, skip
   - else create incident
   - optionally update status
5. Write API execution log
6. Send summary email
7. End

## 7. Screenshot & Logging
Create a folder such as:
```text
ProjectFolder/logs/
ProjectFolder/screenshots/
```
For every failed file, store:
- timestamp
- file name
- error message
- screenshot path

## 8. What to Show in Demo Video
- teacher places a sample file into Google Drive / monitored folder
- UiPath detects and processes it
- bot logs in
- system creates draft/incident
- incident appears in web viewer
- status changes
- summary email sent

## 9. Best Presentation Tip
In your demo and report, explain that UiPath is used because the incident sources are inconsistent and repetitive. This shows strong **automation thinking**, not just technical implementation.



