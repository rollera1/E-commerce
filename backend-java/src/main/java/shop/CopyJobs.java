package shop;

import java.io.IOException;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.HashMap;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import static org.springframework.http.HttpStatus.*;

@RestController
@RequestMapping("/api/admin/copy")
class CopyJobs {
    private final JdbcTemplate db;
    private final ObjectMapper json;
    private final Catalog catalog;

    CopyJobs(JdbcTemplate db, ObjectMapper json, Catalog catalog) {
        this.db = db;
        this.json = json;
        this.catalog = catalog;
    }

    record Start(UUID id, String pid, UUID parent, Boolean live, java.math.BigDecimal maxUsd, UUID selectionId) {}
    record Review(boolean approve, String reason) {}
    record Handoff(String variantId, int baseVersion, byte[] image, List<Draft.Variant> variants) {}
    record Search(String keyword, int maxUsd, UUID id) {}

    JsonNode execute(Map<String,Object> input) {
        String script = System.getenv("EC2_AGENT_SCRIPT");
        if (script == null || !Path.of(script).isAbsolute()) return error("AGENT_DISABLED");
        var builder = new ProcessBuilder(System.getenv().getOrDefault("EC2_PYTHON","python"), "-E", "-s", script);
        builder.environment().keySet().removeIf(key -> !List.of("PATH","SYSTEMROOT","TEMP","TMP","USERPROFILE",
                "SHOP_PROVIDER_FILE","EC2_MODE","EC2_WORKER_PASSWORD").contains(key.toUpperCase(java.util.Locale.ROOT)));
        if (!List.of("search","copy","photo").contains(input.get("action")))
            builder.environment().remove("SHOP_PROVIDER_FILE");
        if ("inventory".equals(input.get("action"))) {
            builder.environment().remove("EC2_WORKER_PASSWORD");
            String file = System.getenv("EC2_STOCK_PROVIDER");
            if (file == null) return error("CJ_DISABLED");
            builder.environment().put("SHOP_PROVIDER_FILE", file);
        }
        builder.redirectError(ProcessBuilder.Redirect.DISCARD);
        int maxBytes="photo".equals(input.get("action"))?4_010_000:131072;
        Process worker = null;
        try {
            worker = builder.start();
            var stream = worker.getInputStream();
            var output = CompletableFuture.supplyAsync(() -> {
                try (stream) { return stream.readNBytes(maxBytes+1); }
                catch (IOException e) { return new byte[0]; }
            });
            try (var stdin = worker.getOutputStream()) {
                stdin.write(json.writeValueAsBytes(input));
            }
            if (!worker.waitFor(155, TimeUnit.SECONDS)) return error("WORKER_TIMEOUT");
            byte[] bytes = output.get(3, TimeUnit.SECONDS);
            if (worker.exitValue()!=0 || bytes.length>maxBytes) return error("WORKER_FAILED");
            var report = json.readTree(bytes);
            if (report.has("error")) return report;
            if (!report.path("result").isObject()) return error("INVALID_REPORT");
            return report;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return error("INTERRUPTED");
        } catch (Exception e) {
            return error("WORKER_FAILED");
        } finally {
            if (worker!=null && worker.isAlive()) worker.destroyForcibly();
        }
    }

    private JsonNode error(String code) {
        return json.createObjectNode().put("error",code);
    }

    @GetMapping("/selections")
    JsonNode selections() {
        return execute(Map.of("action","selections"));
    }

    @PostMapping("/search")
    JsonNode search(@RequestBody Search input) {
        if (input.keyword()==null || input.keyword().isBlank() || input.keyword().length()>80)
            throw new ResponseStatusException(BAD_REQUEST);
        return execute(Map.of("action","search","keyword",input.keyword(),"maxUsd",input.maxUsd(),
                "runId",(input.id()==null ? UUID.randomUUID() : input.id()).toString()));
    }

    @GetMapping
    List<Map<String,Object>> recent() {
        return db.queryForList("""
                SELECT id,source_id AS pid,parent_id AS parent,state,live,reason,created_at AS createdAt,
                    COALESCE(report->>'$.result.content.title',execution_request->>'$.previous.title',
                             report->>'$.result.snapshot.name') AS title
                FROM copy_job ORDER BY state='PENDING' DESC,created_at DESC LIMIT 50
                """);
    }

    @GetMapping("/{id}")
    Map<String,Object> read(@PathVariable UUID id) {
        var rows = db.queryForList("""
                SELECT id,source_id AS pid,parent_id AS parent,state,live,reason,CAST(report AS CHAR) AS report,
                       execution_request->>'$.selectionId' AS selectionId
                FROM copy_job WHERE id=?
                """,id.toString());
        if (rows.isEmpty()) throw new ResponseStatusException(NOT_FOUND);
        var job = rows.getFirst();
        if (job.get("report") instanceof String text) job.put("report",json.readTree(text));
        var linked=db.queryForList("""
                SELECT product_id AS productId,version,state FROM product_revision
                WHERE generation_key=? AND product_id=(SELECT id FROM product WHERE source_key=?)
                """,id.toString(),"agent:"+job.get("pid"));
        if (!linked.isEmpty()) job.put("linked",linked.getFirst());
        job.put("baseVersion",db.queryForObject("SELECT COALESCE(MAX(latest),0) FROM product WHERE source_key=?",
                Integer.class,"agent:"+job.get("pid")));
        return job;
    }

    @GetMapping("/{id}/trace")
    JsonNode trace(@PathVariable UUID id) {
        return execute(Map.of("action","trace","runId",id.toString()));
    }

    @PostMapping
    Map<String,Object> start(@RequestBody Start input) {
        if (input.id()==null || input.live()==null || input.pid()==null || !input.pid().matches("[A-Za-z0-9_-]{1,64}"))
            throw new ResponseStatusException(BAD_REQUEST);
        var task = new HashMap<String,Object>();
        task.put("action","copy");
        task.put("runId",input.id().toString());
        task.put("pid",input.pid());
        task.put("live",input.live());
        String parent = input.parent()==null ? null : input.parent().toString();
        if (parent==null && !"sample-lamp".equals(input.pid())) {
            var limit = input.maxUsd();
            if (limit==null || limit.signum()<=0 || limit.scale()>2 ||
                    limit.compareTo(java.math.BigDecimal.valueOf(100000))>0)
                throw new ResponseStatusException(BAD_REQUEST);
            task.put("maxUsd",limit.toPlainString());
            if (!input.live() || input.selectionId()==null) throw new ResponseStatusException(BAD_REQUEST);
            if (input.selectionId()!=null) task.put("selectionId",input.selectionId().toString());
        }
        if (parent!=null) {
            var prior = read(input.parent());
            if (!input.pid().equals(prior.get("pid")) || !"REJECTED".equals(prior.get("state"))
                    || !input.live().equals(prior.get("live")) || input.selectionId()!=null || input.maxUsd()!=null)
                throw new ResponseStatusException(CONFLICT);
            var result = ((JsonNode)prior.get("report")).path("result");
            task.put("snapshot",result.path("snapshot"));
            task.put("feedback",prior.get("reason"));
            task.put("previous",result.path("content"));
            if (prior.get("selectionId")!=null) task.put("selectionId",prior.get("selectionId"));
        }
        try {
            db.update("INSERT INTO copy_job(id,source_id,parent_id,live,state,execution_request) VALUES(?,?,?,?,'RUNNING',?)",
                    input.id().toString(),input.pid(),parent,input.live(),json.writeValueAsString(task));
        } catch (DuplicateKeyException repeated) {
            var job = read(input.id());
            if (!input.pid().equals(job.get("pid")) || !input.live().equals(job.get("live"))
                    || !java.util.Objects.equals(parent,job.get("parent"))) throw new ResponseStatusException(CONFLICT);
            if (!json.valueToTree(task).equals(request(input.id()))) throw new ResponseStatusException(CONFLICT);
            return job;
        }
        if (input.live() && System.getenv("EC2_WORKER_PASSWORD")!=null) {
            Thread.startVirtualThread(()->store(input.id(),execute(task)));
            return read(input.id());
        }
        return store(input.id(),execute(task));
    }

    private JsonNode request(UUID id) {
        String saved=db.queryForObject("SELECT CAST(execution_request AS CHAR) FROM copy_job WHERE id=?",
                String.class,id.toString());
        return saved==null ? null : json.readTree(saved);
    }

    static boolean awaitingWorker(String error) {
        return List.of("IN_PROGRESS","UNAVAILABLE","INTERRUPTED","WORKER_FAILED","WORKER_TIMEOUT").contains(error);
    }

    private Map<String,Object> store(UUID id, JsonNode report) {
        String error=report.path("error").asString("");
        if (System.getenv("EC2_WORKER_PASSWORD")!=null &&
                awaitingWorker(error))
            return read(id);
        String state = report.path("result").path("content").isObject() ? "PENDING" : "FAILED";
        db.update("UPDATE copy_job SET state=?,report=? WHERE id=? AND state='RUNNING'",
                state,json.writeValueAsString(report),id.toString());
        return read(id);
    }

    @PostMapping("/{id}/cancel")
    Map<String,Object> cancel(@PathVariable UUID id) {
        if (!"RUNNING".equals(read(id).get("state"))) throw new ResponseStatusException(CONFLICT);
        var report=execute(Map.of("action","cancel","runId",id.toString()));
        if (!"CANCELLED".equals(report.path("error").asString("")))
            throw new ResponseStatusException(CONFLICT);
        return store(id,report);
    }

    @PostMapping("/{id}/review")
    Map<String,Object> review(@PathVariable UUID id,@RequestBody Review review) {
        if (!review.approve() && (review.reason()==null || review.reason().isBlank() || review.reason().length()>500))
            throw new ResponseStatusException(BAD_REQUEST);
        if (db.update("UPDATE copy_job SET state=?,reason=? WHERE id=? AND state='PENDING'",
                review.approve()?"APPROVED":"REJECTED",review.approve()?null:review.reason(),id.toString())!=1)
            throw new ResponseStatusException(CONFLICT);
        return read(id);
    }

    @PostMapping("/{id}/photo/{vid}")
    JsonNode photo(@PathVariable UUID id, @PathVariable String vid) {
        var job=read(id);
        if (!"APPROVED".equals(job.get("state"))) throw new ResponseStatusException(CONFLICT);
        for (var v:((JsonNode)job.get("report")).at("/result/snapshot/variants"))
            if (vid.equals(v.path("vid").asString()))
                return execute(Map.of("action","photo","pid",job.get("pid"),"vid",vid));
        throw new ResponseStatusException(BAD_REQUEST);
    }

    @PostMapping("/{id}/draft")
    @Transactional
    Catalog.Version draft(@PathVariable UUID id,@RequestBody Handoff input) {
        var job = read(id);
        if (!"APPROVED".equals(job.get("state"))) throw new ResponseStatusException(CONFLICT);
        var result = ((JsonNode)job.get("report")).path("result");
        var copy = result.path("content");
        if (!"sample-lamp".equals(job.get("pid"))) {
            verifyVariant(result.path("snapshot"),input);
        }
        var version=catalog.create(new Draft("agent:"+job.get("pid"),id.toString(),input.baseVersion(),"USD",
                copy.path("title").asString(),copy.path("description").asString(),input.image(),input.variants()));
        if (!"sample-lamp".equals(job.get("pid")) && "test".equals(System.getenv("EC2_MODE"))) {
            var sku=input.variants().getFirst().sku();
            if (sku.equals("CJ-"+input.variantId()) && sku.matches("CJ-[A-Z0-9_-]{1,61}"))
                db.update("""
                    INSERT INTO cj_inventory(sku,origin,supply) VALUES(?,'US','WAREHOUSE')
                    ON DUPLICATE KEY UPDATE sku=cj_inventory.sku
                    """,sku);
        }
        return version;
    }

    static void verifyVariant(JsonNode facts,Handoff input) {
        if (input.variants()==null || input.variants().size()!=1 || input.variantId()==null)
            throw new ResponseStatusException(BAD_REQUEST);
        var selected=input.variants().getFirst();
        for (var variant:facts.path("variants")) {
            if (selected!=null && input.variantId().equals(variant.path("vid").asString())
                    && "US".equals(variant.path("country").asString())
                    && variant.path("name").asString().equals(selected.label())
                    && selected.stock()!=null && selected.stock()>0
                    && selected.stock()<=variant.path("warehouse").asInt(0)) return;
        }
        throw new ResponseStatusException(BAD_REQUEST);
    }

    @org.springframework.scheduling.annotation.Scheduled(fixedDelay=60000,initialDelay=60000)
    public void recover() {
        if (System.getenv("EC2_WORKER_PASSWORD")!=null) {
            var ids=db.queryForList("""
                    SELECT id FROM copy_job WHERE state='RUNNING' AND execution_request IS NOT NULL
                    AND created_at<NOW()-INTERVAL 3 MINUTE ORDER BY updated_at LIMIT 5
                    """,String.class);
            for (var key:ids) {
                var id=UUID.fromString(key);
                var task=json.convertValue(request(id),new tools.jackson.core.type.TypeReference<Map<String,Object>>(){});
                store(id,execute(task));
            }
        }
        db.update("""
                UPDATE copy_job SET state='FAILED',report=JSON_OBJECT('error','INTERRUPTED')
                WHERE state='RUNNING' AND execution_request IS NULL AND created_at<NOW()-INTERVAL 5 MINUTE
                """);
    }
}
