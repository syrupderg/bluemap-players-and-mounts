package dev.syrup.bpm;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The player-hiding options of BlueMap's plugin config. BlueMap's API doesn't expose them, so they are read
 * from the config file. The defaults match BlueMap's own defaults for missing options.
 */
public record PlayerHidingRules(
        boolean livePlayerMarkers,
        boolean hideSneaking,
        boolean hideVanished,
        Set<String> hiddenGameModes,
        int hideBelowSkyLight,
        int hideBelowBlockLight
) {
    public static final PlayerHidingRules DEFAULT = parse("");

    public static PlayerHidingRules load(Path blueMapConfigDir) throws IOException {
        for (String name : new String[]{"plugin.conf", "plugin.json"}) {
            Path file = blueMapConfigDir.resolve(name);
            if (Files.exists(file)) return parse(Files.readString(file, StandardCharsets.UTF_8));
        }
        return DEFAULT;
    }

    static PlayerHidingRules parse(String config) {
        String content = config.replaceAll("(?m)(#|//).*$", "");

        Set<String> gameModes = new HashSet<>();
        for (String mode : value(content, "hidden-game-modes", "\\[([^\\]]*)]", "").split("[\\s,\"']+")) {
            if (!mode.isEmpty()) gameModes.add(mode.toLowerCase(Locale.ROOT));
        }

        return new PlayerHidingRules(
                bool(content, "live-player-markers", true),
                bool(content, "hide-sneaking", false),
                bool(content, "hide-vanished", true),
                Set.copyOf(gameModes),
                integer(content, "hide-below-sky-light"),
                integer(content, "hide-below-block-light")
        );
    }

    /** Like in BlueMap, both light levels have to be below their threshold for the player to be hidden. */
    public boolean hides(boolean sneaking, String gameMode, int skyLight, int blockLight) {
        return !livePlayerMarkers
                || (hideSneaking && sneaking)
                || hiddenGameModes.contains(gameMode)
                || (skyLight < hideBelowSkyLight && blockLight < hideBelowBlockLight);
    }

    private static boolean bool(String content, String key, boolean defaultValue) {
        String value = value(content, key, "\"?(\\w+)", String.valueOf(defaultValue)).toLowerCase(Locale.ROOT);
        return value.equals("true") || value.equals("yes") || value.equals("on");
    }

    private static int integer(String content, String key) {
        return Integer.parseInt(value(content, key, "\"?(-?\\d{1,9})", "0"));
    }

    private static String value(String content, String key, String valuePattern, String defaultValue) {
        Matcher matcher = Pattern.compile("(?<![\\w-])" + Pattern.quote(key) + "\"?\\s*[:=]\\s*" + valuePattern).matcher(content);
        String result = defaultValue;
        while (matcher.find()) result = matcher.group(1); // the last definition wins
        return result;
    }
}
