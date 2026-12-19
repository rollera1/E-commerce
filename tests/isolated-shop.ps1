#requires -Version 7.4
param([Parameter(Mandatory)][ValidatePattern('^[a-zA-Z0-9_.-]+$')][string]$SshHost,
      [int]$LocalPort=13317)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot
if ($LocalPort -lt 1024 -or $LocalPort -gt 65535 -or $LocalPort -eq 13307) {throw '需要独立端口'}
$sshOptions=@('-o','BatchMode=yes','-o','StrictHostKeyChecking=yes','-o','ConnectTimeout=10')
$image=& ssh.exe @sshOptions $SshHost "docker inspect ec2-mysql --format '{{.Image}}'"
if ($LASTEXITCODE -or $image -notmatch '^sha256:[0-9a-f]{64}$') {throw '无法核实远程 MySQL 镜像'}
$secret=[Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
$oldSecret=$env:EC2_SHOP_DB_PASSWORD
$oldPort=$env:EC2_TEST_DB_PORT
$id=$null
$tunnel=$null
try {
    $start='read -r MYSQL_PASSWORD; MYSQL_PASSWORD=$(printf %s "$MYSQL_PASSWORD" | tr -d "[:space:]"); export MYSQL_PASSWORD; docker run --rm -d --log-driver=none --memory=900m --tmpfs /var/lib/mysql:rw,size=450m -p 127.0.0.1::3306 -e MYSQL_RANDOM_ROOT_PASSWORD=yes -e MYSQL_USER=ec2_app -e MYSQL_DATABASE=ec2_shop -e MYSQL_PASSWORD '+$image
    $id=$secret | & ssh.exe @sshOptions $SshHost $start
    if ($LASTEXITCODE -or $id -isnot [string] -or $id -notmatch '^[0-9a-f]{64}$') {throw '临时数据库启动失败'}
    $binding=& ssh.exe @sshOptions $SshHost "docker port $id 3306/tcp"
    if ($LASTEXITCODE -or $binding -notmatch '^127\.0\.0\.1:(\d+)$') {throw '数据库未绑定远端回环地址'}
    $port=$Matches[1]
    $tunnel=Start-Process ssh.exe -WindowStyle Hidden -PassThru -ArgumentList ($sshOptions+@('-o','ExitOnForwardFailure=yes','-N','-L',"127.0.0.1:${LocalPort}:127.0.0.1:$port",$SshHost))
    & ssh.exe @sshOptions $SshHost "for i in {1..60}; do docker exec $id mysqladmin ping -h127.0.0.1 --silent 2>/dev/null && exit 0; sleep 1; done; exit 1"
    if ($LASTEXITCODE -or $tunnel.HasExited) {throw '数据库或转发未就绪'}
    $env:EC2_SHOP_DB_PASSWORD=$secret
    $env:EC2_TEST_DB_PORT=$LocalPort
    & "$root/.venv/Scripts/python.exe" -X utf8 "$PSScriptRoot/test_shop.py" -v
    if ($LASTEXITCODE) {throw '隔离回归失败'}
} finally {
    $env:EC2_SHOP_DB_PASSWORD=$oldSecret
    $env:EC2_TEST_DB_PORT=$oldPort
    if ($tunnel -and !$tunnel.HasExited) {$tunnel.Kill()}
    if ($id -is [string] -and $id -match '^[0-9a-f]{64}$') {
        & ssh.exe @sshOptions $SshHost "docker stop $id" | Out-Null
        if ($LASTEXITCODE) {Write-Warning "请核查临时容器 $id"}
    }
}
