package shop;

import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;

@RestController
@RequestMapping("/api/admin/products")
class CjInventory {
    private final JdbcTemplate db;
    private final CopyJobs worker;
    private final TransactionTemplate tx;
    private final AtomicBoolean running = new AtomicBoolean();

    CjInventory(JdbcTemplate db, CopyJobs worker, TransactionTemplate tx) {
        this.db=db;
        this.worker=worker;
        this.tx=tx;
    }

    record Binding(String origin, String supply) {}
    record Job(String sku, long product, int version, long stockVersion, String pid,
               String origin, String supply, String lease) {}

    @PutMapping("/{id}/cj/{sku}")
    void bind(@PathVariable long id, @PathVariable String sku, @RequestBody Binding binding) {
        if (!"test".equals(System.getenv("EC2_MODE"))) throw new ResponseStatusException(FORBIDDEN);
        if (!sku.matches("CJ-([0-9]{10,40}|[A-Fa-f0-9]{8}(-[A-Fa-f0-9]{4}){3}-[A-Fa-f0-9]{12})") || !("CN".equals(binding.origin)||"US".equals(binding.origin))
                || !("FACTORY".equals(binding.supply)||"WAREHOUSE".equals(binding.supply)))
            throw new ResponseStatusException(BAD_REQUEST);
        db.update("""
            INSERT INTO cj_inventory(sku,origin,supply)
            SELECT v.sku,?,? FROM product p JOIN product_variant v ON v.product_id=p.id AND v.version=p.published
            WHERE p.id=? AND v.sku=? AND REGEXP_LIKE(CONVERT(p.source_key USING utf8mb4),'^cj:([0-9]{10,40}|[A-Fa-f0-9]{8}(-[A-Fa-f0-9]{4}){3}-[A-Fa-f0-9]{12})$','c')
            ON DUPLICATE KEY UPDATE sku=cj_inventory.sku
            """,binding.origin,binding.supply,id,sku);
        if (db.queryForObject("""
            SELECT COUNT(*) FROM cj_inventory c JOIN inventory i ON c.sku=i.sku
            WHERE c.sku=? AND i.product_id=? AND origin=? AND supply=?
            """,Integer.class,sku,id,binding.origin,binding.supply)!=1)
            throw new ResponseStatusException(CONFLICT);
    }

    @Scheduled(fixedDelay=10000,initialDelay=10000)
    public void schedule() {
        if (System.getenv("EC2_STOCK_PROVIDER")==null || !"test".equals(System.getenv("EC2_MODE"))
                || !running.compareAndSet(false,true)) return;
        Thread.startVirtualThread(()->{
            try {
                for(int i=0;i<30;i++){
                    var job=tx.execute(status->claim());
                    if(job==null || !sync(job)) break;
                    Thread.sleep(4000);
                }
            } catch(InterruptedException e) {
                Thread.currentThread().interrupt();
            } finally {
                running.set(false);
            }
        });
    }

    private Job claim() {
        var rows=db.query("""
            SELECT c.sku,p.id,p.published,i.stock_version,p.source_key,c.origin,c.supply
            FROM cj_inventory c JOIN inventory i ON i.sku=c.sku JOIN product p ON p.id=i.product_id
            JOIN product_variant v ON v.product_id=p.id AND v.version=p.published AND v.sku=i.sku
            WHERE c.due_at<=NOW(6) ORDER BY c.due_at,c.sku LIMIT 1 FOR UPDATE SKIP LOCKED
            """,(r,n)->new Job(r.getString(1),r.getLong(2),r.getInt(3),r.getLong(4),
                    r.getString(5).split(":",2)[1],r.getString(6),r.getString(7),UUID.randomUUID().toString()));
        if(rows.isEmpty())return null;
        var job=rows.getFirst();
        db.update("UPDATE cj_inventory SET lease_id=?,due_at=NOW(6)+INTERVAL 5 MINUTE WHERE sku=?",job.lease,job.sku);
        return job;
    }

    private boolean sync(Job job) {
        var report=worker.execute(Map.of("action","inventory","pid",job.pid,"vid",job.sku.substring(3),"origin",job.origin));
        var result=report.path("result");
        if(!result.path("cjInventory").isInt() || !result.path("factoryInventory").isInt()){
            var code=report.has("error")?report.path("error").asString():"INVALID_REPORT";
            boolean pause=code.matches("HTTP_429|CJ_160020[01]|CJ_BUSY|CJ_COOLDOWN|CJ_1600014|CJ_DISABLED");
            tx.executeWithoutResult(status->{
                db.update("""
                    UPDATE cj_inventory SET lease_id=NULL,last_error=?,due_at=NOW(6)+INTERVAL 30 MINUTE
                    WHERE sku=? AND lease_id=?
                    """,code,job.sku,job.lease);
                if(pause)db.update("UPDATE cj_inventory SET due_at=NOW(6)+INTERVAL 5 MINUTE WHERE due_at<=NOW(6)");
            });
            return !pause;
        }
        tx.executeWithoutResult(status->apply(job,result.path("cjInventory").asInt(),result.path("factoryInventory").asInt()));
        return true;
    }

    static int target(boolean factory,int warehouse,int supplier,int reserved,long sold) {
        long quantity=Math.min(factory?3:10,factory?supplier:warehouse);
        return (int)Math.max(reserved,quantity-sold);
    }

    private void apply(Job job,int warehouse,int factory) {
        var rows=db.queryForList("""
            SELECT i.on_hand,i.reserved,IF(p.source_key LIKE 'agent:%',v.initial_stock,10) AS ceiling
            FROM product p JOIN inventory i ON i.product_id=p.id
            JOIN product_variant v ON v.product_id=p.id AND v.version=p.published AND v.sku=i.sku
            JOIN cj_inventory c ON c.sku=i.sku
            WHERE p.id=? AND p.published=? AND i.sku=? AND i.stock_version=? AND c.lease_id=? FOR UPDATE
            """,job.product,job.version,job.sku,job.stockVersion,job.lease);
        if(rows.isEmpty()){
            db.update("UPDATE cj_inventory SET lease_id=NULL,last_error='VERSION_CHANGED',due_at=NOW(6)+INTERVAL 2 MINUTE WHERE sku=? AND lease_id=?",job.sku,job.lease);
            return;
        }
        var row=rows.getFirst();
        long sold=db.queryForObject("""
            SELECT COALESCE(SUM(l.quantity),0) FROM order_item l JOIN shop_order o ON o.id=l.order_id
            WHERE l.sku=? AND o.status IN ('PAID','SHIPPED','COMPLETED')
            """,Long.class,job.sku);
        int amount=target(job.supply.equals("FACTORY"),Math.min(warehouse,((Number)row.get("ceiling")).intValue()),factory,(Integer)row.get("reserved"),sold);
        if(amount!=(Integer)row.get("on_hand")){
            db.update("UPDATE inventory SET on_hand=?,stock_version=stock_version+1 WHERE sku=?",amount,job.sku);
            db.update("INSERT INTO catalog_event(product_id,version,action,sku,quantity) VALUES (?,?,'CJ_SYNC',?,?)",
                    job.product,job.version,job.sku,amount);
        }
        db.update("""
            UPDATE cj_inventory SET warehouse_qty=?,factory_qty=?,synced_at=NOW(6),last_error=NULL,
                lease_id=NULL,due_at=NOW(6)+INTERVAL 6 HOUR WHERE sku=?
            """,warehouse,factory,job.sku);
    }
}
