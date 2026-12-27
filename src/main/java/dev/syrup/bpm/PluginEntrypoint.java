package dev.syrup.bpm;

import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.server.level.ServerPlayer;
import org.bukkit.Bukkit;
import org.bukkit.World;
import org.bukkit.entity.Player;
import org.bukkit.metadata.MetadataValue;
import org.bukkit.plugin.Plugin;
import org.bukkit.plugin.java.JavaPlugin;

import java.nio.file.Path;
import java.util.Locale;
import java.util.function.Consumer;

/** For Spigot, Paper and its forks, see plugin.yml. It is in the jar for plugins. */
public final class PluginEntrypoint extends JavaPlugin implements ModLoader {
    private BlueMapPlayersAndMounts mod;

    @Override
    public void onEnable() {
        mod = new BlueMapPlayersAndMounts(this);
        mod.start();
    }

    @Override
    public void onDisable() {
        if (mod != null) mod.stop();
        mod = null;
    }

    @Override
    public Path configDir() {
        return getDataFolder().toPath();
    }

    @Override
    public Path blueMapConfigDir() {
        Plugin blueMap = Bukkit.getPluginManager().getPlugin("BlueMap");
        return blueMap != null ? blueMap.getDataFolder().toPath() : configDir().resolveSibling("BlueMap");
    }

    @Override
    public boolean isModLoaded(String id) {
        // Plugins have a name like BlueMapEntities instead of an id
        String name = id.replaceAll("[-_]", "");
        for (Plugin plugin : Bukkit.getPluginManager().getPlugins()) {
            // BlueMapEntities disables itself, because it has to be in the packs folder of BlueMap
            if (plugin.isEnabled() && plugin.getName().replaceAll("[-_]", "").toLowerCase(Locale.ROOT).equals(name)) return true;
        }
        return false;
    }

    @Override
    public void onServerTick(Consumer<MinecraftServer> listener) {
        MinecraftServer server;
        try {
            server = (MinecraftServer) Bukkit.getServer().getClass().getMethod("getServer").invoke(Bukkit.getServer());
        } catch (ReflectiveOperationException e) {
            throw new IllegalStateException("This server is not supported", e);
        }
        Bukkit.getScheduler().runTaskTimer(this, () -> listener.accept(server), 1, 1);
    }

    @Override
    public Object blueMapWorld(ServerLevel level) {
        String key = level.dimension().identifier().toString();
        for (World world : Bukkit.getWorlds()) {
            if (world.getKey().toString().equals(key)) return world;
        }
        return level; // BlueMap doesn't know it, so it has no maps
    }

    /** Vanish plugins have agreed on this mark. BlueMap uses it as well. */
    @Override
    public boolean isVanished(ServerPlayer player) {
        Player bukkitPlayer = Bukkit.getPlayer(player.getUUID());
        if (bukkitPlayer == null) return true; // it is just joining or leaving
        for (MetadataValue value : bukkitPlayer.getMetadata("vanished")) {
            if (value.asBoolean()) return true;
        }
        return false;
    }
}
