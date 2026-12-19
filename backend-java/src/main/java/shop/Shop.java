package shop;

import java.time.Clock;
import javax.sql.DataSource;
import com.zaxxer.hikari.HikariDataSource;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.context.annotation.Bean;

@SpringBootApplication
@org.springframework.scheduling.annotation.EnableScheduling
public class Shop {
    public static void main(String[] args) {
        SpringApplication.run(Shop.class, args);
    }

    @Bean
    Clock clock() { return Clock.systemUTC(); }

    @Bean
    DataSource database() {
        boolean test = "test".equals(System.getenv("EC2_MODE"));
        String schema = test ? "ec2_shop" : "ec2_preview";
        var password = System.getenv(test ? "EC2_SHOP_DB_PASSWORD" : "EC2_PREVIEW_DB_PASSWORD");
        if (password == null || password.isBlank()) throw new IllegalStateException("Missing shop database secret");
        var pool = new HikariDataSource();
        int port = test ? Integer.getInteger("shop.test.dbPort",13307) : 13307;
        if(port<1024 || port>65535)throw new IllegalArgumentException("Invalid local port");
        pool.setJdbcUrl("jdbc:mysql://127.0.0.1:" + port + "/" + schema + "?connectTimeout=3000&socketTimeout=8000&connectionTimeZone=SERVER");
        pool.setUsername(test ? "ec2_app" : "ec2_preview");
        pool.setPassword(password);
        pool.setMaximumPoolSize(6);
        pool.setConnectionTimeout(15000);
        pool.setValidationTimeout(3000);
        pool.setKeepaliveTime(60000);
        return pool;
    }
}
