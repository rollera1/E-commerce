package shop;

import java.util.Map;
import java.util.Objects;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;
import static org.springframework.http.HttpStatus.*;

@RestController
@RequestMapping("/api/admin/products/{id}/knowledge")
class Knowledge {
    private final JdbcTemplate db;
    private final CopyJobs worker;

    Knowledge(JdbcTemplate db, CopyJobs worker) {
        this.db=db;
        this.worker=worker;
    }

    private JsonNode call(Map<String,Object> task) {
        var report=worker.execute(task);
        if ("NOTE_CONFLICT".equals(report.path("error").asString("")))
            throw new ResponseStatusException(CONFLICT);
        if (!report.has("result")) throw new ResponseStatusException(SERVICE_UNAVAILABLE);
        return report.path("result");
    }

    private static final String PENDING = """
            SELECT p.id, e.last_id AS event, p.published AS version, r.title, r.description
            FROM product p JOIN (
                SELECT product_id,MAX(id) AS last_id FROM catalog_event
                WHERE action IN ('publish','withdraw') GROUP BY product_id
            ) e ON e.product_id=p.id
            LEFT JOIN product_revision r ON r.product_id=p.id AND r.version=p.published
            LEFT JOIN knowledge_sync s ON s.product_id=p.id
            WHERE e.last_id>COALESCE(s.event_id,0)
            """;

    private void project(Map<String,Object> row) {
        row.put("action","sync");
        call(row);
        db.update("""
                INSERT INTO knowledge_sync(product_id,event_id) VALUES (?,?)
                ON DUPLICATE KEY UPDATE event_id=GREATEST(event_id,?)
                """,row.get("id"),row.get("event"),row.get("event"));
    }

    @Scheduled(fixedDelay=15000,initialDelay=15000)
    public void reconcile() {
        if (System.getenv("EC2_WORKER_PASSWORD")==null) return;
        for (var row:db.queryForList(PENDING+" ORDER BY e.last_id DESC LIMIT 5")) {
            try { project(row); }
            catch (ResponseStatusException unavailable) { return; }
        }
    }

    private Integer published(long id) {
        var rows=db.queryForList("SELECT published FROM product WHERE id=?", Integer.class,id);
        if (rows.isEmpty()) throw new ResponseStatusException(NOT_FOUND);
        return rows.getFirst();
    }

    private JsonNode view(long id, JsonNode knowledge) {
        var current=published(id);
        var result=tools.jackson.databind.node.JsonNodeFactory.instance.objectNode();
        result.put("revision",knowledge.path("revision").asInt());
        result.put("note",knowledge.path("note").asString(""));
        boolean active=current!=null && Objects.equals(current,knowledge.path("version").asInt(-1));
        result.put("status",current==null ? "OFFLINE" : active ? "READY" : "PENDING");
        if (active) {
            result.put("version",current);
            result.put("title",knowledge.path("title").asString());
            result.put("description",knowledge.path("description").asString());
        }
        return result;
    }

    @GetMapping
    JsonNode read(@PathVariable long id) {
        return view(id,call(Map.of("action","knowledge","id",id)));
    }

    @PostMapping("/sync")
    JsonNode sync(@PathVariable long id) {
        db.queryForList(PENDING+" AND p.id=?",id).forEach(this::project);
        return read(id);
    }

    record Note(int revision,String note) {}

    @PutMapping
    JsonNode save(@PathVariable long id,@RequestBody Note input) {
        if (input.note()==null || input.note().length()>1500 || input.revision()<0)
            throw new ResponseStatusException(BAD_REQUEST);
        published(id);
        return view(id,call(Map.of("action","note","id",id,"note",input.note().strip(),"revision",input.revision())));
    }
}
