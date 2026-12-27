package dev.syrup.bpm;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.mojang.authlib.GameProfile;
import com.mojang.authlib.properties.Property;
import de.bluecolored.bluemap.api.BlueMapAPI;
import de.bluecolored.bluemap.api.BlueMapMap;
import net.minecraft.core.BlockPos;
import net.minecraft.core.component.DataComponents;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.entity.EquipmentSlot;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.LivingEntity;
import net.minecraft.resources.Identifier;
import net.minecraft.world.item.component.KineticWeapon;
import net.minecraft.world.item.ItemUseAnimation;
import net.minecraft.world.item.CrossbowItem;
import net.minecraft.world.entity.HumanoidArm;
import net.minecraft.world.entity.player.PlayerModelPart;
import net.minecraft.world.entity.Avatar;
import net.minecraft.world.entity.Pose;
import net.minecraft.world.entity.decoration.Mannequin;
import net.minecraft.world.item.BlockItem;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.item.Items;
import net.minecraft.world.item.component.DyedItemColor;
import net.minecraft.world.item.component.ResolvableProfile;
import net.minecraft.world.item.equipment.Equippable;
import net.minecraft.world.level.LightLayer;
import net.minecraft.world.level.storage.LevelResource;
import net.minecraft.world.level.entity.EntityTypeTest;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.attribute.FileTime;
import java.time.Duration;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicReference;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class BlueMapPlayersAndMounts {
    public static final String MOD_ID = "bluemap-players-and-mounts";
    public static final Logger LOGGER = LoggerFactory.getLogger(MOD_ID);
    private static final Gson GSON = new Gson();

    private static final HttpClient HTTP_CLIENT = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(5))
            .followRedirects(HttpClient.Redirect.NORMAL)
            .build();

    private final ScheduledExecutorService ioExecutor = Executors.newSingleThreadScheduledExecutor(r -> {
        Thread t = new Thread(r, "BPM-IO-Worker");
        t.setDaemon(true);
        return t;
    });

    // Skin downloads can be slow, so they must not share a thread with the position updates
    private final ExecutorService skinExecutor = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "BPM-Skin-Worker");
        t.setDaemon(true);
        return t;
    });

    private final AtomicReference<BlueMapAPI> blueMapApi = new AtomicReference<>(null);
    private int tickCounter = 0;
    private final ModLoader loader;
    private final java.util.function.Consumer<BlueMapAPI> enableListener = this::onBlueMapEnabled, disableListener = this::onBlueMapDisabled;
    private Path skinsDirPath = null;

    private static final Pattern MOJANG_TEXTURE_URL = Pattern.compile("https?://textures\\.minecraft\\.net/texture/([0-9a-fA-F]{1,64})");
    private static final int MAX_CACHED_SKIN_INFOS = 1000;
    private static final Duration MAX_SKIN_AGE = Duration.ofDays(30);
    private static final long SKIN_RETRY_BASE_MS = 30_000;
    private static final long SKIN_RETRY_MAX_MS = 30 * 60_000;

    // All keyed by skin url
    private final Set<String> pendingSkinDownloads = ConcurrentHashMap.newKeySet();
    private final Set<String> cachedSkinUrls = ConcurrentHashMap.newKeySet();
    private final Map<String, SkinFailure> failedSkinDownloads = new ConcurrentHashMap<>();
    private final Map<String, SkinInfo> skinInfoCache = new ConcurrentHashMap<>();
    private final Map<ResolvableProfile, CompletableFuture<GameProfile>> resolvedProfiles = new ConcurrentHashMap<>();
    private List<Mannequin> mannequins = List.of();
    private List<Entity> vehicles = List.of();
    /** Of everything that is on the map. Hidden players are not recorded, not even for later. */
    private Map<UUID, MovementTrail> trails = Map.of();
    private Map<UUID, MovementTrail> nextTrails = new HashMap<>();
    private long lastTickError = 0;

    private final LiveDataFile playersFile = new LiveDataFile(ioExecutor);
    private final LiveDataFile vehiclesFile = new LiveDataFile(ioExecutor);
    /** What is not loaded. It rarely changes, so the web-app only loads it if vehicles.json has a new number for it. */
    private final LiveDataFile unloadedFile = new LiveDataFile(ioExecutor);
    private EntityMemory memory;
    private MinecraftServer memoryServer;
    private Set<UUID> publishedUnloaded;
    private List<PlayerData> publishedMannequins = List.of();
    /** If a mannequin that is not loaded has a skin, cape or elytra that is not downloaded yet. */
    private boolean isUnloadedSkinMissing = false;
    private long unloadedVersion = 0;
    private volatile boolean isPublishing = false;

    private static final Gson PRETTY_GSON = new GsonBuilder().setPrettyPrinting().create();
    private ModConfig config = new ModConfig();
    private boolean isBlueMapEntitiesLoaded = false;
    private volatile PlayerHidingRules hidingRules = PlayerHidingRules.DEFAULT;

    // Everything this mod draws. BlueMapEntities would draw it a second time, and leave it behind when it moves.
    // Any other entity must not be suppressed, it would be missing on the map.
    private static final String[] SUPPRESSED_ENTITY_STATES = {
        // Boats and rafts
        "oak_boat", "oak_chest_boat",
        "spruce_boat", "spruce_chest_boat",
        "birch_boat", "birch_chest_boat",
        "jungle_boat", "jungle_chest_boat",
        "acacia_boat", "acacia_chest_boat",
        "dark_oak_boat", "dark_oak_chest_boat",
        "mangrove_boat", "mangrove_chest_boat",
        "cherry_boat", "cherry_chest_boat",
        "pale_oak_boat", "pale_oak_chest_boat",
        "poplar_boat", "poplar_chest_boat",
        "bamboo_raft", "bamboo_chest_raft",

        // Minecarts
        "minecart",
        "chest_minecart",
        "command_block_minecart",
        "furnace_minecart",
        "hopper_minecart",
        "spawner_minecart",
        "tnt_minecart",

        // Cushions
        "cushion",

        // Equine & Mounts
        "horse",
        "skeleton_horse",
        "zombie_horse",
        "donkey",
        "mule",
        "camel",
        "camel_husk",
        "llama",
        "trader_llama",
        "pig",
        "strider",
        "nautilus",
        "zombie_nautilus",
        "happy_ghast"
    };

    /** What the web-app has a model for, see extractVehicleData. Nothing else is published as a vehicle, it could even be a hidden player. */
    private static final Set<String> VEHICLE_TYPES = Set.of("boat", "minecart", "cushion", "horse", "donkey", "mule", "skeleton_horse", "zombie_horse",
            "llama", "trader_llama", "pig", "strider", "camel", "camel_husk", "nautilus", "zombie_nautilus", "happy_ghast");

    BlueMapPlayersAndMounts(ModLoader loader) {
        this.loader = loader;
    }

    void start() {
        LOGGER.info("[BlueMap-Players-And-Mounts] Initializing...");

        loadConfig();
        this.isBlueMapEntitiesLoaded = detectBlueMapEntities();
        if (this.isBlueMapEntitiesLoaded) {
            LOGGER.info("[BlueMap-Players-And-Mounts] BlueMapEntities detected. It draws all mobs except mounts, those and vehicles are drawn by this mod.");
        }

        ensureVehicleSuppressionPack();

        // Keep players.json fresh even if nothing changes, so the web-app can tell when the server is gone.
        // Independent of the server tick, because a paused server is still running.
        ioExecutor.scheduleWithFixedDelay(() -> {
            playersFile.writeAgain();
            vehiclesFile.writeAgain();
            unloadedFile.writeAgain();
        }, 5, 5, TimeUnit.SECONDS);

        // Register BlueMap API listeners
        BlueMapAPI.onEnable(enableListener);
        BlueMapAPI.onDisable(disableListener);

        // Register Server Tick to update player positions
        loader.onServerTick(server -> {
            try {
                onServerTick(server);
            } catch (Exception e) {
                logTickError("Could not update the map", e);
            }
        });
    }

    /** Only needed for plugins, because those can be unloaded while the server is running. */
    void stop() {
        BlueMapAPI.unregisterListener(enableListener);
        BlueMapAPI.unregisterListener(disableListener);
        BlueMapAPI api = this.blueMapApi.get();
        if (api != null) onBlueMapDisabled(api);
        ioExecutor.shutdownNow();
        skinExecutor.shutdownNow();
    }

    private void onBlueMapEnabled(BlueMapAPI api) {
        this.blueMapApi.set(api);
        LOGGER.info("[BlueMap-Players-And-Mounts] BlueMap detected! Setting up web assets...");

        ensureVehicleSuppressionPack();

        try {
            this.hidingRules = PlayerHidingRules.load(loader.blueMapConfigDir());
        } catch (Exception e) {
            LOGGER.warn("[BlueMap-Players-And-Mounts] Could not read BlueMap's plugin config, using its default player-hiding options", e);
        }

        try {
            Path webRoot = api.getWebApp().getWebRoot();
            Path assetDir = webRoot.resolve("assets").resolve("bluemap-players-and-mounts");
            Path scriptTarget = webRoot.resolve("bluemap-players-and-mounts").resolve("players-and-mounts.js");
            Path styleTarget = webRoot.resolve("bluemap-players-and-mounts").resolve("players-and-mounts.css");
            this.skinsDirPath = assetDir.resolve("skins");

            Files.createDirectories(assetDir);
            Files.createDirectories(skinsDirPath);
            Files.createDirectories(scriptTarget.getParent());

            copyBundledResource("/web/players-and-mounts.js", scriptTarget);
            copyBundledResource("/web/players-and-mounts.css", styleTarget);
            copyBundledResource("/web/items-registry.json", assetDir.resolve("items-registry.json"));

            // The content hash makes browsers load the new files after an update
            removeOldIndexHtmlTags(webRoot.resolve("index.html"));
            api.getWebApp().registerScript("bluemap-players-and-mounts/players-and-mounts.js?v=" + contentHash(scriptTarget));
            api.getWebApp().registerStyle("bluemap-players-and-mounts/players-and-mounts.css?v=" + contentHash(styleTarget));

            try {
                GameTextures.extract(assetDir.resolve("textures"), loader.blueMapConfigDir(), webRoot);
            } catch (Exception e) {
                LOGGER.error("[BlueMap-Players-And-Mounts] Could not copy the textures of Minecraft", e);
            }
            Path skinsDir = this.skinsDirPath;
            skinExecutor.submit(() -> deleteOldSkins(skinsDir));

            this.playersFile.open(assetDir.resolve("players.json"));
            this.playersFile.publish(Map.of("players", List.of()), System.currentTimeMillis()); // replaces players left over from a crash
            this.vehiclesFile.open(assetDir.resolve("vehicles.json"));
            this.unloadedFile.open(assetDir.resolve("unloaded.json"));
            this.publishedUnloaded = null;
            this.isPublishing = true;
            LOGGER.info("[BlueMap-Players-And-Mounts] Web assets registered successfully.");
        } catch (Exception e) {
            LOGGER.error("[BlueMap-Players-And-Mounts] Failed to install web assets", e);
        }
    }

    private static String contentHash(Path file) throws IOException {
        return Integer.toHexString(Arrays.hashCode(Files.readAllBytes(file)));
    }

    /** Older versions of this mod added their tags to index.html, which would load the script a second time. */
    private void removeOldIndexHtmlTags(Path indexPath) {
        if (!Files.exists(indexPath)) return;
        try {
            String html = Files.readString(indexPath, StandardCharsets.UTF_8);
            String cleaned = html
                    .replaceAll("(?i)[ \\t]*<script[^>]*bluemap-player-models/[^>]*>\\s*</script>\\r?\\n?", "")
                    .replaceAll("(?i)[ \\t]*<link[^>]*bluemap-player-models/[^>]*>\\r?\\n?", "");
            if (!cleaned.equals(html)) {
                Files.writeString(indexPath, cleaned, StandardCharsets.UTF_8);
                LOGGER.info("[BlueMap-Players-And-Mounts] Removed the tags of an older version from index.html.");
            }
        } catch (Exception e) {
            LOGGER.warn("[BlueMap-Players-And-Mounts] Could not remove the tags of an older version from {}. The map might load an outdated script.", indexPath, e);
        }
    }

    private void onBlueMapDisabled(BlueMapAPI api) {
        this.blueMapApi.set(null);
        this.skinsDirPath = null;
        saveMemory();
        clearPlayers(); // also waits until the memory is saved
        this.mannequins = List.of();
        this.vehicles = List.of();
        this.trails = Map.of();
        this.cachedSkinUrls.clear();
        this.pendingSkinDownloads.clear();
        this.failedSkinDownloads.clear();
        this.skinInfoCache.clear();
        LOGGER.info("[BlueMap-Players-And-Mounts] BlueMap disabled.");
    }

    /** Removes all players from the map. Waits for the write, because the server might be about to exit. */
    private void clearPlayers() {
        this.isPublishing = false;
        try {
            CompletableFuture.runAsync(() -> {}, ioExecutor).get(5, TimeUnit.SECONDS); // a write could still be running
            playersFile.publish(Map.of("players", List.of()), System.currentTimeMillis());
            CompletableFuture.runAsync(() -> {
                playersFile.close();
                vehiclesFile.close();
                unloadedFile.close();
            }, ioExecutor).get(5, TimeUnit.SECONDS);
        } catch (Exception e) {
            LOGGER.warn("[BlueMap-Players-And-Mounts] Could not clear the players on the map", e);
        }
    }

    /** An error in this mod must not stop the server. Logged at most once per minute, because it can happen in every tick. */
    private void logTickError(String message, Exception e) {
        long now = System.nanoTime();
        if (lastTickError != 0 && now - lastTickError < TimeUnit.MINUTES.toNanos(1)) return;
        lastTickError = now;
        LOGGER.error("[BlueMap-Players-And-Mounts] {}", message, e);
    }

    /** Adds the data of an entity. If that fails, only this entity is missing on the map. */
    private <T> void addData(List<T> list, Entity entity, java.util.function.Supplier<T> data) {
        try {
            T value = data.get();
            if (value != null) list.add(value);
        } catch (Exception e) {
            logTickError("Could not read " + entity.getType(), e);
        }
    }

    private void onServerTick(MinecraftServer server) {
        BlueMapAPI api = this.blueMapApi.get();
        if (api == null || !this.isPublishing) return;

        long time = System.currentTimeMillis();
        for (ServerPlayer player : server.getPlayerList().getPlayers()) {
            MovementTrail trail = trails.get(player.getUUID());
            if (trail == null || trail.entity() != player) continue;
            trail.tick(player, time);
            // The flight of a bobber is short, so don't wait for the next update to record it
            if (player.fishing != null) trails.computeIfAbsent(player.fishing.getUUID(), id -> new MovementTrail(player.fishing));
        }

        // Record the movement every 2 ticks (0.1s)
        if (++tickCounter % 2 != 0) return;
        for (MovementTrail trail : trails.values()) {
            try {
                if (!trail.entity().isRemoved()) trail.add(sampleOf(trail.entity(), time));
            } catch (Exception e) {
                logTickError("Could not record the movement of " + trail.entity().getType(), e);
            }
        }

        // Update the web-app every 10 ticks (0.5s)
        if (tickCounter % 10 != 0) return;
        this.nextTrails = new HashMap<>();

        Map<ServerLevel, LevelMeta> levelMetaCache = new HashMap<>();
        java.util.function.Function<ServerLevel, LevelMeta> getLevelMeta = lvl -> levelMetaCache.computeIfAbsent(lvl, l -> {
            String dim = l.dimension().identifier().toString();
            List<String> maps = api.getWorld(loader.blueMapWorld(l))
                    .map(w -> w.getMaps().stream().map(BlueMapMap::getId).toList())
                    .orElse(List.of());
            return new LevelMeta(dim, maps);
        });

        List<PlayerData> playersData = new ArrayList<>();
        Set<UUID> hiddenPlayers = new HashSet<>();

        for (ServerPlayer player : server.getPlayerList().getPlayers()) {
            if (isPlayerHidden(api, player)) {
                hiddenPlayers.add(player.getUUID());
                continue;
            }

            // Without a map there is nothing to show, and the position is nobody's business
            LevelMeta meta = getLevelMeta.apply(player.level());
            if (meta.mapIds().isEmpty()) continue;
            addData(playersData, player, () -> extractPlayerData(player, player.getGameProfile(), (player.getUUID().hashCode() & 1) != 0, meta, time));
        }

        // Everything that can stay on the map while it is not loaded
        Map<Entity, EntityMemory.Entry> seen = new HashMap<>();

        // Mannequins are drawn like players. Searching for them is only done every 30 ticks (1.5s), but their data has to be
        // as new as the data of the players, because they can ride the same vehicle.
        if (tickCounter % 30 == 0) {
            List<Mannequin> found = new ArrayList<>();
            for (ServerLevel level : server.getAllLevels()) {
                if (!getLevelMeta.apply(level).mapIds().isEmpty()) {
                    found.addAll(level.getEntities(EntityTypeTest.forClass(Mannequin.class), m -> true));
                }
            }
            mannequins = found;
        }
        for (Mannequin mannequin : mannequins) {
            if (!mannequin.isAlive() || mannequin.isInvisible() || isRidingWithAny(mannequin, hiddenPlayers)) continue;
            if (!(mannequin.level() instanceof ServerLevel level)) continue;
            LevelMeta meta = getLevelMeta.apply(level);
            if (meta.mapIds().isEmpty()) continue;
            addData(playersData, mannequin, () -> {
                GameProfile profile = resolveProfile(server, mannequin.getProfile());
                boolean defaultSlim = Math.floorMod(profile.id().hashCode(), 18) < 9; // vanilla has 9 slim and 9 wide default skins
                PlayerData data = extractPlayerData(mannequin, profile, defaultSlim, meta, time);
                seen.put(mannequin, new EntityMemory.Entry(null, data, meta.dimension(), mannequin.chunkPosition().x(), mannequin.chunkPosition().z(), false));
                return data;
            });
        }

        // Mounts and vehicles in all loaded worlds. Searching for them is expensive, so it's only done every 30 ticks (1.5s).
        List<VehicleData> vehiclesData = new ArrayList<>();
        if (shouldTrackStandaloneVehicles()) {
            if (tickCounter % 30 == 0) {
                List<Entity> found = new ArrayList<>();
                for (ServerLevel level : server.getAllLevels()) {
                    if (getLevelMeta.apply(level).mapIds().isEmpty()) continue;
                    for (Entity entity : level.getAllEntities()) {
                        if (isTrackedVehicle(entity)) found.add(entity);
                    }
                }
                vehicles = found;
            }
            for (Entity vehicle : vehicles) {
                if (!isTrackedVehicle(vehicle) || isRidingWithAny(vehicle, hiddenPlayers) || !(vehicle.level() instanceof ServerLevel level)) continue;
                LevelMeta meta = getLevelMeta.apply(level);
                if (meta.mapIds().isEmpty()) continue;
                addData(vehiclesData, vehicle, () -> {
                    VehicleData data = extractVehicleData(vehicle, meta, time);
                    boolean isWild = isMount(vehicle) && !vehicle.isVehicle() && !isTamedOrEquipped((LivingEntity) vehicle);
                    if (data != null) seen.put(vehicle, new EntityMemory.Entry(data, null, meta.dimension(), vehicle.chunkPosition().x(), vehicle.chunkPosition().z(), isWild));
                    return data;
                });
            }
        }
        if (config.vehicles.rememberUnloaded) addUnloaded(server, seen, playersData, vehiclesData, getLevelMeta, time);

        playersFile.publish(Map.of("players", withVehicleIds(playersData, vehiclesData)), time);
        vehiclesFile.publish(Map.of("vehicles", vehiclesData, "unloaded", unloadedVersion), time);
        this.trails = this.nextTrails;
    }

    private static List<PlayerData> withVehicleIds(List<PlayerData> players, List<VehicleData> vehicles) {
        Set<String> ids = new HashSet<>();
        for (VehicleData vehicle : vehicles) ids.add(vehicle.id());
        return players.stream().map(player -> player.withVehicleId(ids)).toList();
    }

    /** Publishes what is not loaded, because no player is near it. */
    private void addUnloaded(MinecraftServer server, Map<Entity, EntityMemory.Entry> seen, List<PlayerData> playersData, List<VehicleData> vehiclesData,
                             java.util.function.Function<ServerLevel, LevelMeta> getLevelMeta, long time) {
        if (memory == null || memoryServer != server) {
            String settings = "showUntamedMobs=" + config.vehicles.showUntamedMobs + ",vehicles=" + shouldTrackStandaloneVehicles();
            memory = new EntityMemory(server.getWorldPath(LevelResource.ROOT).resolve("bluemap-players-and-mounts.json"), settings);
            memoryServer = server;
        }
        Map<String, ServerLevel> levels = new HashMap<>();
        for (ServerLevel level : server.getAllLevels()) levels.put(level.dimension().identifier().toString(), level);
        java.util.function.Function<String, List<String>> maps = dimension -> {
            ServerLevel level = levels.get(dimension);
            return level != null ? getLevelMeta.apply(level).mapIds() : List.of();
        };

        Set<UUID> seenIds = new HashSet<>();
        seen.forEach((entity, entry) -> {
            memory.remember(entity, entry);
            seenIds.add(entity.getUUID());
        });
        Map<UUID, EntityMemory.Entry> unloaded = memory.update(seenIds, tickCounter % 30 == 0, levels::get);

        // At most every 5 seconds, because it can change all the time while a player explores the world
        if (publishedUnloaded == null || time - unloadedVersion >= 5000 && isUnloadedChanged(unloaded, maps)) {
            List<VehicleData> vehicles = EntityMemory.vehicles(unloaded.values(), maps);
            boolean isSkinMissing = unloaded.values().stream().anyMatch(this::isSkinMissing); // before they are used, one could be done in between
            List<PlayerData> mannequins = rememberedMannequins(unloaded.values(), maps);
            Map<String, Object> content = Map.of("vehicles", vehicles, "mannequins", withVehicleIds(mannequins, vehicles));
            if (unloadedFile.publish(content, time)) {
                publishedUnloaded = Set.copyOf(unloaded.keySet());
                publishedMannequins = mannequins;
                isUnloadedSkinMissing = isSkinMissing;
                unloadedVersion = time;
            }
        }
        // Until then they are published like the loaded ones
        List<EntityMemory.Entry> rest = new ArrayList<>();
        unloaded.forEach((id, entry) -> {
            if (publishedUnloaded == null || !publishedUnloaded.contains(id)) rest.add(entry);
        });
        vehiclesData.addAll(EntityMemory.vehicles(rest, maps));
        playersData.addAll(rememberedMannequins(rest, maps));

        if (tickCounter % 6000 == 0) saveMemory();
    }

    private boolean isUnloadedChanged(Map<UUID, EntityMemory.Entry> unloaded, java.util.function.Function<String, List<String>> maps) {
        if (!unloaded.keySet().equals(publishedUnloaded)) return true;
        return isUnloadedSkinMissing && !rememberedMannequins(unloaded.values(), maps).equals(publishedMannequins);
    }

    private boolean isSkinMissing(EntityMemory.Entry entry) {
        PlayerData mannequin = entry.mannequin();
        return mannequin != null && (mannequin.skinUrl() != null && cachedSkin(mannequin.skinUrl()) == null
                || mannequin.cape() != null && stillCached(mannequin.cape()) == null
                || mannequin.elytra() != null && stillCached(mannequin.elytra()) == null);
    }

    private List<PlayerData> rememberedMannequins(Iterable<EntityMemory.Entry> entries, java.util.function.Function<String, List<String>> maps) {
        List<PlayerData> result = new ArrayList<>();
        for (EntityMemory.Entry entry : entries) {
            PlayerData mannequin = entry.mannequin();
            if (mannequin == null || maps.apply(entry.dimension()).isEmpty()) continue;
            result.add(mannequin.asRemembered(maps.apply(entry.dimension()), cachedSkin(mannequin.skinUrl()), stillCached(mannequin.cape()), stillCached(mannequin.elytra())));
        }
        return result;
    }

    private void saveMemory() {
        if (memory != null) ioExecutor.execute(memory.save());
    }

    private float bodyYaw(Avatar avatar) {
        MovementTrail trail = trails.get(avatar.getUUID());
        return trail != null && trail.entity() == avatar ? trail.bodyYaw() : avatar.yBodyRot;
    }

    private MovementTrail.Sample sampleOf(Entity entity, long time) {
        if (entity instanceof net.minecraft.world.entity.vehicle.minecart.AbstractMinecart cart) {
            MinecartPose pose = MinecartPose.of(cart);
            return new MovementTrail.Sample(time, pose.position().x, pose.position().y, pose.position().z, pose.yaw(), pose.yaw(), pose.pitch(), 0, lightOf(entity));
        }
        float yaw = entity.getYRot(), headYaw = yaw;
        int flags = 0;
        if (entity instanceof Avatar player) {
            yaw = bodyYaw(player);
            headYaw = player.getYHeadRot();
            flags = stateOf(player);
        } else if (entity instanceof net.minecraft.world.entity.vehicle.boat.AbstractBoat boat) {
            if (boat.getPaddleState(net.minecraft.world.entity.vehicle.boat.AbstractBoat.PADDLE_LEFT)) flags |= 1;
            if (boat.getPaddleState(net.minecraft.world.entity.vehicle.boat.AbstractBoat.PADDLE_RIGHT)) flags |= 2;
        } else {
            flags = rearing(entity) << 2;
        }
        return new MovementTrail.Sample(time, entity.getX(), entity.getY(), entity.getZ(), yaw, headYaw, entity.getXRot(), flags, lightOf(entity));
    }

    /** How far a horse has risen on its hind legs, from 0 to 63. */
    private static int rearing(Entity entity) {
        return entity instanceof net.minecraft.world.entity.animal.equine.AbstractHorse horse ? Math.round(horse.getStandAnim(1) * 63) : 0;
    }

    /** The light of the sky * 16 + the light of blocks, like EntityRenderer.getPackedLightCoords. */
    private static int lightOf(Entity entity) {
        BlockPos position = BlockPos.containing(entity.getLightProbePosition(1));
        // The web-app only draws the flames of players and mannequins
        int block = entity instanceof Avatar && entity.isOnFire() ? 15 : entity.level().getBrightness(LightLayer.BLOCK, position);
        return entity.level().getBrightness(LightLayer.SKY, position) * 16 + block;
    }

    /** What a player is doing. The same bits as in players-and-mounts.js. */
    private static int stateOf(Avatar player) {
        int state = 0;
        if (player.isCrouching()) state |= 1;
        if (isGliding(player)) state |= 2;
        if (isSwimming(player)) state |= player.isInWater() ? 4 : 4 | 8; // 8: crawling
        if (player.isPassenger()) state |= 16;
        else if (player.hasPose(Pose.SITTING)) state |= 16 | 32; // 32: on the ground
        if (player.isUsingItem()) {
            state |= 64;
            if (OlderVersions.arm(player, player.getUsedItemHand()) == HumanoidArm.LEFT) state |= 128;
        }
        if (CrossbowItem.isCharged(player.getMainHandItem())) state |= 256;
        if (player.hurtTime > 0) state |= 512;
        if (player.isDeadOrDying()) state |= 1024;
        if (player.isAutoSpinAttack()) state |= 2048;
        if (player.isOnFire()) state |= 4096;
        if (player instanceof net.minecraft.world.entity.player.Player angler && angler.fishing != null) state |= 8192;
        if (CrossbowItem.isCharged(player.getOffhandItem())) state |= 16384;
        return state;
    }

    /** The outer layers of the skin that are switched off in the skin settings. The same bits as in players-and-mounts.js. */
    private static Integer hiddenLayers(Avatar player) {
        PlayerModelPart[] layers = {PlayerModelPart.HAT, PlayerModelPart.JACKET, PlayerModelPart.LEFT_SLEEVE, PlayerModelPart.RIGHT_SLEEVE,
                PlayerModelPart.LEFT_PANTS_LEG, PlayerModelPart.RIGHT_PANTS_LEG};
        int hidden = 0;
        for (int i = 0; i < layers.length; i++) {
            if (!player.isModelPartShown(layers[i])) hidden |= 1 << i;
        }
        return hidden != 0 ? hidden : null;
    }

    /** The bobber of a fishing rod. */
    private HookData extractHook(Avatar player, long time) {
        if (!(player instanceof net.minecraft.world.entity.player.Player angler) || angler.fishing == null) return null;
        Entity hook = angler.fishing;
        return new HookData(hook.getStringUUID(), hook.getX(), hook.getY(), hook.getZ(), lightOf(hook), pathOf(hook, time));
    }

    private static boolean isGliding(Avatar player) {
        return player.isFallFlying() || player.hasPose(Pose.FALL_FLYING);
    }

    private static boolean isSwimming(Avatar player) {
        return player.isSwimming() || player.hasPose(Pose.SWIMMING); // also while crawling
    }

    /** The recent movement of an entity that is on the map. From now on its movement is recorded. */
    private MovementTrail.Path pathOf(Entity entity, long time) {
        return nextTrails.computeIfAbsent(entity.getUUID(), id -> {
            MovementTrail trail = trails.get(id);
            if (trail == null || trail.entity() != entity) {
                trail = new MovementTrail(entity);
                trail.add(sampleOf(entity, time));
            }
            return trail;
        }).path();
    }

    /** Data of a player or a mannequin. Poses are checked as well, because mannequins only have a pose and no state like sleeping. */
    private PlayerData extractPlayerData(Avatar player, GameProfile profile, boolean defaultSlim, LevelMeta meta, long time) {
        SkinInfo skinInfo = extractSkinInfo(profile);
        String skinUrl = skinInfo != null ? skinInfo.url : null;
        boolean isSlim = skinUrl != null ? skinInfo.slim : defaultSlim;
        String localSkinUrl = cachedSkin(skinUrl);
        String cape = skinInfo != null && player.isModelPartShown(PlayerModelPart.CAPE) ? cachedSkin(skinInfo.cape) : null;
        String elytra = skinInfo != null ? cachedSkin(skinInfo.elytra) : null;

        boolean isSitting = player.isPassenger() || player.hasPose(Pose.SITTING);
        String vehicle = player.getVehicle() != null
                ? BuiltInRegistries.ENTITY_TYPE.getKey(player.getVehicle().getType()).toString()
                : null;
        VehicleData vehicleData = (config.vehicles.enabled && player.isPassenger()) ? extractVehicleData(player.getVehicle(), meta, time) : null;
        boolean isSwimming = isSwimming(player);
        boolean isSleeping = player.isSleeping() || player.hasPose(Pose.SLEEPING);
        net.minecraft.core.Direction bedOrientation = player.getBedOrientation();
        // Without a bed it is null, or UP on Forge
        String sleepDirection = bedOrientation != null && bedOrientation.getAxis().isHorizontal() ? bedOrientation.getName() : null;

        String dimension = meta.dimension();
        List<String> mapIds = meta.mapIds();

        // Only for clocks, and only as exact as their 64 frames. Otherwise the data would change all the time.
        Long worldTime = null;
        if ("minecraft:overworld".equals(dimension) && (player.getMainHandItem().is(Items.CLOCK) || player.getOffhandItem().is(Items.CLOCK))) {
            long step = 24000L / 64;
            worldTime = Math.floorMod(Math.round((double) player.level().getOverworldClockTime() / step) * step, 24000L);
        }

        PlayerEquipment equipment = new PlayerEquipment(
            extractEquipmentItem(player, player.getMainHandItem()),
            extractEquipmentItem(player, player.getOffhandItem()),
            extractEquipmentItem(player, player.getItemBySlot(EquipmentSlot.HEAD)),
            extractEquipmentItem(player, player.getItemBySlot(EquipmentSlot.CHEST)),
            extractEquipmentItem(player, player.getItemBySlot(EquipmentSlot.LEGS)),
            extractEquipmentItem(player, player.getItemBySlot(EquipmentSlot.FEET))
        );

        return new PlayerData(
            player.getStringUUID(),
            profile.name(),
            player.getX(),
            player.getY(),
            player.getZ(),
            bodyYaw(player),       // Body yaw
            player.getYHeadRot(),  // Head yaw
            player.getXRot(),      // Pitch
            player.isCrouching(),
            isGliding(player),
            isSwimming,
            isSwimming && !player.isInWater() ? true : null,
            isSleeping,
            isSitting,
            vehicle,
            vehicleData,
            null,
            sleepDirection,
            skinUrl,
            localSkinUrl,
            cape,
            elytra,
            isSlim,
            scaleOf(player),
            shoulderParrot(player, true),
            shoulderParrot(player, false),
            player.getMainArm() == HumanoidArm.LEFT ? true : null,
            stateOf(player) >= 64 ? stateOf(player) & ~63 : null,
            hiddenLayers(player),
            extractHook(player, time),
            mapIds,
            equipment,
            worldTime,
            lightOf(player),
            pathOf(player, time),
            nextTrails.get(player.getUUID()).swings()
        );
    }

    /** The size from the scale attribute, or null if it is normal. */
    private static Double scaleOf(Entity entity) {
        return entity instanceof LivingEntity living && living.getScale() != 1 ? (double) living.getScale() : null;
    }

    private static String shoulderParrot(Avatar avatar, boolean left) {
        if (!(avatar instanceof net.minecraft.world.entity.player.Player player)) return null;
        return (left ? player.getShoulderParrotLeft() : player.getShoulderParrotRight()).map(variant -> variant.getSerializedName()).orElse(null);
    }

    /** The profile of a mannequin can be just a name, which has to be looked up first. Until then it has no skin. */
    private GameProfile resolveProfile(MinecraftServer server, ResolvableProfile profile) {
        if (resolvedProfiles.size() >= MAX_CACHED_SKIN_INFOS) resolvedProfiles.clear();
        return resolvedProfiles.computeIfAbsent(profile, p -> p.resolveProfile(server.services().profileResolver())
                .exceptionally(e -> p.partialProfile())
                .thenApply(resolved -> {
                    // Look it up again later if there is no skin, Mojang's servers could have been unavailable
                    if (resolved.properties().get("textures").isEmpty()) {
                        ioExecutor.schedule(() -> resolvedProfiles.remove(p), 10, TimeUnit.MINUTES);
                    }
                    return resolved;
                })).getNow(profile.partialProfile());
    }

    private boolean isPlayerHidden(BlueMapAPI api, ServerPlayer player) {
        if (!api.getWebApp().getPlayerVisibility(player.getUUID())) return true;
        if (player.isInvisible() || player.isSpectator()) return true;
        if (hidingRules.hideVanished() && loader.isVanished(player)) return true;

        var lightEngine = player.level().getLightEngine();
        return hidingRules.hides(
                player.isShiftKeyDown(),
                player.gameMode().getName(),
                lightEngine.getLayerListener(LightLayer.SKY).getLightValue(player.blockPosition()),
                lightEngine.getLayerListener(LightLayer.BLOCK).getLightValue(player.blockPosition())
        );
    }

    /** The vehicle of a hidden player, and everything else that rides on it or on the player, would reveal their position. */
    private static boolean isRidingWithAny(Entity entity, Set<UUID> players) {
        if (players.isEmpty() || !entity.isVehicle() && !entity.isPassenger()) return false;
        Entity root = entity.getRootVehicle();
        if (players.contains(root.getUUID())) return true;
        for (Entity passenger : root.getIndirectPassengers()) {
            if (players.contains(passenger.getUUID())) return true;
        }
        return false;
    }

    /**
     * Direction from the player to the target in 1/64 of a full turn. Only the direction is published, because
     * the target can be a private location. That is half a compass frame, which is all the web-app needs.
     */
    private static int compassAngle(Entity player, BlockPos target) {
        double angle = Math.atan2(target.getZ() + 0.5 - player.getZ(), target.getX() + 0.5 - player.getX()) / (2 * Math.PI);
        return (int) Math.round(angle * 64);
    }

    /** Players have a special pose while they use items like this. */
    private static final Set<ItemUseAnimation> POSED_USES = EnumSet.of(ItemUseAnimation.EAT, ItemUseAnimation.DRINK, ItemUseAnimation.BLOCK, ItemUseAnimation.BOW, ItemUseAnimation.TRIDENT,
            ItemUseAnimation.CROSSBOW, ItemUseAnimation.SPYGLASS, ItemUseAnimation.TOOT_HORN, ItemUseAnimation.BRUSH, ItemUseAnimation.SPEAR);

    private EquipmentItem extractEquipmentItem(Avatar player, ItemStack stack) {
        if (stack == null || stack.isEmpty()) return null;
        String id = BuiltInRegistries.ITEM.getKey(stack.getItem()).toString();
        boolean isBlock = stack.getItem() instanceof BlockItem;
        String asset = null;
        try {
            Equippable equippable = stack.get(DataComponents.EQUIPPABLE);
            if (equippable != null && equippable.assetId().isPresent()) {
                asset = equippable.assetId().get().identifier().getPath();
            }
        } catch (Throwable ignored) {}

        try {
            net.minecraft.world.item.component.ResolvableProfile profile = stack.get(DataComponents.PROFILE);
            if (profile != null) {
                com.mojang.authlib.GameProfile gp = profile.partialProfile();
                if (gp != null) {
                    for (Property property : gp.properties().get("textures")) {
                        SkinInfo info = getSkinInfo(property);
                        if (info != null && info.url != null) {
                            asset = info.url;
                        }
                    }
                }
            }
        } catch (Throwable ignored) {}

        Integer color = null;
        try {
            DyedItemColor dyedColor = stack.get(DataComponents.DYED_COLOR);
            if (dyedColor != null) {
                color = dyedColor.rgb();
            } else if ("leather".equals(asset)) {
                color = 0xA06540;
            } else {
                net.minecraft.world.item.alchemy.PotionContents potionContents = stack.get(DataComponents.POTION_CONTENTS);
                if (potionContents != null) {
                    color = potionContents.getColor();
                }
            }
        } catch (Throwable ignored) {}

        List<BannerPatternData> patterns = null;
        try {
            net.minecraft.world.level.block.entity.BannerPatternLayers bannerLayers = stack.get(DataComponents.BANNER_PATTERNS);
            if (bannerLayers != null && !bannerLayers.layers().isEmpty()) {
                patterns = new ArrayList<>();
                for (net.minecraft.world.level.block.entity.BannerPatternLayers.Layer layer : bannerLayers.layers()) {
                    String pat = layer.pattern().value().assetId().getPath();
                    String col = layer.color().getName();
                    patterns.add(new BannerPatternData(pat, col));
                }
            }
        } catch (Throwable ignored) {}

        ArmorTrimData trim = null;
        net.minecraft.world.item.equipment.trim.ArmorTrim armorTrim = stack.get(DataComponents.TRIM);
        if (armorTrim != null && asset != null) {
            Identifier pattern = armorTrim.pattern().value().assetId();
            String palette = OlderVersions.trimPalette(armorTrim.material().value());
            // The web-app only has the textures of the game itself
            if (pattern.getNamespace().equals("minecraft") && palette != null) {
                trim = new ArmorTrimData(pattern.getPath(), palette);
            }
        }

        String baseColor = null;
        try {
            net.minecraft.world.item.DyeColor dye = stack.get(DataComponents.BASE_COLOR);
            if (dye != null) {
                baseColor = dye.getName();
            }
        } catch (Throwable ignored) {}

        if (baseColor == null && id.endsWith("_banner")) {
            String colorName = id.substring(id.indexOf(':') + 1);
            if (colorName.endsWith("_banner")) {
                baseColor = colorName.substring(0, colorName.length() - "_banner".length());
            }
        }

        Integer targetAngle = null;
        if ("minecraft:compass".equals(id)) {
            try {
                net.minecraft.world.item.component.LodestoneTracker tracker = stack.get(DataComponents.LODESTONE_TRACKER);
                if (tracker != null && tracker.target().isPresent()) {
                    net.minecraft.core.GlobalPos gp = tracker.target().get();
                    if (gp.dimension().equals(player.level().dimension())) {
                        targetAngle = compassAngle(player, gp.pos());
                    }
                } else if ("minecraft:overworld".equals(player.level().dimension().identifier().toString())) {
                    BlockPos spawn = player.level().getRespawnData().pos();
                    if (spawn != null) {
                        targetAngle = compassAngle(player, spawn);
                    }
                }
            } catch (Throwable ignored) {}
        } else if ("minecraft:recovery_compass".equals(id) && player instanceof ServerPlayer realPlayer) {
            try {
                var deathLoc = realPlayer.getLastDeathLocation();
                if (deathLoc.isPresent()) {
                    net.minecraft.core.GlobalPos gp = deathLoc.get();
                    if (gp.dimension().equals(player.level().dimension())) {
                        targetAngle = compassAngle(player, gp.pos());
                    }
                }
            } catch (Throwable ignored) {}
        }
        if ("minecraft:light".equals(id)) {
            int lvl = 15;
            try {
                net.minecraft.world.item.component.BlockItemStateProperties blockState = stack.get(DataComponents.BLOCK_STATE);
                if (blockState != null && blockState.properties().containsKey("level")) {
                    lvl = Integer.parseInt(blockState.properties().get("level"));
                }
            } catch (Throwable ignored) {}
            asset = "light_" + String.format(Locale.ROOT, "%02d", lvl);
        } else if ("minecraft:test_block".equals(id)) {
            String mode = "start";
            try {
                net.minecraft.world.item.component.BlockItemStateProperties blockState = stack.get(DataComponents.BLOCK_STATE);
                if (blockState != null && blockState.properties().containsKey("mode")) {
                    mode = blockState.properties().get("mode").toLowerCase(Locale.ROOT);
                }
            } catch (Throwable ignored) {}
            asset = "test_block_" + mode;
        }

        boolean enchanted = stack.hasFoil();

        ItemUse use = null;
        if (POSED_USES.contains(stack.getUseAnimation())) {
            Integer chargeTime = stack.getItem() instanceof CrossbowItem ? CrossbowItem.getChargeDuration(stack, player) : null;
            use = new ItemUse(stack.getUseAnimation().getSerializedName(), chargeTime, spearTimes(stack.get(DataComponents.KINETIC_WEAPON)));
        }
        String state = null;
        if (CrossbowItem.isCharged(stack)) {
            state = stack.get(DataComponents.CHARGED_PROJECTILES).contains(Items.FIREWORK_ROCKET) ? "rocket" : "arrow";
        }

        return new EquipmentItem(id, asset, color, isBlock, patterns, baseColor, trim, targetAngle, enchanted, use, state);
    }

    /** What the web-app needs for the movement of a spear, see SpearAnimations. */
    private static List<Double> spearTimes(KineticWeapon weapon) {
        if (weapon == null) return null;
        List<Double> result = new ArrayList<>();
        result.add((double) weapon.delayTicks());
        for (var condition : List.of(weapon.dismountConditions(), weapon.knockbackConditions(), weapon.damageConditions())) {
            result.add(condition.map(c -> (double) c.maxDurationTicks()).orElse(0.0));
        }
        result.add((double) weapon.forwardMovement());
        return result;
    }

    public static class SkinInfo {
        public String url;
        public boolean slim;
        public String cape;
        public String elytra;
    }

    public record LevelMeta(String dimension, List<String> mapIds) {}

    private SkinInfo getSkinInfo(Property property) {
        // Mojang includes a timestamp in the value, so every login can add a new entry
        if (skinInfoCache.size() >= MAX_CACHED_SKIN_INFOS) skinInfoCache.clear();
        return skinInfoCache.computeIfAbsent(property.value(), this::parseSkinJson);
    }

    private SkinInfo extractSkinInfo(GameProfile profile) {
        for (Property property : profile.properties().get("textures")) {
            SkinInfo info = getSkinInfo(property);
            if (info != null) {
                return info;
            }
        }
        return null;
    }

    /**
     * Skin urls come from item and profile data that players can influence, and are loaded by the server and by every
     * visitor of the map. So only Mojang's texture server is allowed, like in the vanilla client.
     *
     * @return the https url of the skin, or null if it is not a Mojang texture
     */
    private static String trustedSkinUrl(String url) {
        Matcher matcher = MOJANG_TEXTURE_URL.matcher(url);
        return matcher.matches() ? "https://textures.minecraft.net/texture/" + matcher.group(1) : null;
    }

    private SkinInfo parseSkinJson(String base64Value) {
        try {
            String decoded = new String(Base64.getDecoder().decode(base64Value), StandardCharsets.UTF_8);
            JsonObject textures = JsonParser.parseString(decoded).getAsJsonObject().getAsJsonObject("textures");
            if (textures == null) return null;
            SkinInfo info = new SkinInfo();
            info.url = textureUrl(textures, "SKIN");
            info.cape = textureUrl(textures, "CAPE");
            info.elytra = textureUrl(textures, "ELYTRA");
            if (info.url != null && textures.getAsJsonObject("SKIN").has("metadata")) {
                JsonObject metadata = textures.getAsJsonObject("SKIN").getAsJsonObject("metadata");
                info.slim = metadata.has("model") && "slim".equalsIgnoreCase(metadata.get("model").getAsString());
            }
            return info;
        } catch (Exception ignored) {}
        return null;
    }

    private static String textureUrl(JsonObject textures, String type) {
        JsonObject texture = textures.getAsJsonObject(type);
        return texture != null && texture.has("url") ? trustedSkinUrl(texture.get("url").getAsString()) : null;
    }

    private boolean isTrackedVehicle(Entity entity) {
        if (entity == null || !entity.isAlive()) return false;
        if (entity instanceof net.minecraft.world.entity.vehicle.boat.AbstractBoat) return true;
        if (entity instanceof net.minecraft.world.entity.vehicle.minecart.AbstractMinecart) return true;
        if (OlderVersions.isCushion(entity)) return true;

        if (!isMount(entity)) return false;
        return config.vehicles.showUntamedMobs || entity.isVehicle() || isTamedOrEquipped((LivingEntity) entity);
    }

    /** If something that was saved can be shown. Older versions also saved players and other mobs that something was riding on. */
    static boolean isKnown(VehicleData vehicle) {
        return vehicle == null || VEHICLE_TYPES.contains(vehicle.type());
    }

    private static boolean isMount(Entity entity) {
        return entity instanceof net.minecraft.world.entity.animal.equine.AbstractHorse // includes camels and llamas
                || entity instanceof net.minecraft.world.entity.animal.pig.Pig
                || entity instanceof net.minecraft.world.entity.monster.Strider
                || entity instanceof net.minecraft.world.entity.animal.nautilus.AbstractNautilus
                || entity instanceof net.minecraft.world.entity.animal.happyghast.HappyGhast;
    }

    private static boolean isTamedOrEquipped(LivingEntity mount) {
        if (!mount.getItemBySlot(EquipmentSlot.SADDLE).isEmpty() || !mount.getItemBySlot(EquipmentSlot.BODY).isEmpty()) return true;
        // Camels can't be tamed, the game always reports them as tamed
        if (mount instanceof net.minecraft.world.entity.animal.camel.Camel) return false;
        if (mount instanceof net.minecraft.world.entity.animal.equine.AbstractHorse horse) return horse.isTamed();
        if (mount instanceof net.minecraft.world.entity.TamableAnimal tamable) return tamable.isTame();
        return mount instanceof net.minecraft.world.entity.animal.happyghast.HappyGhast ghast && ghast.isLeashHolder();
    }

    private VehicleData extractVehicleData(Entity v, LevelMeta meta, long time) {
        if (v == null || v.isInvisible()) return null;
        String id = v.getStringUUID();
        String rawType = BuiltInRegistries.ENTITY_TYPE.getKey(v.getType()).getPath();
        double x = v.getX();
        double y = v.getY();
        double z = v.getZ();
        float yaw = v.getYRot();
        float pitch = v.getXRot();
        String type = rawType;
        String variant = null;
        String markings = null;
        boolean saddled = false;
        boolean chest = false;
        String armor = null;
        Integer armorColor = null;
        Boolean leashed = null;
        String leashHolderId = null;
        Boolean paddleLeft = null;
        Boolean paddleRight = null;

        List<String> mapIds = (meta != null) ? meta.mapIds() : List.of();

        if (v instanceof net.minecraft.world.entity.vehicle.boat.AbstractBoat boat) {
            type = "boat";
            chest = v instanceof net.minecraft.world.entity.vehicle.boat.AbstractChestBoat;
            String p = rawType;
            p = p.replace("_chest_boat", "").replace("_boat", "").replace("_chest_raft", "").replace("_raft", "");
            variant = p;
            if (boat.getPaddleState(net.minecraft.world.entity.vehicle.boat.AbstractBoat.PADDLE_LEFT)) paddleLeft = true;
            if (boat.getPaddleState(net.minecraft.world.entity.vehicle.boat.AbstractBoat.PADDLE_RIGHT)) paddleRight = true;
            try {
                Entity holder = boat.getLeashHolder();
                if (holder != null) {
                    leashed = true;
                    leashHolderId = holder.getStringUUID();
                }
            } catch (Throwable ignored) {}
        } else if (v instanceof net.minecraft.world.entity.vehicle.minecart.AbstractMinecart cart) {
            type = "minecart";
            chest = v instanceof net.minecraft.world.entity.vehicle.minecart.MinecartChest;
            // The block inside the minecart, e.g. "hopper" or "furnace_lit"
            var displayBlock = cart.getDisplayBlockState();
            if (!displayBlock.isAir()) {
                variant = BuiltInRegistries.BLOCK.getKey(displayBlock.getBlock()).getPath();
                if (displayBlock.getValueOrElse(net.minecraft.world.level.block.state.properties.BlockStateProperties.LIT, false)) {
                    variant += "_lit";
                }
            }
            MinecartPose pose = MinecartPose.of(cart);
            x = pose.position().x;
            y = pose.position().y;
            z = pose.position().z;
            yaw = pose.yaw();
            pitch = pose.pitch();
        } else if (v instanceof net.minecraft.world.entity.animal.equine.Horse horse) {
            type = "horse";
            try {
                variant = horse.getVariant().getSerializedName();
            } catch (Exception ignored) {
                variant = "brown";
            }
            try {
                markings = horse.getMarkings().name().toLowerCase(Locale.ROOT);
            } catch (Exception ignored) {
                markings = "none";
            }
            saddled = !horse.getItemBySlot(EquipmentSlot.SADDLE).isEmpty();
        } else if (v instanceof net.minecraft.world.entity.animal.equine.Donkey donkey) {
            type = "donkey";
            chest = donkey.hasChest();
            saddled = !donkey.getItemBySlot(EquipmentSlot.SADDLE).isEmpty();
        } else if (v instanceof net.minecraft.world.entity.animal.equine.Mule mule) {
            type = "mule";
            chest = mule.hasChest();
            saddled = !mule.getItemBySlot(EquipmentSlot.SADDLE).isEmpty();
        } else if (v instanceof net.minecraft.world.entity.animal.equine.SkeletonHorse skelHorse) {
            type = "skeleton_horse";
            saddled = !skelHorse.getItemBySlot(EquipmentSlot.SADDLE).isEmpty();
        } else if (v instanceof net.minecraft.world.entity.animal.equine.ZombieHorse zombHorse) {
            type = "zombie_horse";
            saddled = !zombHorse.getItemBySlot(EquipmentSlot.SADDLE).isEmpty();
        } else if (v instanceof net.minecraft.world.entity.animal.equine.Llama llama) {
            type = (v instanceof net.minecraft.world.entity.animal.equine.TraderLlama || llama.isTraderLlama()) ? "trader_llama" : "llama";
            chest = llama.hasChest();
            try {
                variant = llama.getVariant().getSerializedName();
            } catch (Exception ignored) {
                variant = "creamy";
            }
            ItemStack carpet = llama.getBodyArmorItem();
            if (carpet == null || carpet.isEmpty()) {
                carpet = llama.getItemBySlot(EquipmentSlot.BODY);
            }
            if (carpet != null && !carpet.isEmpty()) {
                String cName = BuiltInRegistries.ITEM.getKey(carpet.getItem()).getPath();
                armor = cName.replace("_carpet", "");
                saddled = true;
            } else if ("trader_llama".equals(type)) {
                armor = "trader_llama";
                saddled = true;
            }
        } else if (v instanceof net.minecraft.world.entity.animal.pig.Pig pig) {
            type = "pig";
            saddled = !pig.getItemBySlot(EquipmentSlot.SADDLE).isEmpty();
            try {
                String regName = pig.getVariant().getRegisteredName();
                if (regName != null) {
                    variant = regName.contains(":") ? regName.substring(regName.indexOf(':') + 1) : regName;
                }
            } catch (Exception ignored) {
                variant = "temperate";
            }
        } else if (v instanceof net.minecraft.world.entity.monster.Strider strider) {
            type = "strider";
            saddled = !strider.getItemBySlot(EquipmentSlot.SADDLE).isEmpty();
            variant = strider.isSuffocating() ? "strider_cold" : "strider";
        } else if (v instanceof net.minecraft.world.entity.animal.camel.CamelHusk camelHusk) {
            type = "camel_husk";
            saddled = !camelHusk.getItemBySlot(EquipmentSlot.SADDLE).isEmpty();
        } else if (v instanceof net.minecraft.world.entity.animal.camel.Camel camel) {
            type = "camel";
            saddled = !camel.getItemBySlot(EquipmentSlot.SADDLE).isEmpty();
        } else if (v instanceof net.minecraft.world.entity.animal.nautilus.ZombieNautilus zNautilus) {
            type = "zombie_nautilus";
            saddled = !zNautilus.getItemBySlot(EquipmentSlot.SADDLE).isEmpty();
            ItemStack bodyArmor = zNautilus.getBodyArmorItem();
            if (!bodyArmor.isEmpty()) {
                String aName = BuiltInRegistries.ITEM.getKey(bodyArmor.getItem()).getPath();
                armor = aName.replace("_nautilus_armor", "");
            }
            try {
                variant = zNautilus.getVariant().unwrapKey().map(k -> k.identifier().getPath()).orElse("temperate");
            } catch (Exception ignored) {
                variant = "temperate";
            }
        } else if (v instanceof net.minecraft.world.entity.animal.nautilus.AbstractNautilus nautilus) {
            type = "nautilus";
            saddled = !nautilus.getItemBySlot(EquipmentSlot.SADDLE).isEmpty();
            ItemStack bodyArmor = nautilus.getBodyArmorItem();
            if (!bodyArmor.isEmpty()) {
                String aName = BuiltInRegistries.ITEM.getKey(bodyArmor.getItem()).getPath();
                armor = aName.replace("_nautilus_armor", "");
            }
        } else if (v instanceof net.minecraft.world.entity.animal.happyghast.HappyGhast ghast) {
            type = "happy_ghast";
            ItemStack harness = ghast.getItemBySlot(EquipmentSlot.BODY);
            saddled = !harness.isEmpty();
            if (!harness.isEmpty()) {
                String hName = BuiltInRegistries.ITEM.getKey(harness.getItem()).getPath();
                armor = hName.replace("_harness", "");
            }
            try {
                if (ghast.isLeashHolder() || !net.minecraft.world.entity.Leashable.leashableLeashedTo(ghast).isEmpty()) {
                    leashed = true;
                }
            } catch (Throwable ignored) {}
        } else if (OlderVersions.isCushion(v)) {
            type = "cushion";
            try {
                variant = OlderVersions.cushionColor(v);
            } catch (Exception ignored) {
                variant = "white";
            }
        }

        if (!VEHICLE_TYPES.contains(type)) return null;

        // Horse armor
        if (v instanceof net.minecraft.world.entity.animal.equine.Horse || v instanceof net.minecraft.world.entity.animal.equine.ZombieHorse) {
            ItemStack bodyArmor = ((LivingEntity) v).getItemBySlot(EquipmentSlot.BODY);
            if (!bodyArmor.isEmpty()) {
                String armorItem = BuiltInRegistries.ITEM.getKey(bodyArmor.getItem()).getPath();
                armor = armorItem.replace("_horse_armor", "");
                if ("golden".equals(armor)) armor = "gold";
                try {
                    DyedItemColor dyedColor = bodyArmor.get(DataComponents.DYED_COLOR);
                    if (dyedColor != null) {
                        armorColor = dyedColor.rgb();
                    } else if ("leather".equals(armor)) {
                        armorColor = 0xA06540;
                    }
                } catch (Throwable ignored) {}
            }
        }

        if (leashHolderId == null && v instanceof net.minecraft.world.entity.Leashable leashable && leashable.isLeashed()) {
            try {
                Entity holder = leashable.getLeashHolder();
                if (holder != null) {
                    leashed = true;
                    leashHolderId = holder.getStringUUID();
                }
            } catch (Throwable ignored) {}
        }

        // The web-app only draws leashes between vehicles, so don't publish which player holds one
        if (leashHolderId != null && v instanceof net.minecraft.world.entity.Leashable leashable
                && leashable.getLeashHolder() instanceof net.minecraft.world.entity.player.Player) {
            leashHolderId = null;
        }

        int rearing = rearing(v);

        // Babies have their own model
        Boolean baby = v instanceof LivingEntity living && living.isBaby() ? true : null;

        return new VehicleData(id, type, x, y, z, yaw, pitch, variant, markings, saddled, chest, armor, armorColor, mapIds, leashed, leashHolderId, baby, scaleOf(v), paddleLeft, paddleRight, rearing != 0 ? rearing : null, lightOf(v), pathOf(v, time));
    }

    private record SkinFailure(int attempts, long retryAt) {}

    /** Named after the skin instead of the player, so a changed skin gets a new url and is never served from a cache. */
    private static String skinFileName(String skinUrl) {
        String textureId = skinUrl.substring(skinUrl.lastIndexOf('/') + 1);
        if (!textureId.matches("[0-9a-f]{40,64}")) {
            textureId = UUID.nameUUIDFromBytes(skinUrl.getBytes(StandardCharsets.UTF_8)).toString();
        }
        return "skin-" + textureId + ".png";
    }

    /** Deletes skins that nobody used for a while. They are downloaded again if they are needed. */
    private static void deleteOldSkins(Path skinsDir) {
        FileTime oldest = FileTime.from(Instant.now().minus(MAX_SKIN_AGE));
        try (var files = Files.newDirectoryStream(skinsDir, "*.{png,tmp}")) {
            for (Path file : files) {
                if (Files.isRegularFile(file) && Files.getLastModifiedTime(file).compareTo(oldest) < 0) Files.delete(file);
            }
        } catch (Exception e) {
            LOGGER.debug("[BlueMap-Players-And-Mounts] Could not delete old skins", e);
        }
    }

    /** @return the url of the downloaded skin, or null if it isn't downloaded yet */
    private String cachedSkin(String skinUrl) {
        if (skinUrl == null) return null;
        cacheSkinLocally(skinUrl);
        return cachedSkinUrls.contains(skinUrl) ? "assets/bluemap-players-and-mounts/skins/" + skinFileName(skinUrl) : null;
    }

    /** Downloads a skin again if it was deleted in the meantime. */
    private String stillCached(String localUrl) {
        Matcher matcher = Pattern.compile("skin-([0-9a-f]{40,64})\\.png$").matcher(localUrl != null ? localUrl : "");
        return matcher.find() ? cachedSkin("https://textures.minecraft.net/texture/" + matcher.group(1)) : null;
    }

    private void cacheSkinLocally(String skinUrl) {
        Path skinsDir = skinsDirPath;
        if (skinsDir == null || cachedSkinUrls.contains(skinUrl)) return;

        SkinFailure lastFailure = failedSkinDownloads.get(skinUrl);
        if (lastFailure != null && System.currentTimeMillis() < lastFailure.retryAt()) return;

        if (!pendingSkinDownloads.add(skinUrl)) {
            return; // Download already in progress
        }

        skinExecutor.submit(() -> {
            try {
                Path target = skinsDir.resolve(skinFileName(skinUrl));
                if (Files.exists(target)) {
                    Files.setLastModifiedTime(target, FileTime.from(Instant.now())); // still in use, see deleteOldSkins
                } else {
                    downloadSkin(skinUrl, target);
                }
                cachedSkinUrls.add(skinUrl);
                failedSkinDownloads.remove(skinUrl);
            } catch (Exception e) {
                int attempts = lastFailure != null ? lastFailure.attempts() + 1 : 1;
                long delay = Math.min(SKIN_RETRY_BASE_MS << Math.min(attempts - 1, 10), SKIN_RETRY_MAX_MS);
                failedSkinDownloads.put(skinUrl, new SkinFailure(attempts, System.currentTimeMillis() + delay));
                LOGGER.debug("[BlueMap-Players-And-Mounts] Failed to cache skin {}, retrying in {}s", skinUrl, delay / 1000, e);
            } finally {
                pendingSkinDownloads.remove(skinUrl);
            }
        });
    }

    private static void downloadSkin(String skinUrl, Path target) throws Exception {
        HttpRequest request = HttpRequest.newBuilder()
                .uri(URI.create(skinUrl))
                .timeout(Duration.ofSeconds(10))
                .GET()
                .build();
        // Not every Java version applies the request timeout to the response body, so the whole download gets its own limit
        CompletableFuture<HttpResponse<byte[]>> download = HTTP_CLIENT.sendAsync(request, HttpResponse.BodyHandlers.ofByteArray());
        HttpResponse<byte[]> response;
        try {
            response = download.get(15, TimeUnit.SECONDS);
        } finally {
            download.cancel(true);
        }
        if (response.statusCode() != 200) throw new IOException("HTTP status " + response.statusCode());

        Path temp = target.resolveSibling(target.getFileName() + ".tmp");
        Files.write(temp, response.body());
        Files.move(temp, target, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
    }

    private void copyBundledResource(String resourcePath, Path target) throws IOException {
        try (InputStream stream = getClass().getResourceAsStream(resourcePath)) {
            if (stream == null) {
                LOGGER.warn("[BlueMap-Players-And-Mounts] Resource not found: {}", resourcePath);
                return;
            }
            Files.createDirectories(target.getParent());
            Files.copy(stream, target, StandardCopyOption.REPLACE_EXISTING);
        }
    }

    public static record BannerPatternData(
        String pattern,
        String color
    ) {}

    public static record ArmorTrimData(
        String pattern,
        String material
    ) {}

    public static record EquipmentItem(
        String id,
        String asset,
        Integer color,
        boolean isBlock,
        List<BannerPatternData> patterns,
        String baseColor,
        ArmorTrimData trim,
        Integer targetAngle,
        boolean enchanted,
        ItemUse use,
        String state
    ) {}

    /**
     * @param pose       the pose while using it
     * @param chargeTime for crossbows, in ticks
     * @param spear      for spears: ticks until it is ready, then how long it can dismount, knock back and damage, and how far it moves
     */
    public static record ItemUse(
        String pose,
        Integer chargeTime,
        List<Double> spear
    ) {}

    public static record PlayerEquipment(
        EquipmentItem mainHand,
        EquipmentItem offHand,
        EquipmentItem head,
        EquipmentItem chest,
        EquipmentItem legs,
        EquipmentItem feet
    ) {}

    public static record VehicleData(
        String id,
        String type,
        double x,
        double y,
        double z,
        float yaw,
        float pitch,
        String variant,
        String markings,
        boolean saddled,
        boolean chest,
        String armor,
        Integer armorColor,
        List<String> maps,
        Boolean leashed,
        String leashHolderId,
        Boolean baby,
        Double scale,
        Boolean paddleLeft,
        Boolean paddleRight,
        Integer rearing,
        Integer light,
        MovementTrail.Path path
    ) {
        VehicleData asRemembered(List<String> maps) {
            return new VehicleData(id, type, x, y, z, yaw, pitch, variant, markings, saddled, chest, armor, armorColor, maps, leashed, leashHolderId, baby, scale, null, null, null, light, null);
        }
    }

    public static record HookData(
        String id,
        double x,
        double y,
        double z,
        Integer light,
        MovementTrail.Path path
    ) {}

    /**
     * @param actions      the bits from 64 on of stateOf
     * @param hiddenLayers see hiddenLayers
     * @param light        see lightOf, null if it was remembered by an older version
     */
    public static record PlayerData(
        String uuid,
        String name,
        double x,
        double y,
        double z,
        float yaw,
        float headYaw,
        float pitch,
        boolean crouching,
        boolean fallFlying,
        boolean swimming,
        Boolean crawling,
        boolean sleeping,
        boolean sitting,
        String vehicle,
        VehicleData vehicleData,
        String vehicleId,
        String sleepDirection,
        String skinUrl,
        String localSkinUrl,
        String cape,
        String elytra,
        boolean slim,
        Double scale,
        String leftParrot,
        String rightParrot,
        Boolean leftHanded,
        Integer actions,
        Integer hiddenLayers,
        HookData hook,
        List<String> maps,
        PlayerEquipment equipment,
        Long worldTime,
        Integer light,
        MovementTrail.Path path,
        MovementTrail.Swings swings
    ) {
        PlayerData asRemembered(List<String> maps, String localSkinUrl, String cape, String elytra) {
            return new PlayerData(uuid, name, x, y, z, yaw, headYaw, pitch, crouching, fallFlying, swimming, crawling, sleeping, sitting, vehicle,
                    vehicleData != null ? vehicleData.asRemembered(maps) : null, vehicleId, sleepDirection, skinUrl, localSkinUrl, cape, elytra, slim, scale, leftParrot, rightParrot, leftHanded, null, hiddenLayers, null, maps, equipment, null, light, null, null);
        }

        /** Without the data of the vehicle, if it is published anyway. */
        PlayerData withVehicleId(Set<String> publishedVehicles) {
            if (vehicleData == null || !publishedVehicles.contains(vehicleData.id())) return this;
            return new PlayerData(uuid, name, x, y, z, yaw, headYaw, pitch, crouching, fallFlying, swimming, crawling, sleeping, sitting, vehicle,
                    null, vehicleData.id(), sleepDirection, skinUrl, localSkinUrl, cape, elytra, slim, scale, leftParrot, rightParrot, leftHanded, actions, hiddenLayers, hook, maps, equipment, worldTime, light, path, swings);
        }
    }

    public static class ModConfig {
        public VehiclesConfig vehicles = new VehiclesConfig();

        public static class VehiclesConfig {
            public boolean enabled = true;
            public String standaloneVehicles = "auto";
            public boolean suppressBakedVehicles = true;
            /** If false, mounts are only shown while they are tamed, saddled, wearing equipment or being ridden. */
            public boolean showUntamedMobs = true;
            /** If true, mounts, vehicles and mannequins stay on the map while no player is near them. */
            public boolean rememberUnloaded = true;
        }
    }

    private void loadConfig() {
        Path configPath = loader.configDir().resolve("bluemap-players-and-mounts.json");
        if (Files.exists(configPath)) {
            try {
                String content = Files.readString(configPath, StandardCharsets.UTF_8);
                ModConfig loaded = GSON.fromJson(content, ModConfig.class);
                if (loaded != null && loaded.vehicles != null) {
                    this.config = loaded;
                    addMissingOptions(configPath, content);
                }
                LOGGER.info("[BlueMap-Players-And-Mounts] Configuration loaded successfully.");
            } catch (Exception e) {
                LOGGER.warn("[BlueMap-Players-And-Mounts] Failed to load configuration, using defaults.", e);
            }
        } else {
            try {
                Files.createDirectories(configPath.getParent());
                Files.writeString(configPath, PRETTY_GSON.toJson(this.config), StandardCharsets.UTF_8);
                LOGGER.info("[BlueMap-Players-And-Mounts] Created default configuration at {}", configPath);
            } catch (Exception e) {
                LOGGER.warn("[BlueMap-Players-And-Mounts] Failed to write default configuration", e);
            }
        }
    }

    /** Adds new options to config files of older versions, so they can be found. Everything else is kept. */
    private void addMissingOptions(Path configPath, String content) throws IOException {
        JsonObject root = JsonParser.parseString(content).getAsJsonObject();
        if (!root.has("vehicles")) return;
        JsonObject vehicles = root.getAsJsonObject("vehicles");
        boolean isChanged = false;
        for (var option : PRETTY_GSON.toJsonTree(config.vehicles).getAsJsonObject().entrySet()) {
            if (vehicles.has(option.getKey())) continue;
            vehicles.add(option.getKey(), option.getValue());
            isChanged = true;
        }
        if (isChanged) Files.writeString(configPath, PRETTY_GSON.toJson(root), StandardCharsets.UTF_8);
    }

    private boolean detectBlueMapEntities() {
        if (loader.isModLoaded("bluemap_entities")
                || loader.isModLoaded("bluemap-entities")) {
            return true;
        }
        try {
            Path packsDir = resolvePacksDir();
            if (Files.exists(packsDir)) {
                try (var stream = Files.list(packsDir)) {
                    for (Path p : stream.toList()) {
                        String name = p.getFileName().toString().toLowerCase(Locale.ROOT);
                        if (name.contains("bluemapentities") || name.contains("bluemap-entities") || name.contains("bluemap_entities")) {
                            return true;
                        }
                    }
                }
            }
        } catch (Exception ignored) {}
        return false;
    }

    public boolean shouldTrackStandaloneVehicles() {
        if (!config.vehicles.enabled) return false;
        String mode = config.vehicles.standaloneVehicles != null ? config.vehicles.standaloneVehicles.trim().toLowerCase(Locale.ROOT) : "auto";
        if ("true".equals(mode)) return true;
        if ("false".equals(mode)) return false;
        // In "auto" mode:
        // If BlueMapEntities is present AND vehicle suppression is disabled,
        // BlueMapEntities bakes empty vehicles, so we disable standalone vehicle tracking to avoid double rendering.
        if (isBlueMapEntitiesLoaded && !config.vehicles.suppressBakedVehicles) {
            return false;
        }
        return true;
    }

    private Path resolvePacksDir() {
        return loader.blueMapConfigDir().resolve("packs");
    }

    /** A resource pack that replaces the models of BlueMapEntities for everything this mod draws with empty ones. */
    private void ensureVehicleSuppressionPack() {
        Path pack = resolvePacksDir().resolve("bpm-vehicle-suppression");
        Path statesDir = pack.resolve("assets").resolve("minecraft").resolve("entitystates");
        // Without standalone vehicles this mod doesn't draw unridden ones, so BlueMapEntities has to
        Set<String> states = config.vehicles.suppressBakedVehicles && shouldTrackStandaloneVehicles() ? Set.of(SUPPRESSED_ENTITY_STATES) : Set.of();
        try {
            Set<String> current = new HashSet<>();
            if (Files.isDirectory(statesDir)) {
                try (var files = Files.newDirectoryStream(statesDir, "*.json")) {
                    for (Path file : files) current.add(file.getFileName().toString().replace(".json", ""));
                }
            }
            if (current.equals(states)) return;

            deleteDirectoryRecursively(pack);
            if (!states.isEmpty()) {
                Files.createDirectories(statesDir);
                Files.writeString(pack.resolve("pack.mcmeta"), "{\"pack\":{\"pack_format\":48,\"description\":\"BlueMap Players & Mounts: hides the mounts and vehicles of BlueMapEntities\"}}\n", StandardCharsets.UTF_8);
                for (String state : states) {
                    Files.writeString(statesDir.resolve(state + ".json"), "{\"parts\":[]}\n", StandardCharsets.UTF_8);
                }
            }
            if (isBlueMapEntitiesLoaded) {
                LOGGER.warn("[BlueMap-Players-And-Mounts] BlueMapEntities draws other mobs than before. Run '/bluemap force-update' once, otherwise old ones stay on the map.");
            }
        } catch (Exception e) {
            LOGGER.warn("[BlueMap-Players-And-Mounts] Could not update the resource pack for BlueMapEntities at {}. Mounts and vehicles might be drawn twice.", pack, e);
        }
    }

    private void deleteDirectoryRecursively(Path dir) throws IOException {
        if (!Files.exists(dir)) return;
        try (var stream = Files.walk(dir)) {
            stream.sorted(Comparator.reverseOrder())
                  .forEach(p -> {
                      try {
                          Files.deleteIfExists(p);
                      } catch (IOException ignored) {}
                  });
        }
    }
}
