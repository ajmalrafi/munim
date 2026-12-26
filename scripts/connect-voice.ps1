# Run after npm start. This never submits contacts or calls a model.
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)
$project = 'munim-voice-hooks'
$config = Get-Content "$project/.vercel/project.json" -Raw | ConvertFrom-Json
if ($config.projectName -ne $project) { throw 'Link the callback project with the Vercel CLI first.' }

function Get-VoiceTunnel {
    try { return (Invoke-RestMethod 'http://127.0.0.1:20241/quicktunnel' -TimeoutSec 2).hostname }
    catch { return $null }
}

# Never expose the dashboard through the tunnel.
function Assert-VoicePort {
    param([string]$Origin)
    foreach ($path in @('/config','/voice/record_quote','/voice/get_lowest_live_quote')) {
        $expected = if ($path -eq '/config') {404} else {401}
        $status = 0
        try {
            $status = (Invoke-WebRequest "$Origin$path" -UseBasicParsing -MaximumRedirection 0 -TimeoutSec 6).StatusCode
        } catch {
            if ($_.Exception.Response) { $status = [int]$_.Exception.Response.StatusCode }
        }
        if ($status -ne $expected) { throw "Expected callback-only server at $Origin$path. Received HTTP $status. Check npm start and VOICE_CALLBACK_PORT=4175." }
    }
}

Assert-VoicePort 'http://127.0.0.1:4175'
$hostnameValue = Get-VoiceTunnel
if (!$hostnameValue) {
    $process = Start-Process -FilePath (Get-Command cloudflared.exe).Source -WindowStyle Hidden -PassThru -ArgumentList 'tunnel --no-autoupdate --metrics 127.0.0.1:20241 --url http://127.0.0.1:4175'
    for ($i=0; $i -lt 30 -and !$hostnameValue -and !$process.HasExited; $i++) {
        Start-Sleep -Seconds 1
        $hostnameValue = Get-VoiceTunnel
    }
    Start-Sleep -Seconds 5
}
if ($hostnameValue -notmatch '^[a-z0-9-]+\.trycloudflare\.com$') { throw 'No Cloudflare Quick Tunnel on the dedicated metrics port.' }
$origin = "https://$hostnameValue"
Assert-VoicePort $origin
$state = "$project/.vercel/last-backend"
if ((Test-Path $state) -and (Get-Content $state -Raw).Trim() -eq $origin) {
    Write-Output 'The callback project already points to this tunnel.'
    exit 0
}
$env:VERCEL_TELEMETRY_DISABLED = '1'
npx.cmd --yes vercel@69.10.0 deploy --cwd $project --prod --yes --env "MUNIM_BACKEND=$origin"
if ($LASTEXITCODE -ne 0) { throw 'Callback deployment failed.' }
Set-Content $state $origin -Encoding ascii
