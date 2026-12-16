package shop;

import java.time.Clock;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletRequest;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class AdminSessionTest {
    @Test
    void unconfiguredFailsClosed() throws Exception {
        var db = mock(JdbcTemplate.class);
        var controller = new AdminSession(db, Clock.systemUTC(), "broken");
        var login = new AdminSession.Login("private");
        assertEquals(503, controller.login(login, new MockHttpServletRequest()).getStatusCode().value());
        assertFalse(login.toString().contains("private"));
        verifyNoInteractions(db);
    }

    @Test
    void windowReopensAtOneMinute() throws Exception {
        var clock = mock(Clock.class);
        var controller = new AdminSession(mock(JdbcTemplate.class), clock, "a".repeat(32) + ":" + "b".repeat(64));
        var request = new MockHttpServletRequest();
        var login = new AdminSession.Login(null);
        for (int i = 0; i < 5; i++) assertEquals(401, controller.login(login, request).getStatusCode().value());
        when(clock.millis()).thenReturn(59999L, 60000L);
        assertEquals(429, controller.login(login, request).getStatusCode().value());
        assertEquals(401, controller.login(login, request).getStatusCode().value());
    }

    @Test
    void expiredSessionNoLongerAuthenticates() {
        var request = new MockHttpServletRequest();
        request.getSession().setAttribute("shop.merchant", true);
        assertTrue(AdminSession.active(request));
        request.getSession().invalidate();
        assertFalse(AdminSession.active(request));
    }
}
