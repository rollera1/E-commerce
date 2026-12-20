#!/usr/bin/env bash
# 在远程预览目录运行，原库只读。请在无业务写入窗口执行。
set -euo pipefail
umask 077
cd "$HOME/ec2-preview"
stamp=$(date -u +%Y%m%d%H%M%S)
dir="backups/$stamp"
mkdir "$dir"
echo "$stamp"
export MYSQL_PWD=$(cat secrets/root)
target(){ docker exec -e MYSQL_PWD field-sql mysql -uroot -NB "$@"; }
dump(){
  docker exec -e MYSQL_PWD "$1" mysqldump -uroot --single-transaction --order-by-primary --hex-blob --skip-comments --set-gtid-purged=OFF --no-tablespaces "$2"
}
for db in ec2_preview ec2_shop; do
  if [[ $db == ec2_preview ]];then
    dump field-sql "$db" > "$dir/$db.sql"
  else
    MYSQL_PWD=$(cat ../ec2-lab/root-pass) dump ec2-mysql "$db" > "$dir/$db.sql"
  fi
done
docker exec field-pg pg_dump -U field_owner -Fc ec2_tasks > "$dir/agent.dump"
(cd "$dir"; sha256sum *.sql agent.dump > SHA256SUMS;sha256sum -c SHA256SUMS)
for db in ec2_preview ec2_shop;do
  tmp="verify_${db}_$stamp"
  target -e "CREATE DATABASE $tmp CHARACTER SET utf8mb4"
  docker exec -i -e MYSQL_PWD field-sql mysql -uroot "$tmp" < "$dir/$db.sql" 2>"$dir/$db.err"
  dump field-sql "$tmp" | cmp - "$dir/$db.sql"
  target "$tmp" -e 'select count(*) from product_photo;select count(*),coalesce(sum(total_minor),0) from shop_order;select count(*),sum(on_hand),sum(reserved) from inventory;select count(*) from shop_order o where total_minor<>shipping_minor+(select sum(price_minor*quantity) from order_item where order_id=o.id)'
  [[ $tmp =~ ^verify_ec2_(shop|preview)_[0-9]{14}$ ]]
  target -e "DROP DATABASE $tmp"
done
pgdb=verify_$stamp
docker exec field-pg createdb -U field_owner -T template0 "$pgdb"
docker exec -i field-pg pg_restore -U field_owner -e -d "$pgdb" < "$dir/agent.dump"
for db in ec2_tasks "$pgdb";do
  docker exec field-pg pg_dump -U field_owner --data-only -n agent "$db" | sed '/^\\/d' |sha256sum > "$dir/$db.digest"
done
cmp "$dir/ec2_tasks.digest" "$dir/$pgdb.digest"
docker exec field-pg dropdb -U field_owner "$pgdb"
echo 'restore PASS'
