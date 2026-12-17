package shop;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.Collections;
import java.util.Set;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

@Component
final class AdminBoundary extends OncePerRequestFilter {
    private static final Set<String> LOCAL = Set.of("127.0.0.1", "::1", "0:0:0:0:0:0:0:1");

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        String path = request.getRequestURI();
        boolean read = request.getMethod().equals("GET");
        if (read && (path.matches("/api/store/products(/[0-9]+(/image)?)?") ||
                path.matches("/shop/products/[1-9][0-9]*"))) {
            response.setHeader("Cache-Control", "no-store");
            chain.doFilter(request, response);
            return;
        }
        response.setHeader("Cache-Control", "no-store");
        String host = request.getHeader("Host");
        String origin = request.getHeader("Origin");
        boolean forwarded = Collections.list(request.getHeaderNames()).stream().anyMatch(name ->
                name.equalsIgnoreCase("forwarded") || name.regionMatches(true, 0, "x-forwarded-", 0, 12));
        if (!LOCAL.contains(request.getRemoteAddr()) || forwarded
                || !("127.0.0.1:" + request.getLocalPort()).equals(host)
                || (origin != null && !origin.equals("http://" + host))
                || (!read && (origin == null || !"1".equals(request.getHeader("X-Shop-Request"))))) {
            response.setStatus(403);
            return;
        }
        boolean assets = read && (path.equals("/api/health") || path.equals("/") || path.equals("/index.html")
                || path.equals("/shop/index.html") || path.matches("/(shop/)?assets/[a-zA-Z0-9_-]+[.](js|css)"));
        boolean buyer = path.matches("/api/buyer/(accounts|quote|orders(/[0-9]+(/(test-payment|cancel|complete))?)?|addresses(/[0-9a-f-]+)?|sessions(/current)?|cart(/items/[A-Z0-9_-]+)?)");
        buyer = buyer || path.matches("/api/buyer/support/(orders/)?[1-9][0-9]*");
        if (!buyer && !assets && !path.equals(AdminSession.PATH) && !AdminSession.active(request)) {
            response.setStatus(401);
            return;
        }
        chain.doFilter(request, response);
    }
}
