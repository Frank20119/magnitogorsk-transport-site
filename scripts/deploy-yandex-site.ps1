param(
  [string]$Bucket = "",
  [string]$FolderId = ""
)

$ErrorActionPreference = "Stop"
$PSNativeCommandUseErrorActionPreference = $false
$env:YC_CLI_INITIALIZATION_SILENCE = "true"

$yc = Get-Command yc -ErrorAction SilentlyContinue
$ycCommand = if ($null -ne $yc) { "yc" } else { Join-Path $HOME "yandex-cloud\bin\yc.exe" }
$siteDir = Resolve-Path (Join-Path $PSScriptRoot "..\site")

if (-not (Test-Path $ycCommand)) {
  throw "Yandex Cloud CLI not found. Expected yc in PATH or $ycCommand"
}

if ($Bucket.Length -eq 0) {
  $configuredFolder = (& $ycCommand config get folder-id).Trim()
  $suffix = if ($configuredFolder.Length -gt 12) { $configuredFolder.Substring($configuredFolder.Length - 12) } else { $configuredFolder }
  $Bucket = "magnitogorsk-transport-$suffix"
}

$folderArgs = @()
if ($FolderId.Length -gt 0) {
  $folderArgs = @("--folder-id", $FolderId)
}

$previousErrorActionPreference = $ErrorActionPreference
$ErrorActionPreference = "Continue"
$existingBucket = & $ycCommand storage bucket get --name $Bucket 2>$null
$bucketExists = $LASTEXITCODE -eq 0 -and -not [string]::IsNullOrWhiteSpace($existingBucket)
$ErrorActionPreference = $previousErrorActionPreference

if (-not $bucketExists) {
  Write-Host "Creating bucket $Bucket"
  & $ycCommand storage bucket create --name $Bucket --public-read --public-config-read @folderArgs
} else {
  Write-Host "Using existing bucket $Bucket"
  & $ycCommand storage bucket update --name $Bucket --public-read --public-config-read @folderArgs
}

$websiteSettingsPath = Join-Path $env:TEMP "$Bucket-website.json"
[System.IO.File]::WriteAllText($websiteSettingsPath, '{"index":"index.html","error":"index.html"}', [System.Text.Encoding]::ASCII)
& $ycCommand storage bucket update --name $Bucket --website-settings-from-file $websiteSettingsPath @folderArgs

Write-Host "Uploading site files from $siteDir"
Get-ChildItem -Path $siteDir -Recurse -File | ForEach-Object {
  $relative = $_.FullName.Substring($siteDir.Path.Length).TrimStart("\", "/") -replace "\\", "/"
  $contentType = switch ($_.Extension.ToLowerInvariant()) {
    ".html" { "text/html; charset=utf-8" }
    ".css" { "text/css; charset=utf-8" }
    ".js" { "application/javascript; charset=utf-8" }
    ".json" { "application/json; charset=utf-8" }
    ".svg" { "image/svg+xml" }
    ".png" { "image/png" }
    ".jpg" { "image/jpeg" }
    ".jpeg" { "image/jpeg" }
    ".webp" { "image/webp" }
    default { "application/octet-stream" }
  }
  $cacheControl = if ($_.Name -eq "index.html") { "no-cache" } else { "public,max-age=3600" }
  & $ycCommand storage s3 cp $_.FullName "s3://$Bucket/$relative" --acl public-read --cache-control $cacheControl --content-type $contentType --quiet
}

$websiteUrl = "https://$Bucket.website.yandexcloud.net"
Write-Host "Website URL: $websiteUrl"
