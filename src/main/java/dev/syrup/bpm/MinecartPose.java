package dev.syrup.bpm;

import net.minecraft.util.Mth;
import net.minecraft.world.entity.vehicle.minecart.AbstractMinecart;
import net.minecraft.world.entity.vehicle.minecart.NewMinecartBehavior;
import net.minecraft.world.entity.vehicle.minecart.OldMinecartBehavior;
import net.minecraft.world.phys.Vec3;

/**
 * Where and how a minecart is drawn, like in vanilla's AbstractMinecartRenderer. On rails this only depends on the rail,
 * not on the rotation of the entity.
 *
 * @param yaw   the direction of the long side. The model of a minecart is turned by 90 degrees compared to other entities.
 * @param pitch the slope, applied around the middle of the cart
 */
public record MinecartPose(Vec3 position, float yaw, float pitch) {
    private static final double RAIL_OFFSET = 0.3F;
    private static final double MODEL_HEIGHT = 0.375;

    public static MinecartPose of(AbstractMinecart cart) {
        Vec3 position = cart.position();
        if (cart.getBehavior() instanceof NewMinecartBehavior behavior) {
            return behavior.cartHasPosRotLerp()
                    ? withNewBehavior(behavior.getCartLerpPosition(1), behavior.getCartLerpYRot(1), behavior.getCartLerpXRot(1))
                    : withNewBehavior(position, cart.getYRot(), cart.getXRot());
        }
        if (cart.getBehavior() instanceof OldMinecartBehavior behavior) {
            Vec3 onRail = behavior.getPos(position.x, position.y, position.z);
            if (onRail != null) {
                Vec3 front = behavior.getPosOffs(position.x, position.y, position.z, RAIL_OFFSET);
                Vec3 back = behavior.getPosOffs(position.x, position.y, position.z, -RAIL_OFFSET);
                return onRail(onRail, front != null ? front : onRail, back != null ? back : onRail, cart.getYRot(), cart.getXRot());
            }
        }
        return new MinecartPose(position, Mth.wrapDegrees(cart.getYRot() - 90), cart.getXRot());
    }

    static MinecartPose onRail(Vec3 onRail, Vec3 front, Vec3 back, float yRot, float xRot) {
        Vec3 position = new Vec3(onRail.x, (front.y + back.y) / 2, onRail.z);
        Vec3 direction = back.subtract(front);
        if (direction.length() != 0) {
            direction = direction.normalize();
            yRot = (float) Math.toDegrees(Math.atan2(direction.z, direction.x));
            xRot = (float) (Math.atan(direction.y) * 73);
        }
        return new MinecartPose(position, Mth.wrapDegrees(yRot - 90), xRot);
    }

    static MinecartPose withNewBehavior(Vec3 position, float yRot, float xRot) {
        // Here vanilla turns the cart around its bottom instead of its middle
        double y = Math.toRadians(yRot), x = Math.toRadians(xRot);
        Vec3 middle = new Vec3(Math.sin(x) * Math.cos(y), Math.cos(x) - 1, -Math.sin(x) * Math.sin(y)).scale(MODEL_HEIGHT);
        return new MinecartPose(position.add(middle), Mth.wrapDegrees(90 - yRot), xRot);
    }
}
