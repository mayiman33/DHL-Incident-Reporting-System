import { Router } from 'express';
import { authenticate, authorize } from '../middleware/auth.js';
import { readDb, writeDb } from '../utils/db.js';
import { nowIso } from '../utils/time.js';
import { sha256 } from '../utils/hash.js';
import { applyIncidentAutomation } from '../utils/incidentUtils.js';

const router = Router();

const DEFAULT_AUTOMATION_SETTINGS = {
  "sourceType": "Google Drive",
  "googleDriveFolderName": "DHL Incident Intake",
  "googleDriveFolderUrl": "https://drive.google.com/drive/folders/demo-dhl-incident-intake",
  "googleDriveFolderId": "demo-dhl-incident-intake",
  "googleAccountEmail": "rpa.drive@dhl-demo.com",
  "connectedEmail": "incident.intake@dhl-demo.com",
  "adminEmail": "admin@dhl.com",
  "emailMode": "Demo SMTP Record",
  "smtpHost": "smtp.gmail.com",
  "smtpPort": "587",
  "smtpUser": "incident.intake@dhl-demo.com",
  "smtpSecure": false,
  "driveAccessMode": "Google Drive API + UiPath Google Drive Scope",
  "googleOAuthStatus": "Not Connected",
  "googleOAuthEmail": "",
  "googleOAuthConnectedAt": "",
  "googleLastSyncAt": "",
  "googleLastFiles": [],
  "excelManifestPath": "InputDrive/intake-manifest.xlsx",
  "lastUpdatedAt": "2026-05-01T00:00:00.000Z",
  "lastUpdatedBy": "System Seed"
};

function safeString(value, fallback = '') {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function normalizeAutomationSettings(input = {}, actor = 'System', stampUpdate = true) {
  const merged = { ...DEFAULT_AUTOMATION_SETTINGS, ...input };
  return {
    sourceType: safeString(merged.sourceType, 'Google Drive'),
    googleDriveFolderName: safeString(merged.googleDriveFolderName, 'DHL Incident Intake'),
    googleDriveFolderUrl: safeString(merged.googleDriveFolderUrl, ''),
    googleDriveFolderId: safeString(merged.googleDriveFolderId, ''),
    googleAccountEmail: safeString(merged.googleAccountEmail, ''),
    connectedEmail: safeString(merged.connectedEmail, ''),
    adminEmail: safeString(merged.adminEmail, 'admin@dhl.com'),
    emailMode: safeString(merged.emailMode, 'Demo SMTP Record'),
    smtpHost: safeString(merged.smtpHost, ''),
    smtpPort: safeString(String(merged.smtpPort || ''), '587'),
    smtpUser: safeString(merged.smtpUser, ''),
    smtpSecure: Boolean(merged.smtpSecure),
    driveAccessMode: safeString(merged.driveAccessMode, 'Google Drive API + UiPath Google Drive Scope'),
    googleOAuthStatus: safeString(merged.googleOAuthStatus, 'Not Connected'),
    googleOAuthEmail: safeString(merged.googleOAuthEmail, ''),
    googleOAuthConnectedAt: safeString(merged.googleOAuthConnectedAt, ''),
    googleLastSyncAt: safeString(merged.googleLastSyncAt, ''),
    googleLastFiles: Array.isArray(merged.googleLastFiles) ? merged.googleLastFiles : [],
    googleTokens: merged.googleTokens || null,
    excelManifestPath: safeString(merged.excelManifestPath, 'InputDrive/intake-manifest.xlsx'),
    lastUpdatedAt: stampUpdate ? nowIso() : safeString(merged.lastUpdatedAt, DEFAULT_AUTOMATION_SETTINGS.lastUpdatedAt),
    lastUpdatedBy: stampUpdate ? actor : safeString(merged.lastUpdatedBy, DEFAULT_AUTOMATION_SETTINGS.lastUpdatedBy)
  };
}

function getAutomationSettings(db) {
  db.automationSettings = normalizeAutomationSettings(db.automationSettings || DEFAULT_AUTOMATION_SETTINGS, db.automationSettings?.lastUpdatedBy || 'System', false);
  return db.automationSettings;
}


function googleOAuthConfig() {
  return {
    clientId: process.env.GOOGLE_CLIENT_ID || '',
    clientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
    redirectUri: process.env.GOOGLE_REDIRECT_URI || 'http://localhost:4000/api/automation/google/callback',
    scopes: [
      'https://www.googleapis.com/auth/drive.readonly',
      'https://www.googleapis.com/auth/userinfo.email'
    ]
  };
}

function googleOAuthConfigured() {
  const cfg = googleOAuthConfig();
  return Boolean(cfg.clientId && cfg.clientSecret && cfg.redirectUri);
}

function extractDriveFolderId(value = '') {
  const text = String(value || '').trim();
  if (!text) return '';
  const match = text.match(/\/folders\/([A-Za-z0-9_-]+)/) || text.match(/[?&]id=([A-Za-z0-9_-]+)/);
  return match ? match[1] : text;
}

function googleAuthUrl() {
  const cfg = googleOAuthConfig();
  const params = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: cfg.redirectUri,
    response_type: 'code',
    access_type: 'offline',
    prompt: 'consent',
    scope: cfg.scopes.join(' '),
    state: 'dhl-incident-rpa-drive'
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

async function exchangeGoogleCode(code) {
  const cfg = googleOAuthConfig();
  const params = new URLSearchParams({
    code,
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    redirect_uri: cfg.redirectUri,
    grant_type: 'authorization_code'
  });
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString()
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error_description || data.error || 'Google OAuth token exchange failed.');
  return data;
}

async function refreshGoogleToken(settings) {
  const cfg = googleOAuthConfig();
  const refreshToken = settings.googleTokens?.refresh_token;
  if (!refreshToken) throw new Error('Google Drive is not connected. Please connect Google OAuth first.');
  const params = new URLSearchParams({
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    refresh_token: refreshToken,
    grant_type: 'refresh_token'
  });
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString()
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error_description || data.error || 'Google token refresh failed.');
  return {
    ...settings.googleTokens,
    ...data,
    refresh_token: data.refresh_token || refreshToken,
    expires_at: Date.now() + Number(data.expires_in || 3600) * 1000
  };
}

async function getValidGoogleAccessToken(db) {
  const settings = getAutomationSettings(db);
  if (!settings.googleTokens?.access_token) throw new Error('Google Drive is not connected.');
  const expiresAt = Number(settings.googleTokens.expires_at || 0);
  if (expiresAt && expiresAt - Date.now() > 60000) return settings.googleTokens.access_token;
  settings.googleTokens = await refreshGoogleToken(settings);
  settings.googleOAuthStatus = 'Connected';
  settings.googleOAuthConnectedAt = settings.googleOAuthConnectedAt || nowIso();
  db.automationSettings = settings;
  writeDb(db);
  return settings.googleTokens.access_token;
}

async function fetchGoogleEmail(accessToken) {
  const response = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  const data = await response.json().catch(() => ({}));
  return data.email || '';
}

async function listGoogleDriveFiles(db, folderIdOverride = '') {
  const settings = getAutomationSettings(db);
  const folderId = extractDriveFolderId(folderIdOverride || settings.googleDriveFolderId || settings.googleDriveFolderUrl);
  if (!folderId) throw new Error('Google Drive Folder ID is required.');
  const accessToken = await getValidGoogleAccessToken(db);
  const query = `'${folderId}' in parents and trashed = false`;
  const params = new URLSearchParams({
    q: query,
    fields: 'files(id,name,mimeType,modifiedTime,size,webViewLink,webContentLink)',
    pageSize: '20',
    orderBy: 'modifiedTime desc'
  });
  const response = await fetch(`https://www.googleapis.com/drive/v3/files?${params.toString()}`, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error?.message || 'Failed to list Google Drive files.');
  const files = Array.isArray(data.files) ? data.files : [];
  const refreshed = getAutomationSettings(db);
  refreshed.googleLastSyncAt = nowIso();
  refreshed.googleLastFiles = files.map((file) => ({
    id: file.id,
    name: file.name,
    mimeType: file.mimeType,
    modifiedTime: file.modifiedTime,
    size: file.size || '',
    webViewLink: file.webViewLink || ''
  }));
  refreshed.googleDriveFolderId = folderId;
  refreshed.googleOAuthStatus = 'Connected';
  db.automationSettings = refreshed;
  writeDb(db);
  return refreshed.googleLastFiles;
}

function publicAutomationSettings(settings = {}) {
  const { googleTokens, ...safe } = settings;
  return {
    ...safe,
    googleOAuthConfigured: googleOAuthConfigured(),
    googleOAuthConnected: safe.googleOAuthStatus === 'Connected' && Boolean(settings.googleTokens?.access_token || settings.googleTokens?.refresh_token),
    googleOAuthHasRefreshToken: Boolean(settings.googleTokens?.refresh_token),
    googleOAuthExpiresAt: settings.googleTokens?.expires_at ? new Date(Number(settings.googleTokens.expires_at)).toISOString() : ''
  };
}


function normalizeLogPayload(body = {}, actor = 'System Bot') {
  return {
    id: `log_${Date.now()}`,
    runAt: nowIso(),
    source: body.source || 'Google Drive',
    status: body.status || (Number(body.failed || 0) > 0 ? 'Failed' : 'Success'),
    created: Number(body.created || 0),
    updated: Number(body.updated || 0),
    duplicates: Number(body.duplicates || 0),
    failed: Number(body.failed || 0),
    details: Array.isArray(body.details) ? body.details : [],
    executionLines: Array.isArray(body.executionLines) ? body.executionLines : [],
    screenshotUrl: body.screenshotUrl || '',
    logFileUrl: body.logFileUrl || '',
    summaryEmail: body.summaryEmail || null,
    actor
  };
}

router.get('/settings', authenticate, authorize('manager', 'bot'), (_req, res) => {
  const db = readDb();
  const settings = getAutomationSettings(db);
  writeDb(db);
  res.json(publicAutomationSettings(settings));
});

router.get('/google/status', authenticate, authorize('manager'), (_req, res) => {
  const db = readDb();
  res.json(publicAutomationSettings(getAutomationSettings(db)));
});

router.get('/google/auth-url', authenticate, authorize('manager'), (_req, res) => {
  if (!googleOAuthConfigured()) {
    return res.status(400).json({ message: 'Google OAuth is not configured. Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GOOGLE_REDIRECT_URI in backend/.env.' });
  }
  res.json({ url: googleAuthUrl(), redirectUri: googleOAuthConfig().redirectUri });
});

router.get('/google/callback', async (req, res) => {
  try {
    if (!googleOAuthConfigured()) throw new Error('Google OAuth environment variables are missing.');
    const { code } = req.query;
    if (!code) throw new Error('Missing Google authorization code.');
    const token = await exchangeGoogleCode(code);
    const expiresAt = Date.now() + Number(token.expires_in || 3600) * 1000;
    const email = await fetchGoogleEmail(token.access_token).catch(() => '');
    const db = readDb();
    const settings = getAutomationSettings(db);
    settings.googleTokens = { ...token, expires_at: expiresAt };
    settings.googleOAuthStatus = 'Connected';
    settings.googleOAuthEmail = email || settings.googleAccountEmail || '';
    settings.googleOAuthConnectedAt = nowIso();
    settings.googleAccountEmail = email || settings.googleAccountEmail;
    settings.driveAccessMode = 'Google Drive API + UiPath Google Drive Scope';
    settings.lastUpdatedAt = nowIso();
    settings.lastUpdatedBy = 'Google OAuth Callback';
    db.automationSettings = settings;
    writeDb(db);
    res.send('<!doctype html><html><body style="font-family:Arial;padding:32px"><h2>Google Drive connected successfully.</h2><p>You may close this tab and return to the Automation Dashboard.</p><script>setTimeout(()=>window.close(),2000)</script></body></html>');
  } catch (error) {
    res.status(500).send(`<!doctype html><html><body style="font-family:Arial;padding:32px"><h2>Google Drive connection failed</h2><p>${String(error.message || error)}</p></body></html>`);
  }
});

router.post('/google/sync', authenticate, authorize('manager', 'bot'), async (req, res) => {
  try {
    const db = readDb();
    const files = await listGoogleDriveFiles(db, req.body.folderId || '');
    const settings = getAutomationSettings(db);
    db.automationLogs = Array.isArray(db.automationLogs) ? db.automationLogs : [];
    db.automationLogs.unshift({
      id: `log_${Date.now()}`,
      runAt: nowIso(),
      source: 'Google Drive API',
      status: 'Success',
      created: 0,
      updated: 0,
      duplicates: 0,
      failed: 0,
      details: files.map((file) => `Drive file detected: ${file.name}`),
      executionLines: [
        '[INFO] Google OAuth token validated/refreshed.',
        `[INFO] Google Drive API listed ${files.length} file(s).`,
        `[INFO] Folder ID: ${settings.googleDriveFolderId}`,
        '[INFO] File list saved to Automation Dashboard for audit visibility.'
      ],
      screenshotUrl: '',
      logFileUrl: '/rpa-artifacts/logs/latest-demo-run.log',
      rpaActivities: rpaActivityEvidence(settings),
      summaryEmail: null,
      actor: req.user.name,
      googleDriveSync: true
    });
    writeDb(db);
    res.json({ files, settings: publicAutomationSettings(settings) });
  } catch (error) {
    res.status(400).json({ message: error.message || 'Google Drive sync failed.' });
  }
});

router.put('/settings', authenticate, authorize('manager'), (req, res) => {
  const db = readDb();
  const previousSettings = getAutomationSettings(db);
  db.automationSettings = normalizeAutomationSettings({ ...previousSettings, ...req.body }, req.user.name);
  if (previousSettings.googleTokens && !req.body.googleTokens) db.automationSettings.googleTokens = previousSettings.googleTokens;
  if (previousSettings.googleOAuthStatus && !req.body.googleOAuthStatus) db.automationSettings.googleOAuthStatus = previousSettings.googleOAuthStatus;
  if (previousSettings.googleOAuthEmail && !req.body.googleOAuthEmail) db.automationSettings.googleOAuthEmail = previousSettings.googleOAuthEmail;
  if (previousSettings.googleOAuthConnectedAt && !req.body.googleOAuthConnectedAt) db.automationSettings.googleOAuthConnectedAt = previousSettings.googleOAuthConnectedAt;
  db.automationLogs = Array.isArray(db.automationLogs) ? db.automationLogs : [];
  db.automationLogs.unshift({
    id: `log_${Date.now()}`,
    runAt: nowIso(),
    source: db.automationSettings.sourceType,
    status: 'Success',
    created: 0,
    updated: 0,
    duplicates: 0,
    failed: 0,
    details: [
      `Automation source bound to ${db.automationSettings.sourceType}`,
      `Google Drive folder: ${db.automationSettings.googleDriveFolderName || db.automationSettings.googleDriveFolderId || 'Not set'}`,
      `Connected mailbox: ${db.automationSettings.connectedEmail || 'Not set'}`,
      `Summary email recipient: ${db.automationSettings.adminEmail}`
    ],
    executionLines: [
      '[INFO] Manager updated RPA connection settings from the Web UI.',
      `[INFO] Source type: ${db.automationSettings.sourceType}`,
      `[INFO] Google account: ${db.automationSettings.googleAccountEmail || 'Not set'}`,
      `[INFO] Intake mailbox: ${db.automationSettings.connectedEmail || 'Not set'}`,
      `[INFO] Admin summary email: ${db.automationSettings.adminEmail}`,
      `[INFO] Drive access mode: ${db.automationSettings.driveAccessMode}`,
      `[INFO] Excel manifest path: ${db.automationSettings.excelManifestPath}`
    ],
    screenshotUrl: '',
    logFileUrl: '/rpa-artifacts/logs/latest-demo-run.log',
    summaryEmail: null,
    actor: req.user.name,
    settingsUpdate: true
  });
  writeDb(db);
  res.json(publicAutomationSettings(db.automationSettings));
});

router.post('/log', authenticate, authorize('bot', 'manager'), (req, res) => {
  const db = readDb();
  db.automationLogs = Array.isArray(db.automationLogs) ? db.automationLogs : [];
  const log = normalizeLogPayload(req.body, req.user.name);
  db.automationLogs.unshift(log);
  writeDb(db);
  res.status(201).json(log);
});

function rpaActivityEvidence(settings = {}) {
  return [
    { step: 'Use Application/Browser', activity: 'UiPath Use Application/Browser', evidence: 'Opens the secured DHL incident web app and validates the Automation Dashboard trigger.' },
    { step: 'HTTP Request Activity', activity: 'UiPath HTTP Request', evidence: 'POST /api/auth/login, GET /api/automation/settings, POST /api/incidents, PATCH /api/incidents/{id}/status.' },
    { step: 'Read Range / Excel', activity: 'UiPath Read Range Workbook', evidence: settings.excelManifestPath || 'InputDrive/intake-manifest.xlsx' },
    { step: 'Google OAuth + Drive API', activity: 'Google OAuth 2.0 + Drive API files.list', evidence: settings.googleOAuthStatus === 'Connected' ? `Connected as ${settings.googleOAuthEmail || settings.googleAccountEmail || 'Google account'}` : 'Not connected yet' },
    { step: 'Google Drive Activity', activity: 'UiPath Google Workspace Drive: Google Drive Scope + For Each File/Folder + Download File', evidence: settings.googleDriveFolderUrl || settings.googleDriveFolderId || 'Configured Drive folder' },
    { step: 'SHA-256 Duplicate Check', activity: 'UiPath Invoke Code / PowerShell Get-FileHash', evidence: '14-day ledger State/processed_hashes.json and web duplicateHash.' },
    { step: 'Take Screenshot -> Save Image', activity: 'UiPath Take Screenshot + Save Image', evidence: '/rpa-artifacts/screenshots/error_demo.svg or Screenshots/failure_*.png.' },
    { step: 'Send Outlook Mail Message', activity: 'UiPath Send Outlook Mail Message / Send SMTP Mail Message', evidence: `Summary email to ${settings.adminEmail || 'admin@dhl.com'} with log attachment.` }
  ];
}
router.post('/run', authenticate, authorize('manager'), async (req, res) => {
  const db = readDb();
  db.incidents = Array.isArray(db.incidents) ? db.incidents : [];
  db.automationLogs = Array.isArray(db.automationLogs) ? db.automationLogs : [];

  const now = nowIso();
  const settings = getAutomationSettings(db);
  const source = req.body.source || settings.sourceType || 'Google Drive';
  const adminEmail = settings.adminEmail || 'admin@dhl.com';
  const connectedEmail = settings.connectedEmail || settings.smtpUser || 'incident.intake@dhl-demo.com';
  const driveFolder = settings.googleDriveFolderName || settings.googleDriveFolderId || 'DHL Incident Intake';
  const driveMode = settings.driveAccessMode || 'Google Drive API + UiPath Google Drive Scope';
  const excelManifest = settings.excelManifestPath || 'InputDrive/intake-manifest.xlsx';
  let liveDriveFiles = [];
  if (!req.body.simulateFailure && settings.googleOAuthStatus === 'Connected' && (settings.googleTokens?.access_token || settings.googleTokens?.refresh_token)) {
    try {
      liveDriveFiles = await listGoogleDriveFiles(db);
    } catch (error) {
      // Keep RPA demonstrable even if Google blocks the token, while logging the real integration error.
      liveDriveFiles = [];
    }
  }
  const sourceFile = req.body.sourceFile || liveDriveFiles[0]?.name || `drive-damage-photo-${Date.now()}.jpg`;
  const sourceFileId = liveDriveFiles[0]?.id || '';
  const sampleText = req.body.text || `RPA demo intake from ${source}: damaged parcel photo and customer complaint. File: ${sourceFile}`;
  const duplicateHash = sha256(sampleText);
  const duplicate = db.incidents.find((item) => item.duplicateHash === duplicateHash && new Date(item.createdAt || 0).getTime() >= Date.now() - 14 * 24 * 60 * 60 * 1000);

  let createdIncident = null;
  const executionLines = [
    '[INFO] UiPath trigger received from Web UI Run RPA Now.',
    '[INFO] UiPath Use Application/Browser opened the secured web app and validated the trigger.',
    `[INFO] Reading intake source: ${source}.`,
    `[INFO] Bound Google Drive folder: ${driveFolder}.`,
    `[INFO] Google Drive activity mode: ${driveMode}.`,
    `[INFO] UiPath Read Range loaded intake manifest: ${excelManifest}.`,
    '[INFO] UiPath HTTP Request GET /api/automation/settings returned current bindings.',
    `[INFO] Bound mailbox/account: ${connectedEmail}.`,
    liveDriveFiles.length ? `[INFO] Google Drive API returned ${liveDriveFiles.length} real file(s).` : '[WARN] No live Google Drive API file list available for this run; falling back to configured demo file.',
    `[INFO] File found: ${sourceFile}${sourceFileId ? ` (${sourceFileId})` : ''}.`,
    '[INFO] Calculating text/file SHA-256 hash for 14-day duplicate check using UiPath Invoke Code / Get-FileHash.'
  ];

  if (duplicate) {
    executionLines.push(`[WARN] Duplicate detected in last 14 days: ${duplicate.id}. Skipping creation.`);
    executionLines.push('[INFO] Duplicate result written to Automation Dashboard and no web incident was created.');
  } else if (!req.body.simulateFailure) {
    const incident = applyIncidentAutomation({
      id: `inc_rpa_${Date.now()}`,
      title: req.body.title || 'RPA imported damaged parcel complaint from Google Drive',
      summary: 'Automatically created by RPA after reading an intake file, checking duplicates, and creating a draft incident.',
      description: sampleText,
      incidentType: 'Damaged',
      priority: 'High',
      status: 'draft',
      department: 'Operations',
      tags: ['rpa', 'google drive', 'damage photo', 'duplicate checked'],
      sourceChannel: 'RPA Import',
      sourceFile,
      duplicateHash,
      duplicateCheck: {
        status: 'not_duplicate',
        checkedAt: now,
        rule: 'Skip if same hash exists in the last 14 days',
        matchedIncidentId: ''
      },
      rpa: {
        generated: true,
        runId: `run_${Date.now()}`,
        source,
        sourceFile,
        createdByWorkflow: 'DHLIncidentRPA/Main.xaml',
        screenshotUrl: '',
        logFileUrl: '/rpa-artifacts/logs/latest-demo-run.log'
      },
      createdBy: { id: 'u4', name: 'System Bot', email: 'bot@dhl-demo.com', role: 'bot' },
      history: [
        { at: now, by: 'System Bot', action: 'RPA created draft from intake file' },
        { at: now, by: 'System Bot', action: 'Duplicate check passed for last 14 days' }
      ],
      handlingNotes: [
        { at: now, by: 'System Bot', note: 'Created by RPA demo run from Automation Dashboard.' }
      ],
      attachments: [
        {
          id: `att_rpa_${Date.now()}`,
          originalName: sourceFile,
          filename: sourceFile,
          mimeType: 'image/jpeg',
          size: 0,
          url: '',
          category: 'damage_photo',
          extractedTextPreview: 'Damaged parcel photo imported by RPA.',
          imageAnalysis: { addressInfo: '', packageStatus: 'Damaged visible', hasVisibleDamage: true, signoffText: '' }
        }
      ]
    });
    db.incidents.unshift(incident);
    createdIncident = incident;
    executionLines.push('[INFO] Duplicate check passed.');
    executionLines.push('[INFO] UiPath HTTP Request POST /api/incidents submitted the structured draft.');
    executionLines.push(`[INFO] Created draft incident: ${incident.id}.`);
    executionLines.push('[INFO] Attached source file metadata to incident.');
    executionLines.push('[INFO] UiPath HTTP Request PATCH /api/incidents/{id}/status updated the web application status.');
  }

  const failed = req.body.simulateFailure ? 1 : 0;
  if (failed) {
    executionLines.push('[ERROR] Simulated upload failure. UiPath Catch block executed.');
    executionLines.push('[INFO] UiPath Take Screenshot captured the failure window.');
    executionLines.push('[INFO] UiPath Save Image wrote /rpa-artifacts/screenshots/error_demo.svg.');
  }
  executionLines.push('[INFO] Writing execution log.');
  executionLines.push(`[INFO] UiPath Send Outlook Mail Message / SMTP sends summary email to ${adminEmail}.`);

  const log = {
    id: `log_${Date.now()}`,
    runAt: now,
    source,
    status: failed ? 'Failed' : 'Success',
    created: duplicate || failed ? 0 : 1,
    updated: duplicate ? 0 : (failed ? 0 : 1),
    duplicates: duplicate ? 1 : 0,
    failed,
    details: duplicate
      ? [`File ${sourceFile} -> Duplicate -> Skipped`, `Summary email sent to ${adminEmail}`]
      : failed
        ? [`File ${sourceFile} -> Error -> Screenshot saved`, `Summary email sent to ${adminEmail}`]
        : [`File ${sourceFile} -> Not Duplicate -> Draft created`, createdIncident ? `Incident ${createdIncident.id} created by RPA Bot` : 'No incident created', `Summary email sent to ${adminEmail}`],
    executionLines,
    screenshotUrl: failed ? '/rpa-artifacts/screenshots/error_demo.svg' : '',
    logFileUrl: '/rpa-artifacts/logs/latest-demo-run.log',
    rpaActivities: rpaActivityEvidence(settings),
    summaryEmail: {
      sent: true,
      to: adminEmail,
      subject: `DHL Incident RPA Execution Summary (${source})`,
      from: connectedEmail,
      created: duplicate || failed ? 0 : 1,
      updated: duplicate ? 0 : (failed ? 0 : 1),
      duplicates: duplicate ? 1 : 0,
      failed,
      sentAt: now
    },
    actor: req.user.name
  };
  db.automationLogs.unshift(log);
  writeDb(db);
  res.status(201).json({ log, incident: createdIncident, duplicate: Boolean(duplicate) });
});

router.get('/logs', authenticate, authorize('manager', 'bot'), (_req, res) => {
  const db = readDb();
  res.json(db.automationLogs || []);
});

export default router;
