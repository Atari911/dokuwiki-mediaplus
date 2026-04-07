# open-in-paintdotnet.ps1
# Downloads a media file from DokuWiki, opens it in Paint.NET,
# waits for the editor to close, then uploads changes back.
#
# v1.2.0

param(
    [Parameter(Position=0)]
    [string]$RawArg
)

$paintDotNetPath = "C:\Program Files\paint.net\paintdotnet.exe"

if (-not $RawArg) { exit 1 }

# ── Parse the URI ──
$payload = $RawArg -replace '^paintdotnet:', ''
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
    $fileName = "mediaplus_edit_" + (Get-Date -Format "yyyyMMdd_HHmmss") + ".png"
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

# ── Record hash, open editor ──
$hashBefore = (Get-FileHash -Path $tempFile -Algorithm SHA256).Hash

$pdn = $null
if (Test-Path $paintDotNetPath) {
    $pdn = Start-Process -FilePath $paintDotNetPath -ArgumentList "`"$tempFile`"" -PassThru
} else {
    $altCmd = Get-Command paintdotnet.exe -ErrorAction SilentlyContinue
    if ($altCmd) {
        $pdn = Start-Process -FilePath $altCmd.Source -ArgumentList "`"$tempFile`"" -PassThru
    } else {
        Write-Host "ERROR: Paint.NET not found." -ForegroundColor Red
        Read-Host "Press Enter to close"
        exit 1
    }
}

Write-Host "Edit the file in Paint.NET, then SAVE and CLOSE to upload." -ForegroundColor Cyan
$pdn.WaitForExit()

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
