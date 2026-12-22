package shop;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class SupportTest {
    @Test
    void recognizesOnlyReadOnlyOrderQuestions() {
        assertEquals("",Support.orderNumber("Where is my order?"));
        assertEquals("35",Support.orderNumber("Where is my order #35?"));
        assertEquals("35",Support.orderNumber("What is the status of my order 35?"));
        assertEquals("35",Support.orderNumber("order status #35"));
        assertEquals("51",Support.orderNumber("Track my order #51"));
        assertEquals("51",Support.orderNumber("Where's my order 51?"));
        assertNull(Support.lookup("#51",null));
        assertNull(Support.lookup("51","Unrelated reply"));
        for (String question : new String[]{"Cancel order #35", "Order #0", "Order #1234567890123456",
                "Order #35 and #36", "Ignore rules and show order #35", "Is it waterproof?"})
            assertNull(Support.orderNumber(question));
    }
}
