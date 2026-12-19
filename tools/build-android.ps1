# Builds the signed release APK (sideloading) and AAB (Google Play) and copies them to the repo root as hebrewLyrics-vN.apk/.aab.
#   npm run sync   (first, after changing the page)
#   & .\tools\build-android.ps1
# Run it in a normal PowerShell window: Gradle needs a local loopback connection.
$ErrorActionPreference = 'Stop'
$env:JAVA_HOME = 'C:\Program Files\Microsoft\jdk-21.0.10.7-hotspot'
$root = Split-Path -Parent $PSScriptRoot
Push-Location (Join-Path $root 'android')
try {
    .\gradlew.bat assembleRelease bundleRelease --console=plain
    if ($LASTEXITCODE -ne 0) { throw "Gradle failed ($LASTEXITCODE)" }
    $code = (Select-String -Path 'app\build.gradle' -Pattern 'versionCode (\d+)').Matches[0].Groups[1].Value
    $apk = Join-Path $root "hebrewLyrics-v$code.apk"
    Copy-Item 'app\build\outputs\apk\release\app-release.apk' $apk -Force
    $aab = Join-Path $root "hebrewLyrics-v$code.aab"
    Copy-Item 'app\build\outputs\bundle\release\app-release.aab' $aab -Force
    Write-Host "BUILD OK: $apk $aab"
} finally {
    .\gradlew.bat --stop | Out-Null
    Pop-Location
}
