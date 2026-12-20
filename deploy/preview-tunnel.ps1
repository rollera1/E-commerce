#requires -Version 7.4
param([Parameter(Mandatory)][ValidatePattern('^[a-zA-Z0-9][a-zA-Z0-9_.-]*$')][string]$SshHost)
$ErrorActionPreference='Stop'
# 只转发回环地址，不暴露数据库或商家端口到局域网。
& ssh.exe -N -o BatchMode=yes -o StrictHostKeyChecking=yes -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 -o ServerAliveCountMax=3 -L 127.0.0.1:18128:127.0.0.1:18128 -L 127.0.0.1:18443:127.0.0.1:18443 $SshHost
if ($LASTEXITCODE) {throw '预览转发失败，请检查端口是否已有隧道以及 SSH 主机配置。'}
