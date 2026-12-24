param([Parameter(Mandatory=$true)][string]$ProductDir)
$ErrorActionPreference='Stop'
$utf8=New-Object System.Text.UTF8Encoding($false)
$cache=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Prota'
[IO.Directory]::CreateDirectory($cache) | Out-Null
$statusFile=Join-Path $cache ('launch-'+[Guid]::NewGuid().ToString('N')+'.json')
$log=Join-Path $cache 'launcher.log'
$outLog=Join-Path $cache 'launcher-output.log'
$errLog=Join-Path $cache 'launcher-error.log'
$portalDir=Join-Path $ProductDir 'portal'
$noOpen=($env:PROTA_NO_OPEN -eq '1')
$testUi=($env:PROTA_LAUNCHER_TEST_UI -eq '1')

$allowedFiles=@{
    '/'                 = @('launch.html', 'text/html; charset=utf-8')
    '/launch.html'      = @('launch.html', 'text/html; charset=utf-8')
    '/launch.css'       = @('launch.css', 'text/css; charset=utf-8')
    '/launch.js'        = @('launch.js', 'application/javascript; charset=utf-8')
    '/ui/tokens.css'    = @('ui\tokens.css', 'text/css; charset=utf-8')
    '/ui/components.css'= @('ui\components.css', 'text/css; charset=utf-8')
    '/favicon.svg'      = @('favicon.svg', 'image/svg+xml')
}

$script:snapshot=@{
    state   = 'preparing'
    step    = 1
    title   = '正在启动 Prota'
    detail  = '正在检查运行环境…'
    url     = $null
    logTail = ''
    logPath = $outLog
}
$script:lastClientPoll=[DateTime]::MinValue
$script:retryRequested=$false

function Read-LogTail([string[]]$paths, [int]$maxBytes=4096) {
    $chunks=New-Object System.Collections.Generic.List[string]
    foreach ($p in $paths) {
        if (!(Test-Path -LiteralPath $p)) { continue }
        try {
            $fs=[IO.File]::Open($p, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::ReadWrite)
            try {
                if ($fs.Length -le 0) { continue }
                $start=[Math]::Max([int64]0, $fs.Length - $maxBytes)
                [void]$fs.Seek($start, [IO.SeekOrigin]::Begin)
                $buf=New-Object byte[] ($fs.Length - $start)
                $read=$fs.Read($buf, 0, $buf.Length)
                if ($read -gt 0) {
                    $text=$utf8.GetString($buf, 0, $read)
                    if ($start -gt 0) {
                        $nl=$text.IndexOf("`n")
                        if ($nl -ge 0) { $text=$text.Substring($nl + 1) }
                    }
                    if ($text.Trim()) { [void]$chunks.Add($text.TrimEnd()) }
                }
            } finally { $fs.Dispose() }
        } catch { }
    }
    return ($chunks -join "`n")
}

function Send-HttpResponse($stream, [string]$status, [string]$contentType, [byte[]]$body) {
    $header="HTTP/1.1 $status`r`nContent-Type: $contentType`r`nContent-Length: $($body.Length)`r`nCache-Control: no-store`r`nConnection: close`r`n`r`n"
    $headerBytes=[Text.Encoding]::ASCII.GetBytes($header)
    $stream.Write($headerBytes, 0, $headerBytes.Length)
    if ($body.Length -gt 0) { $stream.Write($body, 0, $body.Length) }
    $stream.Flush()
}

function Service-PendingHttpRequests($listener) {
    while ($listener.Pending()) {
        $client=$listener.AcceptTcpClient()
        try {
            $client.ReceiveTimeout=500
            $client.SendTimeout=1000
            $stream=$client.GetStream()
            $reader=New-Object IO.StreamReader($stream, [Text.Encoding]::ASCII, $false, 1024, $true)
            $requestLine=$reader.ReadLine()
            if ([string]::IsNullOrWhiteSpace($requestLine)) { continue }
            $parts=$requestLine.Split(' ')
            $method=$parts[0]
            $rawPath=if ($parts.Length -gt 1) { $parts[1] } else { '/' }
            $pathOnly=$rawPath.Split('?')[0]

            if ($method -eq 'GET' -and $pathOnly -eq '/api/status') {
                $script:lastClientPoll=Get-Date
                $script:snapshot.logTail=Read-LogTail @($outLog, $errLog)
                $json=($script:snapshot | ConvertTo-Json -Compress)
                Send-HttpResponse $stream '200 OK' 'application/json; charset=utf-8' ($utf8.GetBytes($json))
            } elseif ($method -eq 'POST' -and $pathOnly -eq '/api/retry') {
                $script:retryRequested=$true
                Send-HttpResponse $stream '200 OK' 'application/json; charset=utf-8' ($utf8.GetBytes('{"ok":true}'))
            } elseif ($method -eq 'GET' -and $allowedFiles.ContainsKey($pathOnly)) {
                $entry=$allowedFiles[$pathOnly]
                $filePath=Join-Path $portalDir $entry[0]
                if (Test-Path -LiteralPath $filePath) {
                    $bytes=[IO.File]::ReadAllBytes($filePath)
                    Send-HttpResponse $stream '200 OK' $entry[1] $bytes
                } else {
                    Send-HttpResponse $stream '404 Not Found' 'text/plain; charset=utf-8' ($utf8.GetBytes('Not Found'))
                }
            } else {
                Send-HttpResponse $stream '404 Not Found' 'text/plain; charset=utf-8' ($utf8.GetBytes('Not Found'))
            }
        } catch { } finally { $client.Close() }
    }
}

$listener=New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, 0)
$listener.Start()
$bootPort=$listener.LocalEndpoint.Port
$launchUrl="http://127.0.0.1:$bootPort/"
$browserOpened=$false
$previousWebUiEnv=$env:PROTA_LAUNCHER_WEB_UI
$env:PROTA_LAUNCHER_WEB_UI='1'

try {
    do {
        $script:retryRequested=$false
        $script:snapshot.state='preparing'
        $script:snapshot.step=1
        $script:snapshot.title='正在准备 Prota'
        $script:snapshot.detail='正在准备基础组件…'
        $script:snapshot.url=$null

        Remove-Item -LiteralPath $statusFile -ErrorAction SilentlyContinue
        $worker=Join-Path $ProductDir 'scripts\bootstrap-windows.ps1'
        $args='-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "'+$worker+'" "'+$ProductDir.TrimEnd('\')+'" "'+$statusFile+'"'
        $process=Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -ArgumentList $args -WindowStyle Hidden -PassThru -RedirectStandardOutput $outLog -RedirectStandardError $errLog
        $null=$process.Handle
        $failure=$null
        $portalUrl=$null
        $windowRecorded=$false

        while (!$process.HasExited) {
            Service-PendingHttpRequests $listener
            if (Test-Path -LiteralPath $statusFile) {
                try {
                    $state=[IO.File]::ReadAllText($statusFile) | ConvertFrom-Json
                    if ($state.step) { $script:snapshot.step=[int]$state.step }
                    if ($state.title) { $script:snapshot.title=[string]$state.title }
                    if ($null -ne $state.detail) { $script:snapshot.detail=[string]$state.detail }
                    if ($state.url) { $portalUrl=[string]$state.url }
                    if ($state.state -eq 'error') { $failure=$state.detail }
                    if ($state.show -and !$windowRecorded) {
                        $windowRecorded=$true
                        if ($testUi) {
                            [IO.File]::WriteAllText($statusFile+'.ui', 'visible')
                        } elseif (!$noOpen -and !$browserOpened) {
                            Start-Process $launchUrl
                            $browserOpened=$true
                        }
                    }
                } catch { }
            }
            Start-Sleep -Milliseconds 60
            $process.Refresh()
        }
        $process.WaitForExit()

        if (Test-Path -LiteralPath $statusFile) {
            try {
                $state=[IO.File]::ReadAllText($statusFile) | ConvertFrom-Json
                if ($state.url) { $portalUrl=[string]$state.url }
                if ($state.state -eq 'error') { $failure=$state.detail }
            } catch { }
        }
        $exitCode=$process.ExitCode
        $process.Dispose()

        if ($exitCode -eq 0 -and !$failure) {
            if (!$portalUrl) {
                $port=if ($env:READIFY_PORT) { $env:READIFY_PORT } else { '8080' }
                $portalUrl="http://127.0.0.1:$port/portal/index.html"
            }
            $script:snapshot.state='ready'
            $script:snapshot.step=4
            $script:snapshot.title='正在进入工作台'
            $script:snapshot.detail='本机服务已就绪。'
            $script:snapshot.url=$portalUrl

            if (!$noOpen -and !$testUi) {
                $hasRecentClient=(((Get-Date) - $script:lastClientPoll).TotalSeconds -le 2.5)
                if ($hasRecentClient) {
                    $deadline=(Get-Date).AddSeconds(2.5)
                    while ((Get-Date) -lt $deadline) {
                        Service-PendingHttpRequests $listener
                        Start-Sleep -Milliseconds 50
                    }
                } else {
                    Start-Process $portalUrl
                }
            }
            break
        }

        if (!$failure) { $failure='请检查网络连接和产品文件夹写入权限后重试。' }
        [IO.File]::WriteAllText($log, $failure+[Environment]::NewLine+'Output: '+$outLog+[Environment]::NewLine+'Errors: '+$errLog)
        if ($testUi) { exit 1 }

        $script:snapshot.state='error'
        $script:snapshot.title='启动未完成'
        $script:snapshot.detail=$failure
        $script:snapshot.logPath=$log

        if (!$noOpen -and (!$browserOpened -or ((Get-Date) - $script:lastClientPoll).TotalSeconds -gt 2.5)) {
            Start-Process $launchUrl
            $browserOpened=$true
        }

        $errorSince=Get-Date
        while (!$script:retryRequested) {
            Service-PendingHttpRequests $listener
            $now=Get-Date
            if ($script:lastClientPoll -ne [DateTime]::MinValue -and ($now - $script:lastClientPoll).TotalSeconds -gt 30) {
                break
            }
            if ($script:lastClientPoll -eq [DateTime]::MinValue -and ($now - $errorSince).TotalSeconds -gt 60) {
                break
            }
            Start-Sleep -Milliseconds 80
        }
    } while ($script:retryRequested)
} finally {
    $env:PROTA_LAUNCHER_WEB_UI=$previousWebUiEnv
    try { $listener.Stop() } catch { }
    Remove-Item -LiteralPath $statusFile -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath ($statusFile+'.ui') -ErrorAction SilentlyContinue
}
