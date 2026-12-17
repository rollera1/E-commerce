#requires -Version 7.4
param([Parameter(Mandatory)][ValidateSet('preview','test')][string]$Mode)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot
$health=Invoke-RestMethod 'http://127.0.0.1:18120/api/health' -TimeoutSec 10 -NoProxy
if ($health.status -ne 'UP' -or $health.mode -ne $Mode) {throw '请先启动所选环境'}
$secret=Join-Path $root ".runtime/$Mode.dpapi"
ConvertFrom-SecureString (ConvertTo-SecureString (Get-Content $secret -Raw)) -AsPlainText |
    node "$PSScriptRoot/live_shop.cjs" $Mode
if ($LASTEXITCODE) {throw '双端联调失败，检查对应测试步骤'}
