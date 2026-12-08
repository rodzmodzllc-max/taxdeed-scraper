$ErrorActionPreference = "Stop"

# --- Source permission gate (2026-10-12) ---------------------------------------
# Runs before any request or write. Fail closed: no Python, no governance
# package, or a missing / expired / denied record in data/source_permissions.csv
# stops this script with exit 3. scripts/source_permission_check.py is the CLI of
# harvesters/governance/permissions.py (the one permission decision).
$permPython = Get-Command python3 -ErrorAction SilentlyContinue
if (-not $permPython) { $permPython = Get-Command python -ErrorAction SilentlyContinue }
if (-not $permPython) {
    Write-Host "::error title=source_permission::Python not found - permission cannot be checked; stopping before any request"
    exit 3
}
& $permPython.Source (Join-Path $PSScriptRoot "source_permission_check.py") --source fl_lienhub_certificates --operation store --state FL --dataset county_held_certificates
if (0 -ne $LASTEXITCODE) {
    Write-Host "::error title=source_permission::certificate sync not permitted (see the decision above) - stopping before any request or write"
    exit 3
}
# --- end source permission gate ------------------------------------------------

# --- Three-ledger contract (2026-10-14) ----------------------------------------
# The row contract (harvesters/ledgers/records.py) and the status-file reader
# (harvesters/ledgers/health.py) are applied through scripts/ledger_gate.py, the
# same rules the Python syncs apply - never a second copy of them here. Both
# helpers fail closed: a contract that cannot be checked writes nothing, and a
# status file that cannot be read closes nothing.
function Get-LedgerPython {
    $py = Get-Command python3 -ErrorAction SilentlyContinue
    if (-not $py) { $py = Get-Command python -ErrorAction SilentlyContinue }
    if (-not $py) { throw "Python not found - the ledger contract cannot be checked; nothing is written." }
    return $py.Source
}
function Select-LedgerRows([string]$Ledger, $Rows) {
    $all = @($Rows)
    if ($all.Count -eq 0) { return }
    $tmp = [System.IO.Path]::GetTempFileName()
    try {
        $json = $all | ConvertTo-Json -Depth 6
        if ($all.Count -eq 1) { $json = "[$json]" }
        [System.IO.File]::WriteAllText($tmp, $json, [System.Text.UTF8Encoding]::new($false))
        $out = & (Get-LedgerPython) (Join-Path $PSScriptRoot "ledger_gate.py") rows --ledger $Ledger --in $tmp
        if (0 -ne $LASTEXITCODE) { throw "ledger_gate.py could not check the $Ledger rows (exit $LASTEXITCODE) - nothing is written." }
        $verdict = ($out -join "`n") | ConvertFrom-Json
        $refused = [System.Collections.Generic.HashSet[int]]::new()
        foreach ($i in @($verdict.refused)) { $refused.Add([int]$i) | Out-Null }
        if ($refused.Count -gt 0) {
            Write-Warning "Ledger contract refused $($refused.Count) of $($all.Count) row(s) that do not belong to the $Ledger ledger - nothing is written for them."
        }
        for ($i = 0; $i -lt $all.Count; $i++) {
            if (-not $refused.Contains($i)) { $all[$i] }
        }
    } finally {
        Remove-Item $tmp -ErrorAction SilentlyContinue
    }
}
function Get-LedgerCloseableCounties([string]$Ledger, [string]$StatusPath) {
    $out = & (Get-LedgerPython) (Join-Path $PSScriptRoot "ledger_gate.py") closeable --ledger $Ledger --status $StatusPath
    if (0 -ne $LASTEXITCODE) { throw "ledger_gate.py could not read $StatusPath (exit $LASTEXITCODE)" }
    return @((($out -join "`n") | ConvertFrom-Json))
}
# --- end three-ledger contract -------------------------------------------------
# --- Stored-value guard (2026-10-26) -------------------------------------------
# PostgREST's bulk upsert needs one key set per batch, so a column the list did
# not publish is sent as null - and merge-duplicates used to write that null
# over the stored value (146 FL auction rows lost their FDOR tax-roll
# `assessed`). scripts/sync_value_guard.py reads the stored rows and puts the
# stored value back wherever a blank or placeholder would replace it, or where
# field_provenance names another source of equal or higher rank
# (scripts/field_provenance.py). Fail closed: if the stored rows cannot be
# read, nothing is written.
function Protect-StoredValues([string]$Source, $Rows) {
    $all = @($Rows)
    if ($all.Count -eq 0) { return }
    $in = [System.IO.Path]::GetTempFileName()
    $out = [System.IO.Path]::GetTempFileName()
    try {
        $json = $all | ConvertTo-Json -Depth 6
        if ($all.Count -eq 1) { $json = "[$json]" }
        [System.IO.File]::WriteAllText($in, $json, [System.Text.UTF8Encoding]::new($false))
        & (Get-LedgerPython) (Join-Path $PSScriptRoot "sync_value_guard.py") --source $Source --state FL --in $in --out $out
        if (0 -ne $LASTEXITCODE) { throw "sync_value_guard.py could not guard the $Source rows (exit $LASTEXITCODE) - nothing is written." }
        $guarded = @((Get-Content $out -Raw -Encoding utf8) | ConvertFrom-Json)
        if ($guarded.Count -ne $all.Count) { throw "sync_value_guard.py returned $($guarded.Count) of $($all.Count) rows - nothing is written." }
        $guarded
    } finally {
        Remove-Item $in, $out -ErrorAction SilentlyContinue
    }
}
# --- end stored-value guard ----------------------------------------------------
# --- Write only what changed (2026-10-26) --------------------------------------
# Every run used to upsert every harvested row again, changed or not: each
# UPDATE bumps updated_at (properties_touch) and leaves a dead tuple, and one
# run rewrote ~15,770 rows in ten minutes on 2026-10-26 (production overload).
# scripts/write_diff_filter.py applies scripts/write_diff.py's one rule - a row
# whose stored copy already holds the same values is not sent - never a second
# copy of it here. Fail OPEN: if the filter cannot run or the stored rows cannot
# be read, every row is sent, exactly as before. Only the upsert uses the result;
# close-out decides on what was harvested, never on what was written.
function Select-ChangedRows([string]$Source, $Rows) {
    $all = @($Rows)
    if ($all.Count -eq 0) { return }
    $in = [System.IO.Path]::GetTempFileName()
    $out = [System.IO.Path]::GetTempFileName()
    try {
        $json = $all | ConvertTo-Json -Depth 6
        if ($all.Count -eq 1) { $json = "[$json]" }
        [System.IO.File]::WriteAllText($in, $json, [System.Text.UTF8Encoding]::new($false))
        & (Get-LedgerPython) (Join-Path $PSScriptRoot "write_diff_filter.py") --state FL --source $Source --in $in --out $out
        if (0 -ne $LASTEXITCODE) {
            Write-Warning "write_diff_filter.py exited $LASTEXITCODE - sending all $($all.Count) $Source row(s) (fail open)."
            return $all
        }
        return @((Get-Content $out -Raw -Encoding utf8) | ConvertFrom-Json)
    } catch {
        Write-Warning "Unchanged-row filter failed ($($_.Exception.Message)) - sending all $($all.Count) $Source row(s) (fail open)."
        return $all
    } finally {
        Remove-Item $in, $out -ErrorAction SilentlyContinue
    }
}
# --- end write only what changed -----------------------------------------------


# Pushes harvest_certificates.json (produced by
# harvest_lienhub_certificates.ps1) into the same `properties` table as the
# deed/LAFT sync, with source='certificate'.
#
# REQUIRES schema-v4-certificates.sql to have been run against Supabase once
# first (adds certificate_no/tax_year/issued_date/expiration_date/
# interest_rate columns + 'certificate' to the source check constraint - see
# repo root). If that hasn't been run yet, every upsert below will fail with
# a "column does not exist" or check-constraint error - that failure is
# contained to this one job and does not touch the deed/LAFT sync.
#
# Same safe-merge design as sync-harvest-to-supabase.ps1: only sends columns
# this harvester actually knows, so re-syncing never clobbers hand research.
#
# Phase 23B: after the upsert, reconciles certificates that dropped off a
# COMPLETE county's LienHub listing - see
# claude/phase-23a-certificate-reconciliation-design.md. This is
# deliberately NOT the same shape as sync-harvest-to-supabase.ps1's deed
# reconciliation (which has no per-county completeness gate at all): a
# certificate is only ever flipped to notfound if
# harvest_lienhub_certificates.ps1 positively marked that specific county
# COMPLETE this run (see that script's own header comment for exactly what
# "COMPLETE" requires). A county that failed, timed out, hit LienHub's
# documented WAF block, or returned a malformed/partial response is
# INCOMPLETE and is never reconciled - its existing active certificates are
# left exactly as they were, even though they're absent from this run's
# (partial) harvest output. Certificates have a documented, recurring
# partial-failure mode that the deed pipeline's whole-run "missing = gone"
# pattern would not handle safely, which is why this isn't a blind copy of
# that step.
#
# Run harvest_lienhub_certificates.ps1 first, then this.

$here = $PSScriptRoot
$jsonPath = Join-Path $here "../out/harvest_certificates.json"
$statusPath = Join-Path $here "../out/harvest_certificates_status.json"

$supabaseUrl = $env:SUPABASE_URL
$serviceRoleKey = $env:SUPABASE_SERVICE_KEY

# --------------------------------------------------------------------------
# Supabase's new `sb_secret_...` keys are REFUSED on any request whose
# User-Agent looks like a browser - their docs are explicit that the check
# "matches on the User-Agent header". PowerShell's Invoke-RestMethod sends a
# default UA that begins "Mozilla/5.0 ...  PowerShell/7.x", so Supabase reads
# every call in this script as coming from a browser and answers:
#
#   { "message": "Forbidden use of secret API key in browser",
#     "hint": "Secret API keys can only be used in a protected environment
#              and should never be used in a browser. ..." }
#
# That is what broke the whole pipeline on 2026-09-15: run #140 succeeded at
# 12:38, #141 failed at 13:10, and every deeds/certificate/LAFT sync since has
# failed the same way with no code change on our side. The legacy service_role
# JWT had no such check, so the breakage dates from the switch to a secret key,
# not from anything this repo did.
#
# Every Supabase call below therefore passes an explicit, honest,
# non-browser User-Agent. This is not evading a control - the control exists
# to stop secret keys being used from real browsers, and this is a CI job on a
# GitHub runner. Naming the tool plainly is what the header is for.
$SupabaseUserAgent = "taxdeed-scraper/1.0 (+https://github.com/rodzmodzllc-max/taxdeed-scraper; GitHub Actions)"
if ([string]::IsNullOrWhiteSpace($supabaseUrl) -or [string]::IsNullOrWhiteSpace($serviceRoleKey)) {
throw "SUPABASE_URL / SUPABASE_SERVICE_KEY environment variables are not set - check the workflow's secrets."
}

$headers = @{
"apikey" = $serviceRoleKey
"Authorization" = "Bearer $serviceRoleKey"
"Content-Type" = "application/json"
"Prefer" = "resolution=merge-duplicates,return=minimal"
}
$batchSize = 40

function ConvertTo-IsoDateFlexible($s) {
if ([string]::IsNullOrWhiteSpace($s)) { return $null }
$formats = @("MM/dd/yyyy", "yyyy-MM-dd", "M/d/yyyy")
foreach ($fmt in $formats) {
try { return ([datetime]::ParseExact($s.Trim(), $fmt, $null)).ToString("yyyy-MM-dd") } catch {}
}
try { return ([datetime]$s).ToString("yyyy-MM-dd") } catch {}
return $null
}

function ToNum($s) {
if ($null -eq $s -or [string]::IsNullOrWhiteSpace([string]$s)) { return $null }
# The whole cell is one figure, or there is none (harvesters/money.py).
$m = [regex]::Match(([string]$s).Trim(), '^\$?\s*((?:[0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)(?:\.[0-9]*)?|\.[0-9]+)\s*\**$')
if ($m.Success) { return [double]($m.Groups[1].Value -replace ',', '') }
return $null
}

# ---- Load and shape this run's harvested rows ----
# A missing or empty harvest_certificates.json is NOT treated as fatal: a
# run where every LienHub county is confirmed COMPLETE with zero results is
# a legitimate outcome (see the harvester's own header comment), and
# reconciliation below still needs to run in that case - it's the whole
# reason a previously-active certificate in a now-confirmed-empty county
# should be reconciled. Only "harvest ran, produced rows, but every single
# one was unusable" (missing case_no) is still treated as a hard failure,
# same as before this phase.
$rows = @()
if (Test-Path $jsonPath) {
$harvest = Get-Content $jsonPath -Raw | ConvertFrom-Json
if ($harvest -and $harvest.Count -gt 0) {
$skipped = 0
foreach ($p in @($harvest)) {
if ([string]::IsNullOrWhiteSpace($p.case_no)) { $skipped++; continue }

# `address` and `bid` are both NOT NULL on the properties table with no
# DB default (same constraint the LAFT sync hit) - LienHub usually
# publishes a property_address, but fall back the same way LAFT does so
# a missing address never becomes a failed insert.
$addr = $p.address
# The placeholder names the ACCOUNT (the parcel); case_no is the certificate
# key '<tax year>-<cert #>' since 2026-10-29 (sync_value_guard recognises both).
if ([string]::IsNullOrWhiteSpace($addr)) { $addr = if ([string]::IsNullOrWhiteSpace($p.parcel)) { "Account $($p.case_no)" } else { "Account $($p.parcel)" } }

$bidVal = ToNum $p.bid
if ($null -eq $bidVal) { $bidVal = 0 }

$rows += [ordered]@{
source = "certificate"
county = $p.county
case_no = $p.case_no
certificate_no = $p.certificate_no
tax_year = $p.tax_year
issued_date = ConvertTo-IsoDateFlexible $p.issued_date
expiration_date = ConvertTo-IsoDateFlexible $p.expiration_date
bid = $bidVal
address = $addr
owner_name = if ([string]::IsNullOrWhiteSpace($p.owner_name)) { $null } else { $p.owner_name }
parcel = if ([string]::IsNullOrWhiteSpace($p.parcel)) { $null } else { $p.parcel }
assessed = ToNum $p.assessed
interest_rate = ToNum ([string]$p.interest_rate -replace '%\s*$', '')
url_auction = $p.url_auction
# Phase 72: harvest_lienhub_certificates.ps1 sets url_auction to LienHub's
# county-held certificate LIST for the county - a county page where the
# certificate can be found, not a per-certificate page - so 'county'
# whenever a URL is present (migration 013).
url_auction_kind = if ([string]::IsNullOrWhiteSpace($p.url_auction)) { $null } else { "county" }
# On the county-held list this run => listed (2026-10-26). Without status in
# the payload a certificate marked notfound by an earlier run and listed again
# stayed notfound forever - the same defect sync-harvest-to-supabase.ps1 fixed
# for deeds (run #181). The re-listed row also sheds its delisted_at.
status = "active"
delisted_at = $null
}
}

# De-duplicate on (county, case_no) - the same conflict target used by the
# upsert below (on_conflict=source,county,case_no). LienHub occasionally
# lists the same certificate more than once in a single county's export
# (e.g. a re-offered certificate, or a duplicate row in the source list).
# Postgres's `ON CONFLICT DO UPDATE` rejects a batch that would update the
# same row twice in one statement ("ON CONFLICT DO UPDATE command cannot
# affect row a second time"), which failed the entire sync job 100% of the
# time this bug was present - not just the duplicated rows. Keep the
# last-seen row per key (harvest order), matching the sync's own
# safe-merge/upsert semantics elsewhere.
$deduped = [ordered]@{}
foreach ($r in $rows) {
$key = "$($r.county)|$($r.case_no)"
$deduped[$key] = $r
}
$dupeCount = $rows.Count - $deduped.Count
$rows = @($deduped.Values)
if ($dupeCount -gt 0) {
Write-Output "De-duplicated $dupeCount row(s) sharing a (county, case_no) key with another row in this harvest."
}

# Every row must belong to the LIENS_CERTIFICATES ledger and pass its record
# contract (scripts/ledger_gate.py): a certificate row never carries a
# property-sale result.
$rows = @(Select-LedgerRows "LIENS_CERTIFICATES" $rows)
if ($rows.Count -eq 0) { throw "Every harvested row was missing case_no - nothing to sync." }
Write-Output "Prepared $($rows.Count) certificates ($skipped skipped for missing case_no)."
# A blank cell or the "Account <case>" / 0 placeholder never erases a stored value.
$rows = @(Protect-StoredValues "certificate" $rows)
} else {
Write-Output "harvest_certificates.json is empty - nothing to upsert this run."
}
} else {
Write-Output "No harvest_certificates.json - harvester found nothing to upsert this run."
}

# ---- Upsert whatever was harvested (unconditional, always safe - this step
# only ever adds or refreshes rows, never removes data) ----
if ($rows.Count -gt 0) {
# Only new / changed rows are upserted; $rows (everything harvested) still
# drives the reconciliation below.
$writeRows = @(Select-ChangedRows "certificate" $rows)
# Preferred conflict target once 004_widen_unique_constraint_for_state.sql
# has been run (adds `state` to the unique key so FL/TX same-named counties
# can't collide on one upserted row - see that migration's header comment).
# Falls back to the old narrower target below if that migration hasn't run
# yet against this Supabase project - independent of, and checked before,
# the existing schema-v4-certificates.sql diagnostic below.
$endpoint = "$supabaseUrl/rest/v1/properties?on_conflict=state,source,county,case_no"
$fallbackEndpoint = "$supabaseUrl/rest/v1/properties?on_conflict=source,county,case_no"
$useFallback = $false

$sent = 0
for ($i = 0; $i -lt $writeRows.Count; $i += $batchSize) {
$batch = @($writeRows[$i..([math]::Min($i + $batchSize - 1, $writeRows.Count - 1))])
$json = $batch | ConvertTo-Json -Depth 5
if ($batch.Count -eq 1) { $json = "[$json]" }
$body = [System.Text.Encoding]::UTF8.GetBytes($json)
try {
if ($useFallback) {
Invoke-RestMethod -Uri $fallbackEndpoint -Method Post -Headers $headers -Body $body -UserAgent $SupabaseUserAgent | Out-Null
} else {
try {
Invoke-RestMethod -Uri $endpoint -Method Post -Headers $headers -Body $body -UserAgent $SupabaseUserAgent | Out-Null
} catch {
$detail = "$($_.ErrorDetails.Message) $($_.Exception.Message)"
if ($detail -match '42P10|no unique or exclusion constraint') {
Write-Warning "State-aware unique constraint not found yet (004_widen_unique_constraint_for_state.sql not run against production?) - falling back to the older (source, county, case_no) conflict target for the rest of this run."
$useFallback = $true
Invoke-RestMethod -Uri $fallbackEndpoint -Method Post -Headers $headers -Body $body -UserAgent $SupabaseUserAgent | Out-Null
} else {
throw
}
}
}
$sent += $batch.Count
Write-Output " synced $sent / $($writeRows.Count)"
} catch {
Write-Output "SYNC FAILED on batch starting at row $i - most likely schema-v4-certificates.sql hasn't been run against this Supabase project yet."
Write-Output "Error: $($_.Exception.Message)"
throw
}
}

Write-Output "Done. $sent of $($rows.Count) certificates upserted to Supabase ($($rows.Count - $writeRows.Count) unchanged, not rewritten)."
Write-Output "Counties covered: $((($rows | ForEach-Object { $_.county }) | Select-Object -Unique).Count)"
} else {
Write-Output "Nothing to upsert this run."
}

# ---- Reconcile certificates absent from a COMPLETE county's harvest ----
# See the file header and claude/phase-23a-certificate-reconciliation-design.md.
# A county only participates if harvest_certificates_status.json explicitly
# marks it COMPLETE this run; the file's absence, or any parse failure,
# fails CLOSED (zero counties eligible), never open.
$completeCounties = [System.Collections.Generic.HashSet[string]]::new()
if (Test-Path $statusPath) {
try {
# The ledger health reader decides which counties may reconcile (see
# sync-harvest-to-supabase.ps1's identical step).
foreach ($c in (Get-LedgerCloseableCounties "LIENS_CERTIFICATES" $statusPath)) { $completeCounties.Add([string]$c) | Out-Null }
Write-Output "Reconciliation-eligible (COMPLETE) counties this run: $($completeCounties.Count)"
} catch {
Write-Warning "harvest_certificates_status.json could not be parsed - skipping reconciliation entirely this run (fail closed): $($_.Exception.Message)"
$completeCounties.Clear()
}
} else {
Write-Output "No harvest_certificates_status.json found - skipping reconciliation entirely this run (fail closed: no county can be assumed complete without explicit confirmation)."
}

if ($completeCounties.Count -gt 0) {
# Harvested identity keys this run, scoped strictly per COMPLETE county -
# a case_no is only ever used to keep a row alive within its own county's
# reconciliation, matching the (state, source, county, case_no) identity
# the upsert itself already uses as its conflict target.
$harvestedKeysByCounty = @{}
# Accounts (parcels) listed this run per COMPLETE county: a stored row keyed on
# an account that is still listed is a row of the old one-row-per-parcel key
# (before 2026-10-29), superseded by its certificate-keyed rows - closed, never
# marked notfound (its certificates are still on the list).
$harvestedParcelsByCounty = @{}
foreach ($r in $rows) {
if (-not $completeCounties.Contains([string]$r.county)) { continue }
if (-not $harvestedKeysByCounty.ContainsKey($r.county)) {
$harvestedKeysByCounty[$r.county] = [System.Collections.Generic.HashSet[string]]::new()
}
$harvestedKeysByCounty[$r.county].Add([string]$r.case_no) | Out-Null
if (-not $harvestedParcelsByCounty.ContainsKey($r.county)) {
$harvestedParcelsByCounty[$r.county] = [System.Collections.Generic.HashSet[string]]::new()
}
if (-not [string]::IsNullOrWhiteSpace([string]$r.parcel)) { $harvestedParcelsByCounty[$r.county].Add([string]$r.parcel) | Out-Null }
}

$encodedCounties = ($completeCounties | ForEach-Object { [uri]::EscapeDataString($_) }) -join ","
# Only LienHub's own rows (source_id fl_lienhub_certificates, or unset on a row
# written before migration 017's backfill): a COMPLETE LienHub county read says
# nothing about a certificate another source lists (2026-10-26: the Sarasota Tax
# Collector's own county-held list, scripts/sync_sarasota_certificates.py).
$activeUrl = "$supabaseUrl/rest/v1/properties?state=eq.FL&source=eq.certificate&status=eq.active&county=in.($encodedCounties)&or=(source_id.is.null,source_id.eq.fl_lienhub_certificates)&select=id,county,case_no&limit=5000"
$activeRows = Invoke-RestMethod -Uri $activeUrl -Method Get -Headers $headers -UserAgent $SupabaseUserAgent

$staleIds = @()
$supersededIds = @()
foreach ($ar in $activeRows) {
# Defense in depth: re-check county membership even though the query
# above already filters on it, so a future query-shape change can't
# silently widen what gets reconciled without this check also changing.
if (-not $completeCounties.Contains([string]$ar.county)) { continue }
$keysForCounty = $harvestedKeysByCounty[$ar.county]
$stillListed = $keysForCounty -and $keysForCounty.Contains([string]$ar.case_no)
if ($stillListed) { continue }
$parcelsForCounty = $harvestedParcelsByCounty[$ar.county]
if ($parcelsForCounty -and $parcelsForCounty.Contains([string]$ar.case_no)) { $supersededIds += $ar.id }
else { $staleIds += $ar.id }
}

if ($supersededIds.Count -gt 0) {
Write-Output "Closing $($supersededIds.Count) account-keyed certificate row(s) superseded by this run's per-certificate rows..."
$supHeaders = $headers.Clone()
$supHeaders["Prefer"] = "return=minimal"
$supBody = [System.Text.Encoding]::UTF8.GetBytes('{"status":"closed"}')
for ($i = 0; $i -lt $supersededIds.Count; $i += $batchSize) {
$idBatch = $supersededIds[$i..([math]::Min($i + $batchSize - 1, $supersededIds.Count - 1))]
$patchUrl = "$supabaseUrl/rest/v1/properties?id=in.(" + ($idBatch -join ",") + ")"
Invoke-RestMethod -Uri $patchUrl -Method Patch -Headers $supHeaders -Body $supBody -UserAgent $SupabaseUserAgent | Out-Null
}
}

if ($staleIds.Count -gt 0) {
Write-Output "Marking $($staleIds.Count) certificate(s) notfound (absent from a COMPLETE county harvest this run)..."
$patchHeaders = $headers.Clone()
$patchHeaders["Prefer"] = "return=minimal"
# Only status is ever written here - every other field (owner_name,
# assessed, interest_rate, notes, favorites, hidden, etc.) is left exactly
# as it was, same discipline as the upsert step above.
# Phase 27: production `properties` has no `outcome` column (confirmed live
# via Phase 26's forensic audit - see claude/phase-26-production-schema-
# forensic-audit.md and claude/phase-27-certificate-reconciliation-schema-
# truth-redesign.md), so this PATCH writes status only. This isn't a loss of
# information: `gone_since` is already database-managed - a BEFORE UPDATE
# trigger (`properties_gone_since` -> `track_gone_since()`) stamps it the
# moment `status` transitions into ('dropped','sold','notfound') and clears
# it if a row ever transitions back out, with no `source` filter, so it
# fires identically for certificate rows without this script writing it.
# `outcome` was never more than a same-PATCH narrative annotation ("no
# longer listed") layered on top of that transition - LienHub's
# county-held-liens listing only ever exposes currently-available
# certificates, never a redemption/removal reason, so there was never a
# confirmed fact for it to record beyond what `status=notfound` (plus the
# trigger-stamped `gone_since`) already captures. Do not resurrect `outcome`
# or add a replacement narrative field here without a real production
# column to back it - see Phase 14D's independent finding that this field
# was deliberately deferred, not merely unimplemented.
$patchBody = [System.Text.Encoding]::UTF8.GetBytes('{"status":"notfound"}')
for ($i = 0; $i -lt $staleIds.Count; $i += $batchSize) {
$idBatch = $staleIds[$i..([math]::Min($i + $batchSize - 1, $staleIds.Count - 1))]
$patchUrl = "$supabaseUrl/rest/v1/properties?id=in.(" + ($idBatch -join ",") + ")"
Invoke-RestMethod -Uri $patchUrl -Method Patch -Headers $patchHeaders -Body $patchBody -UserAgent $SupabaseUserAgent | Out-Null
}
Write-Output "Done reconciling stale certificates."
} else {
Write-Output "No stale active certificates to reconcile in this run's COMPLETE counties."
}
} else {
Write-Output "Zero COMPLETE counties this run - reconciliation skipped entirely (nothing marked notfound)."
}
