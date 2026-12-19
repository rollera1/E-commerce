package shop;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.*;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.web.util.HtmlUtils;
import static org.springframework.http.HttpStatus.NOT_FOUND;

@RestController
class ProductPage {
    private final JdbcTemplate db;
    private final String template;

    ProductPage(JdbcTemplate db) throws IOException {
        this.db = db;
        template = new ClassPathResource("static/shop/index.html").getContentAsString(StandardCharsets.UTF_8);
    }

    @GetMapping(value="/shop/products/{id:[1-9][0-9]*}", produces="text/html;charset=UTF-8")
    String product(@PathVariable long id, HttpServletResponse response) {
        var pages = db.query("""
                SELECT COALESCE(j.report->>'$.result.content.seoTitle',r.title),
                       COALESCE(j.report->>'$.result.content.metaDescription',LEFT(r.description,160))
                FROM product p JOIN product_revision r ON r.product_id=p.id AND r.version=p.published
                LEFT JOIN copy_job j ON j.id=r.generation_key AND p.source_key=CONCAT('agent:',j.source_id)
                    AND j.state='APPROVED'
                WHERE p.id=? AND r.state='LIVE'
                """, (rs,n)->render(id,rs.getString(1),rs.getString(2)), id);
        if (pages.isEmpty()) {
            response.setStatus(NOT_FOUND.value());
            return template.replace("<title>", "<meta name=\"robots\" content=\"noindex\"><title>Item unavailable · ")
                    .replace("<body>", "<body data-unavailable>");
        }
        return pages.getFirst();
    }

    private String render(long id, String title, String summary) {
        var head = "<title>"+HtmlUtils.htmlEscape(title,"UTF-8")+"</title>\n"
                +"<meta name=\"description\" content=\""+HtmlUtils.htmlEscape(summary,"UTF-8")+"\">\n"
                +"<link rel=\"canonical\" href=\"/shop/products/"+id+"\">";
        return template.substring(0,template.indexOf("<title>")) + head
                + template.substring(template.indexOf("</title>")+8);
    }
}
