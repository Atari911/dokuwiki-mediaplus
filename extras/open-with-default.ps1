# open-with-default.ps1
# Generic MediaPlus external editor — downloads a file from DokuWiki,
# opens it with the Windows default application for its file type,
# waits for the app to close, then uploads changes back.
#
# Works with ANY file type: images open in your image editor, .xlsx in
# Excel, .zip in 7-Zip, .pdf in your PDF editor, etc.
#
# ── OPTIONAL OVERRIDES ──
# Map specific extensions to specific programs. Leave empty to always
# use Windows defaults. Example:
#   ".png" = "C:\Program Files\paint.net\paintdotnet.exe"
#   ".jpg" = "C:\Program Files\paint.net\paintdotnet.exe"
#   ".xlsx" = "C:\Program Files\Microsoft Office\root\Office16\EXCEL.EXE"
#
# v2.0.0

param(
    [Parameter(Position=0)]
    [string]$RawArg
)

# ── Per-extension overrides (edit to taste, or leave empty) ──
$overrides = @{
    # ".png"  = "C:\Program Files\paint.net\paintdotnet.exe"
    # ".jpg"  = "C:\Program Files\paint.net\paintdotnet.exe"
    # ".jpeg" = "C:\Program Files\paint.net\paintdotnet.exe"
    # ".xlsx" = "C:\Program Files\Microsoft Office\root\Office16\EXCEL.EXE"
}

if (-not $RawArg) { exit 1 }

# ── Parse the URI ──
# Strip any protocol prefix (openwith:, paintdotnet:, etc.)
$payload = $RawArg -replace '^[a-zA-Z][\w]*:', ''
Add-Type -AssemblyName System.Web
$payload = [System.Web.HttpUtility]::UrlDecode($payload).Trim().TrimEnd('/')

$parts = $payload -split '\|', 2
$downloadUrl = $parts[0]
$uploadUrl = if ($parts.Length -gt 1) { $parts[1] } else { $null }

if ($downloadUrl -notmatch '^https?://') {
    Write-Host "ERROR: Invalid URL." -ForegroundColor Red
    Read-Host "Press Enter to close"
    exit 1
}

# ── Build temp filename ──
$fileName = ""
if ($downloadUrl -match '[?&]media=([^&|]+)') {
    $mediaId = [System.Web.HttpUtility]::UrlDecode($Matches[1])
    $fileName = ($mediaId -split ':')[-1]
}
if (-not $fileName -or $fileName -eq 'fetch.php' -or $fileName -eq 'doku.php') {
    $fileName = "mediaplus_edit_" + (Get-Date -Format "yyyyMMdd_HHmmss")
}
$fileName = $fileName -replace '[^\w\.\-]', '_'

$tempDir = [System.IO.Path]::Combine([System.IO.Path]::GetTempPath(), "MediaPlus")
if (-not (Test-Path $tempDir)) { New-Item -ItemType Directory -Path $tempDir | Out-Null }
$tempFile = [System.IO.Path]::Combine($tempDir, $fileName)

# ── Download ──
try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 -bor [Net.SecurityProtocolType]::Tls13
    (New-Object System.Net.WebClient).DownloadFile($downloadUrl, $tempFile)
} catch {
    Write-Host "ERROR: Download failed - $_" -ForegroundColor Red
    Read-Host "Press Enter to close"
    exit 1
}

# ── Verify not HTML ──
$firstBytes = [System.IO.File]::ReadAllBytes($tempFile) | Select-Object -First 16
if ([System.Text.Encoding]::ASCII.GetString($firstBytes) -match '<!DOCTYPE|<html') {
    Write-Host "ERROR: Server returned HTML instead of the file (auth issue?)." -ForegroundColor Red
    Read-Host "Press Enter to close"
    exit 1
}

# ── Record hash ──
$hashBefore = (Get-FileHash -Path $tempFile -Algorithm SHA256).Hash

# ── Determine which app to use ──
$ext = [System.IO.Path]::GetExtension($tempFile).ToLower()
$proc = $null

if ($overrides.ContainsKey($ext) -and (Test-Path $overrides[$ext])) {
    # Use the override
    Write-Host "Opening with: $($overrides[$ext])" -ForegroundColor Cyan
    $proc = Start-Process -FilePath $overrides[$ext] -ArgumentList "`"$tempFile`"" -PassThru
} else {
    # Use Windows default application
    Write-Host "Opening with default app for $ext" -ForegroundColor Cyan
    $proc = Start-Process -FilePath $tempFile -PassThru
}

Write-Host "Edit the file, then SAVE and CLOSE the application to upload." -ForegroundColor Cyan
$proc.WaitForExit()

# ── Check for changes ──
if (-not (Test-Path $tempFile)) { exit 0 }

$hashAfter = (Get-FileHash -Path $tempFile -Algorithm SHA256).Hash
if ($hashBefore -eq $hashAfter) { exit 0 }

if (-not $uploadUrl) {
    Write-Host "No upload permission. Edited file saved at: $tempFile" -ForegroundColor Yellow
    Read-Host "Press Enter to close"
    exit 0
}

# ── Upload ──
try {
    Add-Type -AssemblyName System.Net.Http
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 -bor [Net.SecurityProtocolType]::Tls13

    $httpClient = New-Object System.Net.Http.HttpClient
    $fileStream = [System.IO.File]::OpenRead($tempFile)
    $streamContent = New-Object System.Net.Http.StreamContent($fileStream)
    $streamContent.Headers.ContentType = New-Object System.Net.Http.Headers.MediaTypeHeaderValue("application/octet-stream")
    $multipart = New-Object System.Net.Http.MultipartFormDataContent
    $multipart.Add($streamContent, "file", $fileName)

    $response = $httpClient.PostAsync($uploadUrl, $multipart).GetAwaiter().GetResult()
    $responseBody = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
    $fileStream.Close(); $fileStream.Dispose(); $httpClient.Dispose()

    if ($response.IsSuccessStatusCode) {
        $jsonText = $responseBody
        if ($jsonText -match '\{[^{}]*"success"[^{}]*\}') { $jsonText = $Matches[0] }
        $result = $jsonText | ConvertFrom-Json
        if ($result.success) {
            Write-Host "Upload successful." -ForegroundColor Green
            Start-Sleep -Seconds 1
            exit 0
        } else {
            Write-Host "Upload error: $($result.error)" -ForegroundColor Red
        }
    } else {
        Write-Host "Server returned $([int]$response.StatusCode): $responseBody" -ForegroundColor Red
    }
} catch {
    Write-Host "Upload failed: $_" -ForegroundColor Red
    Write-Host "Edited file saved at: $tempFile" -ForegroundColor Yellow
}
Read-Host "Press Enter to close"
