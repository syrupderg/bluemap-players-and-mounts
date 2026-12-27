package dev.syrup.bpm;

import javax.imageio.ImageIO;
import java.awt.AlphaComposite;
import java.awt.Graphics2D;
import java.awt.image.BufferedImage;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;

/** Textures that older versions of Minecraft store in another layout are changed to the one of the newest version. */
final class OlderTextures {
    interface Source {
        /** @return null if there is no such texture */
        InputStream open(String name) throws IOException;
    }

    private static final int SIZE = 16;
    private static final int MAP_MARKINGS_COLOR = 0x46402E; // the default in items/filled_map.json

    private enum Turn { NONE, LEFT, HALF, RIGHT, UPSIDE_DOWN }

    /** A rectangle of a texture (x, y, width, height), and where it is in the old one (fromX, fromY) after it was turned. */
    private record Part(int x, int y, int width, int height, Turn turn, int fromX, int fromY) {}

    // The legs are the same on every side
    private static final Part[] LEGS = {
            new Part(0, 13, 3, 3, Turn.NONE, 53, 3), new Part(3, 13, 3, 3, Turn.NONE, 56, 3),
            new Part(10, 13, 3, 3, Turn.NONE, 59, 3), new Part(13, 13, 3, 3, Turn.NONE, 50, 3)
    };
    private static final Part UNDER_LEFT_LEG = new Part(6, 13, 3, 3, Turn.RIGHT, 56, 0);

    /** Until 26.1 a bed was one texture for the whole entity, now it has one for each side of the two blocks. */
    private static final Map<String, List<Part>> BED = Map.of(
            "%s_bed_head_up", List.of(new Part(0, 0, 16, 16, Turn.NONE, 6, 6)),
            "%s_bed_foot_up", List.of(new Part(0, 0, 16, 16, Turn.NONE, 6, 28)),
            "%s_bed_head_west", List.of(new Part(0, 7, 16, 6, Turn.RIGHT, 0, 6), LEGS[0], LEGS[1], UNDER_LEFT_LEG),
            "%s_bed_foot_west", List.of(new Part(0, 7, 16, 6, Turn.RIGHT, 0, 28), new Part(7, 13, 3, 3, Turn.NONE, 56, 0), LEGS[2], LEGS[3]),
            "%s_bed_head_east", List.of(new Part(0, 7, 16, 6, Turn.LEFT, 22, 6), new Part(7, 13, 3, 3, Turn.HALF, 56, 0), LEGS[2], LEGS[3]),
            "%s_bed_foot_east", List.of(new Part(0, 7, 16, 6, Turn.LEFT, 22, 28), LEGS[0], LEGS[1], new Part(6, 13, 3, 3, Turn.LEFT, 56, 0)),
            "%s_bed_foot_south", List.of(new Part(0, 7, 16, 6, Turn.UPSIDE_DOWN, 22, 22), LEGS[0], LEGS[1], LEGS[2], LEGS[3]),
            "bed_head_north", List.of(new Part(0, 7, 16, 6, Turn.HALF, 6, 0), LEGS[0], LEGS[1], LEGS[2], LEGS[3]),
            "bed_down", List.of(new Part(0, 0, 16, 16, Turn.HALF, 28, 6))
    );

    private static final List<String> COLORS = List.of("white", "orange", "magenta", "light_blue", "yellow", "lime", "pink", "gray",
            "light_gray", "cyan", "purple", "blue", "brown", "green", "red", "black");

    private OlderTextures() {}

    /**
     * @param target the textures folder of the web-app
     * @return the number of textures
     */
    static int convert(Source source, Path target) throws IOException {
        int count = 0;
        for (String color : COLORS) {
            BufferedImage bed = read(source, "entity/bed/" + color + ".png");
            if (bed == null) continue;
            for (Map.Entry<String, List<Part>> side : BED.entrySet()) {
                BufferedImage image = new BufferedImage(SIZE, SIZE, BufferedImage.TYPE_INT_ARGB);
                for (Part part : side.getValue()) copy(bed, part, image);
                write(image, target.resolve("blocks/" + side.getKey().formatted(color) + ".png"));
                count++;
            }
        }

        // Until 26.2 the game drew the markings over the map
        BufferedImage map = read(source, "item/filled_map.png"), markings = read(source, "item/filled_map_markings.png");
        if (map != null && markings != null) {
            write(tintedOver(map, markings, MAP_MARKINGS_COLOR), target.resolve("items/filled_map.png"));
            count++;
        }
        return count;
    }

    private static void copy(BufferedImage from, Part part, BufferedImage to) {
        int width = part.width(), height = part.height();
        for (int x = 0; x < width; x++) {
            for (int y = 0; y < height; y++) {
                int fromX = switch (part.turn()) {
                    case NONE, UPSIDE_DOWN -> x;
                    case HALF -> width - 1 - x;
                    case LEFT -> y;
                    case RIGHT -> height - 1 - y;
                };
                int fromY = switch (part.turn()) {
                    case NONE -> y;
                    case HALF, UPSIDE_DOWN -> height - 1 - y;
                    case LEFT -> width - 1 - x;
                    case RIGHT -> x;
                };
                to.setRGB(part.x() + x, part.y() + y, from.getRGB(part.fromX() + fromX, part.fromY() + fromY));
            }
        }
    }

    private static BufferedImage tintedOver(BufferedImage below, BufferedImage above, int color) {
        BufferedImage tinted = new BufferedImage(above.getWidth(), above.getHeight(), BufferedImage.TYPE_INT_ARGB);
        for (int x = 0; x < tinted.getWidth(); x++) {
            for (int y = 0; y < tinted.getHeight(); y++) {
                int pixel = above.getRGB(x, y), result = pixel & 0xFF000000;
                for (int shift = 0; shift <= 16; shift += 8) {
                    result |= ((pixel >> shift & 0xFF) * (color >> shift & 0xFF) / 0xFF) << shift;
                }
                tinted.setRGB(x, y, result);
            }
        }
        BufferedImage image = new BufferedImage(below.getWidth(), below.getHeight(), BufferedImage.TYPE_INT_ARGB);
        Graphics2D graphics = image.createGraphics();
        graphics.setComposite(AlphaComposite.SrcOver);
        graphics.drawImage(below, 0, 0, null);
        graphics.drawImage(tinted, 0, 0, null);
        graphics.dispose();
        return image;
    }

    private static BufferedImage read(Source source, String name) throws IOException {
        try (InputStream stream = source.open(name)) {
            return stream == null ? null : ImageIO.read(stream);
        }
    }

    private static void write(BufferedImage image, Path path) throws IOException {
        Files.createDirectories(path.getParent());
        ImageIO.write(image, "png", path.toFile());
    }
}
