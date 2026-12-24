package shop;

import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Clock;
import java.util.HexFormat;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.PBEKeySpec;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;

@RestController
@RequestMapping("/api/buyer")
final class Buyers {
    private final JdbcTemplate db;
    private final Clock clock;
    private final SecureRandom random = new SecureRandom();
    private final Map<String, Integer> attempts = new ConcurrentHashMap<>();
    private final String mode;
    private long window;

    Buyers(JdbcTemplate db, Clock clock, @Value("${EC2_MODE:}") String mode) {
        this.mode = mode;
        this.db = db;
        this.clock = clock;
    }

    record Credentials(String handle, String password) {
        @Override public String toString() { return "Credentials[redacted]"; }
    }

    private synchronized String validate(Credentials input, String address, boolean registering) {
        if (clock.millis() >= window) {
            attempts.clear();
            window = clock.millis() + 60_000;
        }
        if (attempts.merge(address, 1, Integer::sum) > 20) throw new ResponseStatusException(TOO_MANY_REQUESTS);
        if (input.handle() == null || !input.handle().matches("[a-zA-Z0-9_-]{3,40}")
                || input.password() == null || input.password().length() > 128)
            throw new ResponseStatusException(BAD_REQUEST);
        String handle = input.handle().toLowerCase(Locale.ROOT);
        int length = input.password().length();
        if (length < 12 && (registering || !AdminSession.testLogin(mode, handle, length)))
            throw new ResponseStatusException(BAD_REQUEST);
        return handle;
    }

    @PostMapping(value="/accounts", consumes="application/json")
    @ResponseStatus(CREATED)
    void register(@RequestBody Credentials input, HttpServletRequest request) {
        String handle = validate(input, request.getRemoteAddr(), true);
        byte[] salt = random(16);
        try {
            db.update("INSERT INTO buyer(handle,salt,digest) VALUES(?,?,?)",
                    handle, salt, derive(input.password(), salt));
        } catch (DuplicateKeyException duplicate) {
            throw new ResponseStatusException(CONFLICT);
        }
    }

    @PostMapping(value="/sessions", consumes="application/json")
    void login(@RequestBody Credentials input, HttpServletRequest request, HttpServletResponse response) {
        String handle = validate(input, request.getRemoteAddr(), false);
        var rows = db.queryForList("SELECT id,salt,digest FROM buyer WHERE handle=?", handle);
        byte[] salt = rows.isEmpty() ? random(16) : (byte[])rows.getFirst().get("salt");
        byte[] candidate = derive(input.password(), salt);
        if (rows.isEmpty() || !MessageDigest.isEqual(candidate, (byte[])rows.getFirst().get("digest")))
            throw new ResponseStatusException(UNAUTHORIZED);
        revoke(request);
        var token = random(32);
        db.update("INSERT INTO buyer_session(token_hash,buyer_id,expires_at) VALUES(?,?,NOW()+INTERVAL 2 HOUR)",
                hash(token), rows.getFirst().get("id"));
        setCookie(response, HexFormat.of().formatHex(token), 7200);
    }

    @DeleteMapping("/sessions/current")
    void logout(HttpServletRequest request, HttpServletResponse response) {
        revoke(request);
        setCookie(response, "", 0);
    }

    @GetMapping("/sessions/current")
    Map<String,Object> current(HttpServletRequest request) {
        return db.queryForMap("SELECT handle FROM buyer WHERE id=?", require(request));
    }

    long require(HttpServletRequest request) {
        var key = tokenHash(request);
        if (key != null) {
            var matches = db.queryForList("SELECT buyer_id FROM buyer_session WHERE token_hash=? AND expires_at>NOW()",
                    Long.class, key);
            if (!matches.isEmpty()) return matches.getFirst();
        }
        throw new ResponseStatusException(UNAUTHORIZED);
    }

    private void revoke(HttpServletRequest request) {
        var key = tokenHash(request);
        if (key != null) db.update("DELETE FROM buyer_session WHERE token_hash=?", key);
    }

    private void setCookie(HttpServletResponse response, String value, int age) {
        var cookie = new Cookie("EC2BUYER", value);
        cookie.setPath("/api/buyer");
        cookie.setHttpOnly(true);
        cookie.setAttribute("SameSite", "Strict");
        cookie.setMaxAge(age);
        response.addCookie(cookie);
    }

    private byte[] tokenHash(HttpServletRequest request) {
        if (request.getCookies() == null) return null;
        for (Cookie cookie : request.getCookies()) {
            if (cookie.getName().equals("EC2BUYER") && cookie.getValue().matches("[0-9a-f]{64}"))
                return hash(HexFormat.of().parseHex(cookie.getValue()));
        }
        return null;
    }

    private byte[] random(int length) {
        byte[] result = new byte[length];
        random.nextBytes(result);
        return result;
    }

    private byte[] hash(byte[] token) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(token);
        } catch (GeneralSecurityException unavailable) {
            throw new IllegalStateException(unavailable);
        }
    }

    private byte[] derive(String password, byte[] salt) {
        var spec = new PBEKeySpec(password.toCharArray(), salt, 600_000, 256);
        try {
            return SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).getEncoded();
        } catch (GeneralSecurityException unavailable) {
            throw new IllegalStateException(unavailable);
        } finally {
            spec.clearPassword();
        }
    }
}
