package dev.syrup.bpm;

import net.minecraft.server.MinecraftServer;
import net.minecraftforge.event.TickEvent;
import net.minecraftforge.fml.ModList;
import net.minecraftforge.fml.common.Mod;
import net.minecraftforge.fml.loading.FMLPaths;

import java.nio.file.Path;
import java.util.function.Consumer;

/** See META-INF/mods.toml. The ids of Forge can't have hyphens. */
@Mod("bluemap_players_and_mounts")
public final class ForgeEntrypoint implements ModLoader {
    public ForgeEntrypoint() {
        new BlueMapPlayersAndMounts(this).start();
    }

    @Override
    public Path configDir() {
        return FMLPaths.CONFIGDIR.get();
    }

    @Override
    public boolean isModLoaded(String id) {
        return ModList.isLoaded(id);
    }

    @Override
    public void onServerTick(Consumer<MinecraftServer> listener) {
        TickEvent.ServerTickEvent.Post.BUS.addListener(event -> listener.accept(event.server()));
    }
}
