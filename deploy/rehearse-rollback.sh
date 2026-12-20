#!/usr/bin/env bash
# 仅在已部署当前版本、旧镜像与数据库结构兼容时短暂回滚。
set -euo pipefail
cd "$HOME/ec2-preview"
[[ $(docker inspect -f '{{.Config.Image}}' field-app) == field-app:2a37f22 ]]
docker image inspect field-app:7ae176c >/dev/null
check(){
  for i in {1..60}; do
    if curl -fsS --max-time 3 http://127.0.0.1:18128/api/health 2>/dev/null | grep -q preview;then
      curl -fsS http://127.0.0.1:18128/api/store/products | python3 -c 'import sys,json; assert len(json.load(sys.stdin))>0'
      curl -fsS --cacert preview.crt https://127.0.0.1:18443/shop/index.html >/dev/null
      return 0
    fi
    sleep 2
  done
  return 1
}
old=''
restore(){
  if [[ -n $old ]];then docker stop "$old" >/dev/null || true;fi
  docker start field-app >/dev/null
  check && echo 'current PASS'
}
check
trap restore EXIT
docker stop field-app >/dev/null
old=$(docker run -d --rm --name field-rollback --read-only --cap-drop ALL --security-opt no-new-privileges --network host --memory 640m --pids-limit 200 --tmpfs /tmp:rw,nosuid,nodev,size=96m -v "$PWD/secrets/mysql:/run/mysql:ro" -v "$PWD/secrets/worker:/run/worker:ro" -v "$PWD/secrets/admin:/run/admin:ro" field-app:7ae176c)
check
echo 'rollback PASS'
trap - EXIT
restore
