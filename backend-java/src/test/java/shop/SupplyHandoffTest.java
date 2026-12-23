package shop;

import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;
import static org.junit.jupiter.api.Assertions.*;

class SupplyHandoffTest {
    private static CopyJobs.Handoff input(String vid,String label,int stock) {
        return new CopyJobs.Handoff(vid,0,null,List.of(new Draft.Variant("TEST",label,"1.00",stock)));
    }

    @Test
    void providerTimeoutIsTerminalWhileWorkerTimeoutNeedsReconciliation() {
        assertFalse(CopyJobs.awaitingWorker("TIMEOUT"));
        assertFalse(CopyJobs.awaitingWorker("CHECK_EXTERNAL"));
        assertTrue(CopyJobs.awaitingWorker("WORKER_TIMEOUT"));
        assertTrue(CopyJobs.awaitingWorker("IN_PROGRESS"));
    }

    @Test
    void acceptsOnlyMatchingUsVariantWithinVerifiedInventory() {
        var snapshot=new ObjectMapper().readTree("""
                {"variants":[{"vid":"a","name":"Oak","warehouse":2,"country":"US"},
                             {"vid":"b","name":"Grey","warehouse":8,"country":"CN"}]}
                """);
        CopyJobs.verifyVariant(snapshot,input("a","Oak",2));
        for (var request:List.of(input("a","Oak",3),input("a","Oak",0),input("a","Grey",1),
                input("b","Grey",1),input(null,"Oak",1),input("c","Oak",1)))
            assertThrows(ResponseStatusException.class,()->CopyJobs.verifyVariant(snapshot,request));
    }
}
