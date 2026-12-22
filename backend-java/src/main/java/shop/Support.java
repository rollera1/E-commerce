package shop;

import jakarta.servlet.http.HttpServletRequest;
import java.util.Map;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;
import static org.springframework.http.HttpStatus.*;

@RestController
class Support {
    private final JdbcTemplate db;
    private final Buyers buyers;
    private final Knowledge knowledge;
    private final CopyJobs worker;
    private final TransactionTemplate tx;

    Support(JdbcTemplate db,Buyers buyers,Knowledge knowledge,CopyJobs worker,TransactionTemplate tx) {
        this.db=db;
        this.buyers=buyers;
        this.knowledge=knowledge;
        this.worker=worker;
        this.tx=tx;
    }

    record Message(UUID id,String text) {
        void validate() {
            if (id==null || text==null || text.isBlank() || text.length()>600)
                throw new ResponseStatusException(BAD_REQUEST);
        }
    }

    @GetMapping("/api/buyer/support/orders/{id}")
    Map<String,Object> order(@PathVariable long id,HttpServletRequest request) {
        long buyer=buyers.require(request);
        var rows=db.queryForList("""
                SELECT o.id,o.status,s.tracking FROM shop_order o
                LEFT JOIN shipment s ON s.order_id=o.id WHERE o.buyer_id=? AND o.id=?
                """,buyer,id);
        if (rows.isEmpty()) throw new ResponseStatusException(NOT_FOUND);
        return rows.getFirst();
    }

    @GetMapping("/api/buyer/support/{product}")
    Map<String,Object> get(@PathVariable long product,HttpServletRequest request) {
        return history(buyers.require(request),product);
    }

    private Map<String,Object> history(long buyer,long product) {
        var rows=db.queryForList("SELECT id,state FROM support_thread WHERE buyer_id=? AND product_id=?",buyer,product);
        if (rows.isEmpty()) return Map.of("state","BOT","messages",java.util.List.of());
        return conversation(rows.getFirst());
    }

    private Map<String,Object> conversation(Map<String,Object> row) {
        row.put("messages",db.queryForList("""
                SELECT * FROM (SELECT id,sender,body,evidence,created_at AS sentAt FROM support_message
                WHERE thread_id=? ORDER BY id DESC LIMIT 100) recent ORDER BY id
                """,row.get("id")));
        return row;
    }

    private boolean repeated(String thread,Message input,String sender) {
        var rows=db.queryForList("SELECT body FROM support_message WHERE thread_id=? AND request_id=? AND sender=?",
                String.class,thread,input.id().toString(),sender);
        if (rows.isEmpty()) return false;
        if (!rows.getFirst().equals(input.text())) throw new ResponseStatusException(CONFLICT);
        return true;
    }

    private void send(String thread,UUID id,String sender,String body,String evidence) {
        db.update("INSERT INTO support_message(thread_id,request_id,sender,body,evidence) VALUES(?,?,?,?,?)",
                thread,id.toString(),sender,body,evidence);
    }

    @GetMapping("/api/admin/support")
    java.util.List<Map<String,Object>> inbox(@RequestParam(defaultValue="0") int page) {
        if (page<0 || page>1000000) throw new ResponseStatusException(BAD_REQUEST);
        return db.queryForList("""
                SELECT t.id,t.state,t.product_id AS product,t.updated_at AS updatedAt,
                (SELECT body FROM support_message m WHERE m.thread_id=t.id ORDER BY m.id DESC LIMIT 1) AS latest
                FROM support_thread t ORDER BY t.state='WAITING' DESC,t.updated_at DESC,t.id LIMIT 25 OFFSET ?
                """,page*25);
    }

    private Map<String,Object> thread(UUID id,boolean lock) {
        var rows=db.queryForList("SELECT id,state,product_id AS product FROM support_thread WHERE id=?"+
                (lock?" FOR UPDATE":""),id.toString());
        if (rows.isEmpty()) throw new ResponseStatusException(NOT_FOUND);
        return rows.getFirst();
    }

    @GetMapping("/api/admin/support/{id}")
    Map<String,Object> inspect(@PathVariable UUID id) {
        var result=conversation(thread(id,false));
        result.put("sources",db.queryForList("""
                SELECT r.version,j.id AS copyId,j.state,j.execution_request->>'$.selectionId' AS selectionId
                FROM product_revision r JOIN product p ON p.id=r.product_id
                JOIN copy_job j ON j.id=r.generation_key AND p.source_key=CONCAT('agent:',j.source_id)
                WHERE r.product_id=? AND r.state IN ('LIVE','RETIRED') ORDER BY r.version DESC LIMIT 20
                """,result.get("product")));
        return result;
    }

    @PostMapping("/api/admin/support/{id}/claim")
    Map<String,Object> claim(@PathVariable UUID id) {
        return tx.execute(status->{
            var row=thread(id,true);
            if (!"HUMAN".equals(row.get("state"))) {
                db.update("UPDATE support_thread SET state='HUMAN',updated_at=NOW(6) WHERE id=?",id.toString());
                row.put("state","HUMAN");
            }
            return conversation(row);
        });
    }

    @PostMapping("/api/admin/support/{id}/reply")
    Map<String,Object> reply(@PathVariable UUID id,@RequestBody Message input) {
        input.validate();
        return tx.execute(status->{
            var row=thread(id,true);
            if (!"HUMAN".equals(row.get("state"))) throw new ResponseStatusException(CONFLICT);
            if (!repeated(id.toString(),input,"MERCHANT")) {
                send(id.toString(),input.id(),"MERCHANT",input.text(),null);
                db.update("UPDATE support_thread SET updated_at=NOW(6) WHERE id=?",id.toString());
            }
            return conversation(row);
        });
    }

    private static final java.util.regex.Pattern ORDER_QUERY = java.util.regex.Pattern.compile(
            "(?i)(?:where(?: is|'s) (?:my |the )?order|track (?:my )?order|(?:my )?order status|(?:what(?:'s| is) (?:the )?status of (?:my )?)?order(?: status)?)"
            + "(?:\\s*#?([1-9][0-9]{0,14}))?\\s*[?.]?");

    static String orderNumber(String question) {
        var match=ORDER_QUERY.matcher(question.strip());
        return match.matches() ? java.util.Objects.toString(match.group(1),"") : null;
    }

    private static final String ASK_NUMBER = "Please include the order number, for example: Where is my order #123?";

    private Map<String,Object> previous(String thread) {
        var turns=db.queryForList("""
                SELECT a.id,a.body AS answer,a.evidence,q.body AS question
                FROM support_message a JOIN support_message q
                ON q.thread_id=a.thread_id AND q.request_id=a.request_id AND q.sender='BUYER'
                WHERE a.thread_id=? AND a.sender='BOT' ORDER BY a.id DESC LIMIT 1
                """,thread);
        return turns.isEmpty()?Map.of():turns.getFirst();
    }

    static String lookup(String text, Object previousAnswer) {
        String clean=text.strip();
        if (ASK_NUMBER.equals(previousAnswer) && clean.matches("#?[1-9][0-9]{0,14}"))
            return clean.replace("#","");
        return orderNumber(clean);
    }

    private String orderAnswer(long buyer,String number) {
        if (number.isEmpty()) return ASK_NUMBER;
        var orders=db.queryForList("SELECT status FROM shop_order WHERE buyer_id=? AND id=?",
                String.class,buyer,Long.parseLong(number));
        if (orders.isEmpty()) return "I couldn't find that order in your account. Check the number in Orders.";
        return "Order #"+number+" is "+orders.getFirst().toLowerCase(java.util.Locale.ROOT)+".";
    }

    @PostMapping("/api/buyer/support/{product}")
    Map<String,Object> ask(@PathVariable long product,@RequestBody Message input,HttpServletRequest request) {
        long buyer=buyers.require(request);
        input.validate();
        var existing=db.queryForList("SELECT id,state FROM support_thread WHERE buyer_id=? AND product_id=?",buyer,product);
        if (!existing.isEmpty() && repeated((String)existing.getFirst().get("id"),input,"BUYER"))
            return history(buyer,product);
        if (existing.isEmpty() && db.queryForList("SELECT id FROM product WHERE id=? AND published IS NOT NULL",product).isEmpty())
            throw new ResponseStatusException(NOT_FOUND);
        var last=existing.isEmpty()?Map.<String,Object>of():previous((String)existing.getFirst().get("id"));
        String number=lookup(input.text(),last.get("answer"));
        JsonNode response=null;
        int version=0;
        int revision=0;
        if (number==null && (existing.isEmpty() || "BOT".equals(existing.getFirst().get("state")))) {
            try {
                var facts=knowledge.read(product);
                version=facts.path("version").asInt(0);
                revision=facts.path("revision").asInt(0);
                String suffix=" · Product "+product+" · v"+version+" · r"+revision;
                Map<String,Object> context=Map.of();
                if (last.get("evidence") instanceof String citation)
                    context=Map.of("question",last.get("question"),"answer",last.get("answer"),
                            "stale",!citation.endsWith(suffix));
                response=worker.execute(Map.of("action","answer","question",input.text(),
                        "previous",context,"knowledge",facts)).path("result");
            } catch (ResponseStatusException error) {
                if (error.getStatusCode()!=SERVICE_UNAVAILABLE) throw error;
            }
        }
        var reply=response;
        int expected=version;
        int expectedRevision=revision;
        return tx.execute(status->{
            db.update("""
                    INSERT INTO support_thread(id,buyer_id,product_id) VALUES(?,?,?)
                    ON DUPLICATE KEY UPDATE id=id
                    """,UUID.randomUUID().toString(),buyer,product);
            var row=db.queryForMap("SELECT id,state FROM support_thread WHERE buyer_id=? AND product_id=? FOR UPDATE",
                    buyer,product);
            String thread=(String)row.get("id");
            if (repeated(thread,input,"BUYER")) return conversation(row);
            if ("BOT".equals(row.get("state")) &&
                    !java.util.Objects.equals(previous(thread).get("id"),last.get("id")))
                throw new ResponseStatusException(CONFLICT);
            send(thread,input.id(),"BUYER",input.text(),null);
            if ("BOT".equals(row.get("state"))) {
                boolean grounded=reply!=null && reply.has("answer") && expected>0 &&
                        !db.queryForList("SELECT id FROM product WHERE id=? AND published=? FOR SHARE",product,expected).isEmpty();
                if (number!=null) {
                    send(thread,input.id(),"BOT",orderAnswer(buyer,number),null);
                } else if (grounded) {
                    send(thread,input.id(),"BOT",reply.path("answer").asString(),
                            reply.path("source").asString()+" · Product "+product+" · v"+expected+" · r"+expectedRevision);
                } else {
                    send(thread,input.id(),"BOT","I can't verify that from the current listing. I've sent your question to the store team.",null);
                    row.put("state","WAITING");
                }
            }
            db.update("UPDATE support_thread SET state=?,updated_at=NOW(6) WHERE id=?",row.get("state"),thread);
            return conversation(row);
        });
    }
}
