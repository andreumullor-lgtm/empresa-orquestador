# gate-opencode.ps1 - Control de requisitos del plugin (PowerShell 5.1; fichero solo ASCII).
# Exige: (1) OpenCode instalado y respondiendo con el modelo ULTRA de NVIDIA (llamada minima real, timeout 120 s) y
#        (2) agentes instalados en OpenCode (existe direccion.md en <config>\agents).
#
#   -Modo sesion : hook SessionStart. Si todo va bien no imprime nada; si falla imprime el JSON SessionStart con el bloqueo.
#   -SimularResultado ok|fallo : SOLO PARA PRUEBAS. Salta la comprobacion real y no toca la cache.
#   -Modelo : modelo de prueba (por defecto el ultra, el del plugin). Si no empieza por "nvidia/" se ignora y se usa el de por defecto.
#   La capa gratuita de NVIDIA puede encolar el ultra (fallo transitorio): el motivo lo indica y la cache de FALLO dura 2 min.
#
# Config de OpenCode = $env:OPENCODE_CONFIG_DIR o $HOME\.config\opencode.
# Cache: $env:TEMP\empresa-orquestador-gate.json con {ok, motivo, epoch}. OK vale 15 min; FALLO vale 2 min.
# No imprime ni registra claves ni lee archivos de credenciales de OpenCode.
param(
  [ValidateSet('sesion')][string]$Modo = 'sesion',
  [ValidateSet('', 'ok', 'fallo')][string]$SimularResultado = '',
  [string]$Modelo = 'nvidia/nvidia/nemotron-3-ultra-550b-a55b'
)
$ErrorActionPreference = 'Stop'
$modeloPorDefecto = 'nvidia/nvidia/nemotron-3-ultra-550b-a55b'
if (-not $Modelo -or -not $Modelo.StartsWith('nvidia/')) { $Modelo = $modeloPorDefecto }
$tmp = $env:TEMP
if (-not $tmp) { $tmp = [IO.Path]::GetTempPath() }
$cacheFile = Join-Path $tmp 'empresa-orquestador-gate.json'
$ttlOk = 900      # 15 min
$ttlFallo = 120   # 2 min

function Limpiar([string]$s, [int]$max = 200) {
  # Solo ASCII imprimible, sin comillas ni barras (seguro para JSON), sin claves de NVIDIA (se ocultan).
  $pref = 'nv' + 'api-'
  $s = [regex]::Replace($s, [regex]::Escape($pref) + '\S*', '[oculto]', 'IgnoreCase')
  $s = [regex]::Replace($s, '\x1b\[[0-9;]*[A-Za-z]', '')
  $s = [regex]::Replace($s, '[^\x20-\x7E]', ' ')
  $s = $s.Replace('"', "'").Replace('\', '/')
  $s = [regex]::Replace($s, '\s+', ' ').Trim()
  if ($s.Length -gt $max) { $s = $s.Substring(0, $max) }
  return $s
}

function Buscar-OpenCode {
  if ($env:LOCALAPPDATA) {
    $p = Join-Path $env:LOCALAPPDATA 'Programs\ai.opencode.desktop\resources\opencode-cli.exe'
    if (Test-Path -LiteralPath $p) { return $p }
  }
  if ($env:APPDATA) {
    $d = Join-Path $env:APPDATA 'ai.opencode.desktop\cli'
    if (Test-Path -LiteralPath $d) {
      $f = Get-ChildItem -LiteralPath $d -Recurse -Filter opencode-cli.exe -ErrorAction SilentlyContinue | Select-Object -First 1
      if ($f) { return $f.FullName }
    }
  }
  foreach ($n in @('opencode', 'opencode-cli')) {
    $g = Get-Command $n -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($g -and $g.Source) { return $g.Source }
  }
  return $null
}

function Config-OpenCode {
  if ($env:OPENCODE_CONFIG_DIR) { return $env:OPENCODE_CONFIG_DIR }
  return (Join-Path $HOME '.config\opencode')
}

function Comprobar-Real {
  # Devuelve @{ ok = $true/$false; motivo = '...' }
  $cli = Buscar-OpenCode
  if (-not $cli) { return @{ ok = $false; motivo = 'OpenCode no instalado' } }
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $args2 = 'run --model ' + $Modelo + ' "Responde solo OK"'
  if ($cli -match '\.(cmd|bat)$') { $psi.FileName = $env:ComSpec; $psi.Arguments = '/c ""' + $cli + '" ' + $args2 + '"' }
  else { $psi.FileName = $cli; $psi.Arguments = $args2 }
  $psi.UseShellExecute = $false
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.RedirectStandardInput = $true
  $psi.CreateNoWindow = $true
  try {
    $proc = [System.Diagnostics.Process]::Start($psi)
  } catch {
    return @{ ok = $false; motivo = 'fallo de OpenCode/NVIDIA (no arranca el CLI)' }
  }
  try { $proc.StandardInput.Close() } catch { }
  $tOut = $proc.StandardOutput.ReadToEndAsync()
  $tErr = $proc.StandardError.ReadToEndAsync()
  if (-not $proc.WaitForExit(120000)) {
    try { & taskkill /PID $proc.Id /T /F 2>&1 | Out-Null } catch { }
    return @{ ok = $false; motivo = 'modelo ultra sin respuesta ahora (cola de NVIDIA); reintenta en unos minutos' }
  }
  $proc.WaitForExit()
  $salida = ''
  try { $salida = ($tOut.Result + ' ' + $tErr.Result) } catch { }
  $codigo = $proc.ExitCode
  if ($salida -match 'queue max_wait_ms|retrying \(attempt') { return @{ ok = $false; motivo = 'modelo ultra sin respuesta ahora (cola de NVIDIA); reintenta en unos minutos' } }
  if ($salida -match '401|Unauthorized') { return @{ ok = $false; motivo = 'clave de NVIDIA ausente o invalida' } }
  if ($codigo -eq 0 -and $salida -notmatch 'Error|429') {
    $dir = Config-OpenCode
    if (-not (Test-Path -LiteralPath (Join-Path $dir 'agents\direccion.md'))) {
      return @{ ok = $false; motivo = 'agentes no instalados en OpenCode: ejecuta scripts\instalar-agentes-opencode.ps1 (modifica tu configuracion de OpenCode; pide permiso al usuario)' }
    }
    return @{ ok = $true; motivo = '' }
  }
  $extra = Limpiar $salida 200
  return @{ ok = $false; motivo = ('fallo de OpenCode/NVIDIA (exit ' + $codigo + '): ' + $extra) }
}

function Obtener-Estado {
  if ($SimularResultado -eq 'ok') { return @{ ok = $true; motivo = '' } }
  if ($SimularResultado -eq 'fallo') { return @{ ok = $false; motivo = 'resultado simulado: fallo' } }
  $ahora = [int][double]::Parse(([DateTimeOffset]::UtcNow.ToUnixTimeSeconds()).ToString())
  if (Test-Path -LiteralPath $cacheFile) {
    try {
      $c = Get-Content -Raw -LiteralPath $cacheFile | ConvertFrom-Json
      $ttl = $(if ($c.ok) { $ttlOk } else { $ttlFallo })
      if (($ahora - [int]$c.epoch) -ge 0 -and ($ahora - [int]$c.epoch) -lt $ttl) {
        return @{ ok = [bool]$c.ok; motivo = [string]$c.motivo }
      }
    } catch { }
  }
  $r = Comprobar-Real
  try {
    (@{ ok = $r.ok; motivo = $r.motivo; epoch = $ahora } | ConvertTo-Json -Compress) | Set-Content -LiteralPath $cacheFile -Encoding ASCII
  } catch { }
  return $r
}

try {
  $e = Obtener-Estado
  if ($e.ok) { exit 0 }
  $mot = Limpiar $e.motivo 300
  $txt = 'BLOQUEO empresa-orquestador: requisitos no cumplidos (' + $mot + '). No uses la skill orquestar-con-opencode ni lances oc-tarea.ps1 hasta resolverlo. Informa al usuario de que necesita OpenCode instalado, la API de NVIDIA funcionando y los agentes instalados en OpenCode (ver README, seccion Requisitos obligatorios).'
  Write-Output ('{"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"' + $txt + '"}}')
  exit 0
} catch {
  # Un fallo interno del propio control no debe bloquear el trabajo del usuario.
  exit 0
}
