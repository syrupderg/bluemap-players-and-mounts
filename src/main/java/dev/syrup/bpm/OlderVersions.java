package dev.syrup.bpm;

import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.world.InteractionHand;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.HumanoidArm;
import net.minecraft.world.entity.LivingEntity;
import net.minecraft.world.item.equipment.trim.TrimMaterial;

import java.lang.reflect.Method;

/**
 * The mod is built for the newest version of Minecraft, but the same jar also runs on older ones. Everything that doesn't exist
 * in all of them has to be used through this class or {@link SwingWatcher}, otherwise the mod crashes there.
 */
final class OlderVersions {
    private static final String TRIM_PALETTES = "trim/";

    private static final Method TRIM_ASSETS = findTrimAssets();

    private OlderVersions() {}

    /** InteractionHand.asArm, since 26.3 */
    static HumanoidArm arm(LivingEntity entity, InteractionHand hand) {
        return hand == InteractionHand.MAIN_HAND ? entity.getMainArm() : entity.getMainArm().getOpposite();
    }

    /** Cushions were added in 26.3. */
    static boolean isCushion(Entity entity) {
        return BuiltInRegistries.ENTITY_TYPE.getKey(entity.getType()).toString().equals("minecraft:cushion");
    }

    /** Only for cushions. */
    static String cushionColor(Entity cushion) {
        return Cushions.color(cushion);
    }

    /** @return the name of the texture with the colors of a trim, or null if it isn't from the game itself */
    static String trimPalette(TrimMaterial material) {
        if (TRIM_ASSETS == null) return Palettes.name(material);
        try {
            Object base = TRIM_ASSETS.getReturnType().getMethod("base").invoke(TRIM_ASSETS.invoke(material));
            return (String) base.getClass().getMethod("suffix").invoke(base);
        } catch (ReflectiveOperationException e) {
            throw new IllegalStateException(e);
        }
    }

    /** TrimMaterial.assets, until 26.2 */
    private static Method findTrimAssets() {
        try {
            return TrimMaterial.class.getMethod("assets");
        } catch (NoSuchMethodException e) {
            return null;
        }
    }

    // In their own classes, because these are only loaded when they are used

    private static final class Cushions {
        static String color(Entity cushion) {
            return ((net.minecraft.world.entity.decoration.Cushion) cushion).getColor().getName();
        }
    }

    private static final class Palettes {
        static String name(TrimMaterial material) {
            net.minecraft.resources.Identifier id = material.paletteId();
            boolean isFromGame = id.getNamespace().equals("minecraft") && id.getPath().startsWith(TRIM_PALETTES);
            return isFromGame ? id.getPath().substring(TRIM_PALETTES.length()) : null;
        }
    }
}
