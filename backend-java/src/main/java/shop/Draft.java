package shop;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import javax.imageio.ImageIO;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.BAD_REQUEST;

record Draft(String sourceKey, String generationKey, Integer baseVersion, String currency,
             String title, String description, byte[] image, List<Variant> variants) {
    record Variant(String sku, String label, String price, Integer stock) {
        long minor() {
            return new java.math.BigDecimal(price).movePointRight(2).longValueExact();
        }
    }

    void validate() {
        require(key(sourceKey) && key(generationKey) && baseVersion != null && baseVersion >= 0);
        require("USD".equals(currency));
        require(text(title, 180) && text(description, 5000));
        validateImage(image);
        require(variants != null && !variants.isEmpty() && variants.size() <= 50);
        var seen = new HashSet<String>();
        for (Variant v : variants) {
            require(v != null && v.sku != null && v.sku.matches("[A-Z0-9_-]{1,64}") && seen.add(v.sku));
            require(text(v.label, 100) && v.price != null && v.price.matches("(0|[1-9][0-9]{0,6})([.][0-9]{1,2})?"));
            require(v.minor() > 0 && v.stock != null && v.stock >= 0);
        }
    }

    static void validateImage(byte[] image) {
        require(image != null && image.length >= 24 && image.length <= 512000);
        require(Arrays.equals(Arrays.copyOf(image, 8), new byte[]{-119,80,78,71,13,10,26,10}));
        var buffer = java.nio.ByteBuffer.wrap(image);
        for (int offset : new int[]{16, 20}) require(buffer.getInt(offset) > 0 && buffer.getInt(offset) <= 1600);
        try (var input = new javax.imageio.stream.MemoryCacheImageInputStream(new ByteArrayInputStream(image))) {
            var reader = ImageIO.getImageReadersByFormatName("png").next();
            try {
                reader.setInput(input);
                require(reader.read(0) != null);
            } finally {
                reader.dispose();
            }
        } catch (IOException | IllegalArgumentException invalid) {
            throw new ResponseStatusException(BAD_REQUEST);
        }
    }

    private static boolean key(String value) {
        return value != null && value.matches("[a-zA-Z0-9._:-]{1,96}");
    }

    private static boolean text(String value, int max) {
        return value != null && !value.isBlank() && value.length() <= max;
    }

    private static void require(boolean valid) {
        if (!valid) throw new ResponseStatusException(BAD_REQUEST);
    }
}
