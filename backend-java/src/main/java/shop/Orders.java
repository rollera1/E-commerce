package shop;

import jakarta.servlet.http.HttpServletRequest;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;
import static org.springframework.http.HttpStatus.*;

@RestController
@Transactional(isolation=Isolation.READ_COMMITTED)
class Orders {
    static final int SHIPPING = 500;
    private final Buyers buyers;
    private final Addresses addresses;
    private final JdbcTemplate db;
    private final ObjectMapper json;

    Orders(Buyers buyers, Addresses addresses, JdbcTemplate db, ObjectMapper json) {
        this.buyers = buyers;
        this.addresses = addresses;
        this.db = db;
        this.json = json;
    }

    record Request(String addressId, Long version, UUID requestKey, String quote) {}
    record Item(String sku, String title, String label, int quantity, long priceMinor) {}
    record Quote(String quote, long totalMinor, int shippingMinor, List<Item> items) {}

    @PostMapping("/api/buyer/quote")
    Quote quote(HttpServletRequest request, @RequestBody Request input) {
        long buyer = buyers.require(request);
        check(lockCart(buyer, input)==input.version());
        return calculate(buyer, input, addresses.find(buyer,input.addressId()));
    }

    private long lockCart(long buyer, Request input) {
        if (input.version() == null || input.addressId() == null) throw new ResponseStatusException(BAD_REQUEST);
        return db.queryForObject("SELECT cart_version FROM buyer WHERE id=? FOR UPDATE",Long.class,buyer);
    }

    private Quote calculate(long buyer, Request input, Map<String,Object> destination) {
        var lines = db.query("""
                SELECT c.sku,r.title,v.label,c.quantity,v.price_minor,i.on_hand-i.reserved AS available
                FROM cart_line c JOIN inventory i ON i.sku=c.sku JOIN product p ON p.id=i.product_id
                LEFT JOIN product_variant v ON v.product_id=p.id AND v.version=p.published AND v.sku=c.sku
                LEFT JOIN product_revision r ON r.product_id=v.product_id AND r.version=v.version
                WHERE c.buyer_id=? ORDER BY c.sku FOR UPDATE
                """,(rs,row)->{
                    check(rs.getString("title")!=null && rs.getInt("quantity")<=rs.getInt("available"));
                    return new Item(rs.getString("sku"),rs.getString("title"),rs.getString("label"),
                            rs.getInt("quantity"),rs.getLong("price_minor"));
                },buyer);
        check(!lines.isEmpty());
        long total = SHIPPING;
        for (Item item : lines) total = Math.addExact(total,item.priceMinor()*item.quantity());
        try {
            byte[] facts = json.writeValueAsBytes(List.of(buyer,input.version(),destination,lines,total));
            String digest = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(facts));
            return new Quote(digest,total,SHIPPING,lines);
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    @PostMapping("/api/buyer/orders")
    Map<String,Object> place(HttpServletRequest request,@RequestBody Request input) {
        demoOnly();
        long buyer = buyers.require(request);
        if (input.requestKey()==null || input.quote()==null) throw new ResponseStatusException(BAD_REQUEST);
        long version = lockCart(buyer,input);
        String key = input.requestKey().toString();
        var previous = db.queryForList("""
                SELECT id,cart_version,address_id,quote_hash FROM shop_order WHERE buyer_id=? AND request_key=?
                """,buyer,key);
        if (!previous.isEmpty()) {
            var row = previous.getFirst();
            check(input.quote().equals(row.get("quote_hash")) && input.addressId().equals(row.get("address_id"))
                    && input.version().equals(row.get("cart_version")));
            return order(buyer, (Long)row.get("id"));
        }
        check(version==input.version());
        var destination = addresses.find(buyer,input.addressId());
        Quote quote = calculate(buyer,input,destination);
        check(quote.quote().equals(input.quote()));
        db.update("""
                INSERT INTO shop_order(buyer_id,request_key,cart_version,address_id,address_snapshot,quote_hash,
                    total_minor,shipping_minor,status,expires_at)
                VALUES(?,?,?,?,?,?,?,?,'PENDING',TIMESTAMPADD(SECOND,?,NOW(6)))
                """,buyer,key,version,input.addressId(),json.writeValueAsString(destination),input.quote(),
                quote.totalMinor(),SHIPPING,Integer.getInteger("shop.test.ttl",900));
        long id = db.queryForObject("SELECT LAST_INSERT_ID()",Long.class);
        for (Item line : quote.items()) {
            check(db.update("""
                    UPDATE inventory SET reserved=reserved+?,stock_version=stock_version+1
                    WHERE sku=? AND on_hand-reserved>=?
                    """,line.quantity(),line.sku(),line.quantity())==1);
            db.update("INSERT INTO order_item(order_id,sku,title,label,quantity,price_minor) VALUES(?,?,?,?,?,?)",
                    id,line.sku(),line.title(),line.label(),line.quantity(),line.priceMinor());
        }
        db.update("DELETE FROM cart_line WHERE buyer_id=?",buyer);
        db.update("UPDATE buyer SET cart_version=cart_version+1 WHERE id=?",buyer);
        event(id,"PENDING");
        return order(buyer,id);
    }

    private static final String SUMMARY = """
            SELECT o.id,o.status,o.total_minor AS totalMinor,o.shipping_minor AS shippingMinor,o.currency,
                   o.created_at AS createdAt,o.expires_at AS expiresAt,s.tracking
            FROM shop_order o LEFT JOIN shipment s ON s.order_id=o.id
            """;

    @GetMapping("/api/buyer/orders")
    List<Map<String,Object>> mine(HttpServletRequest request,@RequestParam(required=false) Long number) {
        if(number!=null) {
            long buyer=buyers.require(request);
            if(number<1)throw new ResponseStatusException(BAD_REQUEST);
            return db.queryForList(SUMMARY+" WHERE o.buyer_id=? AND o.id=?",buyer,number);
        }
        return db.queryForList(SUMMARY+" WHERE o.buyer_id=? ORDER BY o.id DESC LIMIT 100",buyers.require(request));
    }

    @GetMapping("/api/admin/orders")
    List<Map<String,Object>> all(@RequestParam(defaultValue="") String status,@RequestParam(defaultValue="0") int page,
                                  @RequestParam(required=false) Long number) {
        if(page<0||(number!=null&&number<1)||!List.of("","PENDING","PAID","SHIPPED","COMPLETED","EXPIRED","CANCELLED").contains(status))
            throw new ResponseStatusException(BAD_REQUEST);
        return db.queryForList(SUMMARY+" WHERE (?='' OR o.status=?) AND (? IS NULL OR o.id=?) ORDER BY o.id DESC LIMIT 100 OFFSET ?",
                status,status,number,number,page*100L);
    }

    @GetMapping("/api/buyer/orders/{id}")
    Map<String,Object> read(HttpServletRequest request,@PathVariable long id) {
        return order(buyers.require(request),id);
    }

    @GetMapping("/api/admin/orders/{id}")
    Map<String,Object> merchantOrder(@PathVariable long id) {
        return withItems(db.queryForList(SUMMARY+" WHERE o.id=?",id),id);
    }

    private Map<String,Object> order(long buyer,long id) {
        var rows = db.queryForList(SUMMARY+" WHERE o.buyer_id=? AND o.id=?",buyer,id);
        return withItems(rows,id);
    }

    private Map<String,Object> withItems(List<Map<String,Object>> rows,long id) {
        if (rows.isEmpty()) throw new ResponseStatusException(NOT_FOUND);
        var order = rows.getFirst();
        order.put("items",db.queryForList("""
                SELECT title,label,sku,quantity,price_minor AS priceMinor FROM order_item WHERE order_id=? ORDER BY sku
                """,id));
        return order;
    }

    private String lockOrder(long buyer,long id) {
        var rows = db.queryForList("SELECT status FROM shop_order WHERE id=? AND buyer_id=? FOR UPDATE",
                String.class,id,buyer);
        if (rows.isEmpty()) throw new ResponseStatusException(NOT_FOUND);
        return rows.getFirst();
    }

    @PostMapping("/api/buyer/orders/{id}/test-payment")
    Map<String,Object> pay(HttpServletRequest request,@PathVariable long id) {
        demoOnly();
        long buyer = buyers.require(request);
        String state = lockOrder(buyer,id);
        if (state.equals("PENDING")) {
            boolean expired = db.queryForObject("SELECT expires_at<=NOW(6) FROM shop_order WHERE id=?",Boolean.class,id);
            state = expired ? "EXPIRED" : "PAID";
            settle(id,state);
        }
        if (state.equals("EXPIRED") || state.equals("CANCELLED")) {
            payment(id,"LATE");
            event(id,"LATE_PAYMENT");
        } else if (state.equals("PAID")) {
            payment(id,"SUCCESS");
        }
        return order(buyer,id);
    }

    private void payment(long id,String result) {
        db.update("""
                INSERT INTO test_payment(order_id,event_id,amount_minor,result)
                SELECT id,UUID(),total_minor,? FROM shop_order WHERE id=?
                ON DUPLICATE KEY UPDATE result=test_payment.result
                """,result,id);
    }

    @PostMapping("/api/buyer/orders/{id}/cancel")
    void cancel(HttpServletRequest request,@PathVariable long id) {
        long buyer = buyers.require(request);
        String state = lockOrder(buyer,id);
        if (state.equals("CANCELLED")) return;
        check(state.equals("PENDING"));
        settle(id,"CANCELLED");
    }

    @PostMapping("/api/buyer/orders/{id}/complete")
    void complete(HttpServletRequest request,@PathVariable long id) {
        String state = lockOrder(buyers.require(request),id);
        if (state.equals("COMPLETED")) return;
        check(state.equals("SHIPPED"));
        change(id,"COMPLETED");
    }

    @PostMapping("/api/admin/orders/{id}/shipments")
    void ship(@PathVariable long id) {
        demoOnly();
        var rows = db.queryForList("SELECT status FROM shop_order WHERE id=? FOR UPDATE",String.class,id);
        if (rows.isEmpty()) throw new ResponseStatusException(NOT_FOUND);
        check(rows.getFirst().equals("PAID"));
        db.update("INSERT INTO shipment(order_id,tracking) VALUES(?,?)",id,"DEMO-"+id);
        change(id,"SHIPPED");
    }

    @org.springframework.scheduling.annotation.Scheduled(fixedDelay=30000,initialDelay=30000)
    public void expire() {
        if (!"test".equals(System.getenv("EC2_MODE"))) return;
        var due = db.queryForList("""
                SELECT id FROM shop_order WHERE status='PENDING' AND expires_at<=NOW(6)
                ORDER BY expires_at LIMIT 20 FOR UPDATE SKIP LOCKED
                """,Long.class);
        for (long id : due) settle(id,"EXPIRED");
    }

    private void settle(long id,String state) {
        var lines = db.queryForList("SELECT sku,quantity FROM order_item WHERE order_id=? ORDER BY sku",id);
        for (var line : lines) {
            int quantity = (Integer)line.get("quantity");
            check(db.update("""
                    UPDATE inventory SET reserved=reserved-?,on_hand=on_hand-?,stock_version=stock_version+1
                    WHERE sku=? AND reserved>=?
                    """,quantity,state.equals("PAID")?quantity:0,line.get("sku"),quantity)==1);
        }
        change(id,state);
    }

    private void change(long id,String state) {
        db.update("UPDATE shop_order SET status=? WHERE id=?",state,id);
        event(id,state);
    }

    private void event(long id,String state) {
        db.update("INSERT INTO order_event(order_id,kind) VALUES(?,?) ON DUPLICATE KEY UPDATE kind=kind",id,state);
    }

    private static void demoOnly() {
        if (!"test".equals(System.getenv("EC2_MODE"))) throw new ResponseStatusException(FORBIDDEN);
    }

    private static void check(boolean ok) {
        if (!ok) throw new ResponseStatusException(CONFLICT);
    }
}
