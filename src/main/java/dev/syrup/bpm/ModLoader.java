package dev.syrup.bpm;

import net.minecraft.server.MinecraftServer;

import java.nio.file.Path;
import java.util.function.Consumer;

/**
 * What this mod needs from the mod loader. Each loader has its own implementation, which is also where it starts the mod. Nothing
 * else may use classes of a loader, because the same jar runs on all of them.
 */
interface ModLoader {
    Path configDir();

    boolean isModLoaded(String id);

    /** The listener is called at the end of every tick. */
    void onServerTick(Consumer<MinecraftServer> listener);
}
