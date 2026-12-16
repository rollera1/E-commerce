package shop;

import jakarta.servlet.http.HttpServletRequest;
import java.util.List;
import java.util.Map;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;

@RestController
@RequestMapping("/api/buyer/cart")
@Transactional
class Cart {
    private final Buyers buyers;
    private final JdbcTemplate db;

    Cart(Buyers buyers, JdbcTemplate db) {
        this.buyers = buyers;
        this.db = db;
    }

    record Update(Long version, Integer quantity) {}
    record View(long version, List<Map<String,Object>> items) {}

    @GetMapping
    View get(HttpServletRequest request) {
        long buyer = buyers.require(request);
        return view(buyer, db.queryForObject("SELECT cart_version FROM buyer WHERE id=?", Long.class, buyer));
    }

    @Transactional(isolation = org.springframework.transaction.annotation.Isolation.READ_COMMITTED)
    @PutMapping("/items/{sku}")
    View put(HttpServletRequest request, @PathVariable String sku, @RequestBody Update update) {
        long buyer = buyers.require(request);
        if (!sku.matches("[A-Z0-9_-]{1,64}") || update.version() == null || update.version() < 0
                || update.quantity() == null || update.quantity() < 0 || update.quantity() > 99)
            throw new ResponseStatusException(BAD_REQUEST);
        long current = db.queryForObject("SELECT cart_version FROM buyer WHERE id=? FOR UPDATE", Long.class, buyer);
        if (current != update.version()) throw new ResponseStatusException(CONFLICT);
        int quantity = update.quantity();
        int previous = db.queryForObject("""
                SELECT COALESCE(MAX(quantity),0) FROM cart_line WHERE buyer_id=? AND sku=?
                """, Integer.class, buyer, sku);
        if (previous == quantity) return view(buyer, current);
        if (quantity == 0) {
            db.update("DELETE FROM cart_line WHERE buyer_id=? AND sku=?", buyer, sku);
        } else {
            var available = db.queryForList("""
                    SELECT i.on_hand-i.reserved FROM inventory i JOIN product p ON p.id=i.product_id
                    JOIN product_variant v ON v.product_id=p.id AND v.version=p.published AND v.sku=i.sku
                    WHERE i.sku=? FOR UPDATE
                    """, Integer.class, sku);
            if (available.isEmpty()) throw new ResponseStatusException(NOT_FOUND);
            if (available.getFirst() < quantity) throw new ResponseStatusException(CONFLICT);
            db.update("""
                    INSERT INTO cart_line(buyer_id,sku,quantity) VALUES(?,?,?)
                    ON DUPLICATE KEY UPDATE quantity=?
                    """, buyer, sku, quantity, quantity);
        }
        db.update("UPDATE buyer SET cart_version=cart_version+1 WHERE id=?", buyer);
        return view(buyer, current + 1);
    }

    private View view(long buyer, long version) {
        return new View(version, db.queryForList("""
                SELECT c.sku,c.quantity,p.id AS productId,p.currency,r.title,v.label,v.price_minor AS priceMinor,
                  IF(v.sku IS NULL,0,i.on_hand-i.reserved) AS available
                FROM cart_line c JOIN inventory i ON c.sku=i.sku JOIN product p ON p.id=i.product_id
                LEFT JOIN product_variant v ON v.product_id=p.id AND v.version=p.published AND v.sku=c.sku
                LEFT JOIN product_revision r ON r.product_id=v.product_id AND r.version=v.version
                WHERE c.buyer_id=? ORDER BY c.sku
                """, buyer));
    }
}
