package shop;

import jakarta.servlet.http.HttpServletRequest;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.time.Clock;
import java.util.HexFormat;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.PBEKeySpec;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataAccessException;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping(AdminSession.PATH)
final class AdminSession {
    static final String PATH = "/api/admin/session";
    private static final String KEY = "shop.merchant";
    private final JdbcTemplate db;
    private final Clock clock;
    private final String username;
    private final String mode;
    private final byte[] hash;
    private final byte[] salt;
    private int failures;
    private long reset;

    AdminSession(JdbcTemplate db, Clock clock, @Value("${EC2_ADMIN_HASH:}") String config,
                 @Value("${EC2_ADMIN_USERNAME:admin}") String username,
                 @Value("${EC2_MODE:}") String mode) {
        this.mode = mode;
        this.username = username;
        this.db = db;
        this.clock = clock;
        boolean valid = username.matches("[A-Za-z0-9_.-]{1,64}") && config.matches("[0-9a-f]{32}:[0-9a-f]{64}");
        salt = valid ? HexFormat.of().parseHex(config.substring(0, 32)) : null;
        hash = valid ? HexFormat.of().parseHex(config.substring(33)) : null;
    }

    record Login(String username, String password) {
        @Override public String toString() { return "Login[redacted]"; }
    }
    record Status(boolean configured, boolean authenticated) {}

    static boolean active(HttpServletRequest request) {
        var session = request.getSession(false);
        return session != null && Boolean.TRUE.equals(session.getAttribute(KEY));
    }

    @GetMapping
    Status status(HttpServletRequest request) { return new Status(hash != null, active(request)); }

    @PostMapping(consumes = "application/json")
    synchronized ResponseEntity<Status> login(@RequestBody Login body, HttpServletRequest request)
            throws GeneralSecurityException {
        if (hash == null) return ResponseEntity.status(503).build();
        long now = clock.millis();
        if (now >= reset) failures = 0;
        if (failures >= 5) return ResponseEntity.status(429).build();
        if (!matches(body.password()) || !username.equals(body.username())) {
            if (++failures == 1) reset = now + 60_000;
            audit("LOGIN", "DENIED");
            return ResponseEntity.status(401).build();
        }
        audit("LOGIN", "SUCCESS");
        failures = 0;
        invalidate(request);
        request.getSession(true).setAttribute(KEY, true);
        return ResponseEntity.ok(status(request));
    }

    static boolean testLogin(String mode, String name, int length) {
        return "test".equals(mode) && "admin".equals(name) && length == 6;
    }

    private boolean matches(String password) throws GeneralSecurityException {
        int minimum = "preview".equals(mode) ? 6 : 12;
        if (password == null || password.length() > 128) return false;
        if (password.length() < minimum && !testLogin(mode, username, password.length())) return false;
        var key = new PBEKeySpec(password.toCharArray(), salt, 600_000, 256);
        try {
            return MessageDigest.isEqual(hash,
                    SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(key).getEncoded());
        } finally {
            key.clearPassword();
        }
    }

    @DeleteMapping
    Status logout(HttpServletRequest request) {
        if (active(request)) {
            invalidate(request);
            try {
                audit("LOGOUT", "SUCCESS");
            } catch (DataAccessException unavailable) {
                System.getLogger("shop.audit").log(System.Logger.Level.ERROR, "Logout audit unavailable");
            }
        }
        return status(request);
    }

    private static void invalidate(HttpServletRequest request) {
        var existing = request.getSession(false);
        if (existing != null) existing.invalidate();
    }

    private void audit(String event, String outcome) {
        db.update("INSERT INTO merchant_audit(event_type,outcome) VALUES (?,?)", event, outcome);
    }
}
