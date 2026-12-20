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

    @PostMapping("/api/admin/products/{id}/{action:approve|reapprove|publish|withdraw}")
    Version transition(@PathVariable long id, @PathVariable String action, @RequestBody Change change) {
        var product = lock(id);
        int version = change.version();
        var live = (Integer) product.get("published");
        String state = state(id, version);
        switch (action) {
            case "approve", "reapprove" -> {
                check(product.get("latest").equals(version));
                if (state.equals("APPROVED")) return new Version(id, version);
                if (action.equals("reapprove")) check(live == null && state.equals("RETIRED"));
                else check(state.equals("DRAFT"));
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
                WHERE sku=? AND product_id=? AND stock_version=? AND reserved<=? AND NOT EXISTS (SELECT 1 FROM cj_inventory c WHERE c.sku=inventory.sku)
                """, adjustment.onHand(), sku, id, adjustment.stockVersion(), adjustment.onHand()) == 1);
        db.update("INSERT INTO catalog_event(product_id,version,action,sku,quantity) VALUES (?,?,'STOCK',?,?)",
                id, product.get("latest"), sku, adjustment.onHand());
    }

    private static final List<String> CATEGORIES = List.of("desk","cable","pens","stands","lighting","other");

    @GetMapping("/api/store/products")
    List<Map<String,Object>> list(@RequestParam(defaultValue="") String q,
                                  @RequestParam(defaultValue="0") int page,
                                  @RequestParam(defaultValue="") String category,
                                  @RequestParam(defaultValue="featured") String sort,
                                  @RequestParam(defaultValue="false") boolean available,
                                  jakarta.servlet.http.HttpServletResponse response) {
        if (page < 0 || q.length() > 100 || (!category.isEmpty()&&!CATEGORIES.contains(category)))
            throw new ResponseStatusException(BAD_REQUEST);
        String order=switch(sort) {
            case "featured" -> "p.featured DESC,p.id DESC";
            case "low" -> "priceMinor,p.id DESC";
            case "high" -> "priceMinor DESC,p.id DESC";
            case "new" -> "p.id DESC";
            default -> throw new ResponseStatusException(BAD_REQUEST);
        };
        var items=db.queryForList("""
                SELECT p.id,p.currency,p.category,p.featured,r.version,r.title,MIN(v.price_minor) AS priceMinor,
                       SUM(i.on_hand-i.reserved) AS available
                FROM product p JOIN product_revision r ON r.product_id=p.id AND r.version=p.published
                JOIN product_variant v ON v.product_id=p.id AND v.version=p.published
                JOIN inventory i ON i.sku=v.sku
                WHERE LOCATE(?,r.title)>0 AND (?='' OR p.category=?)
                GROUP BY p.id,p.currency,p.category,p.featured,r.version,r.title
                HAVING ?=FALSE OR SUM(i.on_hand-i.reserved)>0
                """+" ORDER BY "+order+" LIMIT 21 OFFSET ?",q,category,category,available,20L*page);
        response.setHeader("X-Has-Next",Boolean.toString(items.size()>20));
        return items.subList(0,Math.min(20,items.size()));
    }

    record Display(int version,String category,boolean featured) {}
    @PutMapping("/api/admin/products/{id}/display")
    void display(@PathVariable long id,@RequestBody Display input) {
        if(input.category==null || !CATEGORIES.contains(input.category))throw new ResponseStatusException(BAD_REQUEST);
        check(lock(id).get("latest").equals(input.version));
        db.update("UPDATE product SET category=?,featured=? WHERE id=?",input.category,input.featured,id);
        db.update("INSERT INTO merchant_event(action,subject) VALUES ('DISPLAY',?)",id+" "+input.category+(input.featured?" featured":""));
    }

    record Gallery(int version,String revision,List<byte[]> images) {}

    // 槽位和内容共同决定版本，兼容旧的单槽上传接口。
    private Gallery gallery(long id,int version) {
        var slots = new java.util.StringJoiner(",");
        var images = db.query("""
                SELECT slot,image,SHA2(image,256) AS digest FROM product_photo
                WHERE product_id=? AND version=? ORDER BY slot
                """,(rs,n)->{
                    slots.add(rs.getInt("slot")+":"+rs.getString("digest"));
                    return rs.getBytes("image");
                },id,version);
        return new Gallery(version,slots.toString(),images);
    }

    @GetMapping("/api/admin/products/{id}/photos")
    Gallery photos(@PathVariable long id,@RequestParam int version) {
        check(lock(id).get("latest").equals(version));
        return gallery(id,version);
    }

    @PutMapping("/api/admin/products/{id}/photos")
    Gallery savePhotos(@PathVariable long id,@RequestBody Gallery input) {
        if(input.images==null || input.images.size()>4 || input.revision==null)
            throw new ResponseStatusException(BAD_REQUEST);
        for(int i=0;i<input.images.size();i++) {
            byte[] image=input.images.get(i);
            Draft.validateImage(image);
            for(int j=0;j<i;j++)if(java.util.Arrays.equals(image,input.images.get(j)))
                throw new ResponseStatusException(BAD_REQUEST);
        }
        check(lock(id).get("latest").equals(input.version));
        var current=gallery(id,input.version);
        if(java.util.Arrays.deepEquals(current.images.toArray(),input.images.toArray()))return current;
        check(current.revision.equals(input.revision));
        db.update("DELETE FROM product_photo WHERE product_id=? AND version=?",id,input.version);
        for(int i=0;i<input.images.size();i++)
            db.update("INSERT INTO product_photo(product_id,version,slot,image) VALUES (?,?,?,?)",
                    id,input.version,i+1,input.images.get(i));
        db.update("INSERT INTO merchant_event(action,subject) VALUES ('GALLERY',?)",Long.toString(id));
        return gallery(id,input.version);
    }

    record Photo(int version,byte[] image) {}
    @PutMapping("/api/admin/products/{id}/photos/{slot}")
    void photo(@PathVariable long id,@PathVariable int slot,@RequestBody Photo input) {
        if(slot<1||slot>4)throw new ResponseStatusException(BAD_REQUEST);
        Draft.validateImage(input.image);
        check(lock(id).get("latest").equals(input.version));
        db.update("""
            INSERT INTO product_photo(product_id,version,slot,image) VALUES (?,?,?,?)
            ON DUPLICATE KEY UPDATE image=?
            """,id,input.version,slot,input.image,input.image);
        db.update("INSERT INTO merchant_event(action,subject) VALUES ('PHOTO',?)",id+"/"+slot);
    }

    @GetMapping(value="/api/store/products/{id}/image", produces="image/png")
    byte[] image(@PathVariable long id,@RequestParam(defaultValue="0") int slot) {
        if(slot!=0) {
            var photos=db.queryForList("""
                SELECT f.image FROM product_photo f JOIN product p ON p.id=f.product_id
                WHERE p.id=? AND p.published=f.version AND f.slot=?
                """,byte[].class,id,slot);
            if(photos.isEmpty())throw new ResponseStatusException(NOT_FOUND);
            return photos.getFirst();
        }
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
    Map<String,Object> index(@RequestParam(defaultValue="0") int page,
            @RequestParam(defaultValue="") String q,@RequestParam(defaultValue="ALL") String state,
            @RequestParam(defaultValue="new") String sort) {
        if (page < 0 || q.length()>100 || !List.of("ALL","CURRENT","LIVE","APPROVED","DRAFT","RETIRED","TEST").contains(state))
            throw new ResponseStatusException(BAD_REQUEST);
        String ordering=switch(sort) {
            case "new" -> "p.id DESC";
            case "stock" -> "available,p.id DESC";
            case "price" -> "priceMinor,p.id DESC";
            default -> throw new ResponseStatusException(BAD_REQUEST);
        };
        String filter="""
                FROM product p
                JOIN product_revision r ON r.product_id=p.id AND r.version=p.latest
                WHERE (?='ALL' OR (?='CURRENT' AND (p.published IS NOT NULL OR NOT (%s))) OR r.state=?
                    OR (?='TEST' AND (%s)))
                AND (LOCATE(?,r.title)>0 OR EXISTS(SELECT 1 FROM product_variant v
                    WHERE v.product_id=p.id AND v.version=r.version AND LOCATE(?,v.sku)>0))
                """;
        String synthetic="p.source_key='agent:sample-lamp' OR REGEXP_LIKE(CONVERT(p.source_key USING utf8mb4),'^[A-F0-9]{16}$','c') OR REGEXP_LIKE(r.title,'^Arc Desk Lamp [A-F0-9]{12}$','c')";
        if (!"test".equals(System.getenv("EC2_MODE"))) synthetic="FALSE";
        filter=filter.formatted(synthetic,synthetic);
        Object[] args={state,state,state,state,q.strip(),q.strip()};
        var items=db.queryForList("""
                SELECT p.id,p.published,r.version,r.title,r.state,
                  CASE WHEN p.source_key LIKE 'cj:%' THEN 'cj' WHEN p.source_key LIKE 'agent:%' THEN 'agent'
                       WHEN p.source_key LIKE 'demo:%' THEN 'demo' ELSE 'manual' END AS origin,
                  (SELECT MIN(v.price_minor) FROM product_variant v
                   WHERE v.product_id=p.id AND v.version=r.version) AS priceMinor,
                  (SELECT SUM(i.on_hand-i.reserved) FROM product_variant v JOIN inventory i ON v.sku=i.sku
                   WHERE v.product_id=p.id AND v.version=r.version) AS available,
                  (SELECT COUNT(*) FROM product_variant v WHERE v.product_id=p.id AND v.version=r.version) AS variants
                """+filter+" ORDER BY "+ordering+" LIMIT 20 OFFSET "+(page*20L),args);
        return Map.of("currency",currency,"items",items,"total",db.queryForObject("SELECT COUNT(*) "+filter,Long.class,args));
    }

    @GetMapping(value="/api/admin/products/{id}/image",produces="image/png")
    byte[] thumbnail(@PathVariable long id,@RequestParam int version) {
        var images=db.queryForList("SELECT image FROM product_revision WHERE product_id=? AND version=?",
                byte[].class,id,version);
        if (images.isEmpty()) throw new ResponseStatusException(NOT_FOUND);
        return images.getFirst();
    }

    @GetMapping("/api/admin/products/{id}")
    Map<String,Object> preview(@PathVariable long id) {
        return view(id, (Integer)lock(id).get("latest"), true);
    }

    private Map<String,Object> view(long id, int version, boolean admin) {
        var result = db.queryForMap("""
                SELECT p.id,p.currency,p.category,p.featured,r.version,r.title,r.description,r.image,r.state FROM product p
                JOIN product_revision r ON p.id=r.product_id WHERE p.id=? AND r.version=?
                """, id, version);
        result.put("photos", db.queryForList("SELECT slot FROM product_photo WHERE product_id=? AND version=? ORDER BY slot",Integer.class,id,version));
        String fields = admin ? ",i.stock_version AS stockVersion,i.on_hand AS onHand,i.reserved,c.origin,c.supply,c.warehouse_qty AS warehouseQty,c.factory_qty AS factoryQty,c.last_error AS syncError,c.synced_at AS syncedAt" : "";
        result.put("variants", db.queryForList("SELECT v.sku,v.label,v.price_minor AS priceMinor,i.on_hand-i.reserved AS available"
                + fields + " FROM product_variant v JOIN inventory i ON i.sku=v.sku"
                + (admin ? " LEFT JOIN cj_inventory c ON c.sku=i.sku" : "")
                + " WHERE v.product_id=? AND v.version=? ORDER BY v.sku",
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
