# Diario local de Grid Lab — sustituye a GitHub Actions (Binance devuelve HTTP 451
# a las IPs de los runners de GitHub por motivo legal; desde tu máquina funciona).
# Corre la pasada diaria y, si cambió algo, publica el estado en el repo.
Set-Location (Join-Path $PSScriptRoot '..')
node analizar.js
if ($LASTEXITCODE -ne 0) { Write-Output 'la pasada diaria falló; no se publica nada'; exit 1 }
git add estado/operaciones.json estado/cerradas.csv
git diff --cached --quiet
if ($LASTEXITCODE -ne 0) {
  git commit -m ("diario local: " + (Get-Date).ToUniversalTime().ToString('yyyy-MM-dd HH:mm') + ' UTC')
  git push origin main
  Write-Output 'estado publicado'
} else { Write-Output 'sin cambios que publicar' }
