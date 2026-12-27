package dev.syrup.bpm;

import com.google.gson.Gson;
import net.minecraft.SharedConstants;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.DirectoryStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

/**
 * Copies the textures for the web-app out of the Minecraft client that BlueMap has downloaded. They belong to Mojang and
 * must not be redistributed, so they can't be part of this mod.
 */
final class GameTextures {
    private static final Logger LOGGER = LoggerFactory.getLogger("BlueMap-Players-And-Mounts");
    private static final String TEXTURES = "assets/minecraft/textures/";
    private static final Pattern DATA_FOLDER = Pattern.compile("(?m)^\\s*\"?data\"?\\s*[:=]\\s*\"?([^\"\\r\\n]+?)\"?\\s*,?\\s*$");

    /**
     * Where the textures come from, see texture-sources.json. All paths are relative to a textures folder.
     *
     * @param folders folder in the game to folder in the web-app, the first match counts
     * @param files   file in the web-app to file in the game
     * @param renamed file in the game to the one that older versions have instead
     */
    private record Sources(Map<String, String> folders, Map<String, String> files, Map<String, String> renamed) {}

    private GameTextures() {}

    /**
     * @param target           the textures folder of the web-app
     * @param blueMapConfigDir the folder with BlueMap's core.conf
     * @param webRoot          BlueMap's web root, which is in its data folder by default
     */
    static void extract(Path target, Path blueMapConfigDir, Path webRoot) throws IOException {
        Path client = findClient(List.of(dataFolder(blueMapConfigDir), webRoot.toAbsolutePath().resolveSibling("")));
        if (client == null) {
            throw new FileNotFoundException("BlueMap's minecraft-client-*.jar was not found. Players and mobs will have no textures.");
        }

        String sourcesJson;
        try (InputStream stream = GameTextures.class.getResourceAsStream("/texture-sources.json")) {
            if (stream == null) throw new FileNotFoundException("texture-sources.json");
            sourcesJson = new String(stream.readAllBytes(), StandardCharsets.UTF_8);
        }

        // Only needed once per version of Minecraft and of this mod
        Path marker = target.resolve("source.txt");
        String version = client.getFileName() + " " + Files.size(client) + " " + Integer.toHexString(sourcesJson.hashCode());
        if (Files.exists(marker) && Files.readString(marker, StandardCharsets.UTF_8).equals(version)) return;

        Files.createDirectories(target);
        Files.deleteIfExists(marker);
        int count = copy(client, new Gson().fromJson(sourcesJson, Sources.class), target);
        Files.writeString(marker, version, StandardCharsets.UTF_8);
        LOGGER.info("[BlueMap-Players-And-Mounts] Copied {} textures from {}", count, client.getFileName());
    }

    private static int copy(Path client, Sources sources, Path target) throws IOException {
        try (ZipFile zip = new ZipFile(client.toFile())) {
            Map<String, ZipEntry> textures = new HashMap<>(); // by their path in the game
            for (ZipEntry entry : (Iterable<ZipEntry>) zip.stream().map(ZipEntry.class::cast)::iterator) {
                if (!entry.getName().startsWith(TEXTURES) || !entry.getName().matches(".*\\.png(\\.mcmeta)?")) continue;
                textures.put(entry.getName().substring(TEXTURES.length()), entry);
            }
            for (Map.Entry<String, String> file : sources.renamed().entrySet()) {
                ZipEntry older = textures.get(file.getValue());
                if (older != null) textures.putIfAbsent(file.getKey(), older);
            }

            Map<String, ZipEntry> files = new HashMap<>(); // by their path in the web-app
            textures.forEach((name, entry) -> {
                for (Map.Entry<String, String> folder : sources.folders().entrySet()) {
                    if (name.startsWith(folder.getKey())) {
                        files.put(folder.getValue() + name.substring(folder.getKey().length()), entry);
                        break;
                    }
                }
            });
            for (Map.Entry<String, String> file : sources.files().entrySet()) {
                ZipEntry entry = textures.get(file.getValue());
                if (entry != null) files.put(file.getKey(), entry);
                else LOGGER.warn("[BlueMap-Players-And-Mounts] This version of Minecraft has no texture {}", file.getValue());
            }

            for (Map.Entry<String, ZipEntry> file : files.entrySet()) {
                Path path = target.resolve(file.getKey()).normalize();
                if (!path.startsWith(target.normalize())) throw new IOException("Invalid path in " + client + ": " + file.getKey());
                Files.createDirectories(path.getParent());
                try (InputStream stream = zip.getInputStream(file.getValue())) {
                    Files.copy(stream, path, StandardCopyOption.REPLACE_EXISTING);
                }
            }
            return files.size() + OlderTextures.convert(name -> {
                ZipEntry entry = textures.get(name);
                return entry == null ? null : zip.getInputStream(entry);
            }, target);
        }
    }

    /** The client of the running version, or the newest one. */
    private static Path findClient(List<Path> folders) throws IOException {
        String current = "minecraft-client-" + SharedConstants.getCurrentVersion().name() + ".jar";
        Path newest = null;
        for (Path folder : folders) {
            if (Files.isRegularFile(folder.resolve(current))) return folder.resolve(current);
            if (!Files.isDirectory(folder)) continue;
            try (DirectoryStream<Path> clients = Files.newDirectoryStream(folder, "minecraft-client-*.jar")) {
                for (Path client : clients) {
                    if (newest == null || Files.getLastModifiedTime(client).compareTo(Files.getLastModifiedTime(newest)) > 0) newest = client;
                }
            }
        }
        return newest;
    }

    /** BlueMap's API doesn't expose its data folder, so it is read from the config. */
    static Path dataFolder(Path blueMapConfigDir) throws IOException {
        Path config = blueMapConfigDir.resolve("core.conf");
        Matcher matcher = DATA_FOLDER.matcher(Files.exists(config) ? Files.readString(config, StandardCharsets.UTF_8) : "");
        return Path.of(matcher.find() ? matcher.group(1) : "bluemap");
    }
}
