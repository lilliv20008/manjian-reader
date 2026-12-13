$ErrorActionPreference = 'SilentlyContinue'
Get-NetTCPConnection -LocalPort 4318 -State Listen | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }
Start-Sleep -Milliseconds 800
Start-Process -WindowStyle Hidden -FilePath 'node' -ArgumentList 'server.mjs' -WorkingDirectory (Split-Path -Parent $PSScriptRoot)
