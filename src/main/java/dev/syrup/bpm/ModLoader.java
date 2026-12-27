package dev.syrup.bpm;

import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.server.level.ServerPlayer;

import java.nio.file.Path;
import java.util.function.Consumer;

/**
 * What this mod needs from the mod loader or the plugin API. Each one has its own implementation, which is also where it starts the
 * mod. Nothing else may use their classes, because the code is the same for all of them.
 */
interface ModLoader {
    /** The folder for the config of this mod. */
    Path configDir();

    /** The folder with BlueMap's core.conf. */
    default Path blueMapConfigDir() {
        return configDir().resolve("bluemap");
    }

    boolean isModLoaded(String id);

    /** The listener is called once every tick. */
    void onServerTick(Consumer<MinecraftServer> listener);

    /** The object that stands for this world in BlueMap's API. */
    default Object blueMapWorld(ServerLevel level) {
        return level;
    }

    /** If another plugin hides this player from the others. */
    default boolean isVanished(ServerPlayer player) {
        return false;
    }
}
