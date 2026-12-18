package shop;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.assertEquals;

class CjInventoryTest {
    @Test void separatesSourcesAndCaps() {
        assertEquals(0,CjInventory.target(false,0,100,0,0));
        assertEquals(3,CjInventory.target(true,55,100,0,0));
        assertEquals(10,CjInventory.target(false,55,100,0,0));
    }
    @Test void preservesReservationsAndSales() {
        assertEquals(2,CjInventory.target(false,0,100,2,0));
        assertEquals(1,CjInventory.target(true,99,100,0,2));
        assertEquals(0,CjInventory.target(true,99,1,0,2));
    }
}
