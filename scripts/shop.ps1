#requires -Version 7.4
param(
    [ValidateSet('start','stop','status','copy-password')][string]$Action='status',
    [ValidateSet('preview','test')][string]$Mode='preview',
    [string]$JavaHome=$env:EC2_JAVA_HOME,
    [string]$SshHost=$env:EC2_SSH_HOST,
    [switch]$RecoveryProbe
)
$ErrorActionPreference='Stop'
if ($RecoveryProbe -and $Mode -ne 'test') {throw '故障演练只允许隔离测试环境'}
$root=Split-Path $PSScriptRoot
$runtime=Join-Path $root '.runtime'
$lock=Join-Path $runtime 'service.lock'
$stop=Join-Path $runtime 'stop'
$secret=Join-Path $runtime "$Mode.dpapi"
$base='http://127.0.0.1:18120'

function Test-ShopReady {
    try {
        $health=Invoke-RestMethod "$base/api/health" -TimeoutSec 10 -NoProxy
        return $health.status -eq 'UP' -and $health.mode -eq $Mode
    } catch { return $false }
}

function Test-ShopLocked {
    if (!(Test-Path $lock)) {return $false}
    try {
        $handle=[IO.File]::Open($lock,'Open','ReadWrite','None')
        $handle.Dispose()
        return $false
    } catch [IO.IOException] {return $true}
}

if ($Action -eq 'status') {
    if ((Test-ShopLocked) -and (Test-ShopReady)) {Write-Output "READY $Mode $base/ $base/shop/index.html";exit 0}
    Write-Output "NOT READY $Mode";exit 1
}
if ($Action -eq 'stop') {
    if (Test-ShopLocked) {
        [IO.File]::WriteAllText($stop,'stop')
        for ($i=0;$i -lt 40 -and (Test-ShopLocked);$i++) {Start-Sleep -Milliseconds 500}
        if (Test-ShopLocked) {throw '服务仍在停止，请稍后检查状态'}
    }
    Write-Output 'STOPPED';exit 0
}
if ($Action -eq 'copy-password') {
    if (!(Test-Path $secret)) {throw '请先启动对应环境'}
    Set-Clipboard -Value (ConvertFrom-SecureString (ConvertTo-SecureString (Get-Content $secret -Raw)) -AsPlainText)
    Write-Output '商家密码已复制，请粘贴到本机商家登录框，用后清空剪贴板。'
    exit 0
}
if (!$JavaHome) {$JavaHome=$env:JAVA_HOME}
if (!$JavaHome -or !(Test-Path "$JavaHome/bin/java.exe") -or
    !(Select-String -Path "$JavaHome/release" -Pattern '^JAVA_VERSION="25[."]' -Quiet)) {
    throw '请通过 -JavaHome 指定 JDK 25'
}
if ($SshHost -notmatch '^[A-Za-z0-9][A-Za-z0-9.-]*$') {throw '请通过 -SshHost 设置远端 SSH 别名'}
$jar=Join-Path $root 'backend-java/target/shop-backend-0.1.0.jar'
if (!(Test-Path $jar)) {throw '缺少应用包，请先构建两个前端并执行 Maven package'}
$python=Join-Path $root '.venv/Scripts/python.exe'
if (!(Test-Path $python)) {throw '请先安装 ai-python/requirements.txt 到 .venv'}
& $python -E -s -c "import psycopg"
if ($LASTEXITCODE) {throw '任务驱动不可用'}
[void][IO.Directory]::CreateDirectory($runtime)
if (Test-ShopLocked) {throw '已有托管实例，切换环境前请先停止'}
$lease=[IO.File]::Open($lock,'OpenOrCreate','ReadWrite','None')
$ssh=$null
$app=$null
try {
    if (Test-Path $stop) {Remove-Item -LiteralPath $stop}
    foreach ($port in 18120,13307,15433) {
        $probe=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,$port)
        $probe.ExclusiveAddressUse=$true
        try {$probe.Start()} catch {throw "端口 $port 已被占用，未停止其他程序"} finally {$probe.Stop()}
    }
    $options=@('-o','BatchMode=yes','-o','StrictHostKeyChecking=yes','-o','ConnectTimeout=8')
    $file=if ($Mode -eq 'test') {'mysql-pass'} else {'preview-pass'}
    $password=& ssh.exe @options $SshHost "cat ~/ec2-lab/$file"
    if ($LASTEXITCODE -or $password -isnot [string] -or $password -notmatch '^[0-9a-f]{64}$') {
        throw '无法加载对应环境的数据库凭据，请检查 SSH 和远端配置'
    }
    $workerPassword=& ssh.exe @options $SshHost "cat ~/ec2-lab/pg-$Mode-worker"
    if ($LASTEXITCODE -or $workerPassword -isnot [string] -or $workerPassword -notmatch '^[0-9a-f]{64}$') {
        throw '无法加载任务库凭据'
    }
    function Start-ShopTunnel {
        Start-Process ssh.exe -WindowStyle Hidden -PassThru -ArgumentList ($options+@(
        '-o','ExitOnForwardFailure=yes','-o','ServerAliveInterval=15','-o','ServerAliveCountMax=3',
        '-N','-L','127.0.0.1:13307:127.0.0.1:13308','-L','127.0.0.1:15433:127.0.0.1:15434',$SshHost))
    }
    $ssh=Start-ShopTunnel
    if ($ssh.WaitForExit(1500)) {throw 'SSH 隧道启动失败'}
    if (!(Test-Path $secret)) {
        $random=[Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(18))
        [IO.File]::WriteAllText($secret,(ConvertFrom-SecureString (ConvertTo-SecureString $random -AsPlainText -Force)))
    }
    $admin=ConvertFrom-SecureString (ConvertTo-SecureString (Get-Content $secret -Raw)) -AsPlainText
    $salt=[Security.Cryptography.RandomNumberGenerator]::GetBytes(16)
    $hash=[Security.Cryptography.Rfc2898DeriveBytes]::Pbkdf2($admin,$salt,600000,[Security.Cryptography.HashAlgorithmName]::SHA256,32)
    $info=[Diagnostics.ProcessStartInfo]::new("$JavaHome/bin/java.exe")
    $info.UseShellExecute=$false
    $info.CreateNoWindow=$true
    $info.WorkingDirectory=Split-Path $jar
    $info.ArgumentList.Add('-jar')
    $info.ArgumentList.Add($jar)
    $info.Environment.Clear()
    foreach ($key in 'SystemRoot','TEMP','TMP','PATH','USERPROFILE','SHOP_PROVIDER_FILE') {
        $value=[Environment]::GetEnvironmentVariable($key)
        if ($value) {$info.Environment[$key]=$value}
    }
    if ($Mode -eq 'test') {
        $stockFile=$env:SHOP_PROVIDER_FILE
        if (!$stockFile) {$stockFile=Join-Path (Split-Path $root) 'E-commerce_Agent/项目/.env'}
        if (Test-Path -LiteralPath $stockFile -PathType Leaf) {
            $info.Environment['EC2_STOCK_PROVIDER']=(Resolve-Path -LiteralPath $stockFile).Path
        }
    }
    $info.Environment['EC2_MODE']=$Mode
    $info.Environment['EC2_WORKER_PASSWORD']=$workerPassword
    $info.Environment['EC2_AGENT_SCRIPT']=Join-Path $root 'ai-python/agent.py'
    if ($RecoveryProbe) {
        $info.Environment['EC2_AGENT_SCRIPT']=Join-Path $root 'tests/selection_probe.py'
        Write-Warning '已启用选品中断演练，所有选品查询首次保存后将暂停。'
    }
    $info.Environment['EC2_PYTHON']=$python
    $info.Environment['EC2_ADMIN_HASH']=([Convert]::ToHexString($salt)+':'+[Convert]::ToHexString($hash)).ToLowerInvariant()
    $dbKey=if ($Mode -eq 'test') {'EC2_SHOP_DB_PASSWORD'} else {'EC2_PREVIEW_DB_PASSWORD'}
    $info.Environment[$dbKey]=$password
    $app=[Diagnostics.Process]::Start($info)
    $deadline=[datetime]::UtcNow.AddMinutes(5)
    $ready=$false
    while (!(Test-Path $stop)) {
        if ($app.HasExited) {throw '应用退出，请检查数据库与应用包'}
        if ($ssh.HasExited) {
            Write-Warning '隧道断开，正在重新连接'
            foreach ($delay in 1,3,6) {
                Start-Sleep -Seconds $delay
                if (Test-Path $stop) {break}
                $ssh=Start-ShopTunnel
                if (!$ssh.WaitForExit(2000)) {break}
            }
            if (Test-Path $stop) {break}
            if ($ssh.HasExited) {throw '隧道连续重连失败，停止本次服务'}
            $deadline=[datetime]::UtcNow.AddMinutes(2)
            $ready=$false
        }
        if (!$ready) {
            if (Test-ShopReady) {
                $ready=$true
                Write-Output "READY $Mode $base/ $base/shop/index.html"
            } elseif ([datetime]::UtcNow -gt $deadline) {throw '启动超时，数据库或应用未就绪'}
        }
        Start-Sleep -Seconds 1
    }
} finally {
    foreach ($child in $app,$ssh) {
        if ($child -and !$child.HasExited) {$child.Kill();[void]$child.WaitForExit(5000)}
    }
    $lease.Dispose()
}
