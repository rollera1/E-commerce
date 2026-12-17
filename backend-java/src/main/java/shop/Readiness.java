package shop;

import java.util.Map;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.SERVICE_UNAVAILABLE;

@RestController
class Readiness {
    private final JdbcTemplate db;

    Readiness(JdbcTemplate db) {
        this.db = db;
    }

    @GetMapping("/api/health")
    Map<String,String> health() {
        boolean test = "test".equals(System.getenv("EC2_MODE"));
        if (!new ClassPathResource("static/index.html").exists()
                || !new ClassPathResource("static/shop/index.html").exists()
                || !(test ? "ec2_shop" : "ec2_preview").equals(db.queryForObject("SELECT DATABASE()", String.class))) {
            throw new ResponseStatusException(SERVICE_UNAVAILABLE);
        }
        return Map.of("status","UP", "mode",test ? "test" : "preview");
    }
}
