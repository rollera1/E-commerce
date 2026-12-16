package shop;

import jakarta.servlet.http.HttpServletRequest;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;

@RestController
@RequestMapping("/api/buyer/addresses")
class Addresses {
    private static final Set<String> STATES = Set.of(("AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD "
            + "MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY "
            + "AS GU MP PR VI AA AE AP").split(" "));
    private static final String SELECT = """
            SELECT id,recipient,street,unit,city,state,zip,'US' AS country FROM buyer_address WHERE buyer_id=?
            """;
    private final Buyers buyers;
    private final JdbcTemplate db;

    Addresses(Buyers buyers, JdbcTemplate db) {
        this.buyers = buyers;
        this.db = db;
    }

    record Input(String recipient, String street, String unit, String city, String state, String zip, String country) {
        @Override public String toString() { return "Address[redacted]"; }
    }

    @GetMapping
    List<Map<String,Object>> list(HttpServletRequest request) {
        return db.queryForList(SELECT + " ORDER BY created_at DESC", buyers.require(request));
    }

    @GetMapping("/{id}")
    Map<String,Object> get(HttpServletRequest request, @PathVariable String id) {
        return find(buyers.require(request), id);
    }

    Map<String,Object> find(long buyer, String id) {
        var rows = db.queryForList(SELECT + " AND id=?", buyer, id);
        if (rows.isEmpty()) throw new ResponseStatusException(NOT_FOUND);
        return rows.getFirst();
    }

    @PutMapping("/{id}")
    void save(HttpServletRequest request, @PathVariable String id, @RequestBody Input input) {
        long buyer = buyers.require(request);
        if (!id.matches("[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}") || !"US".equals(input.country())
                || input.state() == null || !STATES.contains(input.state())
                || input.zip() == null || !input.zip().matches("[0-9]{5}(-[0-9]{4})?"))
            throw new ResponseStatusException(BAD_REQUEST);
        var unit = input.unit() == null || input.unit().isBlank() ? "" : clean(input.unit(), 64);
        db.update("""
                INSERT INTO buyer_address(buyer_id,id,recipient,street,unit,city,state,zip)
                VALUES (?,?,?,?,?,?,?,?) AS incoming ON DUPLICATE KEY UPDATE
                recipient=incoming.recipient,street=incoming.street,unit=incoming.unit,
                city=incoming.city,state=incoming.state,zip=incoming.zip
                """, buyer, id, clean(input.recipient(),100), clean(input.street(),140), unit,
                clean(input.city(),80), input.state(), input.zip());
    }

    private static String clean(String value, int limit) {
        if (value == null || value.isBlank() || value.length()>limit || value.chars().anyMatch(Character::isISOControl))
            throw new ResponseStatusException(BAD_REQUEST);
        return value.strip();
    }
}
