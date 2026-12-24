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
        var controller = new AdminSession(db, Clock.systemUTC(), "broken", "admin", "test");
        var login = new AdminSession.Login("operator", "private");
        assertEquals(503, controller.login(login, new MockHttpServletRequest()).getStatusCode().value());
        assertFalse(login.toString().contains("private"));
        verifyNoInteractions(db);
    }

    @Test
    void windowReopensAtOneMinute() throws Exception {
        var clock = mock(Clock.class);
        var controller = new AdminSession(mock(JdbcTemplate.class), clock, "a".repeat(32) + ":" + "b".repeat(64), "admin", "test");
        var request = new MockHttpServletRequest();
        var login = new AdminSession.Login(null, null);
        for (int i = 0; i < 5; i++) assertEquals(401, controller.login(login, request).getStatusCode().value());
        when(clock.millis()).thenReturn(59999L, 60000L);
        assertEquals(429, controller.login(login, request).getStatusCode().value());
        assertEquals(401, controller.login(login, request).getStatusCode().value());
    }

    @Test
    void requiresConfiguredUsernameEvenWithCorrectPassword() throws Exception {
        var key = new javax.crypto.spec.PBEKeySpec("synthetic-password".toCharArray(), new byte[16], 600_000, 256);
        var digest = javax.crypto.SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(key);
        String config = "0".repeat(32) + ":" + java.util.HexFormat.of().formatHex(digest.getEncoded());
        var controller = new AdminSession(mock(JdbcTemplate.class), Clock.systemUTC(), config, "owner", "test");
        var request = new MockHttpServletRequest();
        for (String name : new String[]{null, "", "admin", "Owner"}) {
            var login = new AdminSession.Login(name, "synthetic-password");
            assertEquals(401, controller.login(login, request).getStatusCode().value());
            assertFalse(AdminSession.active(request));
        }
        var good = new AdminSession.Login("owner", "synthetic-password");
        assertTrue(controller.login(good, request).getBody().authenticated());
        assertFalse(good.toString().contains("owner"));
    }

    @Test
    void onlyPreviewAllowsSixCharactersForOtherNames() throws Exception {
        for (String password : new String[]{"short", "sample"}) {
            var key = new javax.crypto.spec.PBEKeySpec(password.toCharArray(), new byte[16], 600_000, 256);
            var digest = javax.crypto.SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(key);
            String config = "0".repeat(32) + ":" + java.util.HexFormat.of().formatHex(digest.getEncoded());
            for (String mode : new String[]{"preview", "test", "", "production"}) {
                var controller = new AdminSession(mock(JdbcTemplate.class), Clock.systemUTC(), config, "owner", mode);
                var response = controller.login(new AdminSession.Login("owner", password), new MockHttpServletRequest());
                assertEquals(mode.equals("preview") && password.length() == 6 ? 200 : 401, response.getStatusCode().value());
            }
        }
    }

    @Test
    void testAdminStillNeedsMatchingDigest() throws Exception {
        String password = "sample";
        var key = new javax.crypto.spec.PBEKeySpec(password.toCharArray(), new byte[16], 600_000, 256);
        var digest = javax.crypto.SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(key);
        String config = "0".repeat(32) + ":" + java.util.HexFormat.of().formatHex(digest.getEncoded());
        for (String mode : new String[]{"test", "production", ""}) {
            var controller = new AdminSession(mock(JdbcTemplate.class), Clock.systemUTC(), config, "admin", mode);
            var request = new MockHttpServletRequest();
            assertEquals(401, controller.login(new AdminSession.Login("admin", "wrong!"), request).getStatusCode().value());
            assertEquals(mode.equals("test") ? 200 : 401,
                    controller.login(new AdminSession.Login("admin", password), request).getStatusCode().value());
        }
    }

    @Test
    void buyerExceptionOnlyAppliesToExistingTestAdminLogin() {
        var request = new MockHttpServletRequest();
        var response = new org.springframework.mock.web.MockHttpServletResponse();
        for (String mode : new String[]{"test", "preview", "production", ""}) {
            var db = mock(JdbcTemplate.class);
            var controller = new Buyers(db, Clock.systemUTC(), mode);
            var admin = new Buyers.Credentials("admin", "sample");
            assertEquals(400, assertThrows(org.springframework.web.server.ResponseStatusException.class,
                    () -> controller.register(admin, request)).getStatusCode().value());
            for (var input : new Buyers.Credentials[]{new Buyers.Credentials("other", "sample"),
                    new Buyers.Credentials("admin", "short"), new Buyers.Credentials("admin", "seven77")}) {
                assertEquals(400, assertThrows(org.springframework.web.server.ResponseStatusException.class,
                        () -> controller.login(input, request, response)).getStatusCode().value());
            }
            verifyNoInteractions(db);
            assertEquals(mode.equals("test") ? 401 : 400,
                    assertThrows(org.springframework.web.server.ResponseStatusException.class,
                            () -> controller.login(admin, request, response)).getStatusCode().value());
        }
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
