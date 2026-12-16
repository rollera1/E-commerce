package shop;

import java.util.List;
import java.util.Map;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;

@RestController
@Transactional
class Catalog {
    private final JdbcTemplate db;

    private static final String currency = "USD";

    Catalog(JdbcTemplate db) {
        this.db = db;
    }

    record Version(long id, int version) {}
    record Change(int version) {}
    record Stock(long stockVersion, Integer onHand) {}

    @PostMapping("/api/admin/products")
    Version create(@RequestBody Draft draft) {
        draft.validate();


        db.update("INSERT INTO product(source_key,currency) VALUES (?,?) ON DUPLICATE KEY UPDATE id=id",
                draft.sourceKey(), draft.currency());
        long id = db.queryForObject("SELECT id FROM product WHERE source_key=? FOR UPDATE", Long.class, draft.sourceKey());
        var product = lock(id);
        check(draft.currency().equals(product.get("currency")));
        var repeated = db.queryForList("""
                SELECT version FROM product_revision WHERE product_id=? AND generation_key=?
                """, Integer.class, id, draft.generationKey());
        if (!repeated.isEmpty()) {
            int version = repeated.getFirst();
            check(version == draft.baseVersion() + 1);
            check(db.queryForObject("""
                    SELECT COUNT(*) FROM product_revision WHERE product_id=? AND version=?
                    AND BINARY title=? AND BINARY description=? AND image=?
                    """, Integer.class, id, version, draft.title(), draft.description(), draft.image()) == 1);
            check(db.queryForObject("SELECT COUNT(*) FROM product_variant WHERE product_id=? AND version=?",
                    Integer.class, id, version) == draft.variants().size());
            for (var v : draft.variants()) {
                check(db.queryForObject("""
                        SELECT COUNT(*) FROM product_variant WHERE product_id=? AND version=? AND sku=?
                        AND BINARY label=? AND price_minor=? AND initial_stock=?
                        """, Integer.class, id, version, v.sku(), v.label(), v.minor(), v.stock()) == 1);
            }
            return new Version(id, version);
        }
        check(draft.baseVersion().equals(product.get("latest")));
        int version = draft.baseVersion() + 1;
        db.update("UPDATE product SET latest=? WHERE id=?", version, id);
        db.update("""
                INSERT INTO product_revision(product_id,version,generation_key,title,description,image)
                VALUES (?,?,?,?,?,?)
                """, id, version, draft.generationKey(), draft.title(), draft.description(), draft.image());
        for (var v : draft.variants().stream().sorted(java.util.Comparator.comparing(Draft.Variant::sku)).toList()) {
            db.update("INSERT INTO inventory(sku,product_id,on_hand) VALUES (?,?,?) ON DUPLICATE KEY UPDATE sku=sku",
                    v.sku(), id, v.stock());
            check(db.queryForObject("SELECT COUNT(*) FROM inventory WHERE sku=? AND product_id=? AND on_hand=?",
                    Integer.class, v.sku(), id, v.stock()) == 1);
            db.update("""
                    INSERT INTO product_variant(product_id,version,sku,label,price_minor,initial_stock)
                    VALUES (?,?,?,?,?,?)
                    """, id, version, v.sku(), v.label(), v.minor(), v.stock());
        }
        event(id, version, "DRAFT");
        return new Version(id, version);
    }

    @PostMapping("/api/admin/products/{id}/{action:approve|publish|withdraw}")
    Version transition(@PathVariable long id, @PathVariable String action, @RequestBody Change change) {
        var product = lock(id);
        int version = change.version();
        var live = (Integer) product.get("published");
        String state = state(id, version);
        switch (action) {
            case "approve" -> {
                check(product.get("latest").equals(version));
                if (state.equals("APPROVED")) return new Version(id, version);
                check(state.equals("DRAFT"));
                setState(id, version, "APPROVED");
            }
            case "publish" -> {
                if (Integer.valueOf(version).equals(live)) return new Version(id, version);
                check(product.get("latest").equals(version) && state.equals("APPROVED"));
                check(db.queryForObject("""
                        SELECT COUNT(*) FROM product_variant v JOIN inventory i ON i.sku=v.sku
                        WHERE v.product_id=? AND v.version=? AND i.on_hand>i.reserved
                        """, Integer.class, id, version) > 0);
                if (live != null) setState(id, live, "RETIRED");
                setState(id, version, "LIVE");
                db.update("UPDATE product SET published=? WHERE id=?", version, id);
            }
            case "withdraw" -> {
                if (live == null && state.equals("RETIRED")) return new Version(id, version);
                check(Integer.valueOf(version).equals(live));
                setState(id, version, "RETIRED");
                db.update("UPDATE product SET published=NULL WHERE id=?", id);
            }
            default -> throw new ResponseStatusException(BAD_REQUEST);
        }
        event(id, version, action);
        return new Version(id, version);
    }

    @PutMapping("/api/admin/products/{id}/stock/{sku}")
    void stock(@PathVariable long id, @PathVariable String sku, @RequestBody Stock adjustment) {
        var product = lock(id);
        if (adjustment.onHand() == null) throw new ResponseStatusException(BAD_REQUEST);
        check(db.update("""
                UPDATE inventory SET on_hand=?,stock_version=stock_version+1
                WHERE sku=? AND product_id=? AND stock_version=? AND reserved<=?
                """, adjustment.onHand(), sku, id, adjustment.stockVersion(), adjustment.onHand()) == 1);
        db.update("INSERT INTO catalog_event(product_id,version,action,sku,quantity) VALUES (?,?,'STOCK',?,?)",
                id, product.get("latest"), sku, adjustment.onHand());
    }

    @GetMapping("/api/store/products")
    List<Map<String,Object>> list(@RequestParam(defaultValue="") String q,
                                  @RequestParam(defaultValue="0") int page) {
        if (page < 0 || q.length() > 100) throw new ResponseStatusException(BAD_REQUEST);
        return db.queryForList("""
                SELECT p.id,p.currency,r.version,r.title,MIN(v.price_minor) AS priceMinor
                FROM product p JOIN product_revision r ON r.product_id=p.id AND r.version=p.published
                JOIN product_variant v ON v.product_id=p.id AND v.version=p.published
                WHERE LOCATE(?,r.title)>0 GROUP BY p.id,p.currency,r.version,r.title
                ORDER BY p.id DESC LIMIT 20 OFFSET ?
                """, q, 20L * page);
    }

    @GetMapping(value="/api/store/products/{id}/image", produces="image/png")
    byte[] image(@PathVariable long id) {
        var images = db.queryForList("""
                SELECT r.image FROM product p JOIN product_revision r ON r.product_id=p.id
                WHERE p.id=? AND r.version=p.published
                """, byte[].class, id);
        if (images.isEmpty()) throw new ResponseStatusException(NOT_FOUND);
        return images.getFirst();
    }

    @GetMapping("/api/store/products/{id}")
    Map<String,Object> detail(@PathVariable long id) {
        var live = db.queryForList("SELECT published FROM product WHERE id=? AND published IS NOT NULL", Integer.class, id);
        if (live.isEmpty()) throw new ResponseStatusException(NOT_FOUND);
        return view(id, live.getFirst(), false);
    }

    @GetMapping("/api/admin/products")
    Map<String,Object> index(@RequestParam(defaultValue="0") int page) {
        if (page < 0) throw new ResponseStatusException(BAD_REQUEST);
        return Map.of("currency", currency, "items", db.queryForList("""
                SELECT p.id,p.published,r.version,r.title,r.state FROM product p
                JOIN product_revision r ON r.product_id=p.id AND r.version=p.latest
                ORDER BY p.id DESC LIMIT 20 OFFSET ?
                """, page * 20L));
    }

    @GetMapping("/api/admin/products/{id}")
    Map<String,Object> preview(@PathVariable long id) {
        return view(id, (Integer)lock(id).get("latest"), true);
    }

    private Map<String,Object> view(long id, int version, boolean admin) {
        var result = db.queryForMap("""
                SELECT p.id,p.currency,r.version,r.title,r.description,r.image,r.state FROM product p
                JOIN product_revision r ON p.id=r.product_id WHERE p.id=? AND r.version=?
                """, id, version);
        String fields = admin ? ",i.stock_version AS stockVersion,i.on_hand AS onHand,i.reserved" : "";
        result.put("variants", db.queryForList("SELECT v.sku,v.label,v.price_minor AS priceMinor,i.on_hand-i.reserved AS available"
                + fields + " FROM product_variant v JOIN inventory i ON i.sku=v.sku WHERE v.product_id=? AND v.version=? ORDER BY v.sku",
                id, version));
        return result;
    }

    private Map<String,Object> lock(long id) {
        var rows = db.queryForList("SELECT latest,published,currency FROM product WHERE id=? FOR UPDATE", id);
        if (rows.isEmpty()) throw new ResponseStatusException(NOT_FOUND);
        return rows.getFirst();
    }

    private String state(long id, int version) {
        var states = db.queryForList("SELECT state FROM product_revision WHERE product_id=? AND version=?",
                String.class, id, version);
        if (states.isEmpty()) throw new ResponseStatusException(CONFLICT);
        return states.getFirst();
    }

    private void setState(long id, int version, String state) {
        db.update("UPDATE product_revision SET state=? WHERE product_id=? AND version=?", state, id, version);
    }

    private void event(long id, int version, String action) {
        db.update("INSERT INTO catalog_event(product_id,version,action) VALUES (?,?,?)", id, version, action);
    }

    private static void check(boolean ok) {
        if (!ok) throw new ResponseStatusException(CONFLICT);
    }
}
