package dev.syrup.bpm;

import net.minecraft.util.Mth;
import net.minecraft.world.entity.Avatar;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.HumanoidArm;
import net.minecraft.world.entity.LivingEntity;
import net.minecraft.world.entity.player.Player;
import net.minecraft.world.level.Level;
import net.minecraft.world.phys.Vec3;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Deque;
import java.util.List;

/**
 * The recent movement of an entity. The web-app only asks for new data once per second, with this it can still show the way
 * between two updates. Nothing is recorded while the entity doesn't move.
 */
final class MovementTrail {
    /** Has to be longer than the time between two updates in the web-app. */
    private static final long LENGTH = 2500;

    /**
     * @param time  in milliseconds
     * @param light see lightOf
     */
    record Sample(long time, double x, double y, double z, float yaw, float headYaw, float pitch, int flags, int light) {
        private boolean isSameState(Sample other) {
            return Math.abs(x - other.x) < 0.001 && Math.abs(y - other.y) < 0.001 && Math.abs(z - other.z) < 0.001
                    && Math.abs(yaw - other.yaw) < 0.5F && Math.abs(headYaw - other.headYaw) < 0.5F && Math.abs(pitch - other.pitch) < 0.5F
                    && flags == other.flags && light == other.light;
        }

        private Sample withTime(long time) {
            return new Sample(time, x, y, z, yaw, headYaw, pitch, flags, light);
        }
    }

    /**
     * @param t the time of the first sample
     * @param s the samples: milliseconds since t, x, z, y, yaw, head yaw, pitch, flags, light. Values at the end are left out if they are
     *          the same as in the sample before.
     */
    record Path(long t, List<Number[]> s) {}

    /** @param how 1: with the left arm, 2: stabbing, 4: without moving the arm */
    private record Swing(long time, int ticks, int how) {}

    /**
     * Hits, placed blocks and everything else for which an arm is swung.
     *
     * @param t the time of the first swing
     * @param s the swings: milliseconds since t, duration in ticks, how
     */
    record Swings(long t, List<long[]> s) {}

    private final Deque<Swing> swings = new ArrayDeque<>();
    private SwingWatcher swingWatcher;

    private Float bodyYaw;
    private Vec3 lastPosition;

    private final Entity entity;
    private final Deque<Sample> samples = new ArrayDeque<>();
    private Sample current;
    private Level level;

    MovementTrail(Entity entity) {
        this.entity = entity;
    }

    Entity entity() {
        return entity;
    }

    void add(Sample sample) {
        if (current == null || level != entity.level()) {
            samples.clear();
            level = entity.level();
            current = sample;
        } else if (sample.isSameState(current)) {
            current = current.withTime(sample.time());
        } else {
            // Also remember where and when it was standing before
            if (samples.isEmpty() || samples.peekLast().time() < current.time()) samples.add(current);
            samples.add(sample);
            current = sample;
        }
        while (!samples.isEmpty() && samples.peekFirst().time() < sample.time() - LENGTH) samples.removeFirst();
    }

    /** Has to be called every tick for players. */
    void tick(Player player, long time) {
        if (swingWatcher == null) swingWatcher = SwingWatcher.of(player);
        recordSwing(player, time);
        turnBody(player);
    }

    /**
     * The direction of the body. The server doesn't turn the body of a player to where they walk, only their game and the ones
     * of other players do that. This is the same as in LivingEntity.tick.
     */
    float bodyYaw() {
        return bodyYaw != null ? bodyYaw : ((LivingEntity) entity).yBodyRot;
    }

    private void turnBody(Player player) {
        float body = bodyYaw(), head = player.getYRot(), target = body;
        Vec3 position = player.position();
        if (lastPosition != null && !player.isPassenger()) { // riding is not walking
            double x = position.x - lastPosition.x, z = position.z - lastPosition.z;
            if (x * x + z * z > 0.0025) {
                target = (float) Math.toDegrees(Math.atan2(z, x)) - 90;
                if (Math.abs(Mth.wrapDegrees(target - head)) > 95) target += 180; // backwards
            }
        }
        if (swingWatcher.isSwinging()) target = head;
        body += Mth.wrapDegrees(target - body) * 0.3F;
        float turn = Mth.wrapDegrees(head - body);
        float limit = player.isBlocking() ? 15 : 50;
        if (Math.abs(turn) > limit) body += turn - Math.signum(turn) * limit;
        bodyYaw = Mth.wrapDegrees(body);
        lastPosition = position;
    }

    private void recordSwing(Avatar avatar, long time) {
        SwingWatcher.Swing swing = swingWatcher.findStarted();
        if (swing != null && swing.ticks() > 0) {
            int how = switch (swing.type()) {
                case WHACK -> 0;
                case STAB -> 2;
                case NONE -> 4;
            };
            if (OlderVersions.arm(avatar, swing.hand()) == HumanoidArm.LEFT) how |= 1;
            swings.add(new Swing(time, swing.ticks(), how));
        }
        while (!swings.isEmpty() && swings.peekFirst().time() < time - LENGTH) swings.removeFirst();
    }

    /** @return the recent swings, or null if there were none */
    Swings swings() {
        if (swings.isEmpty()) return null;
        long start = swings.peekFirst().time();
        return new Swings(start, swings.stream().map(swing -> new long[]{swing.time() - start, swing.ticks(), swing.how()}).toList());
    }

    /** @return the movement, or null if there was none */
    Path path() {
        if (samples.isEmpty()) return null;
        long start = samples.peekFirst().time();
        List<Number[]> result = new ArrayList<>(samples.size());
        Number[] previous = {};
        for (Sample s : samples) {
            Number[] values = {s.time() - start, round(s.x()), round(s.z()), round(s.y()), Math.round(s.yaw()), Math.round(s.headYaw()), Math.round(s.pitch()), s.flags(), s.light()};
            int length = values.length;
            while (length > 1 && previous.length > 0 && values[length - 1].equals(previous[length - 1])) length--;
            result.add(Arrays.copyOf(values, length));
            previous = values;
        }
        return new Path(start, result);
    }

    /** Two digits, that is less than a fifth of a pixel. */
    private static Number round(double value) {
        double rounded = Math.round(value * 100) / 100.0;
        return rounded == (long) rounded ? (Number) (long) rounded : (Number) rounded;
    }
}
