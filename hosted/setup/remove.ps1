# Takes playmcp station off this pc. Your sign-in, drafts and saved work are in another folder, and stay.
$to = Split-Path (Split-Path (Split-Path $PSScriptRoot))
$exe = Join-Path $to 'node\node.exe'
if ((Split-Path $to -Leaf) -ne 'playmcp station' -or -not (Test-Path -LiteralPath $exe)) { Write-Host 'this is not a station that the installer put here, so nothing was removed.'; Start-Sleep 6; exit 1 }
Write-Host "this removes the station from $to"
Write-Host "your drafts and sign-in stay in $(Join-Path $HOME '.playmcp-ui'). delete that folder too if you want nothing left."
if ((Read-Host 'type yes to remove it') -ne 'yes') { exit }
Get-Process node -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe } | Stop-Process -Force
Start-Sleep 1
Set-Location $HOME
Remove-Item -LiteralPath (Join-Path ([Environment]::GetFolderPath('Desktop')) 'playmcp station.lnk') -ErrorAction SilentlyContinue
Remove-Item -LiteralPath (Join-Path ([Environment]::GetFolderPath('Programs')) 'playmcp station') -Recurse -ErrorAction SilentlyContinue
Remove-Item -LiteralPath $to -Recurse -Force
Write-Host 'removed.'
Start-Sleep 3
