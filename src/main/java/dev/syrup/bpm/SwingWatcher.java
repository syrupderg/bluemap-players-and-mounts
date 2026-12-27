package dev.syrup.bpm;

import net.minecraft.world.InteractionHand;
import net.minecraft.world.entity.LivingEntity;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.item.SwingAnimationType;
import net.minecraft.world.item.component.SwingAnimation;

import java.lang.invoke.MethodHandle;
import java.lang.invoke.MethodHandles;
import java.lang.invoke.MethodType;
import java.lang.invoke.VarHandle;

/** Notices when an entity starts to swing an arm. Minecraft 26.3 has changed how that is stored. */
abstract class SwingWatcher {
    /** @param ticks how long it takes */
    record Swing(InteractionHand hand, SwingAnimationType type, int ticks) {}

    private static final boolean HAS_DESCRIPTION = hasDescription();

    /** Has to be called once every tick. @return the swing that was started since the last tick, or null */
    abstract Swing findStarted();

    abstract boolean isSwinging();

    static SwingWatcher of(LivingEntity entity) {
        return HAS_DESCRIPTION ? new Current(entity) : new Before26_3(entity);
    }

    private static boolean hasDescription() {
        try {
            LivingEntity.class.getMethod("getCurrentSwing");
            return true;
        } catch (NoSuchMethodException e) {
            return false;
        }
    }

    private static final class Current extends SwingWatcher {
        private final LivingEntity entity;
        private LivingEntity.SwingDescription last;

        Current(LivingEntity entity) {
            this.entity = entity;
        }

        @Override
        Swing findStarted() {
            LivingEntity.SwingDescription swing = entity.getCurrentSwing();
            // Every swing has its own description, also if it starts before the last one ended
            boolean isNew = swing != null && swing != last;
            last = swing;
            return isNew ? new Swing(swing.hand(), swing.animation().type(), swing.durationTicks()) : null;
        }

        @Override
        boolean isSwinging() {
            return entity.getSwingAnimation(1) > 0;
        }
    }

    private static final class Before26_3 extends SwingWatcher {
        private static final VarHandle SWINGING, HAND, TIME;
        private static final MethodHandle DURATION, PROGRESS, ANIMATION;

        static {
            try {
                MethodHandles.Lookup lookup = MethodHandles.privateLookupIn(LivingEntity.class, MethodHandles.lookup());
                SWINGING = lookup.findVarHandle(LivingEntity.class, "swinging", boolean.class);
                HAND = lookup.findVarHandle(LivingEntity.class, "swingingArm", InteractionHand.class);
                TIME = lookup.findVarHandle(LivingEntity.class, "swingTime", int.class);
                DURATION = lookup.findVirtual(LivingEntity.class, "getCurrentSwingDuration", MethodType.methodType(int.class));
                PROGRESS = lookup.findVirtual(LivingEntity.class, "getAttackAnim", MethodType.methodType(float.class, float.class));
                ANIMATION = lookup.findVirtual(ItemStack.class, "getSwingAnimation", MethodType.methodType(SwingAnimation.class));
            } catch (ReflectiveOperationException e) {
                throw new ExceptionInInitializerError(e);
            }
        }

        private final LivingEntity entity;
        private boolean wasSwinging;
        private int lastTime;

        Before26_3(LivingEntity entity) {
            this.entity = entity;
        }

        @Override
        Swing findStarted() {
            boolean isSwinging = (boolean) SWINGING.get(entity);
            int time = (int) TIME.get(entity);
            // The time goes up by one every tick, only a new swing sets it back
            boolean isNew = isSwinging && (!wasSwinging || time <= lastTime);
            wasSwinging = isSwinging;
            lastTime = time;
            if (!isNew) return null;

            InteractionHand hand = (InteractionHand) HAND.get(entity);
            if (hand == null) hand = InteractionHand.MAIN_HAND;
            try {
                SwingAnimation animation = (SwingAnimation) ANIMATION.invokeExact(entity.getItemInHand(hand));
                return new Swing(hand, animation.type(), (int) DURATION.invokeExact(entity));
            } catch (Throwable e) {
                throw new IllegalStateException(e);
            }
        }

        @Override
        boolean isSwinging() {
            try {
                return (float) PROGRESS.invokeExact(entity, 1F) > 0;
            } catch (Throwable e) {
                throw new IllegalStateException(e);
            }
        }
    }
}
