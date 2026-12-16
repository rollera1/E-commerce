package shop;

import java.time.Clock;
import javax.sql.DataSource;
import com.zaxxer.hikari.HikariDataSource;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.context.annotation.Bean;

@SpringBootApplication
public class Shop {
    public static void main(String[] args) {
        SpringApplication.run(Shop.class, args);
    }

    @Bean
    Clock clock() { return Clock.systemUTC(); }

    @Bean
    DataSource database() {
        var password = System.getenv("EC2_SHOP_DB_PASSWORD");
        if (password == null || password.isBlank()) throw new IllegalStateException("Missing shop database secret");
        var pool = new HikariDataSource();
        pool.setJdbcUrl("jdbc:mysql://127.0.0.1:13307/ec2_shop?connectTimeout=3000&socketTimeout=8000");
        pool.setUsername("ec2_app");
        pool.setPassword(password);
        pool.setMaximumPoolSize(6);
        pool.setConnectionTimeout(5000);
        return pool;
    }
}
