package dev.syrup.bpm;

import com.google.gson.Gson;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.level.ChunkPos;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;

/**
 * Remembers mounts, vehicles and mannequins that are not loaded, because no player is near them. They stay where they are
 * until then. It is saved with the world, so they are still known after a restart.
 */
final class EntityMemory {
    private static final Logger LOGGER = LoggerFactory.getLogger("bluemap-players-and-mounts");
    private static final Gson GSON = new Gson();
    private static final int MAX_SIZE = 1000;
    /** How often something has to be missing in a loaded chunk. While chunks load or unload, their entities can't be found for a moment. */
    private static final int MAX_MISSING = 4;

    /**
     * Either a vehicle or a mannequin.
     *
     * @param isWild nobody owns it, these are forgotten first if there are too many
     */
    record Entry(BlueMapPlayersAndMounts.VehicleData vehicle, BlueMapPlayersAndMounts.PlayerData mannequin, String dimension, int chunkX, int chunkZ, boolean isWild) {
        private Entry inChunk(ChunkPos chunk) {
            return new Entry(vehicle, mannequin, dimension, chunk.x(), chunk.z(), isWild);
        }
    }

    /** @param settings the options that decide what is on the map */
    private record SaveFile(String settings, Map<UUID, Entry> entities) {}

    private final Path file;
    private final String settings;
    /** The ones that were seen last are at the end. */
    private final Map<UUID, Entry> entries = new LinkedHashMap<>();
    /** The loaded ones, or the ones that were loaded a moment ago. */
    private final Map<UUID, Entity> entities = new HashMap<>();
    private final Map<UUID, Integer> missing = new HashMap<>();

    EntityMemory(Path file, String settings) {
        this.file = file;
        this.settings = settings;
        if (!Files.exists(file)) return;
        try {
            SaveFile saved = GSON.fromJson(Files.readString(file, StandardCharsets.UTF_8), SaveFile.class);
            if (saved != null && settings.equals(saved.settings()) && saved.entities() != null) entries.putAll(saved.entities());
            entries.values().removeIf(entry -> !BlueMapPlayersAndMounts.isKnown(entry.vehicle())
                    || entry.mannequin() != null && !BlueMapPlayersAndMounts.isKnown(entry.mannequin().vehicleData()));
        } catch (Exception e) {
            LOGGER.warn("[BlueMap-Players-And-Mounts] Could not read {}. Mounts and vehicles are only on the map again after a player was near them.", file, e);
        }
    }

    synchronized void remember(Entity entity, Entry entry) {
        missing.remove(entity.getUUID());
        entries.remove(entity.getUUID());
        entries.put(entity.getUUID(), entry);
        entities.put(entity.getUUID(), entity);
    }

    /**
     * Forgets everything that doesn't exist any more or must not be shown.
     *
     * @param seen       everything that is loaded and on the map
     * @param isComplete if seen also contains entities that were loaded just now
     * @return the ones that are not loaded
     */
    synchronized Map<UUID, Entry> update(Set<UUID> seen, boolean isComplete, Function<String, ServerLevel> levels) {
        Map<UUID, Entry> unloaded = new LinkedHashMap<>();
        for (Iterator<Map.Entry<UUID, Entry>> iterator = entries.entrySet().iterator(); iterator.hasNext(); ) {
            Map.Entry<UUID, Entry> remembered = iterator.next();
            UUID id = remembered.getKey();
            if (seen.contains(id)) continue;

            Entry entry = remembered.getValue();
            ServerLevel level = levels.apply(entry.dimension());
            Entity entity = entities.get(id);
            if (entity != null && entity.isRemoved()) {
                entities.remove(id);
                if (!isSaved(entity)) { // dead, or gone with its rider
                    iterator.remove();
                    continue;
                }
                entry = entry.inChunk(entity.chunkPosition());
                remembered.setValue(entry);
            }

            // It was on the map a moment ago and is still there, but must not be shown any more: it is dying, or somebody hidden is riding it
            if (entity != null && !entity.isRemoved() && (!entity.isAlive() || level != null && level.getEntity(id) == entity)) {
                entities.remove(id);
                iterator.remove();
                continue;
            }

            boolean isLoaded = level != null && level.hasChunk(entry.chunkX(), entry.chunkZ())
                    && level.areEntitiesLoaded(ChunkPos.pack(entry.chunkX(), entry.chunkZ()));
            if (level != null && level.getEntity(id) != null) {
                // It is loaded again. If it should be on the map it will be seen as soon as isComplete is true.
                if (isComplete) {
                    iterator.remove();
                    entities.remove(id);
                    continue;
                }
            } else if (isLoaded && missing.merge(id, 1, Integer::sum) >= MAX_MISSING) {
                iterator.remove();
                entities.remove(id);
                missing.remove(id);
                continue;
            } else if (!isLoaded) {
                missing.remove(id);
            }
            unloaded.put(id, entry);
        }

        for (boolean onlyWild : new boolean[]{true, false}) {
            Iterator<Map.Entry<UUID, Entry>> oldest = unloaded.entrySet().iterator();
            while (unloaded.size() > MAX_SIZE && oldest.hasNext()) {
                Map.Entry<UUID, Entry> remembered = oldest.next();
                if (onlyWild && !remembered.getValue().isWild()) continue;
                entries.remove(remembered.getKey());
                oldest.remove();
            }
        }
        return unloaded;
    }

    /** If the entity was saved with its chunk and will be there again. */
    private static boolean isSaved(Entity entity) {
        return entity.getRemovalReason() != null && entity.getRemovalReason().shouldSave();
    }

    /** @return writes the current state to the disk */
    synchronized Runnable save() {
        Map<UUID, Entry> saved = new LinkedHashMap<>(entries);
        // Loaded entities will be saved as well
        entities.forEach((id, entity) -> {
            if (entity.isRemoved() && !isSaved(entity)) saved.remove(id);
        });
        return () -> {
            try {
                Path tempFile = file.resolveSibling(file.getFileName() + ".tmp");
                Files.writeString(tempFile, GSON.toJson(new SaveFile(settings, saved)), StandardCharsets.UTF_8);
                Files.move(tempFile, file, StandardCopyOption.REPLACE_EXISTING);
            } catch (IOException e) {
                LOGGER.warn("[BlueMap-Players-And-Mounts] Could not write {}", file, e);
            }
        };
    }

    static List<BlueMapPlayersAndMounts.VehicleData> vehicles(Iterable<Entry> entries, Function<String, List<String>> maps) {
        List<BlueMapPlayersAndMounts.VehicleData> result = new ArrayList<>();
        for (Entry entry : entries) {
            if (entry.vehicle() != null && !maps.apply(entry.dimension()).isEmpty()) result.add(entry.vehicle().asRemembered(maps.apply(entry.dimension())));
        }
        return result;
    }
}
