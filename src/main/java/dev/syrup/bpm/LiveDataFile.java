package dev.syrup.bpm;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.TypeAdapter;
import com.google.gson.stream.JsonReader;
import com.google.gson.stream.JsonWriter;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.Map;
import java.util.concurrent.Executor;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Function;

/** Data of entities for the web-app. It is only written if something changed, or to show that the server is still running. */
final class LiveDataFile {
    private static final Logger LOGGER = LoggerFactory.getLogger("bluemap-players-and-mounts");
    // Every visitor loads this once per second, so keep it small: false is left out, and nobody can see more digits.
    // Gson uses these for the primitive types as well.
    private static final Gson GSON = new GsonBuilder()
            .registerTypeAdapter(Boolean.class, new Compact<Boolean>(value -> value ? value : null))
            .registerTypeAdapter(Double.class, new Compact<Double>(value -> round(value, 1000)))
            .registerTypeAdapter(Float.class, new Compact<Float>(value -> round(value, 10)))
            .create();

    private final Executor executor;
    private final AtomicBoolean isBusy = new AtomicBoolean(false);

    // Only used by the executor, which has a single thread
    private Path path;
    private String json;
    private long validAt;
    private boolean hasFailed;

    LiveDataFile(Executor executor) {
        this.executor = executor;
    }

    void open(Path path) {
        executor.execute(() -> {
            this.path = path;
            this.json = null;
        });
    }

    /** Stops writing. Only call this on the executor. */
    void close() {
        path = null;
    }

    /**
     * @param content must not be modified afterwards
     * @return false if the last update is still being written. The next one has everything as well.
     */
    boolean publish(Map<String, ?> content, long time) {
        if (!isBusy.compareAndSet(false, true)) return false;
        executor.execute(() -> {
            try {
                String newJson = GSON.toJson(content);
                validAt = time;
                if (!newJson.equals(json)) {
                    json = newJson;
                    write();
                }
                hasFailed = false;
            } catch (Exception e) {
                if (!hasFailed) LOGGER.error("[BlueMap-Players-And-Mounts] Could not write {}", path, e);
                hasFailed = true;
            } finally {
                isBusy.set(false);
            }
        });
        return true;
    }

    /** Only call this on the executor. */
    void writeAgain() {
        try {
            if (json != null) write();
        } catch (IOException e) {
            LOGGER.debug("[BlueMap-Players-And-Mounts] Could not write {}", path, e);
        }
    }

    /** Without decimals if there are none. */
    private static Number round(double value, int precision) {
        double rounded = (double) Math.round(value * precision) / precision;
        return rounded == (long) rounded ? (Number) (long) rounded : (Number) rounded;
    }

    /** Only for writing. Fields are left out if the result is null. */
    private static final class Compact<T> extends TypeAdapter<T> {
        private final Function<T, Object> compact;

        private Compact(Function<T, Object> compact) {
            this.compact = compact;
        }

        @Override
        public void write(JsonWriter out, T value) throws IOException {
            Object result = value != null ? compact.apply(value) : null;
            if (result instanceof Number number) out.value(number);
            else if (result instanceof Boolean bool) out.value(bool);
            else out.nullValue();
        }

        @Override
        public T read(JsonReader in) {
            throw new UnsupportedOperationException();
        }
    }

    private void write() throws IOException {
        if (path == null) return;
        Path tempFile = path.resolveSibling(path.getFileName() + ".tmp");
        Files.writeString(tempFile, "{\"time\":" + System.currentTimeMillis() + ",\"at\":" + validAt + "," + json.substring(1), StandardCharsets.UTF_8);
        Files.move(tempFile, path, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
    }
}
