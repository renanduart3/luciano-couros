param(
    [Parameter(Mandatory = $true)]
    [ValidateSet("Install", "Uninstall", "Update", "Start", "Stop", "Restart", "MigrateData")]
    [string]$Action
)

$ErrorActionPreference = "Stop"
$managerScript = Join-Path $PSScriptRoot "GerenciarSistema.ps1"
$escapedManager = $managerScript.Replace("'", "''")
$command = "& '$escapedManager' -Action '$Action'"
$encodedCommand = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($command))

try {
    $process = Start-Process powershell.exe -Verb RunAs -Wait -PassThru -ArgumentList "-NoProfile -ExecutionPolicy Bypass -EncodedCommand $encodedCommand"
} catch {
    Write-Host "A permissao de administrador nao foi concedida." -ForegroundColor Red
    exit 1
}

# A janela de administrador ja fechou: mostra aqui o que aconteceu nela.
$lastLog = Join-Path (Split-Path -Parent $PSScriptRoot) ".runtime\ultima-operacao.log"
if ($process.ExitCode -ne 0 -and (Test-Path -LiteralPath $lastLog)) {
    Write-Host ""
    Write-Host "Ultimas mensagens da operacao:" -ForegroundColor Yellow
    Get-Content -LiteralPath $lastLog -Tail 40 | Where-Object { $_ -notmatch '^\*{10,}' } | ForEach-Object { Write-Host $_ }
}

if ($process.ExitCode -eq 0 -and $Action -in @("Install", "Update", "Start", "Restart")) {
    $trayLauncher = Join-Path $PSScriptRoot "AbrirControle.ps1"
    & $trayLauncher
}

exit $process.ExitCode
