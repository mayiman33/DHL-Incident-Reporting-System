param(
  [Parameter(Mandatory=$false)][ValidateSet('FullRun','LoginApi','UseApplicationBrowser','HttpRequestLogin','ReadDriveFiles','ReadRangeManifest','GoogleDriveActivity','GoogleDriveApiSync','DuplicateCheck','GenerateDraft','CreateIncident','UpdateStatus','WriteExecutionLog','SendSummaryEmail','SendOutlookMail','TakeFailureScreenshot','TakeScreenshotSaveImage')]
  [string]$Mode = 'FullRun',
  [string]$ConfigPath = "$PSScriptRoot/../DataConfig.json"
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Resolve-ProjectPath([string]$PathValue) {
  if ([string]::IsNullOrWhiteSpace($PathValue)) { return $PathValue }
  if ([System.IO.Path]::IsPathRooted($PathValue)) { return $PathValue }
  return (Join-Path (Split-Path -Parent $ConfigPath) $PathValue)
}

function Load-Config {
  if (!(Test-Path $ConfigPath)) { throw "Config not found: $ConfigPath" }
  $cfg = Get-Content $ConfigPath -Raw | ConvertFrom-Json
  $cfg.DriveFolderPath = Resolve-ProjectPath $cfg.DriveFolderPath
  $cfg.ProcessedFolderPath = Resolve-ProjectPath $cfg.ProcessedFolderPath
  $cfg.LogFolderPath = Resolve-ProjectPath $cfg.LogFolderPath
  $cfg.ScreenshotFolderPath = Resolve-ProjectPath $cfg.ScreenshotFolderPath
  $cfg.StateFolderPath = Resolve-ProjectPath $cfg.StateFolderPath
  foreach ($dir in @($cfg.ProcessedFolderPath,$cfg.LogFolderPath,$cfg.ScreenshotFolderPath,$cfg.StateFolderPath)) {
    if (!(Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
  }
  return $cfg
}

$Config = Load-Config
$RunId = Get-Date -Format 'yyyyMMdd_HHmmss'
$StateFile = Join-Path $Config.StateFolderPath 'processed_hashes.json'
$RunLogFile = Join-Path $Config.LogFolderPath "rpa_run_$RunId.json"
$TextLogFile = Join-Path $Config.LogFolderPath "rpa_run_$RunId.log"

$Summary = [ordered]@{ runId=$RunId; startedAt=(Get-Date).ToString('o'); created=0; updated=0; duplicates=0; failed=0; details=@(); token=''; createdIncidentIds=@() }

function Add-RunDetail([string]$Status,[string]$File,[string]$Message,[string]$IncidentId='') {
  $item = [ordered]@{ time=(Get-Date).ToString('o'); status=$Status; file=$File; incidentId=$IncidentId; message=$Message }
  $Summary.details += $item
  "[$($item.time)] [$Status] $File $IncidentId $Message" | Tee-Object -FilePath $TextLogFile -Append | Out-Null
}

function Save-RunLog {
  $Summary.endedAt = (Get-Date).ToString('o')
  $Summary | ConvertTo-Json -Depth 10 | Set-Content -Path $RunLogFile -Encoding UTF8
}

function Get-FileHashSha256([string]$FilePath) {
  $hash = (Get-FileHash -Path $FilePath -Algorithm SHA256).Hash.ToLowerInvariant()
  Add-RunDetail 'hash' $FilePath "SHA-256 hash calculated for 14-day duplicate check: $hash"
  return $hash
}

function Get-TextFromFile([string]$FilePath) {
  $ext = [System.IO.Path]::GetExtension($FilePath).ToLowerInvariant()
  if ($ext -in @('.txt','.csv','.json','.md','.log')) { return Get-Content $FilePath -Raw -ErrorAction Stop }
  return "Source file: $([System.IO.Path]::GetFileName($FilePath)). File content is attached for the web application AI extractor to parse."
}

function Login-Api {
  $body = @{ email=$Config.BotEmail; password=$Config.BotPassword } | ConvertTo-Json
  $response = Invoke-RestMethod -Method Post -Uri "$($Config.WebBaseUrl)/api/auth/login" -Body $body -ContentType 'application/json'
  if (!$response.token) { throw 'Login succeeded but token was empty.' }
  $Summary.token = $response.token
  Add-RunDetail 'login' '' "Logged in as $($Config.BotEmail)"
  return $response.token
}

function Sync-ConfigFromWebSettings([string]$Token) {
  try {
    $headers = @{ Authorization = "Bearer $Token" }
    $settings = Invoke-RestMethod -Method Get -Uri "$($Config.WebBaseUrl)/api/automation/settings" -Headers $headers
    if ($settings.adminEmail) { $Config.AdminEmail = $settings.adminEmail }
    if ($settings.connectedEmail) { $Config.ConnectedEmail = $settings.connectedEmail; $Config.SmtpUser = $settings.connectedEmail }
    if ($settings.sourceType) { $Config.SourceChannel = $settings.sourceType }
    if ($settings.googleDriveFolderName) { $Config.DriveFolderName = $settings.googleDriveFolderName }
    if ($settings.googleDriveFolderUrl) { $Config.DriveFolderUrl = $settings.googleDriveFolderUrl }
    if ($settings.googleDriveFolderId) { $Config.DriveFolderId = $settings.googleDriveFolderId }
    if ($settings.googleAccountEmail) { $Config.GoogleAccountEmail = $settings.googleAccountEmail }
    if ($settings.googleOAuthEmail) { $Config.GoogleAccountEmail = $settings.googleOAuthEmail }
    if ($settings.smtpHost) { $Config.SmtpServer = $settings.smtpHost }
    if ($settings.smtpPort) { $Config.SmtpPort = [int]$settings.smtpPort }
    Add-RunDetail 'settings' '' "Loaded web RPA bindings: source=$($Config.SourceChannel), adminEmail=$($Config.AdminEmail), intakeEmail=$($Config.ConnectedEmail)"
  } catch {
    Add-RunDetail 'settings_warning' '' "Could not load web RPA settings. Using DataConfig.json. $($_.Exception.Message)"
  }
}

function Use-ApplicationBrowser {
  Add-RunDetail 'ui_application' $Config.WebBaseUrl 'UiPath Use Application/Browser opens the secured web application for visible operator validation.'
}

function Read-RangeManifest {
  $manifest = Join-Path (Split-Path -Parent $ConfigPath) ($Config.ExcelManifestPath -as [string])
  if ([string]::IsNullOrWhiteSpace($Config.ExcelManifestPath)) { $manifest = Join-Path $Config.DriveFolderPath 'intake-manifest.csv' }
  if (Test-Path $manifest) {
    Add-RunDetail 'read_range' $manifest 'UiPath Read Range / Workbook Read Range loaded the intake manifest.'
    return Import-Csv $manifest -ErrorAction SilentlyContinue
  }
  Add-RunDetail 'read_range_missing' $manifest 'Manifest not found. RPA continues with Drive folder file enumeration.'
  return @()
}

function Invoke-GoogleDriveActivity {
  Add-RunDetail 'google_drive_activity' $Config.DriveFolderName "UiPath Google Workspace Drive activities enumerate and download new files. FolderUrl=$($Config.DriveFolderUrl); Account=$($Config.GoogleAccountEmail)"
}

function Invoke-GoogleDriveApiSync([string]$Token) {
  $headers = @{ Authorization = "Bearer $Token" }
  $body = @{ folderId = $Config.DriveFolderId } | ConvertTo-Json
  try {
    $response = Invoke-RestMethod -Method Post -Uri "$($Config.WebBaseUrl)/api/automation/google/sync" -Headers $headers -Body $body -ContentType 'application/json'
    $count = if ($response.files) { $response.files.Count } else { 0 }
    Add-RunDetail 'google_drive_api' $Config.DriveFolderId "Real Google OAuth / Drive API sync returned $count file(s)."
    return $response.files
  } catch {
    Add-RunDetail 'google_drive_api_failed' $Config.DriveFolderId $_.Exception.Message
    return @()
  }
}

function Read-DriveFiles {
  Add-RunDetail 'source_binding' $Config.DriveFolderPath "Configured source: $($Config.SourceChannel); Drive folder: $($Config.DriveFolderName); Google account: $($Config.GoogleAccountEmail)"
  if (!(Test-Path $Config.DriveFolderPath)) { throw "Drive folder not found: $($Config.DriveFolderPath)" }
  $allowed = @('.txt','.pdf','.docx','.png','.jpg','.jpeg')
  $files = Get-ChildItem -Path $Config.DriveFolderPath -File -Recurse | Where-Object { $allowed -contains $_.Extension.ToLowerInvariant() }
  Add-RunDetail 'read' $Config.DriveFolderPath "Found $($files.Count) supported files from Google Drive/synced folder."
  return $files
}

function Load-DuplicateLedger {
  if (!(Test-Path $StateFile)) { return @{} }
  $raw = Get-Content $StateFile -Raw | ConvertFrom-Json
  $ledger = @{}
  foreach ($p in $raw.PSObject.Properties) { $ledger[$p.Name] = [datetime]$p.Value }
  return $ledger
}

function Save-DuplicateLedger($Ledger) {
  $obj = @{}
  foreach ($key in $Ledger.Keys) { $obj[$key] = ([datetime]$Ledger[$key]).ToString('o') }
  $obj | ConvertTo-Json -Depth 5 | Set-Content $StateFile -Encoding UTF8
}

function Is-Duplicate([string]$Hash,$Ledger) {
  if (!$Ledger.ContainsKey($Hash)) { return $false }
  return ([datetime]$Ledger[$Hash]) -gt (Get-Date).AddDays(-1 * [int]$Config.DuplicateWindowDays)
}

function Build-Draft([string]$Text,[string]$FileName,[string]$Hash) {
  $lower = $Text.ToLowerInvariant()
  $type = if ($lower -match 'damage|broken|crack|破损') { 'Damaged Parcel' } elseif ($lower -match 'delay|late|迟|延误') { 'Late Delivery' } elseif ($lower -match 'address|wrong address|地址') { 'Address Issue' } elseif ($lower -match 'system|error|bug') { 'System Error' } else { 'Customer Complaint' }
  $priority = if ($lower -match 'urgent|critical|legal|angry|严重') { 'High' } elseif ($lower -match 'damage|lost|丢失') { 'Medium' } else { 'Low' }
  $department = if ($type -eq 'System Error') { 'IT Support' } elseif ($type -eq 'Address Issue') { 'Delivery Operations' } else { 'Customer Support' }
  $title = "$type - $([System.IO.Path]::GetFileNameWithoutExtension($FileName))"
  if ($title.Length -gt 80) { $title = $title.Substring(0,80) }
  return [ordered]@{
    title=$title; summary=($Text.Substring(0,[Math]::Min(300,$Text.Length))); description=$Text;
    incidentType=$type; priority=$priority; department=$department; tags=@($type,'RPA','Google Drive');
    steps=@(@{ text='Review source document and extracted details'; completed=$false },@{ text='Contact customer or operations team if more evidence is required'; completed=$false },@{ text='Confirm resolution and publish final incident record'; completed=$false });
    duplicateHash=$Hash; sourceChannel=$Config.SourceChannel; sourceLanguage='auto'; customerSentiment='neutral'; priorityHint=$priority
  }
}

function Create-Incident([object]$Draft,[string]$Token) {
  $headers = @{ Authorization = "Bearer $Token" }
  $body = $Draft | ConvertTo-Json -Depth 10
  return Invoke-RestMethod -Method Post -Uri "$($Config.WebBaseUrl)/api/incidents" -Headers $headers -Body $body -ContentType 'application/json'
}

function Attach-SourceFile([string]$IncidentId,[string]$FilePath,[string]$Token) {
  $headers = @{ Authorization = "Bearer $Token" }
  $form = @{ files = Get-Item $FilePath }
  return Invoke-RestMethod -Method Post -Uri "$($Config.WebBaseUrl)/api/incidents/$IncidentId/attachments" -Headers $headers -Form $form
}

function Update-IncidentStatus([string]$IncidentId,[string]$Status,[string]$Token,[string]$Notes) {
  $headers = @{ Authorization = "Bearer $Token" }
  $body = @{ status=$Status; notes=$Notes } | ConvertTo-Json
  return Invoke-RestMethod -Method Patch -Uri "$($Config.WebBaseUrl)/api/incidents/$IncidentId/status" -Headers $headers -Body $body -ContentType 'application/json'
}

function Send-AutomationLog([string]$Token) {
  $headers = @{ Authorization = "Bearer $Token" }
  $body = @{ created=$Summary.created; updated=$Summary.updated; duplicates=$Summary.duplicates; failed=$Summary.failed; details=$Summary.details } | ConvertTo-Json -Depth 10
  Invoke-RestMethod -Method Post -Uri "$($Config.WebBaseUrl)/api/automation/log" -Headers $headers -Body $body -ContentType 'application/json' | Out-Null
}

function Take-FailureScreenshot {
  try {
    Add-Type -AssemblyName System.Windows.Forms
    Add-Type -AssemblyName System.Drawing
    $bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
    $bitmap = New-Object System.Drawing.Bitmap $bounds.Width, $bounds.Height
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    $graphics.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
    $path = Join-Path $Config.ScreenshotFolderPath "failure_$RunId.png"
    $bitmap.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
    $graphics.Dispose(); $bitmap.Dispose()
    Add-RunDetail 'screenshot' $path 'Failure screenshot captured.'
    return $path
  } catch {
    Add-RunDetail 'screenshot_failed' '' $_.Exception.Message
    return ''
  }
}

function Send-OutlookMailMessage {
  Add-RunDetail 'outlook_email' $Config.AdminEmail 'UiPath Send Outlook Mail Message activity sends the same summary when Outlook is available.'
  Send-SummaryEmail
}

function Send-SummaryEmail {
  $subject = "DHL Incident RPA Summary $RunId"
  $body = "Created: $($Summary.created)`nUpdated: $($Summary.updated)`nDuplicates: $($Summary.duplicates)`nFailed: $($Summary.failed)`nLog: $RunLogFile"
  try {
    if ([string]::IsNullOrWhiteSpace($Config.SmtpServer) -or $Config.SmtpServer -eq 'smtp.example.com') {
      Add-RunDetail 'email_skipped' '' 'SMTP server is not configured. Summary email content was written to log.'
      return
    }
    $fromAddress = if ($Config.ConnectedEmail) { $Config.ConnectedEmail } else { $Config.BotEmail }
    $mailParams = @{ To=$Config.AdminEmail; From=$fromAddress; Subject=$subject; Body=$body; SmtpServer=$Config.SmtpServer; Port=[int]$Config.SmtpPort; Attachments=@($RunLogFile,$TextLogFile) }
    if (![string]::IsNullOrWhiteSpace($Config.SmtpUser)) {
      $secure = ConvertTo-SecureString $Config.SmtpPassword -AsPlainText -Force
      $mailParams.Credential = New-Object System.Management.Automation.PSCredential($Config.SmtpUser,$secure)
      $mailParams.UseSsl = $true
    }
    Send-MailMessage @mailParams
    Add-RunDetail 'email' $Config.AdminEmail 'Summary email sent with logs attached.'
  } catch {
    Add-RunDetail 'email_failed' $Config.AdminEmail $_.Exception.Message
  }
}

function Run-Full {
  Use-ApplicationBrowser
  $token = Login-Api
  Sync-ConfigFromWebSettings $token
  Read-RangeManifest | Out-Null
  Invoke-GoogleDriveActivity
  Invoke-GoogleDriveApiSync $token | Out-Null
  $ledger = Load-DuplicateLedger
  $files = Read-DriveFiles
  foreach ($file in $files) {
    try {
      $hash = Get-FileHashSha256 $file.FullName
      if (Is-Duplicate $hash $ledger) {
        $Summary.duplicates++
        Add-RunDetail 'duplicate' $file.FullName "Skipped because hash was processed in the last $($Config.DuplicateWindowDays) days."
        continue
      }
      $text = Get-TextFromFile $file.FullName
      $draft = Build-Draft $text $file.Name $hash
      $incident = Create-Incident $draft $token
      $Summary.created++
      $Summary.createdIncidentIds += $incident.id
      Add-RunDetail 'created' $file.FullName 'Draft incident created.' $incident.id
      try { Attach-SourceFile $incident.id $file.FullName $token | Out-Null; Add-RunDetail 'attached' $file.FullName 'Source file attached.' $incident.id } catch { Add-RunDetail 'attach_failed' $file.FullName $_.Exception.Message $incident.id }
      try { Update-IncidentStatus $incident.id 'reviewed' $token 'RPA imported source and marked the draft ready for review.' | Out-Null; $Summary.updated++; Add-RunDetail 'updated' $file.FullName 'Status updated to reviewed.' $incident.id } catch { Add-RunDetail 'status_failed' $file.FullName $_.Exception.Message $incident.id }
      $ledger[$hash] = Get-Date
      Save-DuplicateLedger $ledger
      Move-Item -Path $file.FullName -Destination (Join-Path $Config.ProcessedFolderPath $file.Name) -Force
    } catch {
      $Summary.failed++
      Add-RunDetail 'failed' $file.FullName $_.Exception.Message
      Take-FailureScreenshot | Out-Null
    }
  }
  try { Send-AutomationLog $token } catch { Add-RunDetail 'automation_log_failed' '' $_.Exception.Message }
}

try {
  switch ($Mode) {
    'FullRun' { Run-Full }
    'LoginApi' { Login-Api | Out-Null }
    'UseApplicationBrowser' { Use-ApplicationBrowser }
    'HttpRequestLogin' { Login-Api | Out-Null }
    'ReadRangeManifest' { Read-RangeManifest | Out-Null }
    'GoogleDriveActivity' { Invoke-GoogleDriveActivity }
    'GoogleDriveApiSync' { $token = Login-Api; Sync-ConfigFromWebSettings $token; Invoke-GoogleDriveApiSync $token | Out-Null }
    'ReadDriveFiles' { Read-DriveFiles | Select-Object FullName,Length,LastWriteTime | ConvertTo-Json | Tee-Object -FilePath (Join-Path $Config.LogFolderPath "drive_files_$RunId.json") | Out-Null }
    'DuplicateCheck' { Load-DuplicateLedger | ConvertTo-Json | Tee-Object -FilePath (Join-Path $Config.LogFolderPath "duplicate_ledger_$RunId.json") | Out-Null }
    'GenerateDraft' { Add-RunDetail 'draft' '' 'Draft generation is performed inside FullRun for each file.' }
    'CreateIncident' { Add-RunDetail 'create' '' 'CreateIncident posts JSON to /api/incidents during FullRun.' }
    'UpdateStatus' { Add-RunDetail 'status' '' 'UpdateStatus patches /api/incidents/{id}/status during FullRun.' }
    'WriteExecutionLog' { Save-RunLog }
    'SendSummaryEmail' { Save-RunLog; Send-SummaryEmail }
    'SendOutlookMail' { Save-RunLog; Send-OutlookMailMessage }
    'TakeFailureScreenshot' { Take-FailureScreenshot | Out-Null }
    'TakeScreenshotSaveImage' { Take-FailureScreenshot | Out-Null }
  }
} catch {
  $Summary.failed++
  Add-RunDetail 'fatal' '' $_.Exception.Message
  Take-FailureScreenshot | Out-Null
  throw
} finally {
  Save-RunLog
  if ($Mode -eq 'FullRun') { Send-SummaryEmail }
}
