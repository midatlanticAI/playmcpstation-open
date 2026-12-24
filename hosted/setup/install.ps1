# playmcp station: sets itself up in one folder of yours. No administrator rights, nothing outside that folder
# except a shortcut on the desktop and one in the start menu.
#   irm https://playmcpstation.pages.dev/install.ps1 | iex
# Run it again to update. To take it off: the "remove" shortcut in the start menu.
& {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue' # the bar makes downloads many times slower
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

  $from = if ($env:PLAYMCP_SETUP_FROM) { $env:PLAYMCP_SETUP_FROM } else { 'https://playmcpstation.pages.dev' }
  $to = if ($env:PLAYMCP_SETUP_TO) { $env:PLAYMCP_SETUP_TO } else { Join-Path $env:LOCALAPPDATA 'playmcp station' }
  $quiet = [bool]$env:PLAYMCP_SETUP_QUIET # for tests: no shortcuts, and it is not started

  # Node.js runs the station. This one is its own, and does not touch one you may have.
  $nodeVersion = 'v26.15.1'
  $sums = @{ x64 = 'd2547f11d5f9b9d227c73ae32ce7c47ea9acfdf1fe77421268909c5e0c37de1e'; arm64 = '41319cc1ed09ff2ec785fcc23343867d03e9479c5ebed3546a7fa50fb220729a' }
  $kind = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64' -or $env:PROCESSOR_ARCHITEW6432 -eq 'ARM64') { 'arm64' } else { 'x64' }

  $app = Join-Path $to 'app'; $node = Join-Path $to 'node'; $new = Join-Path $to 'new'; $old = Join-Path $to 'before'
  $exe = Join-Path $node 'node.exe'
  function Clear-Folder($path) { if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Recurse -Force } }

  try {
    Write-Host ''
    Write-Host '  playmcp station' -ForegroundColor Red
    Write-Host "  goes in $to"
    New-Item -ItemType Directory -Force -Path $to | Out-Null
    Clear-Folder $new
    New-Item -ItemType Directory -Force -Path $new | Out-Null

    $have = if (Test-Path -LiteralPath $exe) { & $exe -v } else { '' }
    if ($have -ne $nodeVersion) {
      Write-Host '  1 of 3  getting node.js, which runs it (about 35 MB)'
      $name = "node-$nodeVersion-win-$kind"
      $zip = Join-Path $new 'node.zip'
      Invoke-WebRequest -UseBasicParsing "https://nodejs.org/dist/$nodeVersion/$name.zip" -OutFile $zip
      if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne $sums[$kind]) { throw 'the node.js download is not the file it should be, so it was not used.' }
      Expand-Archive -LiteralPath $zip -DestinationPath (Join-Path $new 'n')
      $ready = Join-Path (Join-Path $new 'n') $name
    } else { Write-Host '  1 of 3  node.js is here already'; $ready = $null }

    Write-Host '  2 of 3  getting the station'
    $zip = Join-Path $new 'station.zip'
    Invoke-WebRequest -UseBasicParsing "$from/playmcp-station.zip" -OutFile $zip
    $told = Invoke-RestMethod -UseBasicParsing "$from/version.json"
    if ($told.sha256 -and (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne $told.sha256) { throw 'the station download did not arrive whole. try again in a minute.' }
    Expand-Archive -LiteralPath $zip -DestinationPath (Join-Path $new 's')
    $fresh = Join-Path (Join-Path $new 's') 'playmcp-studio'

    Write-Host '  3 of 3  getting the two parts it is built on'
    $with = if ($ready) { $ready } else { $node }
    $path = $env:PATH
    $ErrorActionPreference = 'Continue' # npm talks on the error line even when all is well
    try {
      $env:PATH = "$with;$path"
      Push-Location -LiteralPath $fresh
      $said = & (Join-Path $with 'node.exe') (Join-Path $with 'node_modules\npm\bin\npm-cli.js') ci --omit=dev --ignore-scripts --no-audit --no-fund --loglevel=error --update-notifier=false 2>&1
      $code = $LASTEXITCODE
    } finally { Pop-Location; $env:PATH = $path; $ErrorActionPreference = 'Stop' }
    if ($code -ne 0) { throw "the parts could not be fetched: $($said | Select-Object -Last 3)" }

    # everything is here and whole: only now is a running one closed and the old one set aside
    Get-Process node -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe } | Stop-Process -Force
    Start-Sleep -Milliseconds 700
    Clear-Folder $old
    if (Test-Path -LiteralPath $app) { try { Move-Item -LiteralPath $app -Destination $old } catch { throw "something has the folder $app open. close that window or program first." } }
    try {
      if ($ready) { Clear-Folder $node; Move-Item -LiteralPath $ready -Destination $node }
      Move-Item -LiteralPath $fresh -Destination $app
    } catch {
      if ((Test-Path -LiteralPath $old) -and -not (Test-Path -LiteralPath $app)) { Move-Item -LiteralPath $old -Destination $app }
      throw
    }
    # what it had already fetched for you, and notes you wrote, come along
    foreach ($keep in 'cache', 'feedback') { $k = Join-Path $old $keep; if (Test-Path -LiteralPath $k) { Move-Item -LiteralPath $k -Destination (Join-Path $app $keep) } }
    Clear-Folder $old
    Clear-Folder $new

    if ($quiet) { Write-Host '  done.'; return }
    $shell = New-Object -ComObject WScript.Shell
    $start = Join-Path ([Environment]::GetFolderPath('Programs')) 'playmcp station'
    New-Item -ItemType Directory -Force -Path $start | Out-Null
    foreach ($at in (Join-Path ([Environment]::GetFolderPath('Desktop')) 'playmcp station.lnk'), (Join-Path $start 'playmcp station.lnk')) {
      $s = $shell.CreateShortcut($at)
      $s.TargetPath = $exe; $s.Arguments = '"' + (Join-Path $app 'bin\playmcp.mjs') + '" serve'; $s.WorkingDirectory = $app
      $s.IconLocation = Join-Path $app 'web\station.ico'; $s.WindowStyle = 7; $s.Description = 'opens playmcp station in your browser'
      $s.Save()
    }
    $s = $shell.CreateShortcut((Join-Path $start 'remove playmcp station.lnk'))
    $s.TargetPath = 'powershell.exe'; $s.Arguments = '-NoProfile -ExecutionPolicy Bypass -File "' + (Join-Path $app 'hosted\setup\remove.ps1') + '"'
    $s.Save()
    Write-Host ''
    Write-Host '  done. it opens in your browser now, and from the icon on your desktop after this.' -ForegroundColor Green
    Write-Host '  the small window in the taskbar is the station. closing it stops it.'
    Start-Process -FilePath $exe -ArgumentList ('"' + (Join-Path $app 'bin\playmcp.mjs') + '" serve') -WorkingDirectory $app -WindowStyle Minimized
  } catch {
    Clear-Folder $new
    Write-Host ''
    Write-Host "  it did not work: $($_.Exception.Message)" -ForegroundColor Yellow
    Write-Host '  nothing of yours was changed. run the same line to try again.'
    if ($quiet) { throw }
  }
}
