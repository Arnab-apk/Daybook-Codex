# Installs CrewDraft on Windows, and what it needs: Git and Node.js.
# Anything you already have is left alone.
#
#   irm https://raw.githubusercontent.com/Arnab-apk/Daybook-Codex/main/install.ps1 | iex
#
# $env:CREWDRAFT_DRY_RUN=1 only shows what it would do.
& {
  $ErrorActionPreference = 'Stop'
  $from = if ($env:CREWDRAFT_FROM) { $env:CREWDRAFT_FROM } else { 'github:Arnab-apk/Daybook-Codex' }
  $dry = [bool]$env:CREWDRAFT_DRY_RUN

  function Has($name) { [bool](Get-Command $name -ErrorAction SilentlyContinue) }
  function Run($program, [string[]]$with) {
    Write-Host "  > $program $($with -join ' ')"
    if ($dry) { return }
    # Programs write progress to the error stream, which is not a failure.
    $ErrorActionPreference = 'Continue'
    & $program @with
    if ($LASTEXITCODE -ne 0) { throw "$program did not finish (code $LASTEXITCODE)." }
  }
  # A program that was just installed is not in this window's PATH yet.
  function Update-Path {
    $new = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
    $env:Path = (($env:Path + ';' + $new) -split ';' | Where-Object { $_ } | Select-Object -Unique) -join ';'
  }
  function Install($id, $name, $site) {
    if (-not (Has winget)) { throw "Please install $name first: $site" }
    Run winget @('install', '--id', $id, '-e', '--source', 'winget')
    if (-not $dry) { Update-Path }
  }
  function Test-Node {
    if (-not (Has node)) { return $false }
    [version]((node --version).TrimStart('v') -replace '-.*$') -ge [version]'22.13'
  }

  try {
    Write-Host "CrewDraft needs Git and Node.js 22.13 or newer.`n"
    if (Has git) { Write-Host 'Git      here' } else {
      Write-Host 'Git      missing, installing it'
      Install 'Git.Git' 'Git' 'https://git-scm.com'
    }
    if (Test-Node) { Write-Host 'Node.js  here' } else {
      Write-Host 'Node.js  missing or too old, installing it'
      Install 'OpenJS.NodeJS.LTS' 'Node.js' 'https://nodejs.org'
      if (-not $dry -and -not (Test-Node)) { throw 'Node.js was installed. Open a new terminal and run this once more.' }
    }
    Write-Host 'CrewDraft'
    # npm.cmd and not npm: Windows often blocks the .ps1 version.
    Run 'npm.cmd' @('install', '-g', '--no-fund', '--no-audit', $from)
    if ($dry) { return }

    $folder = (& npm.cmd prefix -g).Trim()
    $version = & (Join-Path $folder 'crewdraft.cmd') --version
    if ($LASTEXITCODE -ne 0) { throw 'CrewDraft was installed but does not start.' }
    # Where scripts are blocked, "crewdraft" would find its .ps1 first and fail.
    # Without that file Windows uses the .cmd next to it.
    if ((Get-ExecutionPolicy) -in 'Restricted', 'AllSigned') { Remove-Item (Join-Path $folder 'crewdraft.ps1') -ErrorAction SilentlyContinue }
    Write-Host "`nCrewDraft $version is ready."
    if (Has crewdraft) { Write-Host 'Type: crewdraft' } else { Write-Host 'Open a new terminal, then type: crewdraft' }
    Write-Host 'It helps you install and connect Claude Code or Codex the first time.'
  } catch {
    Write-Host "`n$($_.Exception.Message)" -ForegroundColor Yellow
    Write-Host 'Nothing else was changed. Help: https://github.com/Arnab-apk/Daybook-Codex/issues'
    # Only for scripts: this must not close a window you typed in.
    if ($env:CI) { exit 1 }
  }
}
