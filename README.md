# DHL Incident Reporting System

This project is an AI-enhanced incident reporting and resolution system for DHL-style customer support operations. It supports role-based access, AI-assisted draft creation, JSON-backed CRUD operations, version history, automation logs, and a workflow designed for RPA integration.

## Roles

- **Support Agent**: create reports, edit their own report body, upload attachments to their own reports, and view their own reports.
- **Review Lead**: review all reports, update workflow status, and flag special issues for management.
- **Operations Manager**: view all reports, manage users, review automation logs, reopen published reports, and delete only reports flagged as `special_issue`.

## Key Features

- Secure login with role-based navigation and access control
- Upload console supporting text, PDF, DOCX, JPG, and PNG files
- AI-assisted report analysis and structured draft generation
- JSON database (`backend/db.json`) with REST API CRUD operations
- Searchable and filterable report viewer
- Version history and workflow states: `draft`, `reviewed`, `published`, `special_issue`
- User management page for managers
- Automation page with bot run summaries and downloadable logs
- Global language switching with page translation support

## How to Run

1. Open a terminal in the `backend` folder.
2. Install dependencies:
   ```bash
   npm install
   ```
3. Create the environment file:
   ```bash
   cp .env.example .env
   ```
   On Windows PowerShell:
   ```powershell
   copy .env.example .env
   ```
4. Start the server:
   ```bash
   npm start
   ```
5. Open the application in your browser:
   ```text
   http://localhost:4000
   ```

## Default Accounts

- Support Agent: `agent@dhl-demo.com`
- Review Lead: `reviewer@dhl-demo.com`
- Operations Manager: `manager@dhl-demo.com`
- Password for seeded accounts: `Password123!`

## Project Structure

- `frontend/` — UI pages and browser JavaScript
- `backend/` — Express API, JSON storage, parsing, and AI helpers
- `backend/db.json` — seeded dataset
- `docs/` — UiPath and RPA workflow notes

## RPA Alignment

The system is designed to support a UiPath workflow that:

1. Reads files from Google Drive or an exported inbox folder
2. Extracts content and checks duplicates using a hash within 14 days
3. Creates draft reports through the web API
4. Updates status after review steps
5. Writes logs and sends summary email output



### Real Google Drive OAuth setup

The Automation Dashboard now includes a real Google OAuth / Drive API connection. To enable it:

1. Create a Google Cloud OAuth Client.
2. Add `http://localhost:4000/api/automation/google/callback` as an authorized redirect URI.
3. Copy `backend/.env.example` to `backend/.env` and set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `GOOGLE_REDIRECT_URI`.
4. Log in as manager, open Automation Dashboard, save the Drive Folder URL / ID, click **Connect Google Drive OAuth**, then click **Test Real Drive Sync**.

If OAuth is not configured, the existing RPA demo and local folder workflow remain available.
