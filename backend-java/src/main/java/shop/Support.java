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

    @PostMapping("/api/buyer/support/{product}")
    Map<String,Object> ask(@PathVariable long product,@RequestBody Message input,HttpServletRequest request) {
        long buyer=buyers.require(request);
        input.validate();
        var existing=db.queryForList("SELECT id,state FROM support_thread WHERE buyer_id=? AND product_id=?",buyer,product);
        if (!existing.isEmpty() && repeated((String)existing.getFirst().get("id"),input,"BUYER"))
            return history(buyer,product);
        if (existing.isEmpty() && db.queryForList("SELECT id FROM product WHERE id=? AND published IS NOT NULL",product).isEmpty())
            throw new ResponseStatusException(NOT_FOUND);
        JsonNode response=null;
        int version=0;
        if (existing.isEmpty() || "BOT".equals(existing.getFirst().get("state"))) {
            try {
                var facts=knowledge.read(product);
                version=facts.path("version").asInt(0);
                response=worker.execute(Map.of("action","answer","question",input.text(),"knowledge",facts)).path("result");
            } catch (ResponseStatusException error) {
                if (error.getStatusCode()!=SERVICE_UNAVAILABLE) throw error;
            }
        }
        var reply=response;
        int expected=version;
        return tx.execute(status->{
            db.update("""
                    INSERT INTO support_thread(id,buyer_id,product_id) VALUES(?,?,?)
                    ON DUPLICATE KEY UPDATE id=id
                    """,UUID.randomUUID().toString(),buyer,product);
            var row=db.queryForMap("SELECT id,state FROM support_thread WHERE buyer_id=? AND product_id=? FOR UPDATE",
                    buyer,product);
            String thread=(String)row.get("id");
            if (repeated(thread,input,"BUYER")) return conversation(row);
            send(thread,input.id(),"BUYER",input.text(),null);
            if ("BOT".equals(row.get("state"))) {
                boolean grounded=reply!=null && reply.has("answer") && expected>0 &&
                        !db.queryForList("SELECT id FROM product WHERE id=? AND published=? FOR SHARE",product,expected).isEmpty();
                if (grounded) {
                    send(thread,input.id(),"BOT",reply.path("answer").asString(),
                            reply.path("source").asString()+" · Product "+product+" · v"+expected);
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
