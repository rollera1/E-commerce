package shop;

import java.util.Map;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.BAD_REQUEST;

@RestController
@RequestMapping("/api/admin/operations")
@Transactional
class Operations {
    private final JdbcTemplate db;
    Operations(JdbcTemplate db){this.db=db;}

    record Settings(Integer warningLevel) {}

    @PutMapping
    void update(@RequestBody Settings settings){
        Integer limit=settings.warningLevel();
        if(limit==null || limit<0 || limit>999)throw new ResponseStatusException(BAD_REQUEST);
        if(db.update("UPDATE store_config SET warning_level=? WHERE id=1 AND warning_level<>?",limit,limit)>0)
            db.update("INSERT INTO merchant_event(action,subject) VALUES ('WARNING',?)",limit.toString());
    }

    @GetMapping
    Map<String,Object> read(){
        int threshold=db.queryForObject("SELECT warning_level FROM store_config WHERE id=1",Integer.class);
        return Map.of(
            "warningLevel",threshold,
            "orders",db.queryForList("""
                SELECT o.status,COUNT(*) AS quantity,
                   SUM(CASE WHEN tp.result='SUCCESS' THEN tp.amount_minor ELSE 0 END) AS testMinor
                FROM shop_order o LEFT JOIN test_payment tp ON tp.order_id=o.id GROUP BY o.status
                """),
            "pending",db.queryForObject("SELECT COUNT(*) FROM copy_job WHERE state='PENDING'",Long.class),
            "waiting",db.queryForObject("SELECT COUNT(*) FROM support_thread WHERE state='WAITING'",Long.class),
            "live",db.queryForObject("SELECT COUNT(*) FROM product WHERE published IS NOT NULL",Long.class),
            "alerts",db.queryForList("""
                SELECT p.id,r.title,v.sku,i.on_hand-i.reserved AS available,c.last_error AS syncError
                FROM product p JOIN product_revision r ON r.product_id=p.id AND r.version=p.published
                JOIN product_variant v ON v.product_id=p.id AND v.version=r.version JOIN inventory i ON i.sku=v.sku
                LEFT JOIN cj_inventory c ON c.sku=i.sku
                WHERE i.on_hand-i.reserved<=? OR c.last_error IS NOT NULL ORDER BY available,p.id
                """,threshold),
            "events",db.queryForList("""
                SELECT action,subject,created_at AS happened FROM (
                    SELECT action,subject,created_at FROM merchant_event
                    UNION ALL SELECT action,CAST(product_id AS CHAR),created_at FROM catalog_event
                    UNION ALL SELECT kind,CAST(order_id AS CHAR),recorded_at FROM order_event
                ) logs ORDER BY created_at DESC LIMIT 40
                """),
            "tasks",db.queryForList("""
                SELECT state,COALESCE(report->>'$.result.content.title', IF(live,'货源文案','离线样例')) AS title,
                updated_at AS happened FROM copy_job ORDER BY updated_at DESC LIMIT 5
                """));
    }
}
