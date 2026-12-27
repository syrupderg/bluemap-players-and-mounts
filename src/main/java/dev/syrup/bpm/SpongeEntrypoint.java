package dev.syrup.bpm;

import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerPlayer;
import org.spongepowered.api.Server;
import org.spongepowered.api.Sponge;
import org.spongepowered.api.data.Keys;
import org.spongepowered.api.effect.VanishState;
import org.spongepowered.api.event.Listener;
import org.spongepowered.api.event.lifecycle.ConstructPluginEvent;
import org.spongepowered.api.event.lifecycle.StartedEngineEvent;
import org.spongepowered.api.scheduler.Task;
import org.spongepowered.api.util.Ticks;
import org.spongepowered.plugin.PluginContainer;
import org.spongepowered.plugin.builtin.jvm.Plugin;

import java.nio.file.Path;
import java.util.function.Consumer;

/** For Sponge, see sponge_plugins.json. It is in the jar for plugins. */
@Plugin("bluemap_players_and_mounts")
public final class SpongeEntrypoint implements ModLoader {
    private PluginContainer container;
    private Consumer<MinecraftServer> tickListener;

    /** This has to be before BlueMap loads its resource packs. */
    @Listener
    public void onConstruct(ConstructPluginEvent event) {
        container = event.plugin();
        new BlueMapPlayersAndMounts(this).start();
    }

    @Listener
    public void onStarted(StartedEngineEvent<Server> event) {
        MinecraftServer server = (MinecraftServer) (Object) event.engine();
        event.engine().scheduler().submit(Task.builder()
                .plugin(container)
                .interval(Ticks.of(1))
                .execute(() -> tickListener.accept(server))
                .build());
    }

    @Override
    public Path configDir() {
        return Sponge.configManager().sharedConfig(container).directory();
    }

    @Override
    public boolean isModLoaded(String id) {
        return Sponge.pluginManager().plugin(id).isPresent();
    }

    @Override
    public void onServerTick(Consumer<MinecraftServer> listener) {
        tickListener = listener;
    }

    @Override
    public boolean isVanished(ServerPlayer player) {
        return ((org.spongepowered.api.entity.living.player.server.ServerPlayer) (Object) player)
                .get(Keys.VANISH_STATE)
                .map(VanishState::invisible)
                .orElse(false);
    }
}
