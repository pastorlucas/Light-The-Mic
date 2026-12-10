<#
  Light The Mic: production setup for vote.lightthemic.com (Cloudflare Workers + D1 + R2).
  Windows PowerShell 5.1 or PowerShell 7. Run from the platform folder:

    npm run setup:production                       # Phase 1: prepare (resources, config, database). Does NOT deploy.
    npm run setup:production -- -SiteCheck         # Read-only: checks the existing website and 500 Peso Challenge.
    npm run setup:production -- -Deploy            # Phase 2: secrets + deploy (asks you to type DEPLOY)
    npm run setup:production -- -Verify            # Phase 3: live checks against https://vote.lightthemic.com

  Safe to re-run: every step checks what already exists. Secrets are never printed, logged or written
  to the project folder. The event is created as DRAFT (registration and voting closed).

  KEEP THIS FILE PLAIN ASCII. Windows PowerShell 5.1 reads BOM-less files as Windows-1252, and some
  non-ASCII characters (arrows, curly quotes, dashes) turn into quote marks and break the parser.
#>
param(
  [switch]$Deploy,
  [switch]$Verify,
  [switch]$SiteCheck
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root
$Toml = Join-Path $Root 'wrangler.toml'
$Base = 'https://vote.lightthemic.com'
$DbName = 'ltm-platform'
$Bucket = 'ltm-media'

# Windows PowerShell 5.1 may default to old TLS versions.
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

function Write-Step([string]$m) { Write-Host ''; Write-Host "== $m" -ForegroundColor Yellow }
function Write-Ok([string]$m) { Write-Host "   OK  $m" -ForegroundColor Green }
function Write-Note([string]$m) { Write-Host "   ..  $m" -ForegroundColor Cyan }
function Stop-Setup([string]$m) { Write-Host ''; Write-Host "STOPPED: $m" -ForegroundColor Red; exit 1 }

# Runs wrangler and returns its standard output as one string. Only for commands that never prompt.
function Invoke-Wrangler {
  param([string[]]$WranglerArgs, [switch]$AllowFail)
  $out = & npx --yes wrangler @WranglerArgs
  $code = $LASTEXITCODE
  if ($code -ne 0 -and -not $AllowFail) { throw "wrangler $($WranglerArgs -join ' ') failed (exit $code)" }
  return ($out -join "`n")
}

# Runs wrangler with its output shown on screen, so any question it asks is visible and can be answered.
# Call it on its own line, then test $LASTEXITCODE. Never use it inside if (...) or assign its result:
# PowerShell would capture the output, which hides wrangler's questions and makes failures look like success.
function Invoke-WranglerVisible {
  param([string[]]$WranglerArgs)
  & npx --yes wrangler @WranglerArgs
}

# Extracts the JSON array/object from wrangler output (ignores any banner lines).
function ConvertFrom-WranglerJson([string]$text) {
  if (-not $text) { return $null }
  $start = $text.IndexOfAny([char[]]'[{')
  if ($start -lt 0) { return $null }
  $end = [Math]::Max($text.LastIndexOf(']'), $text.LastIndexOf('}'))
  if ($end -le $start) { return $null }
  return ($text.Substring($start, $end - $start + 1) | ConvertFrom-Json)
}

function Read-TomlText { return [IO.File]::ReadAllText($Toml) }
function Write-TomlText([string]$t) { [IO.File]::WriteAllText($Toml, $t, (New-Object Text.UTF8Encoding($false))) }

function Set-TomlValue([string]$placeholderLine, [string]$newLine) {
  $t = Read-TomlText
  if ($t.Contains($placeholderLine)) { Write-TomlText ($t.Replace($placeholderLine, $newLine)); return $true }
  return $false
}

function Invoke-D1([string]$sql) {
  $json = Invoke-Wrangler @('d1', 'execute', $DbName, '--remote', '--env', 'production', '--json', '--command', $sql)
  $r = ConvertFrom-WranglerJson $json
  if ($r -is [array]) { $r = $r[0] }
  # Emit only real rows, so @(Invoke-D1 ...) has Count 0 for an empty result (@($null) would be 1).
  if ($r -and $r.results) { $r.results | Where-Object { $null -ne $_ } }
}

# Stops unless the production event exists and is DRAFT (registration and voting closed).
function Assert-EventDraft {
  $ev = @(Invoke-D1 "SELECT id, status FROM events WHERE id = 'cdo-2027'")
  if ($ev.Count -ne 1) { Stop-Setup 'The CDO 2027 event was not found in the production database. Run Phase 1: npm run setup:production' }
  if ($ev[0].status -ne 'draft') {
    Write-Host "   The event status is '$($ev[0].status)', not 'draft'. To close it, run:" -ForegroundColor Red
    Write-Host "   npx wrangler d1 execute $DbName --remote --env production --file=./scripts/production-draft.sql" -ForegroundColor Red
    Stop-Setup 'The event must be draft. Nothing was deployed.'
  }
  Write-Ok 'Event status is draft (registration and voting closed)'
}

function Get-RandomHex([int]$bytes) {
  $b = New-Object byte[] $bytes
  $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
  $rng.GetBytes($b); $rng.Dispose()
  return (($b | ForEach-Object { $_.ToString('x2') }) -join '')
}

function Read-Secret([string]$prompt) {
  $s = Read-Host -Prompt $prompt -AsSecureString
  $p = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
  try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($p) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($p) }
}

# Plain HTTP request that behaves the same in PowerShell 5.1 and 7: never follows redirects,
# never throws on 4xx/5xx. Returns Status (0 = network error), Body and Location.
function Get-HttpStatus([string]$url, [string]$method = 'GET') {
  $resp = $null
  try {
    $req = [Net.HttpWebRequest]::Create($url)
    $req.Method = $method
    $req.AllowAutoRedirect = $false
    $req.Timeout = 30000
    $req.UserAgent = 'ltm-setup-check'
    if ($method -eq 'POST') { $req.ContentType = 'application/x-www-form-urlencoded'; $req.ContentLength = 0 }
    try { $resp = $req.GetResponse() } catch [Net.WebException] {
      if ($_.Exception.Response) { $resp = $_.Exception.Response } else { return @{ Status = 0; Body = $_.Exception.Message; Location = '' } }
    }
    $reader = New-Object IO.StreamReader($resp.GetResponseStream())
    $body = $reader.ReadToEnd(); $reader.Close()
    return @{ Status = [int]$resp.StatusCode; Body = $body; Location = [string]$resp.Headers['Location'] }
  } catch {
    return @{ Status = 0; Body = $_.Exception.Message; Location = '' }
  } finally {
    if ($resp) { $resp.Close() }
  }
}

$script:fail = 0
function Test-Check([string]$name, [bool]$ok, [string]$detail) {
  if ($ok) { Write-Ok $name } else { Write-Host "   FAIL $name  ($detail)" -ForegroundColor Red; $script:fail++ }
}

# Read-only checks of the existing GitHub Pages site. Nothing is submitted.
function Test-ExistingSite {
  Write-Step 'Existing website and 500 Peso Challenge (read-only)'
  $home1 = Get-HttpStatus 'https://lightthemic.com/'
  Test-Check 'lightthemic.com loads' ($home1.Status -eq 200) "status $($home1.Status) $($home1.Body)"
  $www = Get-HttpStatus 'https://www.lightthemic.com/'
  Test-Check 'www.lightthemic.com loads or redirects' ($www.Status -eq 200 -or ($www.Status -ge 300 -and $www.Status -lt 400)) "status $($www.Status) $($www.Body)"
  $cdo = Get-HttpStatus 'https://lightthemic.com/CDO/'
  Test-Check '/CDO/ loads' ($cdo.Status -eq 200) "status $($cdo.Status)"
  $ch = Get-HttpStatus 'https://lightthemic.com/CDO/500-challenge/'
  Test-Check '/CDO/500-challenge/ loads' ($ch.Status -eq 200) "status $($ch.Status)"
  Test-Check '500 Peso Challenge form still points to its Google Apps Script' ($ch.Body -match 'script\.google\.com/macros/s/') 'form endpoint not found in page'
  try {
    $ns = @(Resolve-DnsName -Name 'lightthemic.com' -Type NS -ErrorAction Stop | Where-Object { $_.NameHost } | ForEach-Object { $_.NameHost })
    Test-Check "Nameservers are Cloudflare ($($ns -join ', '))" ((@($ns | Where-Object { $_ -match 'ns\.cloudflare\.com$' }).Count) -gt 0) 'not Cloudflare yet (may still be propagating)'
    $a = @(Resolve-DnsName -Name 'lightthemic.com' -Type A -ErrorAction Stop | Where-Object { $_.IPAddress } | ForEach-Object { $_.IPAddress })
    Test-Check "Main site A records ($($a -join ', '))" ((@($a | Where-Object { $_ -match '^185\.199\.(108|109|110|111)\.153$' }).Count) -gt 0) 'expected the GitHub Pages addresses 185.199.108-111.153'
  } catch { Write-Note "DNS lookup not available here: $($_.Exception.Message)" }
}

# ------------------------------------------------------------------------------------------------
if ($SiteCheck) {
  Test-ExistingSite
  Write-Host ''
  if ($script:fail -eq 0) { Write-Host 'Existing site checks passed.' -ForegroundColor Green; exit 0 }
  Write-Host "$($script:fail) check(s) failed." -ForegroundColor Red; exit 1
}

if ($Verify) {
  Write-Step "Live checks against $Base (read-only)"
  $h = Get-HttpStatus "$Base/health"
  Test-Check 'Health endpoint responds' ($h.Status -eq 200) "status $($h.Status)"
  $p = Get-HttpStatus "$Base/privacy"
  Test-Check 'Privacy page is public' ($p.Status -eq 200) "status $($p.Status)"
  Test-Check 'Facebook data deletion section present' ($p.Body -match 'id="facebook-data-deletion"') 'anchor missing'
  $dd = Get-HttpStatus "$Base/data-deletion"
  Test-Check 'Data deletion page is public (no redirect)' ($dd.Status -eq 200 -and $dd.Body -match 'Data deletion instructions') "status $($dd.Status)"
  $g = Get-HttpStatus "$Base/cdo-2027"
  Test-Check 'Event gallery hidden while draft' ($g.Status -eq 404) "status $($g.Status)"
  $rp = Get-HttpStatus "$Base/cdo-2027/register"
  Test-Check 'Registration page hidden while draft' ($rp.Status -eq 404) "status $($rp.Status)"
  $j = Get-HttpStatus "$Base/api/events/cdo-2027/public"
  Test-Check 'Public event data hidden while draft' ($j.Status -eq 404) "status $($j.Status)"
  $reg = Get-HttpStatus "$Base/api/events/cdo-2027/register" 'POST'
  Test-Check 'Registration API refuses submissions' ($reg.Status -ge 300) "status $($reg.Status)"
  $vote = Get-HttpStatus "$Base/api/events/cdo-2027/vote" 'POST'
  Test-Check 'Voting API refuses votes' ($vote.Status -ge 300) "status $($vote.Status)"
  $adm = Get-HttpStatus "$Base/admin"
  Test-Check 'Admin requires Cloudflare Access sign-in' (($adm.Status -ge 300 -and $adm.Status -lt 400 -and $adm.Location -match 'cloudflareaccess\.com') -or $adm.Status -eq 401 -or $adm.Status -eq 403) "status $($adm.Status) location $($adm.Location)"
  $dev = Get-HttpStatus "$Base/admin/dev"
  Test-Check 'Development switcher is not available' ($dev.Body -notmatch 'Development switcher') 'switcher visible'
  $fb = Get-HttpStatus "$Base/auth/facebook/start?event=cdo-2027"
  Test-Check 'Facebook voting is disabled' (-not ($fb.Location -match 'facebook\.com')) "redirects to $($fb.Location)"
  Test-ExistingSite
  Write-Host ''
  if ($script:fail -eq 0) { Write-Host 'All live checks passed.' -ForegroundColor Green; exit 0 }
  Write-Host "$($script:fail) check(s) failed." -ForegroundColor Red; exit 1
}

# ------------------------------------------------------------------------------------------------
Write-Step 'Checking tools and Cloudflare login'
$nodeVersion = (& node --version)
Write-Ok "Node $nodeVersion"
if (-not (Test-Path (Join-Path $Root 'node_modules'))) { Stop-Setup 'Run "npm install" first.' }
$who = Invoke-Wrangler @('whoami') -AllowFail
if ($who -notmatch 'associated with the email' -and $who -notmatch 'You are logged in') {
  Stop-Setup 'Not logged in to Cloudflare. Run:  npx wrangler login   (sign in as the Light The Mic account owner), then re-run.'
}
Write-Ok 'Logged in to Cloudflare'

Write-Step 'Running tests and type checks (nothing is changed if these fail)'
& npm test
if ($LASTEXITCODE -ne 0) { Stop-Setup 'Tests failed.' }
& npm run typecheck
if ($LASTEXITCODE -ne 0) { Stop-Setup 'Type check failed.' }
Write-Ok 'Tests and type checks passed'

# ------------------------------------------------------------------------------------------------
if (-not $Deploy) {
  Write-Host ''
  Write-Host 'Phase 1 creates free-tier resources in the Cloudflare account (D1 database, R2 bucket),' -ForegroundColor White
  Write-Host 'applies database migrations and creates the CDO 2027 event as DRAFT. It does NOT deploy.' -ForegroundColor White
  Write-Host 'If Wrangler asks whether to add a database or bucket to your config file, answer NO' -ForegroundColor White
  Write-Host '(this script writes wrangler.toml itself). Answer YES when it asks to apply migrations or to run the event SQL file.' -ForegroundColor White
  $go = Read-Host 'Type PREPARE to continue'
  if ($go -ne 'PREPARE') { Stop-Setup 'Cancelled.' }

  Write-Step "D1 database '$DbName'"
  $dbs = ConvertFrom-WranglerJson (Invoke-Wrangler @('d1', 'list', '--json'))
  $db = $dbs | Where-Object { $_.name -eq $DbName } | Select-Object -First 1
  if (-not $db) {
    Write-Note 'Creating database...'
    Invoke-WranglerVisible @('d1', 'create', $DbName)
    if ($LASTEXITCODE -ne 0) { Stop-Setup 'Could not create the D1 database.' }
    $dbs = ConvertFrom-WranglerJson (Invoke-Wrangler @('d1', 'list', '--json'))
    $db = $dbs | Where-Object { $_.name -eq $DbName } | Select-Object -First 1
  }
  if (-not $db) { Stop-Setup 'Could not find or create the D1 database.' }
  $dbId = [string]$db.uuid
  if (Set-TomlValue 'database_id = "REPLACE-WITH-PRODUCTION-D1-ID"' "database_id = `"$dbId`"") { Write-Ok "wrangler.toml updated with database id $dbId" }
  elseif ((Read-TomlText).Contains($dbId)) { Write-Ok "Database $dbId already configured" }
  else { Stop-Setup "wrangler.toml has a different production database_id than '$DbName' ($dbId). Check it manually." }

  Write-Step "R2 bucket '$Bucket' (photos and preview cards)"
  $list = Invoke-Wrangler @('r2', 'bucket', 'list') -AllowFail
  if ($list -match "(?m)^\s*name:\s+$Bucket\s*$") { Write-Ok 'Bucket exists' }
  else {
    Invoke-WranglerVisible @('r2', 'bucket', 'create', $Bucket)
    if ($LASTEXITCODE -ne 0) {
      Stop-Setup 'Could not create the R2 bucket. R2 must first be enabled in the Cloudflare dashboard (R2 Object Storage). Enable it, then re-run.'
    }
    Write-Ok 'Bucket created'
  }

  Write-Step 'Production settings (not secret; stored in wrangler.toml)'
  $t = Read-TomlText
  if ($t.Contains('ACCESS_TEAM_DOMAIN = "REPLACE.cloudflareaccess.com"')) {
    $team = (Read-Host 'Cloudflare Access team domain (e.g. lightthemic.cloudflareaccess.com)').Trim().ToLower()
    if ($team -notmatch '^[a-z0-9-]+\.cloudflareaccess\.com$') { Stop-Setup 'That does not look like a team domain (name.cloudflareaccess.com).' }
    Set-TomlValue 'ACCESS_TEAM_DOMAIN = "REPLACE.cloudflareaccess.com"' "ACCESS_TEAM_DOMAIN = `"$team`"" | Out-Null
    Write-Ok 'Access team domain saved'
  } else { Write-Ok 'Access team domain already set' }
  if ((Read-TomlText).Contains('ACCESS_AUD = "REPLACE-WITH-ACCESS-APPLICATION-AUD"')) {
    $aud = (Read-Host 'Cloudflare Access application AUD tag (64 hex characters)').Trim().ToLower()
    if ($aud -notmatch '^[a-f0-9]{64}$') { Stop-Setup 'The AUD tag should be 64 hexadecimal characters.' }
    Set-TomlValue 'ACCESS_AUD = "REPLACE-WITH-ACCESS-APPLICATION-AUD"' "ACCESS_AUD = `"$aud`"" | Out-Null
    Write-Ok 'Access AUD saved'
  } else { Write-Ok 'Access AUD already set' }
  if ((Read-TomlText).Contains('TURNSTILE_SITE_KEY = ""')) {
    $site = (Read-Host 'Turnstile SITE key for vote.lightthemic.com (blank = later; registration stays refused)').Trim()
    if ($site) {
      if ($site -notmatch '^0x[0-9A-Za-z_-]{10,}$') { Stop-Setup 'A Turnstile site key starts with 0x.' }
      Set-TomlValue 'TURNSTILE_SITE_KEY = ""' "TURNSTILE_SITE_KEY = `"$site`"" | Out-Null
      Write-Ok 'Turnstile site key saved'
    } else { Write-Note 'Turnstile site key skipped' }
  } else { Write-Ok 'Turnstile site key already set' }
  if ((Read-TomlText).Contains('FACEBOOK_APP_ID = ""')) {
    $fbid = (Read-Host 'Facebook App ID (blank = later; Facebook voting stays disabled either way)').Trim()
    if ($fbid) {
      if ($fbid -notmatch '^[0-9]{6,20}$') { Stop-Setup 'A Facebook App ID is numeric.' }
      Set-TomlValue 'FACEBOOK_APP_ID = ""' "FACEBOOK_APP_ID = `"$fbid`"" | Out-Null
      Write-Ok 'Facebook App ID saved'
    } else { Write-Note 'Facebook App ID skipped' }
  } else { Write-Ok 'Facebook App ID already set' }

  Write-Step 'Database migrations'
  Invoke-WranglerVisible @('d1', 'migrations', 'apply', $DbName, '--remote', '--env', 'production')
  if ($LASTEXITCODE -ne 0) { Stop-Setup 'Migrations failed.' }
  Write-Ok 'Migrations applied'

  Write-Step 'CDO 2027 event (created as DRAFT)'
  $ev = @(Invoke-D1 "SELECT id, status FROM events WHERE id = 'cdo-2027'")
  if ($ev.Count -eq 0) {
    Invoke-WranglerVisible @('d1', 'execute', $DbName, '--remote', '--env', 'production', '--file', './scripts/seed-cdo-2027.sql')
    if ($LASTEXITCODE -ne 0) { Stop-Setup 'Seeding the event failed.' }
  }
  Assert-EventDraft

  Write-Step 'Super administrator'
  $admins = @(Invoke-D1 "SELECT email FROM role_assignments WHERE role = 'super_admin' AND event_id = '*'")
  if ($admins.Count -gt 0) { Write-Ok "Super admin(s) already set: $($admins.Count)" }
  else {
    $email = (Read-Host 'Super admin email (must match the Cloudflare Access sign-in email)').Trim().ToLower()
    if ($email -notmatch '^[a-z0-9._+-]+@[a-z0-9.-]+\.[a-z]{2,}$') { Stop-Setup 'Invalid email address.' }
    $now = (Get-Date).ToUniversalTime().ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'")
    Invoke-D1 "INSERT OR IGNORE INTO admin_users (email, name, active, created_at) VALUES ('$email', 'Super Admin', 1, '$now'); INSERT INTO role_assignments (email, event_id, role, notify_new, created_at) VALUES ('$email', '*', 'super_admin', 1, '$now');" | Out-Null
    Write-Ok 'Super admin added (add other admins and judges later in Admin > Users)'
  }

  Test-ExistingSite

  Write-Host ''
  Write-Host 'Phase 1 complete. Nothing has been deployed.' -ForegroundColor Green
  Write-Host 'Next (after deployment approval and once lightthemic.com is active on Cloudflare):  npm run setup:production -- -Deploy'
  exit 0
}

# ------------------------------------------------------------------------------------------------
Write-Step 'Pre-deployment checks'
$t = Read-TomlText
foreach ($ph in @('REPLACE-WITH-PRODUCTION-D1-ID', 'REPLACE.cloudflareaccess.com', 'REPLACE-WITH-ACCESS-APPLICATION-AUD')) {
  if ($t.Contains($ph)) { Stop-Setup "wrangler.toml still contains $ph. Run Phase 1 first: npm run setup:production" }
}
Write-Ok 'wrangler.toml is complete'
Assert-EventDraft

Write-Step 'Secrets (stored only in Cloudflare; never printed)'
$existing = @()
$listText = Invoke-Wrangler @('secret', 'list', '--env', 'production') -AllowFail
if ($LASTEXITCODE -eq 0) {
  $parsed = ConvertFrom-WranglerJson $listText
  if ($parsed) { $existing = @($parsed | ForEach-Object { $_.name }) }
} else {
  # Expected before the first deploy (no Worker yet). But if people have already registered or voted, the list
  # must be readable: generating new HASH_SALT / STATUS_SECRET values would break their records for good.
  $used = @(Invoke-D1 'SELECT (SELECT COUNT(*) FROM artists) + (SELECT COUNT(*) FROM voters) AS n')
  if ($used.Count -ne 1 -or [int]$used[0].n -ne 0) { Stop-Setup 'Could not read the existing secrets from Cloudflare, and the database already has registrations or voters. Nothing was changed. Try again later.' }
  Write-Note 'No Worker or secrets found yet (normal before the first deploy; ignore the error above)'
}
$secrets = @{}
foreach ($name in @('HASH_SALT', 'STATUS_SECRET')) {
  if ($existing -contains $name) { Write-Ok "$name already set (kept: changing it after launch would break voter records and status links)" }
  else { $secrets[$name] = Get-RandomHex 32; Write-Ok "$name generated" }
}
$optional = @(
  @{ Name = 'TURNSTILE_SECRET'; Prompt = 'Turnstile SECRET key (blank = skip; registration and voting refuse submissions until set)' },
  @{ Name = 'RESEND_API_KEY'; Prompt = 'Resend API key (blank = skip; emails are not sent until set)' },
  @{ Name = 'FACEBOOK_APP_SECRET'; Prompt = 'Facebook App Secret (blank = skip; Facebook voting stays disabled regardless)' }
)
foreach ($o in $optional) {
  if ($existing -contains $o.Name) { Write-Ok "$($o.Name) already set (to replace: npx wrangler secret put $($o.Name) --env production)"; continue }
  $v = (Read-Secret $o.Prompt).Trim()
  if ($v) { $secrets[$o.Name] = $v; Write-Ok "$($o.Name) received" } else { Write-Note "$($o.Name) skipped" }
}

Write-Host ''
Write-Host 'Phase 2 uploads the secrets above and deploys the Worker to https://vote.lightthemic.com' -ForegroundColor White
Write-Host 'with the event in draft (registration and voting closed). The existing website and 500 Peso Challenge are not touched.' -ForegroundColor White
$go = Read-Host 'Type DEPLOY to continue'
if ($go -ne 'DEPLOY') { $secrets.Clear(); Stop-Setup 'Cancelled. Nothing was uploaded.' }

if ($secrets.Count -gt 0) {
  $tmp = Join-Path ([IO.Path]::GetTempPath()) ('ltm-' + [Guid]::NewGuid().ToString('N') + '.json')
  try {
    [IO.File]::WriteAllText($tmp, ($secrets | ConvertTo-Json -Compress), (New-Object Text.UTF8Encoding($false)))
    Invoke-WranglerVisible @('secret', 'bulk', $tmp, '--env', 'production')
    if ($LASTEXITCODE -ne 0) { throw 'Uploading secrets failed.' }
    Write-Ok "$($secrets.Count) secret(s) uploaded"
  } finally {
    if (Test-Path $tmp) {
      $len = (Get-Item $tmp).Length
      [IO.File]::WriteAllBytes($tmp, (New-Object byte[] $len))
      Remove-Item $tmp -Force
    }
    $secrets.Clear()
  }
}

Write-Step 'Deploying'
& npm run deploy:production
if ($LASTEXITCODE -ne 0) { Stop-Setup 'Deployment failed. The previous version (if any) is still live.' }
Write-Ok 'Deployed'
Write-Host ''
Write-Host 'Now run the live checks:  npm run setup:production -- -Verify' -ForegroundColor Green
