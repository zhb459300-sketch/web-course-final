# Push existing commits only. No automatic commit, force push, reset or history rewrite.
[CmdletBinding()]
param(
    [ValidateRange(1, 5)][int]$Attempts = 3,
    [ValidateRange(15, 120)][int]$TimeoutSeconds = 45
)
$ErrorActionPreference = 'Stop'
$repoPath = Split-Path $PSScriptRoot -Parent
Push-Location -LiteralPath $repoPath
try {
    $branch = & git branch --show-current
    if ($LASTEXITCODE -ne 0 -or $branch -ne 'main') {
        throw 'Switch to main before synchronizing. This script does not change branches.'
    }
    $remote = & git remote get-url origin
    if ($LASTEXITCODE -ne 0 -or $remote -ne 'https://github.com/zhb459300-sketch/web-course-final.git') {
        throw 'Unexpected origin URL; check the repository configuration.'
    }
    for ($attempt = 1; $attempt -le $Attempts; $attempt++) {
        Write-Host "GitHub push: attempt $attempt/$Attempts"
        $info = New-Object System.Diagnostics.ProcessStartInfo
        $info.FileName = (Get-Command git.exe).Source
        $info.Arguments = '-c http.version=HTTP/1.1 -c http.lowSpeedLimit=100 -c http.lowSpeedTime=20 push --porcelain origin main'
        if ($attempt -gt 1) {
            # Resolve afresh, for this process only. Git still verifies github.com's TLS certificate.
            try {
                $answers = foreach ($resolver in @('1.1.1.1','8.8.8.8')) {
                    Resolve-DnsName github.com -Server $resolver -Type A -DnsOnly -QuickTimeout -ErrorAction SilentlyContinue |
                        Where-Object IPAddress
                }
                $answer = $null
                foreach ($candidate in ($answers | Sort-Object IPAddress -Unique)) {
                    $candidateAddress = $null
                    if (-not [System.Net.IPAddress]::TryParse($candidate.IPAddress,[ref]$candidateAddress)) { continue }
                    if ($candidateAddress.AddressFamily -ne [System.Net.Sockets.AddressFamily]::InterNetwork) { continue }
                    $httpCode = & curl.exe -sS -o NUL -w '%{http_code}' --connect-timeout 3 --max-time 4 --resolve "github.com:443:$candidateAddress" https://github.com/ 2>$null
                    if ($LASTEXITCODE -eq 0 -and $httpCode -eq '200') { $answer=$candidate; break }
                }
                $parsedAddress = $null
                if ($answer -and [System.Net.IPAddress]::TryParse($answer.IPAddress, [ref]$parsedAddress) -and
                    $parsedAddress.AddressFamily -eq [System.Net.Sockets.AddressFamily]::InterNetwork) {
                    Write-Host "Trying a freshly resolved GitHub endpoint: $parsedAddress"
                    $info.Arguments = "-c http.curloptResolve=github.com:443:$parsedAddress " + $info.Arguments
                }
            } catch {
                Write-Warning 'Alternative DNS unavailable; retaining normal name resolution.'
            }
        }
        $info.WorkingDirectory = $repoPath
        $info.UseShellExecute = $false
        $info.CreateNoWindow = $true
        $info.RedirectStandardOutput = $true
        $info.RedirectStandardError = $true
        $info.EnvironmentVariables['GIT_TERMINAL_PROMPT'] = '0'
        $info.EnvironmentVariables['GCM_INTERACTIVE'] = 'Never'
        $process = New-Object System.Diagnostics.Process
        $process.StartInfo = $info
        try {
            [void]$process.Start()
            $stdout = $process.StandardOutput.ReadToEndAsync()
            $stderr = $process.StandardError.ReadToEndAsync()
            if (-not $process.WaitForExit($TimeoutSeconds * 1000)) {
                # Terminate only the process tree created for this push.
                & taskkill.exe /PID $process.Id /T /F 2>&1 | Out-Null
                $process.WaitForExit()
                $message = "Network operation exceeded $TimeoutSeconds seconds."
            } else {
                $process.WaitForExit()
                $output = $stdout.GetAwaiter().GetResult()
                $message = $stderr.GetAwaiter().GetResult()
                if ($output) { Write-Host $output.Trim() }
                if ($process.ExitCode -eq 0) {
                    if ($message) { Write-Host $message.Trim() }
                    Write-Host 'GitHub synchronization completed.'
                    exit 0
                }
                # Retry transport failures only. Permissions/history failures need a real fix.
                if ($message -notmatch '(?i)could not resolve|failed to connect|connection.*(reset|closed|timed out)|recv failure|send failure|RPC failed|timed out|operation too slow|remote end hung up|unable to access.*(502|503|504)') {
                    throw "Push failed; automatic retry stopped: $message"
                }
            }
            Write-Warning $message.Trim()
        } finally {
            $process.Dispose()
        }
        if ($attempt -lt $Attempts) { Start-Sleep -Seconds ([Math]::Min(2 * $attempt, 6)) }
    }
    throw 'GitHub is still unreachable. Local commits are preserved; rerun this script when connectivity recovers.'
} finally {
    Pop-Location
}
