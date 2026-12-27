/**
 * BlueMap Players & Mounts
 * Draws the players and the mounts and vehicles of a Minecraft server as animated 3D models in BlueMap's Three.js scene.
 */
(() => {
    "use strict";

    if (window.__blueMapPlayersAndMountsActive) {
        console.warn("[BlueMap-Players-And-Mounts] Already loaded, skipping duplicate execution.");
        return;
    }
    window.__blueMapPlayersAndMountsActive = true;

    const PIXEL = 1 / 16;
    const DATA_PATH = "assets/bluemap-players-and-mounts/players.json";
    const POLL_INTERVAL = 1000;
    // The server rewrites the player data every 5 seconds, so if it stays the same for longer the server is gone
    const PLAYER_DATA_TIMEOUT = 15000;
    const FETCH_TIMEOUT = 10000;
    // Movement is shown this much later than it happened, in milliseconds. New data can be up to 0.5s old and has to last
    // until the next update 1s later.
    const PLAYBACK_DELAY = 1650;
    // Faster movement than this is a teleport, in blocks per millisecond
    const MAX_SPEED = 0.1;
    // Player states that change while moving, the same bits as on the server
    const CROUCHING = 1, GLIDING = 2, SWIMMING = 4, CRAWLING = 8, SITTING = 16, ON_GROUND = 32,
        USING_ITEM = 64, USING_LEFT_ARM = 128, MAIN_CROSSBOW_CHARGED = 256, HURT = 512, DEAD = 1024, SPINNING = 2048, BURNING = 4096, FISHING = 8192, OTHER_CROSSBOW_CHARGED = 16384;
    const LEFT_PADDLE = 1, RIGHT_PADDLE = 2;
    // Horses: how far they have risen on their hind legs, from 0 to 63
    const REARING_SHIFT = 2, MAX_REARING = 63;

    // Face UV regions for a Minecraft cuboid: [Right, Left, Top, Bottom, Front, Back]
    const boxRegions = (x, y, width, height, depth) => [
        [x + depth + width, y + depth, depth, height],       // Right (+X)
        [x, y + depth, depth, height],                       // Left (-X)
        [x + depth, y, width, depth],                        // Top (+Y)
        [x + depth + width, y, width, depth],                // Bottom (-Y)
        [x + depth, y + depth, width, height],               // Front (+Z)
        [x + depth * 2 + width, y + depth, width, height]    // Back (-Z)
    ];

    function createBoxGeometry(Three, width, height, depth, uv, inflate = 0, textureHeight = 64, textureWidth = 64, mirror = false) {
        const geometry = new Three.BoxGeometry(
            (width + inflate * 2) * PIXEL,
            (height + inflate * 2) * PIXEL,
            (depth + inflate * 2) * PIXEL
        );
        const u = uv[0], v = uv[1];
        const regions = mirror ? [
            [u, v + depth, depth, height],                    // 0: +X gets -X texture
            [u + depth + width, v + depth, depth, height],    // 1: -X gets +X texture
            [u + depth, v, width, depth],                     // 2: +Y (Top)
            [u + depth + width, v, width, depth],             // 3: -Y (Bottom)
            [u + depth, v + depth, width, height],            // 4: +Z (Front)
            [u + depth * 2 + width, v + depth, width, height] // 5: -Z (Back)
        ] : [
            [u + depth + width, v + depth, depth, height],    // 0: +X
            [u, v + depth, depth, height],                    // 1: -X
            [u + depth, v, width, depth],                     // 2: +Y
            [u + depth + width, v, width, depth],             // 3: -Y
            [u + depth, v + depth, width, height],            // 4: +Z
            [u + depth * 2 + width, v + depth, width, height] // 5: -Z
        ];
        const attribute = geometry.attributes.uv;
        const epsU = 0.02 / textureWidth;
        const epsV = 0.02 / textureHeight;

        regions.forEach(([rx, ry, rWidth, rHeight], face) => {
            let left = (rx / textureWidth) + epsU;
            let right = ((rx + rWidth) / textureWidth) - epsU;
            if (mirror) {
                const tmp = left;
                left = right;
                right = tmp;
            }
            const top = 1 - (ry / textureHeight) - epsV;
            const bottom = 1 - ((ry + rHeight) / textureHeight) + epsV;
            const index = face * 4;

            attribute.setXY(index, left, top);
            attribute.setXY(index + 1, right, top);
            attribute.setXY(index + 2, left, bottom);
            attribute.setXY(index + 3, right, bottom);
        });

        attribute.needsUpdate = true;
        return geometry;
    }

    function createMinecraftEntityBoxGeometry(Three, width, height, depth, uv, inflate = 0, textureHeight = 64, textureWidth = 64, flipV = false) {
        const geometry = new Three.BoxGeometry(
            (width + inflate * 2) * PIXEL,
            (height + inflate * 2) * PIXEL,
            (depth + inflate * 2) * PIXEL
        );

        const u = uv[0], v = uv[1];
        const u0 = u;
        const u1 = u + depth;
        const u2 = u + depth + width;
        const u3 = u + 2 * depth + width;
        const u4 = u + 2 * depth + 2 * width;

        // Top/Bottom faces use width x depth
        const ut0 = u + depth;
        const ut1 = u + depth + width;
        const ut2 = u + depth + 2 * width;

        const v0 = v;
        const v1 = v + depth;
        const v2 = v + depth + height;

        const toU = (px) => px / textureWidth;
        const toV = (py) => 1.0 - (py / textureHeight);

        // When flipV is true, side face top vertices (+Y in Three.js) get v2 and bottom vertices (-Y) get v1
        const vTop = flipV ? v2 : v1;
        const vBot = flipV ? v1 : v2;

        // Exact Minecraft ModelPart$Cube face-to-vertex UV mappings:
        // Three.js BoxGeometry face order: 0:+X(East), 1:-X(West), 2:+Y(Top), 3:-Y(Bottom), 4:+Z(South/Front), 5:-Z(North/Back)
        const faceUVs = [
            // Face 0 (+X, East)
            [ [u2, vTop], [u3, vTop], [u2, vBot], [u3, vBot] ],
            // Face 1 (-X, West)
            [ [u0, vTop], [u1, vTop], [u0, vBot], [u1, vBot] ],
            // Face 2 (+Y, Top)
            [ [ut2, v1], [ut1, v1], [ut2, v0], [ut1, v0] ],
            // Face 3 (-Y, Bottom)
            [ [ut1, v0], [ut0, v0], [ut1, v1], [ut0, v1] ],
            // Face 4 (+Z, South / Front)
            [ [u3, vTop], [u4, vTop], [u3, vBot], [u4, vBot] ],
            // Face 5 (-Z, North / Back)
            [ [u1, vTop], [u2, vTop], [u1, vBot], [u2, vBot] ]
        ];

        const attribute = geometry.attributes.uv;
        const epsU = 0.02;
        const epsV = 0.02;

        faceUVs.forEach((verts, faceIdx) => {
            const baseIdx = faceIdx * 4;
            const uMin = Math.min(verts[0][0], verts[1][0], verts[2][0], verts[3][0]);
            const uMax = Math.max(verts[0][0], verts[1][0], verts[2][0], verts[3][0]);
            const vMin = Math.min(verts[0][1], verts[1][1], verts[2][1], verts[3][1]);
            const vMax = Math.max(verts[0][1], verts[1][1], verts[2][1], verts[3][1]);

            for (let i = 0; i < 4; i++) {
                let uCoord = verts[i][0];
                let vCoord = verts[i][1];
                if (uCoord === uMin) uCoord += epsU;
                else if (uCoord === uMax) uCoord -= epsU;
                if (vCoord === vMin) vCoord += epsV;
                else if (vCoord === vMax) vCoord -= epsV;
                attribute.setXY(baseIdx + i, toU(uCoord), toV(vCoord));
            }
        });

        attribute.needsUpdate = true;
        return geometry;
    }

    function createShulkerPartGeometry(Three, width, height, depth, uv, isLid = false) {
        const geometry = new Three.BoxGeometry(
            (width + (isLid ? 0.02 : 0)) * PIXEL,
            (height + (isLid ? 0.02 : 0)) * PIXEL,
            (depth + (isLid ? 0.02 : 0)) * PIXEL
        );
        const u = uv[0], v = uv[1];
        const u0 = u, u1 = u + depth, u2 = u + depth + width, u3 = u + 2 * depth + width, u4 = u + 2 * depth + 2 * width;
        const v0 = v, v1 = v + depth, v2 = v + depth + height;
        const toU = (px) => px / 64;
        const toV = (py) => 1.0 - (py / 64);

        // In authentic Shulker texture sheet:
        // Lid top (+Y) is [u1..u2, v0..v1] (16..32, 0..16)
        // Base bottom (-Y) is [u2..u3, v0..v1] (32..48, 28..44)
        const topVerts = isLid ? [ [u2, v1], [u1, v1], [u2, v0], [u1, v0] ] : [ [u2, v1], [u1, v1], [u2, v0], [u1, v0] ];
        const bottomVerts = isLid ? [ [u2, v0], [u1, v0], [u2, v1], [u1, v1] ] : [ [u3, v0], [u2, v0], [u3, v1], [u2, v1] ];

        const faceUVs = [
            // Face 0 (+X, East)
            [ [u2, v1], [u3, v1], [u2, v2], [u3, v2] ],
            // Face 1 (-X, West)
            [ [u0, v1], [u1, v1], [u0, v2], [u1, v2] ],
            // Face 2 (+Y, Top)
            topVerts,
            // Face 3 (-Y, Bottom)
            bottomVerts,
            // Face 4 (+Z, South)
            [ [u3, v1], [u4, v1], [u3, v2], [u4, v2] ],
            // Face 5 (-Z, North)
            [ [u1, v1], [u2, v1], [u1, v2], [u2, v2] ]
        ];

        const attribute = geometry.attributes.uv;
        faceUVs.forEach((verts, faceIdx) => {
            const baseIdx = faceIdx * 4;
            for (let i = 0; i < 4; i++) {
                attribute.setXY(baseIdx + i, toU(verts[i][0]), toV(verts[i][1]));
            }
        });
        attribute.needsUpdate = true;
        return geometry;
    }

    function isSkinSlim(img) {
        try {
            const canvas = document.createElement("canvas");
            canvas.width = 64;
            canvas.height = 64;
            const ctx = canvas.getContext("2d", { willReadFrequently: true });
            ctx.drawImage(img, 0, 0);
            // In Alex skins, column 55 at y=20 (right arm back/side) is transparent (alpha == 0)
            const p = ctx.getImageData(55, 20, 1, 1).data;
            return p[3] === 0;
        } catch {
            return false;
        }
    }

    function init() {
        if (!window.bluemap?.mapViewer || !window.BlueMap?.Three) {
            requestAnimationFrame(init);
            return;
        }

        const app = window.bluemap;
        const Three = window.BlueMap.Three;

        // Proactively clean up any previous instance, container, or animation loop
        if (window.__bpmState) {
            try {
                if (window.__bpmState.interval) clearInterval(window.__bpmState.interval);
                if (window.__bpmState.animFrame) cancelAnimationFrame(window.__bpmState.animFrame);
                if (window.__bpmState.destroyAll) window.__bpmState.destroyAll();
                if (window.__bpmState.container && window.__bpmState.container.parent) {
                    window.__bpmState.container.parent.remove(window.__bpmState.container);
                }
            } catch (_) {}
        }
        if (app.mapViewer) {
            const cleanupGroup = (parent) => {
                if (!parent || !parent.children) return;
                const matches = parent.children.filter(c => c.name === "bluemap-3d-players");
                matches.forEach(c => parent.remove(c));
            };
            cleanupGroup(app.mapViewer.markers);
            cleanupGroup(app.mapViewer.scene);
        }
        document.querySelectorAll(".bpm-player-label, .bpm-equipment-modal, .bpm-player-overlay").forEach(el => el.remove());

        const playerContainer = new Three.Group();
        playerContainer.name = "bluemap-3d-players";
        app.mapViewer.markers.add(playerContainer);

        // Logs an error once, because the same one can happen in every frame
        const reportedErrors = new Set();
        function reportError(what, error) {
            const key = `${what}: ${error?.message}`;
            if (reportedErrors.has(key) || reportedErrors.size >= 20) return;
            reportedErrors.add(key);
            console.error(`[BlueMap-Players-And-Mounts] ${what}`, error);
        }

        // The clock of the server, compared to performance.now()
        const serverClock = { offset: null, target: 0, measured: [] };

        function measureServerClock(time) {
            if (!Number.isFinite(time)) return;
            const now = performance.now();
            // The data was already some time on its way, so the biggest difference is the most accurate one
            serverClock.measured = serverClock.measured.filter(m => now - m.now < 60000);
            serverClock.measured.push({ now, offset: time - now });
            serverClock.target = Math.max(...serverClock.measured.map(m => m.offset));
            if (serverClock.offset === null || Math.abs(serverClock.target - serverClock.offset) > 2000) serverClock.offset = serverClock.target;
        }

        const getCurrentMapId = () => app.mapViewer.map?.data?.id;

        const playbackTime = (now = performance.now()) => now + (serverClock.offset ?? 0) - PLAYBACK_DELAY;

        /** The movement of a player or vehicle: samples are [time, x, y, z, yaw, headYaw, pitch, flags, light], sorted by time. */
        const createTrack = () => ({ samples: [], swings: [], swing: null, world: null, position: new Three.Vector3(), yaw: 0, headYaw: 0, pitch: 0, flags: 0, light: new Three.Vector2(15, 0), speed: 0 });

        function updateTrack(track, data, flags, time) {
            const { samples } = track;
            // Different worlds have different maps
            const world = data.maps?.[0];
            if (track.world !== world) {
                track.world = world;
                samples.length = 0;
            }
            const add = sample => {
                const last = samples[samples.length - 1];
                if (!last || sample[0] > last[0]) samples.push(sample);
                else if (sample[0] === last[0]) samples[samples.length - 1] = sample;
            };
            let previous = [];
            for (const values of data.path?.s || []) {
                // Values at the end are missing if they didn't change
                const [offset, x, z, y, yaw, headYaw, pitch, flags, light] = previous = [...values, ...previous.slice(values.length)];
                add([data.path.t + offset, x, y, z, yaw, headYaw, pitch, flags, light]);
            }
            // The current state is exact, the ones before are rounded
            add([time, data.x, data.y, data.z, data.yaw || 0, data.headYaw ?? data.yaw ?? 0, data.pitch || 0, flags, data.light ?? FULL_SKY_LIGHT]);
            const { swings } = track;
            for (const [offset, ticks, how] of data.swings?.s || []) {
                const start = data.swings.t + offset;
                if (!swings.length || start > swings[swings.length - 1].start) swings.push({ start, ticks, how });
            }
            const oldest = playbackTime() - 1000;
            while (samples.length > 2 && samples[1][0] < oldest) samples.shift();
            while (swings.length && swings[0].start < oldest) swings.shift();
        }

        const FULL_SKY_LIGHT = 15 * 16;

        const angleBetween = (from, to) => ((to - from + 540) % 360 + 360) % 360 - 180;

        /** The swing of an arm at a time, or null. Like LivingEntity.SwingState. */
        function getSwing(swings, time) {
            let index = swings.length - 1;
            while (index >= 0 && swings[index].start > time) index--;
            if (index < 0) return null;
            const { start, ticks: duration, how } = swings[index], next = swings[index + 1];
            const ticks = (time - start) / 50;
            if (ticks >= duration) return null;
            let progress = ticks / duration;
            // The next one can start early, for example while breaking a block. Then the rest of this one is done within the last tick.
            if (next && next.ticks === duration && next.how === how) {
                const length = (next.start - start) / 50;
                if (length < duration && ticks > length - 1) {
                    const last = Math.max(0, length - 1) / duration;
                    progress = last + (1 - last) * Math.min(1, ticks - (length - 1));
                }
            }
            return { progress, isRight: !(how & 1), isStab: Boolean(how & 2), isBodyOnly: Boolean(how & 4) };
        }

        /** Sets the position, direction and speed to the ones at the given time. */
        function playTrack(track, time, isMinecart = false) {
            const { samples } = track;
            let next = samples.length;
            while (next > 0 && samples[next - 1][0] > time) next--;
            const from = samples[Math.max(next - 1, 0)], to = samples[Math.min(next, samples.length - 1)];
            const duration = to[0] - from[0];
            const distance = Math.hypot(to[1] - from[1], to[2] - from[2], to[3] - from[3]);
            let progress = duration > 0 ? (time - from[0]) / duration : 0;
            if (distance > MAX_SPEED * duration) progress = 0;

            const between = index => from[index] + (to[index] - from[index]) * progress;
            track.position.set(between(1), between(2), between(3));
            if (isMinecart && Math.abs(angleBetween(from[4], to[4])) > 90) {
                // The direction of a minecart can flip while it drives around a curve, front and back look the same
                [, , , , track.yaw, track.headYaw, track.pitch] = progress < 0.5 ? from : to;
            } else {
                track.yaw = from[4] + angleBetween(from[4], to[4]) * progress;
                track.headYaw = from[5] + angleBetween(from[5], to[5]) * progress;
                track.pitch = between(6);
            }
            track.flags = from[7];
            // Only for horses, the flags of everything else have another meaning
            const rearingOf = sample => (sample[7] >> REARING_SHIFT) / MAX_REARING;
            track.rearing = rearingOf(from) + (rearingOf(to) - rearingOf(from)) * progress;
            // The light of the sky * 16 + the light of blocks
            const lightBetween = part => part(from[8]) + (part(to[8]) - part(from[8])) * progress;
            track.light.set(lightBetween(light => light >> 4), lightBetween(light => light & 15));
            // For how many ticks something is going on
            const ticksOf = (name, bits) => {
                const state = track.flags & bits;
                if (state !== track[name]) {
                    track[name] = state;
                    let first = Math.max(next - 1, 0);
                    while (first >= 0 && (samples[first][7] & bits) === state) first--;
                    track[`${name}Start`] = first >= 0 ? samples[first + 1][0] : -Infinity; // it began before this page was opened
                }
                return state ? Math.min((time - track[`${name}Start`]) / 50, 1000) : 0;
            };
            track.useTicks = ticksOf("use", USING_ITEM | USING_LEFT_ARM);
            track.deadTicks = ticksOf("dead", DEAD);
            track.swing = track.swings.length ? getSwing(track.swings, time) : null;
            // Horizontal, in blocks per second
            track.speed = progress > 0 ? Math.hypot(to[1] - from[1], to[3] - from[3]) / duration * 1000 : 0;
        }

        /** Like vanilla's WalkAnimationState: the size of the steps depends on the speed. */
        function updateWalkAnimation(target, speed, delta) {
            const amount = target.walkAmount || 0;
            target.walkAmount = amount + (Math.min(speed * 0.2, 1) - amount) * (1 - Math.pow(0.6, delta * 20));
            target.walkPos = (target.walkPos || 0) + target.walkAmount * delta * 20;
        }

        const retryDelay = attempt => new Promise(resolve => setTimeout(resolve, Math.min(2000 * 2 ** attempt, 60000)));

        async function isFileMissing(url) {
            try {
                const { ok, status } = await fetch(url);
                return !ok && status !== 408 && status !== 429 && !(status >= 500);
            } catch {
                return false; // no connection
            }
        }

        // Resolves to null if the image doesn't exist. After connection problems it is requested again until it is there.
        async function loadImage(url) {
            for (let attempt = 0; ; attempt++) {
                const img = await new Promise(resolve => {
                    const image = new Image();
                    image.crossOrigin = "anonymous";
                    image.onload = () => resolve(image);
                    image.onerror = () => resolve(null);
                    image.src = url;
                });
                if (img) return img;
                if (await isFileMissing(url)) return null;
                await retryDelay(attempt);
            }
        }

        const loadedPlayers = new Map();
        const textureCache = new Map();
        const armorTextureCache = new Map();
        const itemTextureCache = new Map();

        let itemRegistry = {};
        const registryPromise = (async () => {
            for (let attempt = 0; ; attempt++) {
                try {
                    // Revalidate, it changes with the mod
                    const response = await fetch("assets/bluemap-players-and-mounts/items-registry.json", { cache: "no-cache" });
                    if (response.ok) {
                        itemRegistry = await response.json() || {};
                        break;
                    }
                } catch (_) {}
                await retryDelay(attempt);
            }
            for (const instance of loadedPlayers.values()) {
                if (instance.data?.equipment) updateEquipment(instance, instance.data.equipment);
            }
            return itemRegistry;
        })();

        function configureTexture(texture) {
            texture.magFilter = Three.NearestFilter;
            texture.minFilter = Three.NearestFilter;
            texture.generateMipmaps = false;
            if (Three.SRGBColorSpace) {
                texture.colorSpace = Three.SRGBColorSpace;
            } else if (Three.sRGBEncoding) {
                texture.encoding = Three.sRGBEncoding;
            }
            texture.needsUpdate = true;
            return texture;
        }

        const createTexture = image => configureTexture(new Three.Texture(image));

        // ---- Light. Our models are lit like the ones of the map, see BlueMap's HIRES_VERTEX_SHADER and HIRES_FRAGMENT_SHADER.
        const sunlightStrength = { value: 1 }, ambientLight = { value: 0 }, mapDistance = { value: 0 };

        /** Copies the settings of the map once per frame, because BlueMap's own objects are slow to read. */
        function updateMapLight() {
            const { uniforms = {} } = app.mapViewer.data || {};
            sunlightStrength.value = uniforms.sunlightStrength?.value ?? 1;
            ambientLight.value = uniforms.ambientLight?.value ?? 0;
            mapDistance.value = uniforms.distance?.value ?? 0;
        }

        const DAYLIGHT = new Three.Vector2(15, 0);

        /** The light level of the sky and of blocks, from userData.light of the closest parent that has one. */
        function lightOf(object) {
            while (object && !object.userData.light) object = object.parent;
            return object ? object.userData.light : DAYLIGHT;
        }

        /** A material for everything that doesn't glow. It can only be used for one player, mount or vehicle, because it keeps its light. */
        function createLitMaterial(options) {
            const material = new Three.MeshBasicMaterial(options);
            const brightness = { value: 1 };
            let light = DAYLIGHT;
            material.onBeforeRender = (renderer, scene, camera, geometry, object) => {
                if (light === DAYLIGHT) light = lightOf(object);
                const { x: sky, y: block } = light;
                const level = block + (Math.max(sky, block) - block) * sunlightStrength.value;
                brightness.value = ambientLight.value + (1 - ambientLight.value) * level / 15;
            };
            material.customProgramCacheKey = () => "lit";
            material.onBeforeCompile = shader => {
                Object.assign(shader.uniforms, { uBrightness: brightness, uMapDistance: mapDistance });
                shader.vertexShader = shader.vertexShader
                    .replace("#include <common>", `#include <common>
                    uniform float uMapDistance;
                    varying float vFaceShade;`)
                    .replace("#include <begin_vertex>", `#include <begin_vertex>
                    mat3 toWorld = mat3(modelMatrix);
                    vec3 faceDirection = toWorld * (normal / max(vec3(dot(toWorld[0], toWorld[0]), dot(toWorld[1], toWorld[1]), dot(toWorld[2], toWorld[2])), 1e-9));
                    faceDirection /= max(length(faceDirection), 1e-9);
                    float shadeStrength = 1.0 - smoothstep(50.0, 1000.0, uMapDistance);
                    vFaceShade = (1.0 - abs(dot(faceDirection.xz, normalize(vec2(1.0, 0.5)))) * 0.4 * shadeStrength)
                        * (1.0 - max(0.0, -faceDirection.y) * 0.6 * shadeStrength);`);
                shader.fragmentShader = shader.fragmentShader
                    .replace("#include <common>", `#include <common>
                    uniform float uBrightness;
                    varying float vFaceShade;`)
                    .replace("#include <dithering_fragment>", `#include <dithering_fragment>
                    gl_FragColor.rgb *= vFaceShade * uBrightness;`);
            };
            return material;
        }

        /**
         * Adds an effect to a lit material. The code of the effect that is added last comes first in the shader, so change adds it
         * after calling addLight if the effect gets darker without light, and before that if it glows.
         */
        function addEffect(material, key, change) {
            const addLight = material.onBeforeCompile;
            material.customProgramCacheKey = () => key;
            material.onBeforeCompile = shader => change(shader, () => addLight(shader));
        }

        // The default steve or alex skin, for players without a skin
        function loadFallbackSkin(isSlim) {
            const key = `__fallback_${isSlim ? "alex" : "steve"}`;
            if (!textureCache.has(key)) {
                textureCache.set(key, (async () => {
                    const img = await loadImage(`assets/bluemap-players-and-mounts/textures/entity/player/${isSlim ? "alex" : "steve"}.png`);
                    if (img) return { texture: createTexture(img), isSlim };
                    if (isSlim) return loadFallbackSkin(false);
                    const steve = await loadImage("assets/steve.png"); // BlueMap's own
                    return steve ? { texture: createTexture(steve), isSlim: false } : null;
                })());
            }
            return textureCache.get(key);
        }

        // Skins from before Minecraft 1.8 are only half as high: the left arm and leg are mirrored from the right ones.
        // Like in vanilla's SkinTextureDownloader.
        function convertLegacySkin(img) {
            const canvas = document.createElement("canvas");
            canvas.width = canvas.height = 64;
            const ctx = canvas.getContext("2d", { willReadFrequently: true });
            ctx.drawImage(img, 0, 0);
            const image = ctx.getImageData(0, 0, 64, 64);
            const pixels = image.data;

            const copyMirrored = (x, y, offsetX, offsetY, width, height) => {
                for (let row = 0; row < height; row++) {
                    for (let column = 0; column < width; column++) {
                        const from = ((y + row) * 64 + x + column) * 4;
                        const to = ((y + offsetY + row) * 64 + x + offsetX + width - 1 - column) * 4;
                        for (let i = 0; i < 4; i++) pixels[to + i] = pixels[from + i];
                    }
                }
            };
            [
                [4, 16, 16, 32, 4, 4], [8, 16, 16, 32, 4, 4], [0, 20, 24, 32, 4, 12],
                [4, 20, 16, 32, 4, 12], [8, 20, 8, 32, 4, 12], [12, 20, 16, 32, 4, 12],
                [44, 16, -8, 32, 4, 4], [48, 16, -8, 32, 4, 4], [40, 20, 0, 32, 4, 12],
                [44, 20, -8, 32, 4, 12], [48, 20, -16, 32, 4, 12], [52, 20, -8, 32, 4, 12]
            ].forEach(area => copyMirrored(...area));

            const eachAlpha = (x0, y0, x1, y1, action) => {
                for (let y = y0; y < y1; y++) {
                    for (let x = x0; x < x1; x++) action((y * 64 + x) * 4 + 3);
                }
            };
            // A completely opaque hat was drawn by a program without transparency, it would hide the head
            let hasTransparentHat = false;
            eachAlpha(32, 0, 64, 32, i => { hasTransparentHat ||= pixels[i] < 128; });
            if (!hasTransparentHat) eachAlpha(32, 0, 64, 32, i => { pixels[i] = 0; });
            for (const area of [[0, 0, 32, 16], [0, 16, 64, 32], [16, 48, 48, 64]]) eachAlpha(...area, i => { pixels[i] = 255; });

            ctx.putImageData(image, 0, 0);
            return canvas;
        }

        function loadSkinTexture(url, isSlim = false) {
            if (!url) return loadFallbackSkin(isSlim);
            if (!textureCache.has(url)) {
                textureCache.set(url, (async () => {
                    const img = await loadImage(url);
                    if (!img) return loadFallbackSkin(isSlim);
                    const isLegacy = img.width === 64 && img.height === 32;
                    return { texture: createTexture(isLegacy ? convertLegacySkin(img) : img), isSlim: !isLegacy && isSkinSlim(img) };
                })());
            }
            return textureCache.get(url);
        }

        const skinUrlOf = data => data.localSkinUrl || data.skinUrl || "";

        /** Loads the skin of a player. Until it is there, the default skin is shown. */
        function applySkin(instance, data) {
            const url = skinUrlOf(data);
            instance.skinUrl = url;
            let isLoaded = false;
            const apply = result => {
                // The player could have left or changed the skin again in the meantime
                if (!result || instance.isDestroyed || instance.skinUrl !== url) return;
                for (const material of [instance.baseMaterial, instance.overlayMaterial]) {
                    material.map = result.texture;
                    material.needsUpdate = true;
                }
                const isSlim = Boolean(data.slim) || result.isSlim;
                if (isSlim !== instance.parts.isSlim) {
                    const { visible, position } = instance.parts.root;
                    destroyPlayerModel(instance.parts);
                    instance.parts = createPlayerModel(Three, instance.baseMaterial, instance.overlayMaterial, isSlim);
                    instance.parts.root.visible = visible;
                    instance.parts.root.position.copy(position);
                    setupEquipmentGroups(instance.parts);
                    playerContainer.add(instance.parts.root);
                    updateEquipment(instance, instance.data.equipment);
                }
            };
            loadSkinTexture(url, Boolean(data.slim)).then(result => {
                isLoaded = true;
                apply(result);
            });
            setTimeout(() => {
                if (!isLoaded && !instance.baseMaterial.map) {
                    loadFallbackSkin(Boolean(data.slim)).then(result => { if (!isLoaded) apply(result); });
                }
            }, 2000);
        }

        function loadCapeTexture(url) {
            const key = `cape/${url}`; // the same image can also be a skin
            if (!textureCache.has(key)) textureCache.set(key, loadImage(url).then(img => img ? createTexture(img) : null));
            return textureCache.get(key);
        }

        function loadArmorTexture(asset, isLeggings = false, overlay = false) {
            const subDir = isLeggings ? "humanoid_leggings" : "humanoid";
            const file = overlay ? "leather_overlay.png" : `${asset}.png`;
            const url = `assets/bluemap-players-and-mounts/textures/armor/${subDir}/${file}`;

            if (armorTextureCache.has(url)) return armorTextureCache.get(url);

            const promise = loadImage(url).then(img => {
                if (!img) return null;
                const tex = createTexture(img);
                tex.userData.isShared = true;
                return tex;
            });

            armorTextureCache.set(url, promise);
            return promise;
        }

        function readPixels(img) {
            const canvas = document.createElement("canvas");
            canvas.width = img.width;
            canvas.height = img.height;
            const ctx = canvas.getContext("2d", { willReadFrequently: true });
            ctx.drawImage(img, 0, 0);
            return { canvas, ctx, image: ctx.getImageData(0, 0, img.width, img.height) };
        }

        // Trims of these materials are darker on armor of the same material ("trim_overrides" in the equipment assets)
        const MATERIALS_WITH_DARKER_TRIM = new Set(["copper", "diamond", "gold", "iron", "netherite"]);

        const trimCanvasCache = new Map();

        /** The textures of trims are gray, each shade is replaced by the color at the same place in the palette of the material. */
        function getTrimCanvas(file, material, armorAsset) {
            const isDarker = material === armorAsset && MATERIALS_WITH_DARKER_TRIM.has(material);
            const palette = isDarker ? `${material}_darker` : material;
            const key = `${file}/${palette}`;
            if (!trimCanvasCache.has(key)) trimCanvasCache.set(key, (async () => {
                const folder = "assets/bluemap-players-and-mounts/textures/armor/trims";
                const images = await Promise.all([file, "palettes/trim_base", `palettes/${palette}`].map(name => loadImage(`${folder}/${name}.png`)));
                if (images.includes(null)) return null;

                const [{ canvas, ctx, image }, { image: { data: shades } }, { image: { data: colors } }] = images.map(readPixels);
                const pixels = image.data;
                const paletteLength = Math.min(shades.length, colors.length);
                for (let i = 0; i < pixels.length; i += 4) {
                    if (pixels[i + 3] === 0) continue;
                    // The closest shade, because some browsers slightly change the pixels against tracking
                    let closest = 0;
                    for (let j = 4; j < paletteLength; j += 4) {
                        if (Math.abs(shades[j] - pixels[i]) < Math.abs(shades[closest] - pixels[i])) closest = j;
                    }
                    for (let c = 0; c < 3; c++) pixels[i + c] = colors[closest + c];
                }
                ctx.putImageData(image, 0, 0);
                return canvas;
            })());
            return trimCanvasCache.get(key);
        }

        const trimTextureCache = new Map();
        async function loadTrimTexture(trim, armorAsset, isLeggings) {
            const canvas = await getTrimCanvas(`${isLeggings ? "humanoid_leggings" : "humanoid"}/${trim.pattern}`, trim.material, armorAsset);
            if (canvas && !trimTextureCache.has(canvas)) {
                const tex = createTexture(canvas);
                tex.userData.isShared = true;
                trimTextureCache.set(canvas, tex);
            }
            return trimTextureCache.get(canvas) || null;
        }

        const activeAnimatedTextures = [];

        function registerAnimatedTexture(img, canvas, ctx, tex, mcmetaUrl) {
            const w = img.naturalWidth;
            const totalFrames = Math.floor(img.naturalHeight / w);
            if (totalFrames <= 1) return;
            if (activeAnimatedTextures.some(a => a.img === img || a.tex === tex)) return;

            const animEntry = {
                canvas: canvas,
                ctx: ctx,
                img: img,
                w: w,
                totalFrames: totalFrames,
                frameSequence: null,
                frameDurations: null,
                uniformDuration: 0.1, // default 2 ticks (100ms)
                totalSteps: totalFrames,
                currentStep: 0,
                timer: 0,
                tex: tex
            };
            activeAnimatedTextures.push(animEntry);

            if (mcmetaUrl) {
                fetch(mcmetaUrl)
                    .then(res => res.ok ? res.json() : null)
                    .then(data => {
                        if (!data || !data.animation) return;
                        const anim = data.animation;
                        const baseFrametime = (typeof anim.frametime === "number" && anim.frametime > 0) ? anim.frametime : 1;
                        const defaultStepSec = baseFrametime * 0.05; // 1 tick = 50ms

                        if (Array.isArray(anim.frames) && anim.frames.length > 0) {
                            animEntry.frameSequence = [];
                            animEntry.frameDurations = [];
                            for (const f of anim.frames) {
                                if (typeof f === "number") {
                                    animEntry.frameSequence.push(f);
                                    animEntry.frameDurations.push(defaultStepSec);
                                } else if (f && typeof f === "object") {
                                    animEntry.frameSequence.push(f.index !== undefined ? f.index : 0);
                                    const ft = (typeof f.time === "number" && f.time > 0) ? f.time : baseFrametime;
                                    animEntry.frameDurations.push(ft * 0.05);
                                }
                            }
                            animEntry.totalSteps = animEntry.frameSequence.length;
                        } else {
                            animEntry.uniformDuration = defaultStepSec;
                            animEntry.totalSteps = totalFrames;
                        }
                    })
                    .catch(() => {});
            }
        }

        const GLINT_INTENSITY_ITEM = 0.36;
        const GLINT_INTENSITY_ARMOR = 0.28;
        const GLINT_SPEED = 0.11;

        const glintUniforms = {
            uGlintTime: { value: 0 }
        };

        let glintItemTex = null;
        let glintArmorTex = null;

        function getGlintTexture(Three, isArmor) {
            if (isArmor && glintArmorTex) return glintArmorTex;
            if (!isArmor && glintItemTex) return glintItemTex;

            const path = isArmor ? "textures/misc/enchanted_glint_armor.png" : "textures/misc/enchanted_glint_item.png";
            const tex = new Three.Texture();
            loadImage("assets/bluemap-players-and-mounts/" + path).then(img => {
                if (img) { tex.image = img; tex.needsUpdate = true; }
            });
            tex.wrapS = Three.RepeatWrapping;
            tex.wrapT = Three.RepeatWrapping;
            tex.generateMipmaps = true;

            if (isArmor) glintArmorTex = tex;
            else glintItemTex = tex;

            return tex;
        }

        function applyGlintToMaterial(Three, mat, isArmor = false) {
            if (!mat || mat.userData.hasGlint) return;
            mat.userData.hasGlint = true;

            const glintTex = getGlintTexture(Three, isArmor);
            const intensity = isArmor ? GLINT_INTENSITY_ARMOR : GLINT_INTENSITY_ITEM;
            const speed1 = GLINT_SPEED;
            const speed2 = GLINT_SPEED * 1.18;

            addEffect(mat, isArmor ? "glint_armor" : "glint_item", (shader, addLight) => {
                shader.uniforms.uGlintTex = { value: glintTex };
                shader.uniforms.uGlintTime = glintUniforms.uGlintTime;

                shader.vertexShader = shader.vertexShader.replace(
                    "#include <uv_pars_vertex>",
                    `#include <uv_pars_vertex>
                    varying vec2 vGlintUv;`
                );
                shader.vertexShader = shader.vertexShader.replace(
                    "void main() {",
                    `void main() {
                    vGlintUv = uv;`
                );

                shader.fragmentShader = shader.fragmentShader.replace(
                    "#include <common>",
                    `#include <common>
                    varying vec2 vGlintUv;
                    uniform sampler2D uGlintTex;
                    uniform float uGlintTime;`
                );

                shader.fragmentShader = shader.fragmentShader.replace(
                    "#include <dithering_fragment>",
                    `#include <dithering_fragment>
                    vec2 gUv1 = vGlintUv * 1.8 + vec2(uGlintTime * ${speed1.toFixed(3)}, uGlintTime * ${speed1.toFixed(3)});
                    vec2 gUv2 = vGlintUv * 1.8 + vec2(-uGlintTime * ${(speed1 * 0.85).toFixed(3)}, uGlintTime * ${speed2.toFixed(3)});
                    vec4 gCol1 = texture2D(uGlintTex, gUv1);
                    vec4 gCol2 = texture2D(uGlintTex, gUv2);
                    vec3 glintRgb = (gCol1.rgb + gCol2.rgb) * (${intensity.toFixed(2)} * gl_FragColor.a);
                    gl_FragColor.rgb += glintRgb;`
                );
                addLight();
            });
            mat.needsUpdate = true;
        }

        function loadItemTexture(relPath, fallbackRelPath = null, tertiaryRelPath = null) {
            if (!relPath) return Promise.resolve(null);
            const key = relPath;
            if (itemTextureCache.has(key)) return itemTextureCache.get(key);

            const candidates = [relPath];
            if (fallbackRelPath && fallbackRelPath !== relPath) {
                candidates.push(fallbackRelPath);
            }
            if (tertiaryRelPath && !candidates.includes(tertiaryRelPath)) {
                candidates.push(tertiaryRelPath);
            }
            if (relPath.startsWith("textures/items/")) {
                candidates.push("textures/blocks/" + relPath.slice(15));
            } else if (relPath.startsWith("textures/blocks/")) {
                candidates.push("textures/items/" + relPath.slice(16));
            }

            const promise = (async () => {
                for (const path of candidates) {
                    const url = "assets/bluemap-players-and-mounts/" + path;
                    const img = await loadImage(url);
                    if (!img) continue;
                    // Animated textures are vertical strips (e.g. 16x64, 16x80)
                    const size = img.naturalWidth;
                    if (img.naturalHeight <= size || size === 0) return createTexture(img);
                    const canvas = document.createElement("canvas");
                    canvas.width = canvas.height = size;
                    const ctx = canvas.getContext("2d");
                    ctx.drawImage(img, 0, 0, size, size, 0, 0, size, size);
                    const tex = createTexture(canvas);
                    registerAnimatedTexture(img, canvas, ctx, tex, url + ".mcmeta");
                    return tex;
                }
                return null;
            })();

            itemTextureCache.set(key, promise);
            return promise;
        }

        const dynamicTextureCache = new Map();
        function preloadDynamicTextures(prefix, count) {
            for (let i = 0; i < count; i++) {
                const frameStr = String(i).padStart(2, "0");
                const relPath = `textures/items/${prefix}_${frameStr}.png`;
                if (!dynamicTextureCache.has(relPath)) {
                    loadItemTexture(relPath).then(tex => {
                        if (tex) dynamicTextureCache.set(relPath, tex);
                    });
                }
            }
        }

        const rawImageCache = new Map();
        function loadRawImage(relPath) {
            if (!relPath) return Promise.resolve(null);
            if (rawImageCache.has(relPath)) return rawImageCache.get(relPath);

            const promise = loadImage("assets/bluemap-players-and-mounts/" + relPath);
            rawImageCache.set(relPath, promise);
            return promise;
        }

        const DYE_COLORS = {
            white: 0xf9fffe,
            orange: 0xf9801d,
            magenta: 0xc74ebd,
            light_blue: 0x3ab3da,
            yellow: 0xfed83d,
            lime: 0x80c71f,
            pink: 0xf38baa,
            gray: 0x474f52,
            light_gray: 0x9d9d97,
            cyan: 0x169c9c,
            purple: 0x8932b8,
            blue: 0x3c44aa,
            brown: 0x835432,
            green: 0x5e7c16,
            red: 0xb02e26,
            black: 0x1d1d21
        };

        const bannerCompositeCache = new Map();
        function getCustomBannerTexture(Three, baseColorName, patterns) {
            const pKey = (patterns && patterns.length > 0)
                ? patterns.map(p => p.pattern + ":" + p.color).join(";")
                : "plain";
            const cacheKey = `${baseColorName}_${pKey}`;
            if (bannerCompositeCache.has(cacheKey)) {
                return bannerCompositeCache.get(cacheKey);
            }

            const p = (async () => {
                const canvas = document.createElement("canvas");
                canvas.width = 64;
                canvas.height = 64;
                const ctx = canvas.getContext("2d", { willReadFrequently: true });

                function drawTinted(img, colorHex) {
                    const w = img.naturalWidth || img.width || 64;
                    const h = img.naturalHeight || img.height || 64;
                    const tempCanvas = document.createElement("canvas");
                    tempCanvas.width = w;
                    tempCanvas.height = h;
                    const tempCtx = tempCanvas.getContext("2d", { willReadFrequently: true });
                    tempCtx.drawImage(img, 0, 0);

                    const imgData = tempCtx.getImageData(0, 0, w, h);
                    const d = imgData.data;
                    const dr = ((colorHex >> 16) & 0xff) / 255;
                    const dg = ((colorHex >> 8) & 0xff) / 255;
                    const db = (colorHex & 0xff) / 255;

                    for (let i = 0; i < d.length; i += 4) {
                        if (d[i + 3] > 0) {
                            d[i] = Math.round(d[i] * dr);
                            d[i + 1] = Math.round(d[i + 1] * dg);
                            d[i + 2] = Math.round(d[i + 2] * db);
                        }
                    }
                    tempCtx.putImageData(imgData, 0, 0);
                    ctx.drawImage(tempCanvas, 0, 0, 64, 64);
                }

                const baseImg = await loadRawImage("textures/banner/base.png");
                if (baseImg) {
                    const baseHex = DYE_COLORS[baseColorName] ?? (typeof baseColorName === "number" ? baseColorName : 0xffffff);
                    drawTinted(baseImg, baseHex);
                }

                if (patterns && patterns.length > 0) {
                    for (const pat of patterns) {
                        const patName = pat.pattern.replace(/^minecraft:/, "").replace(/^banner\//, "");
                        const patImg = await loadRawImage("textures/banner/" + patName + ".png");
                        if (patImg) {
                            const patHex = DYE_COLORS[pat.color] ?? (typeof pat.color === "number" ? pat.color : 0xffffff);
                            drawTinted(patImg, patHex);
                        }
                    }
                }

                const tex = new Three.CanvasTexture(canvas);
                configureTexture(tex);
                return tex;
            })();

            bannerCompositeCache.set(cacheKey, p);
            return p;
        }

        const shieldCompositeCache = new Map();
        function getCustomShieldTexture(Three, baseColorName, patterns) {
            const pKey = (patterns && patterns.length > 0)
                ? patterns.map(p => p.pattern + ":" + p.color).join(";")
                : "plain";
            const cacheKey = `${baseColorName || "plain"}_${pKey}`;
            if (shieldCompositeCache.has(cacheKey)) {
                return shieldCompositeCache.get(cacheKey);
            }

            const p = (async () => {
                const canvas = document.createElement("canvas");
                canvas.width = 64;
                canvas.height = 64;
                const ctx = canvas.getContext("2d", { willReadFrequently: true });

                function drawTinted(img, colorHex) {
                    const w = img.naturalWidth || img.width || 64;
                    const h = img.naturalHeight || img.height || 64;
                    const tempCanvas = document.createElement("canvas");
                    tempCanvas.width = w;
                    tempCanvas.height = h;
                    const tempCtx = tempCanvas.getContext("2d", { willReadFrequently: true });
                    tempCtx.drawImage(img, 0, 0);

                    const imgData = tempCtx.getImageData(0, 0, w, h);
                    const d = imgData.data;
                    const dr = ((colorHex >> 16) & 0xff) / 255;
                    const dg = ((colorHex >> 8) & 0xff) / 255;
                    const db = (colorHex & 0xff) / 255;

                    for (let i = 0; i < d.length; i += 4) {
                        if (d[i + 3] > 0) {
                            d[i] = Math.round(d[i] * dr);
                            d[i + 1] = Math.round(d[i + 1] * dg);
                            d[i + 2] = Math.round(d[i + 2] * db);
                        }
                    }
                    tempCtx.putImageData(imgData, 0, 0);
                    ctx.drawImage(tempCanvas, 0, 0, 64, 64);
                }

                // 1. Draw shield_base.png (handle and wooden frame)
                const shieldBaseImg = await loadRawImage("textures/shield/shield_base.png");
                if (shieldBaseImg) {
                    ctx.drawImage(shieldBaseImg, 0, 0, 64, 64);
                }

                // 2. Draw base cloth tinted with baseColor
                const baseImg = await loadRawImage("textures/shield/base.png");
                if (baseImg) {
                    const baseHex = DYE_COLORS[baseColorName || "white"] ?? 0xffffff;
                    drawTinted(baseImg, baseHex);
                }

                // 3. Draw pattern layers
                if (patterns && patterns.length > 0) {
                    for (const pat of patterns) {
                        const patName = pat.pattern.replace(/^minecraft:/, "").replace(/^shield\//, "").replace(/^banner\//, "");
                        const patImg = await loadRawImage("textures/shield/" + patName + ".png");
                        if (patImg) {
                            const patHex = DYE_COLORS[pat.color] ?? 0xffffff;
                            drawTinted(patImg, patHex);
                        }
                    }
                }

                const tex = new Three.CanvasTexture(canvas);
                configureTexture(tex);
                return tex;
            })();

            shieldCompositeCache.set(cacheKey, p);
            return p;
        }

        const dyedItemCanvasCache = new Map();
        /** Items that consist of several layers: the item itself in a color, an overlay without the color, and the trim of armor. */
        function getLayeredItemCanvas(cleanId, color, trim, asset) {
            const cacheKey = `${cleanId}_${color}_${trim?.material}`;
            if (dyedItemCanvasCache.has(cacheKey)) {
                return dyedItemCanvasCache.get(cacheKey);
            }

            const p = (async () => {
                const baseImg = await loadRawImage("textures/items/" + cleanId + ".png");
                if (!baseImg) return null;

                const w = baseImg.naturalWidth || baseImg.width || 16;
                const h = baseImg.naturalHeight || baseImg.height || 16;
                const canvas = document.createElement("canvas");
                canvas.width = w;
                canvas.height = h;
                const ctx = canvas.getContext("2d", { willReadFrequently: true });

                const tempCanvas = document.createElement("canvas");
                tempCanvas.width = w;
                tempCanvas.height = h;
                const tempCtx = tempCanvas.getContext("2d", { willReadFrequently: true });
                tempCtx.drawImage(baseImg, 0, 0);

                const imgData = tempCtx.getImageData(0, 0, w, h);
                const d = imgData.data;
                const tint = color ?? 0xffffff;
                const dr = ((tint >> 16) & 0xff) / 255;
                const dg = ((tint >> 8) & 0xff) / 255;
                const db = (tint & 0xff) / 255;

                for (let i = 0; i < d.length; i += 4) {
                    if (d[i + 3] > 0) {
                        d[i] = Math.round(d[i] * dr);
                        d[i + 1] = Math.round(d[i + 1] * dg);
                        d[i + 2] = Math.round(d[i + 2] * db);
                    }
                }
                tempCtx.putImageData(imgData, 0, 0);
                ctx.drawImage(tempCanvas, 0, 0);

                const overlayImg = color !== null ? await loadRawImage("textures/items/" + cleanId + "_overlay.png") : null;
                if (overlayImg) {
                    ctx.drawImage(overlayImg, 0, 0);
                }
                // On items all patterns look the same
                const trimCanvas = trim ? await getTrimCanvas(`items/${cleanId.split("_").pop()}_trim`, trim.material, asset) : null;
                if (trimCanvas) ctx.drawImage(trimCanvas, 0, 0);

                return canvas;
            })();

            dyedItemCanvasCache.set(cacheKey, p);
            return p;
        }

        const potionCanvasCache = new Map();
        function getPotionOrArrowCanvas(cleanId, color) {
            const potionColor = (color !== null && color !== undefined) ? (color & 0xffffff) : 0x385dc6;
            const cacheKey = `${cleanId}_${potionColor}`;
            if (potionCanvasCache.has(cacheKey)) {
                return potionCanvasCache.get(cacheKey);
            }

            const p = (async () => {
                const isArrow = cleanId === "tipped_arrow";
                const layer0Path = isArrow ? "textures/items/tipped_arrow_head.png" : "textures/items/potion_overlay.png";
                const layer1Path = isArrow ? "textures/items/tipped_arrow_base.png" : ("textures/items/" + cleanId + ".png");

                const layer0Img = await loadRawImage(layer0Path);
                const layer1Img = await loadRawImage(layer1Path);
                if (!layer0Img && !layer1Img) return null;

                const canvas = document.createElement("canvas");
                canvas.width = 16;
                canvas.height = 16;
                const ctx = canvas.getContext("2d", { willReadFrequently: true });

                if (layer0Img) {
                    const tempCanvas = document.createElement("canvas");
                    tempCanvas.width = 16;
                    tempCanvas.height = 16;
                    const tempCtx = tempCanvas.getContext("2d", { willReadFrequently: true });
                    tempCtx.drawImage(layer0Img, 0, 0);

                    const imgData = tempCtx.getImageData(0, 0, 16, 16);
                    const d = imgData.data;
                    const dr = ((potionColor >> 16) & 0xff) / 255;
                    const dg = ((potionColor >> 8) & 0xff) / 255;
                    const db = (potionColor & 0xff) / 255;

                    for (let i = 0; i < d.length; i += 4) {
                        if (d[i + 3] > 0) {
                            d[i] = Math.round(d[i] * dr);
                            d[i + 1] = Math.round(d[i + 1] * dg);
                            d[i + 2] = Math.round(d[i + 2] * db);
                        }
                    }
                    tempCtx.putImageData(imgData, 0, 0);
                    ctx.drawImage(tempCanvas, 0, 0);
                }

                if (layer1Img) {
                    ctx.drawImage(layer1Img, 0, 0);
                }

                return canvas;
            })();

            potionCanvasCache.set(cacheKey, p);
            return p;
        }

        const potTextureCache = new Map();
        function getDecoratedPotTexture(Three, item) {
            const cacheKey = "default_pot";
            if (potTextureCache.has(cacheKey)) {
                return potTextureCache.get(cacheKey);
            }

            const p = (async () => {
                const [baseImg, sideImg] = await Promise.all([
                    loadRawImage("textures/items/decorated_pot.png"),
                    loadRawImage("textures/items/decorated_pot_side.png")
                ]);

                if (!baseImg) return null;
                const canvas = document.createElement("canvas");
                canvas.width = 64;
                canvas.height = 64;
                const ctx = canvas.getContext("2d");

                // Top (14x14): base (0, 13, 14, 14) -> (14, 0)
                ctx.drawImage(baseImg, 0, 13, 14, 14, 14, 0, 14, 14);
                // Bottom (14x14): base (14, 13, 14, 14) -> (28, 0)
                ctx.drawImage(baseImg, 14, 13, 14, 14, 28, 0, 14, 14);

                // 4 Sides: if sideImg available, use (1, 0, 14, 16)
                if (sideImg) {
                    ctx.drawImage(sideImg, 1, 0, 14, 16, 28, 14, 14, 16); // Right (+X)
                    ctx.drawImage(sideImg, 1, 0, 14, 16, 0, 14, 14, 16);  // Left (-X)
                    ctx.drawImage(sideImg, 1, 0, 14, 16, 14, 14, 14, 16); // Front (+Z)
                    ctx.drawImage(sideImg, 1, 0, 14, 16, 42, 14, 14, 16); // Back (-Z)
                }

                // Neck & rim: base (0, 0, 32, 12) -> (0, 32)
                ctx.drawImage(baseImg, 0, 0, 32, 12, 0, 32, 32, 12);

                const tex = new Three.CanvasTexture(canvas);
                configureTexture(tex);
                return tex;
            })();

            potTextureCache.set(cacheKey, p);
            return p;
        }

        const extrudedGeomCache = new Map();

        function createExtrudedGeometry(Three, img, isTool) {
            const canvas = document.createElement("canvas");
            const w = img.naturalWidth || img.width || 16;
            const h = img.naturalHeight || img.height || 16;
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext("2d", { willReadFrequently: true });
            ctx.drawImage(img, 0, 0);

            const imgData = ctx.getImageData(0, 0, w, h);
            const data = imgData.data;

            const isOpaque = (px, py) => {
                if (px < 0 || px >= w || py < 0 || py >= h) return false;
                return data[(py * w + px) * 4 + 3] > 32;
            };

            const positions = [];
            const uvs = [];
            const indices = [];

            // Half-depth of voxel and slight overlap epsilon to seal all diagonal cracks
            const halfDepth = 0.5 * PIXEL;
            const pixelSize = (16 * PIXEL) / w;
            const eps = 0.04 * pixelSize; // Overlap adjacent pixels to prevent diagonal gaps and rasterizer dropouts
            const zFront = halfDepth + 0.001 * PIXEL;
            const zBack = -halfDepth - 0.001 * PIXEL;

            function addQuad(p0, p1, p2, p3, uv0, uv1, uv2, uv3) {
                const base = positions.length / 3;
                positions.push(...p0, ...p1, ...p2, ...p3);
                uvs.push(...uv0, ...uv1, ...uv2, ...uv3);
                indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
            }

            for (let y = 0; y < h; y++) {
                for (let x = 0; x < w; x++) {
                    if (!isOpaque(x, y)) continue;

                    const y3 = h - 1 - y;
                    const x0 = x * pixelSize - eps;
                    const x1 = (x + 1) * pixelSize + eps;
                    const y0 = y3 * pixelSize - eps;
                    const y1 = (y3 + 1) * pixelSize + eps;

                    // Clamped/safe UVs slightly inset into the pixel to prevent GPU border-bleeding
                    const u0 = (x + 0.02) / w;
                    const u1 = (x + 0.98) / w;
                    const v0 = (y3 + 0.02) / h;
                    const v1 = (y3 + 0.98) / h;

                    // Pixel center UV for edge faces - guaranteed solid opacity (alpha == 1.0)
                    const uMid = (x + 0.5) / w;
                    const vMid = (y3 + 0.5) / h;
                    const edgeUv = [uMid, vMid];

                    // Front quad (+Z)
                    addQuad(
                        [x0, y0, halfDepth], [x1, y0, halfDepth], [x1, y1, halfDepth], [x0, y1, halfDepth],
                        [u0, v0], [u1, v0], [u1, v1], [u0, v1]
                    );

                    // Back quad (-Z)
                    addQuad(
                        [x1, y0, -halfDepth], [x0, y0, -halfDepth], [x0, y1, -halfDepth], [x1, y1, -halfDepth],
                        [u1, v0], [u0, v0], [u0, v1], [u1, v1]
                    );

                    // Top edge
                    if (!isOpaque(x, y - 1)) {
                        addQuad(
                            [x0, y1, zFront], [x1, y1, zFront], [x1, y1, zBack], [x0, y1, zBack],
                            edgeUv, edgeUv, edgeUv, edgeUv
                        );
                    }

                    // Bottom edge
                    if (!isOpaque(x, y + 1)) {
                        addQuad(
                            [x0, y0, zBack], [x1, y0, zBack], [x1, y0, zFront], [x0, y0, zFront],
                            edgeUv, edgeUv, edgeUv, edgeUv
                        );
                    }

                    // Left edge
                    if (!isOpaque(x - 1, y)) {
                        addQuad(
                            [x0, y0, zBack], [x0, y0, zFront], [x0, y1, zFront], [x0, y1, zBack],
                            edgeUv, edgeUv, edgeUv, edgeUv
                        );
                    }

                    // Right edge
                    if (!isOpaque(x + 1, y)) {
                        addQuad(
                            [x1, y0, zFront], [x1, y0, zBack], [x1, y1, zBack], [x1, y1, zFront],
                            edgeUv, edgeUv, edgeUv, edgeUv
                        );
                    }
                }
            }

            const geom = new Three.BufferGeometry();
            geom.setAttribute("position", new Three.Float32BufferAttribute(positions, 3));
            geom.setAttribute("uv", new Three.Float32BufferAttribute(uvs, 2));
            geom.setIndex(indices);
            geom.computeVertexNormals();

            // Centered at origin (-8 * PIXEL, -8 * PIXEL, 0) matching vanilla Minecraft model specs
            geom.translate(-8 * PIXEL, -8 * PIXEL, 0);

            return geom;
        }

        function getOrCreateExtrudedGeometry(Three, img, cacheKey) {
            if (extrudedGeomCache.has(cacheKey)) {
                return extrudedGeomCache.get(cacheKey);
            }
            const geom = createExtrudedGeometry(Three, img);
            geom.userData.isCached = true;
            extrudedGeomCache.set(cacheKey, geom);
            return geom;
        }

        function setupEquipmentGroups(parts) {
            const headArmor = new Three.Group();
            parts.head.add(headArmor);

            const torsoArmor = new Three.Group();
            parts.torso.add(torsoArmor);

            const rightArmArmor = new Three.Group();
            parts.rightArm.add(rightArmArmor);

            const leftArmArmor = new Three.Group();
            parts.leftArm.add(leftArmArmor);

            const rightLegArmor = new Three.Group();
            parts.rightLeg.add(rightLegArmor);

            const leftLegArmor = new Three.Group();
            parts.leftLeg.add(leftLegArmor);

            // Hands move like the arms. Slim arms are thinner, but the items stay in the same place, see PlayerModel.translateToHand
            const createHand = (arm, side) => {
                const joint = new Three.Group();
                const hand = new Three.Group();
                hand.position.x = -side * PIXEL;
                hand.rotation.x = Math.PI;
                joint.add(hand);
                parts.pose.root.add(joint);
                parts.hands.push({ joint, arm: parts.pose[arm], offset: parts.isSlim ? side * 0.5 * PIXEL : 0 });
                return hand;
            };
            parts.hands = [];
            const rightHandItem = createHand("right_arm", 1);
            const leftHandItem = createHand("left_arm", -1);

            parts.equipGroups = {
                head: headArmor,
                torso: torsoArmor,
                rightArm: rightArmArmor,
                leftArm: leftArmArmor,
                rightLeg: rightLegArmor,
                leftLeg: leftLegArmor,
                rightHand: rightHandItem,
                leftHand: leftHandItem
            };
            // Armor and elytra use vanilla's model space
            for (const name of PLAYER_PARTS) {
                const group = new Three.Group();
                parts.pose[name].add(group);
                parts.equipGroups[`vanilla_${name}`] = group;
            }
            // Both legs overlap a bit, without this they flicker
            parts.equipGroups.vanilla_left_leg.position.z = 0.0005 * PIXEL;
        }

        // The textures of these mobs are only half as high
        const skullTextureHeight = id => ["creeper_head", "skeleton_skull", "wither_skeleton_skull"].includes(id) ? 32 : 64;

        // Also stops items that are still loading, so they don't appear after they were put away
        function clearEquipment(groups) {
            for (const group of Object.values(groups)) {
                clearGroup(group);
                group.userData.renderId = (group.userData.renderId || 0) + 1;
            }
        }

        function clearGroup(group) {
            while (group.children.length > 0) {
                const obj = group.children[0];
                group.remove(obj);
                if (obj.geometry && !obj.geometry.userData?.isCached) {
                    obj.geometry.dispose();
                }
                if (obj.material) {
                    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
                    mats.forEach(m => {
                        if (!m.userData?.isShared) {
                            if (m.map && m.map.userData?.isDynamic) {
                                m.map.dispose();
                            }
                            m.dispose();
                        }
                    });
                }
                if (obj.children && obj.children.length > 0) {
                    clearGroup(obj);
                }
            }
        }

        function itemFace(from, to, direction) {
            const middle = from.map((value, index) => (value + to[index]) / 2);
            switch (direction) {
                case "east": return {
                    width: to[2] - from[2], height: to[1] - from[1],
                    position: [to[0], middle[1], middle[2]], rotation: [0, Math.PI / 2, 0]
                };
                case "west": return {
                    width: to[2] - from[2], height: to[1] - from[1],
                    position: [from[0], middle[1], middle[2]], rotation: [0, -Math.PI / 2, 0]
                };
                case "up": return {
                    width: to[0] - from[0], height: to[2] - from[2],
                    position: [middle[0], to[1], middle[2]], rotation: [-Math.PI / 2, 0, 0]
                };
                case "down": return {
                    width: to[0] - from[0], height: to[2] - from[2],
                    position: [middle[0], from[1], middle[2]], rotation: [Math.PI / 2, 0, 0]
                };
                case "north": return {
                    width: to[0] - from[0], height: to[1] - from[1],
                    position: [middle[0], middle[1], from[2]], rotation: [0, Math.PI, 0]
                };
                default: return {
                    width: to[0] - from[0], height: to[1] - from[1],
                    position: [middle[0], middle[1], to[2]], rotation: [0, 0, 0]
                };
            }
        }

        function setPlaneUv(geometry, uv, rotation = 0) {
            const [left, top, right, bottom] = uv.map(Number);
            const corners = [
                [left / 16, 1 - top / 16],
                [right / 16, 1 - top / 16],
                [left / 16, 1 - bottom / 16],
                [right / 16, 1 - bottom / 16]
            ];
            const orders = {
                0: [0, 1, 2, 3],
                90: [2, 0, 3, 1],
                180: [3, 2, 1, 0],
                270: [1, 3, 0, 2]
            };
            const order = orders[((Number(rotation) % 360) + 360) % 360] || orders[0];
            const attribute = geometry.attributes.uv;
            order.forEach((corner, index) => attribute.setXY(index, ...corners[corner]));
            attribute.needsUpdate = true;
        }

        function getTextureTintColor(texPath) {
            if (!texPath) return null;
            if (texPath.includes("grass_block_top") || texPath.includes("grass_block_side_overlay") ||
                texPath.includes("short_grass") || texPath.includes("tall_grass") || texPath.includes("fern") ||
                texPath.includes("sugar_cane") || /(^|[\/\\])bush(\.png)?$/.test(texPath)) {
                return 0x79C05A; // Standard Minecraft grass green
            }
            if (texPath.includes("leaves") && !texPath.includes("azalea") && !texPath.includes("cherry") && !texPath.includes("flowering") && !texPath.includes("pale_oak") && !texPath.includes("poplar")) {
                if (texPath.includes("birch")) return 0x80a755;
                if (texPath.includes("spruce")) return 0x619961;
                return 0x59ae30; // Oak/Jungle/Acacia/Dark Oak leaves
            }
            if (/(^|[\/\\])vine(\.png)?$/.test(texPath) || texPath.includes("lily_pad")) {
                return 0x59ae30;
            }
            if (texPath.includes("water_") || texPath.includes("water_still") || texPath.includes("water_flow")) {
                return 0x3f76e4;
            }
            if (texPath.includes("redstone_dust")) {
                return 0xff2200;
            }
            return null;
        }

        function getDefaultFaceUv(from, to, direction) {
            switch (direction) {
                case "down": return [from[0], 16 - to[2], to[0], 16 - from[2]];
                case "up": return [from[0], from[2], to[0], to[2]];
                case "north": return [16 - to[0], 16 - to[1], 16 - from[0], 16 - from[1]];
                case "south": return [from[0], 16 - to[1], to[0], 16 - from[1]];
                case "west": return [from[2], 16 - to[1], to[2], 16 - from[1]];
                case "east": return [16 - to[2], 16 - to[1], 16 - from[2], 16 - from[1]];
                default: return [0, 0, 16, 16];
            }
        }

        function renderVanillaElementModel(Three, parentGroup, elements, renderId, ownerGroup, isEnchanted = false) {
            elements.forEach(el => {
                const from = el.from, to = el.to;
                for (const [direction, face] of Object.entries(el.faces || {})) {
                    if (!face || !face.tex) continue;
                    const descriptor = itemFace(from, to, direction);
                    if (descriptor.width <= 0 || descriptor.height <= 0) continue;

                    const geom = new Three.PlaneGeometry(
                        descriptor.width * PIXEL,
                        descriptor.height * PIXEL
                    );
                    setPlaneUv(geom, face.uv || getDefaultFaceUv(from, to, direction), face.rotation || 0);

                    const tintHex = getTextureTintColor(face.tex);
                    const baseColor = tintHex !== null ? new Three.Color(tintHex) : new Three.Color(0xffffff);

                    const isOverlay = face.tex.includes("overlay");
                    const isTranslucent = face.tex.includes("glass") || face.tex.includes("ice") || face.tex.includes("water");
                    const mat = createLitMaterial({
                        color: baseColor,
                        forceSinglePass: !isTranslucent,
                        transparent: true,
                        alphaTest: isTranslucent ? 0.05 : 0.5,
                        side: Three.DoubleSide,
                        depthWrite: !isOverlay && !isTranslucent,
                        polygonOffset: isOverlay,
                        polygonOffsetFactor: -1,
                        polygonOffsetUnits: -1,
                        visible: false
                    });

                    if (isEnchanted) {
                        applyGlintToMaterial(Three, mat, false);
                    }

                    loadItemTexture(face.tex).then(tex => {
                        if (ownerGroup.userData.renderId !== renderId) return;
                        if (tex) {
                            mat.map = tex;
                            mat.visible = true;
                            mat.needsUpdate = true;
                        }
                    });

                    const mesh = new Three.Mesh(geom, mat);
                    // Center relative to block origin [8, 8, 8] with tiny normal offset for overlays
                    const normalOffset = 0.002 * PIXEL;
                    let posX = (descriptor.position[0] - 8) * PIXEL;
                    let posY = (descriptor.position[1] - 8) * PIXEL;
                    let posZ = (descriptor.position[2] - 8) * PIXEL;
                    if (isOverlay) {
                        if (direction === "north") posZ -= normalOffset;
                        else if (direction === "south") posZ += normalOffset;
                        else if (direction === "east") posX += normalOffset;
                        else if (direction === "west") posX -= normalOffset;
                        else if (direction === "up") posY += normalOffset;
                        else if (direction === "down") posY -= normalOffset;
                    }

                    mesh.position.set(posX, posY, posZ);
                    mesh.rotation.set(...descriptor.rotation);
                    parentGroup.add(mesh);
                }
            });
        }

        // From an arm to the item in its hand: rotated by -90 degrees around x and 180 around y, then moved by 2 and -10 pixels
        const HAND_MATRIX = new Three.Matrix4().set(
            -1, 0, 0, 0,
            0, 0, 1, -10 * PIXEL,
            0, 1, 0, 2 * PIXEL,
            0, 0, 0, 1
        );
        const INVERSE_HAND_MATRIX = HAND_MATRIX.clone().invert();

        const flatLook = texture => ({ tex: `textures/items/${texture}.png` });
        const look = (right, left) => {
            const transform = ([r, t, s]) => ({ r, t, s: [s, s, s] });
            return { d: transform(right), dl: transform(left) };
        };
        // Other models of items, from the item definitions of the game. The default one is in the items registry.
        const ITEM_LOOKS = {
            bow: { pulling_0: flatLook("bow_pulling_0"), pulling_1: flatLook("bow_pulling_1"), pulling_2: flatLook("bow_pulling_2") },
            crossbow: {
                pulling_0: flatLook("crossbow_pulling_0"), pulling_1: flatLook("crossbow_pulling_1"), pulling_2: flatLook("crossbow_pulling_2"),
                arrow: flatLook("crossbow_arrow"), rocket: flatLook("crossbow_firework")
            },
            fishing_rod: { cast: flatLook("fishing_rod_cast") },
            shield: { using: look([[45, 155, 0], [-3.49, 11, -2], 1], [[45, 155, 0], [11.51, 7, 2.5], 1]) },
            trident: { using: look([[0, 90, 180], [8, -17, 9], 1], [[0, 90, 180], [8, -17, -7], 1]) },
            goat_horn: { using: look([[0, -125, 0], [-1, 2, 2], 0.5], [[0, 55, 0], [-1, 2, 2], 0.5]) },
            brush: {
                brushing_0: look([[0, 0, 0], [4, 2, 0], 0.9], [[0, 0, 0], [-4, 2, 0], 0.9]),
                brushing_1: look([[0, 0, 45], [0, 4, 0], 0.9], [[0, 0, -45], [0, 4, 0], 0.9]),
                brushing_2: look([[0, 0, 90], [-4, 2, 0], 0.9], [[0, 0, -90], [4, 2, 0], 0.9])
            },
            spyglass: { eye: look([[90, 0, 0], [0, 0, -16], 1.6], [[90, 0, 0], [0, 0, -16], 1.6]) }
        };

        const itemInArm = ({ equipment, leftHanded }, isRight) => (isRight !== Boolean(leftHanded) ? equipment?.mainHand : equipment?.offHand);
        const cleanItemId = item => (item?.id || "").replace(/^minecraft:/, "");
        const isChargedCrossbow = (data, isRight, flags) => itemInArm(data, isRight)?.use?.pose === "crossbow"
            && Boolean(flags & (isRight !== Boolean(data.leftHanded) ? MAIN_CROSSBOW_CHARGED : OTHER_CROSSBOW_CHARGED));

        function currentItemLook(data, isRight, isUsing, { flags, useTicks, swing }) {
            const item = itemInArm(data, isRight);
            const ticks = Math.floor(useTicks);
            switch (cleanItemId(item)) {
                case "bow":
                    return isUsing ? (ticks >= 18 ? "pulling_2" : ticks >= 13 ? "pulling_1" : "pulling_0") : "default";
                case "crossbow": {
                    if (isChargedCrossbow(data, isRight, flags)) return item.state === "rocket" ? "rocket" : "arrow";
                    const pull = ticks / (item.use?.chargeTime || 25);
                    return isUsing ? (pull >= 1 ? "pulling_2" : pull >= 0.58 ? "pulling_1" : "pulling_0") : "default";
                }
                case "brush": {
                    const cycle = ((200 - ticks) % 10 + 10) % 10 / 10;
                    return isUsing && cycle >= 0.25 ? (cycle >= 0.75 ? "brushing_2" : cycle >= 0.5 ? "brushing_1" : "brushing_0") : "default";
                }
                case "fishing_rod": {
                    // With two rods, the one in the main hand is used
                    const isRodInUse = isRight === !data.leftHanded || cleanItemId(data.equipment?.mainHand) !== "fishing_rod";
                    return flags & FISHING && isRodInUse ? "cast" : "default";
                }
                case "spyglass": return isUsing && !swing?.progress ? "eye" : "default";
                default: return isUsing ? "using" : "default";
            }
        }

        /** Creates all looks of an item, animateHeldItems shows the right one. This way none of them has to be loaded in the middle of it. */
        function createHeldItem(instance, item, isRight) {
            const { equipGroups } = instance.parts;
            const looks = {};
            for (const [name, changes] of Object.entries({ default: {}, ...ITEM_LOOKS[cleanItemId(item)] })) {
                const holder = new Three.Group();
                holder.visible = name === "default";
                (name === "eye" ? equipGroups.vanilla_root : isRight ? equipGroups.rightHand : equipGroups.leftHand).add(holder);
                renderHeldItem(holder, item, isRight, instance.data?.skinUrl, instance, changes);
                looks[name] = holder;
            }
            instance.heldItems.push({ isRight, looks });
        }

        function animateHeldItems(Three, instance, head, isSleeping) {
            const { data, track, heldItems, parts: { pose, hands } } = instance;
            for (const { joint, arm, offset } of hands) {
                joint.position.copy(arm.position);
                joint.position.x += offset;
                joint.rotation.copy(arm.rotation);
            }
            const swing = isSleeping ? null : track.swing;
            for (const { isRight, looks } of heldItems) {
                const item = itemInArm(data, isRight);
                const isUsing = !isSleeping && isUsingArm(track.flags, isRight);
                const current = currentItemLook(data, isRight, isUsing, track);
                for (const [name, holder] of Object.entries(looks)) holder.visible = name === (looks[current] ? current : "default");

                // Spears also move inside of the hand
                let matrix = null;
                if (isUsing && item?.use?.spear) matrix = spearItemMatrix(Three, track.useTicks, item.use.spear, isRight ? 1 : -1);
                else if (swing?.isStab && swing.isRight === isRight) {
                    matrix = stabItemMatrix(Three, swing.progress, data.equipment?.mainHand?.use?.spear?.[4] || 0);
                }
                if (matrix || !looks.default.matrixAutoUpdate) {
                    looks.default.matrixAutoUpdate = false;
                    looks.default.matrix.copy(HAND_MATRIX);
                    if (matrix) looks.default.matrix.multiply(matrix);
                    looks.default.matrix.multiply(INVERSE_HAND_MATRIX);
                    looks.default.matrixWorldNeedsUpdate = true;
                }
                if (looks.eye?.visible) {
                    // In front of the eye, see PlayerItemInHandLayer.renderItemHeldToEye
                    const scale = new Three.Matrix4().makeScale(0.625, -0.625, -0.625);
                    looks.eye.matrixAutoUpdate = false;
                    looks.eye.matrix.makeRotationFromEuler(new Three.Euler(Math.max(-Math.PI / 6, Math.min(HALF_PI, head.x)), head.y, 0, "ZYX"))
                        .setPosition(pose.head.position)
                        .multiply(new Three.Matrix4().makeTranslation(0, -0.25, 0))
                        .multiply(new Three.Matrix4().makeRotationY(Math.PI))
                        .multiply(scale)
                        .multiply(new Three.Matrix4().makeTranslation((isRight ? 2.5 : -2.5) * PIXEL, -PIXEL, 0))
                        .multiply(INVERSE_HAND_MATRIX);
                    looks.eye.matrixWorldNeedsUpdate = true;
                }
            }
        }

        function applyMinecraftItemTransform(Three, object, entry, isRightArm) {
            if (!entry) return;
            const d = (!isRightArm && entry.dl) ? entry.dl : (entry.d || null);
            const side = isRightArm ? 1 : -1; // the left hand is mirrored, see ItemTransform.apply
            let r, t, s;
            if (d) {
                r = d.r || [0, 0, 0];
                t = d.t || [0, 0, 0];
                s = d.s || [1, 1, 1];
            } else {
                if (entry.t === "model") {
                    r = [75, 45, 0]; t = [0, 2.5, 0]; s = [0.375, 0.375, 0.375];
                } else if (entry.tool || entry.t === "tool") {
                    r = [0, side * -90, side * 55]; t = [0, 4.0, 0.5]; s = [0.85, 0.85, 0.85];
                } else {
                    r = [0, 0, 0]; t = [0, 3, 1]; s = [0.55, 0.55, 0.55];
                }
            }

            // Item model local transform: translation * rotationXYZ * scale
            // tx, ty, tz are in pixel units (1/16th block)
            const tx = side * t[0] * PIXEL;
            const ty = t[1] * PIXEL;
            const tz = t[2] * PIXEL;

            const rx = (r[0] * Math.PI) / 180;
            const ry = side * (r[1] * Math.PI) / 180;
            const rz = side * (r[2] * Math.PI) / 180;

            const mItem = new Three.Matrix4();
            const rotEuler = new Three.Euler(rx, ry, rz, "XYZ");
            const rotQuat = new Three.Quaternion().setFromEuler(rotEuler);
            mItem.compose(
                new Three.Vector3(tx, ty, tz),
                rotQuat,
                new Three.Vector3(s[0], s[1], s[2])
            );

            const mTotal = new Three.Matrix4().multiplyMatrices(HAND_MATRIX, mItem);
            mTotal.decompose(object.position, object.quaternion, object.scale);
        }

        /** For items that have an entity model instead of an item model. */
        function addSpecialItemModel(Three, group, geometry, material, entry, isRightArm) {
            const model = new Three.Group();
            model.position.set(-0.5, -0.5, -0.5);
            model.rotation.x = Math.PI;
            model.add(new Three.Mesh(geometry, material));
            const holder = new Three.Group();
            holder.add(model);
            applyMinecraftItemTransform(Three, holder, entry, isRightArm);
            group.add(holder);
        }

        function renderHeldItem(group, item, isRightArm, playerSkinUrl, instance, changes = {}) {
            if (!item || !item.id) return;
            const cleanId = item.id.replace(/^minecraft:/, "");

            group.userData.renderId = (group.userData.renderId || 0) + 1;
            const currentRenderId = group.userData.renderId;

            registryPromise.then(reg => {
                if (group.userData.renderId !== currentRenderId) return;

                let entry = reg[cleanId];
                if (!entry) {
                    const isTool = cleanId.includes("sword") || cleanId.includes("pickaxe") || cleanId.includes("axe") ||
                        cleanId.includes("shovel") || cleanId.includes("hoe") || cleanId.includes("rod") ||
                        cleanId.includes("stick") || cleanId.includes("trident") || cleanId.includes("mace");
                    const texPath = item.isBlock ? `textures/blocks/${cleanId}.png` : `textures/items/${cleanId}.png`;
                    entry = { t: "gen", tool: isTool, tex: texPath };
                }

                if (cleanId === "light") {
                    const lightAsset = item.asset || "light_15";
                    entry = {
                        t: "gen",
                        tool: false,
                        tex: `textures/items/${lightAsset}.png`,
                        d: { r: [0, 0, 0], t: [0, 3, 1], s: [0.55, 0.55, 0.55] }
                    };
                }

                if (cleanId === "test_block") {
                    const testAsset = item.asset || "test_block_start";
                    const testTex = `textures/blocks/${testAsset}.png`;
                    entry = {
                        t: "model",
                        elements: [{
                            from: [0, 0, 0],
                            to: [16, 16, 16],
                            faces: {
                                down: { tex: testTex },
                                up: { tex: testTex },
                                north: { tex: testTex },
                                south: { tex: testTex },
                                west: { tex: testTex },
                                east: { tex: testTex }
                            }
                        }],
                        d: { r: [75, 45, 0], t: [0, 2.5, 0], s: [0.375, 0.375, 0.375] }
                    };
                }

                entry = { ...entry, ...changes };

                if (entry.t === "shield") {
                    const mat = createLitMaterial({
                        color: 0xffffff,
                        forceSinglePass: true,
                        transparent: true,
                        alphaTest: 0.5,
                        side: Three.DoubleSide,
                        visible: false
                    });
                    if (item.enchanted) applyGlintToMaterial(Three, mat, false);

                    // The boxes of ShieldModel
                    const boxes = [[-6, -11, -2, 12, 22, 1, 0, 0], [-1, -3, -1, 2, 6, 6, 26, 0]];
                    addSpecialItemModel(Three, group, createVanillaGeometry(Three, boxes, 64, 64), mat, entry, isRightArm);

                    const hasBannerCustomization = item.baseColor || (item.patterns && item.patterns.length > 0);
                    const shieldTexPromise = hasBannerCustomization
                        ? getCustomShieldTexture(Three, item.baseColor, item.patterns)
                        : loadItemTexture("textures/items/shield.png");

                    shieldTexPromise.then(tex => {
                        if (group.userData.renderId !== currentRenderId) return;
                        if (tex) {
                            mat.map = tex;
                            mat.visible = true;
                            mat.needsUpdate = true;
                        }
                    });
                    return;
                }

                if (cleanId.endsWith("_banner")) {
                    // Full 3D Minecraft Banner: 42px wooden pole, 20px crossbar, 40px hanging cloth flag
                    // In Minecraft, banners in hand face sideways (crossbar front-to-back) with pole upright
                    const bannerGroup = new Three.Group();
                    const baseColorName = item.baseColor || cleanId.replace(/_banner$/, "");

                    // 1. Pole: 2x42x2, uv [44, 0], gripped in fist (y=0) and extending upwards to y=42px
                    const poleGeom = createBoxGeometry(Three, 2, 42, 2, [44, 0, 2, 42, 2], 0, 64);
                    poleGeom.translate(0, 21 * PIXEL, 0);

                    // 2. Crossbar: 20x2x2, uv [0, 42], placed across top of pole (y=41px)
                    const barGeom = createBoxGeometry(Three, 20, 2, 2, [0, 42, 20, 2, 2], 0, 64);
                    barGeom.translate(0, 41 * PIXEL, 0);

                    // 3. Flag: 20x40x1, uv [0, 0], hanging down in front of pole with clear depth clearance (z=1.6px)
                    const flagGeom = createBoxGeometry(Three, 20, 40, 1, [0, 0, 20, 40, 1], 0, 64);
                    flagGeom.translate(0, 20 * PIXEL, 1.6 * PIXEL);

                    const woodMat = createLitMaterial({
                        transparent: true,
                        alphaTest: 0.5,
                        side: Three.FrontSide,
                        depthWrite: true,
                        visible: false
                    });
                    const flagMat = createLitMaterial({
                        color: 0xffffff,
                        transparent: true,
                        alphaTest: 0.5,
                        side: Three.FrontSide,
                        depthWrite: true,
                        polygonOffset: true,
                        polygonOffsetFactor: -1,
                        polygonOffsetUnits: -1,
                        visible: false
                    });
                    if (item.enchanted) applyGlintToMaterial(Three, flagMat, false);

                    const poleMesh = new Three.Mesh(poleGeom, woodMat);
                    const barMesh = new Three.Mesh(barGeom, woodMat);
                    const flagMesh = new Three.Mesh(flagGeom, flagMat);

                    bannerGroup.add(poleMesh);
                    bannerGroup.add(barMesh);
                    bannerGroup.add(flagMesh);

                    // Scale and orientation in player hand: authentic Minecraft 3rd-person held banner transform
                    applyMinecraftItemTransform(Three, bannerGroup, {
                        d: {
                            r: [0, 90, 0],
                            t: [0, -1.0, 0.5],
                            s: [0.25, 0.25, 0.25]
                        },
                        dl: {
                            r: [0, -90, 0],
                            t: [0, -1.0, 0.5],
                            s: [0.25, 0.25, 0.25]
                        }
                    }, isRightArm);

                    group.add(bannerGroup);

                    loadItemTexture("textures/banner/banner_base.png").then(tex => {
                        if (group.userData.renderId !== currentRenderId) return;
                        if (tex) {
                            woodMat.map = tex;
                            woodMat.visible = true;
                            woodMat.needsUpdate = true;
                        }
                    });

                    getCustomBannerTexture(Three, baseColorName, item.patterns).then(tex => {
                        if (group.userData.renderId !== currentRenderId) return;
                        if (tex) {
                            flagMat.map = tex;
                            flagMat.visible = true;
                            flagMat.needsUpdate = true;
                        }
                    });
                    return;
                }

                if (cleanId.endsWith("_head") || cleanId.endsWith("_skull")) {
                    // 3D Mini Mob Skull / Player Head held in hand
                    const headGroup = new Three.Group();

                    if (cleanId === "player_head") {
                        // Base Head (8x8x8) + Outer Hat Layer (8x8x8, inflate 0.25)
                        const baseGeom = createBoxGeometry(Three, 8, 8, 8, [0, 0, 8, 8, 8], 0, 64, 64);
                        const hatGeom = createBoxGeometry(Three, 8, 8, 8, [32, 0, 8, 8, 8], 0.25, 64, 64);
                        const mat = createLitMaterial({
                            transparent: true,
                            alphaTest: 0.5,
                            side: Three.FrontSide,
                            depthWrite: true,
                            visible: false
                        });
                        if (item.enchanted) applyGlintToMaterial(Three, mat, false);
                        headGroup.add(new Three.Mesh(baseGeom, mat));
                        headGroup.add(new Three.Mesh(hatGeom, mat));

                        headGroup.scale.set(0.5, 0.5, 0.5);
                        headGroup.position.set(
                            isRightArm ? -0.5 * PIXEL : 0.5 * PIXEL,
                            -8.5 * PIXEL,
                            1.5 * PIXEL
                        );
                        headGroup.rotation.set(
                            25 * Math.PI / 180,
                            (isRightArm ? 45 : -45) * Math.PI / 180,
                            0
                        );
                        group.add(headGroup);

                        const skinPath = (item.asset && item.asset.startsWith("http")) ? item.asset : (playerSkinUrl || "textures/items/player_head.png");
                        const loadPromise = skinPath.startsWith("http")
                            ? loadSkinTexture(skinPath).then(res => res ? res.texture : null)
                            : loadItemTexture(skinPath);
                        loadPromise.then(tex => {
                            if (group.userData.renderId !== currentRenderId) return;
                            if (tex) {
                                mat.map = tex;
                                mat.visible = true;
                                mat.needsUpdate = true;
                            }
                        });
                        return;
                    }

                    if (cleanId === "piglin_head") {
                        // Piglin Head: Head (10x8x8), Snout (4x4x1), Tusks (1x2x1), Ears (1x5x4)
                        const mat = createLitMaterial({
                            transparent: true,
                            alphaTest: 0.5,
                            side: Three.FrontSide,
                            depthWrite: true,
                            visible: false
                        });
                        if (item.enchanted) applyGlintToMaterial(Three, mat, false);

                        // Main head (10x8x8)
                        const headGeom = createBoxGeometry(Three, 10, 8, 8, [0, 0, 10, 8, 8], 0, 64, 64);
                        headGroup.add(new Three.Mesh(headGeom, mat));

                        // Snout (4x4x1)
                        const snoutGeom = createBoxGeometry(Three, 4, 4, 1, [31, 1, 4, 4, 1], 0, 64, 64);
                        const snoutMesh = new Three.Mesh(snoutGeom, mat);
                        snoutMesh.position.set(0, -2 * PIXEL, 4.5 * PIXEL);
                        headGroup.add(snoutMesh);

                        // Tusks (1x2x1 each)
                        const lTuskGeom = createBoxGeometry(Three, 1, 2, 1, [2, 4, 1, 2, 1], 0, 64, 64);
                        const lTuskMesh = new Three.Mesh(lTuskGeom, mat);
                        lTuskMesh.position.set(2.5 * PIXEL, -3 * PIXEL, 4.5 * PIXEL);
                        headGroup.add(lTuskMesh);

                        const rTuskGeom = createBoxGeometry(Three, 1, 2, 1, [2, 0, 1, 2, 1], 0, 64, 64);
                        const rTuskMesh = new Three.Mesh(rTuskGeom, mat);
                        rTuskMesh.position.set(-2.5 * PIXEL, -3 * PIXEL, 4.5 * PIXEL);
                        headGroup.add(rTuskMesh);

                        // Ears (1x5x4 each, drooping outward at 30 degrees)
                        const lEarGeom = createBoxGeometry(Three, 1, 5, 4, [51, 6, 1, 5, 4], 0, 64, 64);
                        lEarGeom.translate(0.5 * PIXEL, -2.5 * PIXEL, 0);
                        const lEarGroup = new Three.Group();
                        lEarGroup.position.set(4.5 * PIXEL, 2 * PIXEL, 0);
                        lEarGroup.rotation.z = 30 * Math.PI / 180;
                        lEarGroup.add(new Three.Mesh(lEarGeom, mat));
                        headGroup.add(lEarGroup);

                        const rEarGeom = createBoxGeometry(Three, 1, 5, 4, [39, 6, 1, 5, 4], 0, 64, 64);
                        rEarGeom.translate(-0.5 * PIXEL, -2.5 * PIXEL, 0);
                        const rEarGroup = new Three.Group();
                        rEarGroup.position.set(-4.5 * PIXEL, 2 * PIXEL, 0);
                        rEarGroup.rotation.z = -30 * Math.PI / 180;
                        rEarGroup.add(new Three.Mesh(rEarGeom, mat));
                        headGroup.add(rEarGroup);

                        headGroup.scale.set(0.5, 0.5, 0.5);
                        headGroup.position.set(
                            isRightArm ? -0.5 * PIXEL : 0.5 * PIXEL,
                            -8.5 * PIXEL,
                            1.5 * PIXEL
                        );
                        headGroup.rotation.set(
                            25 * Math.PI / 180,
                            (isRightArm ? 45 : -45) * Math.PI / 180,
                            0
                        );
                        group.add(headGroup);

                        loadItemTexture("textures/items/piglin_head.png").then(tex => {
                            if (group.userData.renderId !== currentRenderId) return;
                            if (tex) {
                                mat.map = tex;
                                mat.visible = true;
                                mat.needsUpdate = true;
                            }
                        });
                        return;
                    }

                    if (cleanId === "dragon_head") {
                        // Ender Dragon Head: Upper Head (16x16x16), Upper Lip/Snout (12x5x16), Jaw (12x4x16), Horns (2x4x6), Nostrils (2x2x4)
                        const mat = createLitMaterial({
                            transparent: true,
                            alphaTest: 0.5,
                            side: Three.FrontSide,
                            depthWrite: true,
                            visible: false
                        });
                        if (item.enchanted) applyGlintToMaterial(Three, mat, false);

                        // Upper head (16x16x16)
                        const upperHeadGeom = createBoxGeometry(Three, 16, 16, 16, [112, 30, 16, 16, 16], 0, 256, 256);
                        headGroup.add(new Three.Mesh(upperHeadGeom, mat));

                        // Upper lip / snout (12x5x16)
                        const lipGeom = createBoxGeometry(Three, 12, 5, 16, [176, 44, 12, 5, 16], 0, 256, 256);
                        const lipMesh = new Three.Mesh(lipGeom, mat);
                        lipMesh.position.set(0, -1.5 * PIXEL, 14 * PIXEL);
                        headGroup.add(lipMesh);

                        // Jaw (12x4x16)
                        const jawGeom = createBoxGeometry(Three, 12, 4, 16, [176, 65, 12, 4, 16], 0, 256, 256);
                        const jawMesh = new Three.Mesh(jawGeom, mat);
                        jawMesh.position.set(0, -6 * PIXEL, 14 * PIXEL);
                        headGroup.add(jawMesh);

                        // Horns (2x4x6 each)
                        const rHornGeom = createBoxGeometry(Three, 2, 4, 6, [0, 0, 2, 4, 6], 0, 256, 256, false);
                        const rHornMesh = new Three.Mesh(rHornGeom, mat);
                        rHornMesh.position.set(4 * PIXEL, 10 * PIXEL, -2 * PIXEL);
                        headGroup.add(rHornMesh);

                        const lHornGeom = createBoxGeometry(Three, 2, 4, 6, [0, 0, 2, 4, 6], 0, 256, 256, true);
                        const lHornMesh = new Three.Mesh(lHornGeom, mat);
                        lHornMesh.position.set(-4 * PIXEL, 10 * PIXEL, -2 * PIXEL);
                        headGroup.add(lHornMesh);

                        // Nostrils (2x2x4 each)
                        const rNostrilGeom = createBoxGeometry(Three, 2, 2, 4, [112, 0, 2, 2, 4], 0, 256, 256, false);
                        const rNostrilMesh = new Three.Mesh(rNostrilGeom, mat);
                        rNostrilMesh.position.set(4 * PIXEL, 2 * PIXEL, 20 * PIXEL);
                        headGroup.add(rNostrilMesh);

                        const lNostrilGeom = createBoxGeometry(Three, 2, 2, 4, [112, 0, 2, 2, 4], 0, 256, 256, true);
                        const lNostrilMesh = new Three.Mesh(lNostrilGeom, mat);
                        lNostrilMesh.position.set(-4 * PIXEL, 2 * PIXEL, 20 * PIXEL);
                        headGroup.add(lNostrilMesh);

                        headGroup.scale.set(0.375, 0.375, 0.375);
                        headGroup.position.set(
                            0,
                            -11.0 * PIXEL,
                            0.5 * PIXEL
                        );
                        headGroup.rotation.set(
                            90 * Math.PI / 180,
                            0,
                            0
                        );
                        group.add(headGroup);

                        loadItemTexture("textures/items/dragon_head.png").then(tex => {
                            if (group.userData.renderId !== currentRenderId) return;
                            if (tex) {
                                mat.map = tex;
                                mat.visible = true;
                                mat.needsUpdate = true;
                            }
                        });
                        return;
                    }

                    // Standard mob skulls (skeleton_skull, wither_skeleton_skull, zombie_head, creeper_head)
                    const headGeom = createBoxGeometry(Three, 8, 8, 8, [0, 0, 8, 8, 8], 0, skullTextureHeight(cleanId), 64);
                    const mat = createLitMaterial({
                        transparent: true,
                        alphaTest: 0.5,
                        side: Three.FrontSide,
                        depthWrite: true,
                        visible: false
                    });
                    if (item.enchanted) applyGlintToMaterial(Three, mat, false);
                    const headMesh = new Three.Mesh(headGeom, mat);
                    headGroup.add(headMesh);

                    headGroup.scale.set(0.5, 0.5, 0.5);
                    headGroup.position.set(
                        isRightArm ? -0.5 * PIXEL : 0.5 * PIXEL,
                        -8.5 * PIXEL,
                        1.5 * PIXEL
                    );
                    headGroup.rotation.set(
                        25 * Math.PI / 180,
                        (isRightArm ? 45 : -45) * Math.PI / 180,
                        0
                    );
                    group.add(headGroup);

                    const texPath = `textures/items/${cleanId}.png`;
                    loadItemTexture(texPath).then(tex => {
                        if (group.userData.renderId !== currentRenderId) return;
                        if (tex) {
                            mat.map = tex;
                            mat.visible = true;
                            mat.needsUpdate = true;
                        }
                    });
                    return;
                }

                if (cleanId === "chest" || cleanId.endsWith("_chest")) {
                    // Full 3D Vanilla Chest: Bottom (14x10x14), Lid (14x5x14), Lock (2x4x1)
                    const chestGroup = new Three.Group();

                    const bottomGeom = createMinecraftEntityBoxGeometry(Three, 14, 10, 14, [0, 19], 0, 64, 64, true);
                    bottomGeom.translate(0, -3.0 * PIXEL, 0);

                    const lidGeom = createMinecraftEntityBoxGeometry(Three, 14, 5, 14, [0, 0], 0, 64, 64, true);
                    lidGeom.translate(0, 3.5 * PIXEL, 0);

                    const lockGeom = createMinecraftEntityBoxGeometry(Three, 2, 4, 1, [0, 0], 0, 64, 64, true);
                    lockGeom.translate(0, 1.0 * PIXEL, 7.51 * PIXEL);

                    const mat = createLitMaterial({
                        transparent: true,
                        alphaTest: 0.5,
                        side: Three.FrontSide,
                        depthWrite: true,
                        visible: false
                    });
                    if (item.enchanted) applyGlintToMaterial(Three, mat, false);

                    chestGroup.add(new Three.Mesh(bottomGeom, mat));
                    chestGroup.add(new Three.Mesh(lidGeom, mat));
                    chestGroup.add(new Three.Mesh(lockGeom, mat));

                    const chestEntry = {
                        d: (entry && entry.d) ? entry.d : { r: [75, 315, 0], t: [0, 2.5, 0], s: [0.375, 0.375, 0.375] },
                        dl: (entry && entry.dl) ? entry.dl : null
                    };
                    applyMinecraftItemTransform(Three, chestGroup, chestEntry, isRightArm);
                    group.add(chestGroup);

                    const texName = cleanId.replace(/^waxed_/, "");
                    const primaryTex = `textures/items/${texName}.png`;
                    const fallbackTex = texName.includes("copper") ? "textures/items/copper_chest.png" : "textures/items/chest.png";

                    loadItemTexture(primaryTex, `textures/blocks/${texName}.png`, fallbackTex).then(tex => {
                        if (group.userData.renderId !== currentRenderId) return;
                        if (tex) {
                            mat.map = tex;
                            mat.visible = true;
                            mat.needsUpdate = true;
                        }
                    });
                    return;
                }

                if (cleanId === "decorated_pot") {
                    // Full 3D Vanilla Decorated Pot: Body (14x16x14), Collar (6x1x6), Flared Rim (8x3x8)
                    const potGroup = new Three.Group();

                    const bodyGeom = createBoxGeometry(Three, 14, 16, 14, [0, 0, 14, 16, 14], 0, 64, 64);
                    const collarGeom = createBoxGeometry(Three, 6, 1, 6, [0, 37, 6, 1, 6], 0.2, 64, 64);
                    collarGeom.translate(0, 8.5 * PIXEL, 0);
                    const rimGeom = createBoxGeometry(Three, 8, 3, 8, [0, 32, 8, 3, 8], -0.1, 64, 64);
                    rimGeom.translate(0, 10.5 * PIXEL, 0);

                    const mat = createLitMaterial({
                        transparent: true,
                        alphaTest: 0.5,
                        side: Three.FrontSide,
                        depthWrite: true,
                        visible: false
                    });
                    if (item.enchanted) applyGlintToMaterial(Three, mat, false);

                    potGroup.add(new Three.Mesh(bodyGeom, mat));
                    potGroup.add(new Three.Mesh(collarGeom, mat));
                    potGroup.add(new Three.Mesh(rimGeom, mat));

                    const potEntry = {
                        d: (entry && entry.d) ? entry.d : { r: [0, 90, 0], t: [0, 2, 0.5], s: [0.375, 0.375, 0.375] },
                        dl: (entry && entry.dl) ? entry.dl : null
                    };
                    applyMinecraftItemTransform(Three, potGroup, potEntry, isRightArm);
                    group.add(potGroup);

                    getDecoratedPotTexture(Three, item).then(tex => {
                        if (group.userData.renderId !== currentRenderId) return;
                        if (tex) {
                            mat.map = tex;
                            mat.visible = true;
                            mat.needsUpdate = true;
                        }
                    });
                    return;
                }

                if (cleanId.endsWith("shulker_box")) {
                    // Full 3D Vanilla Shulker Box: Lid (16x12x16, uv [0, 0]), Base (16x8x16, uv [0, 28])
                    const shulkerGroup = new Three.Group();

                    const lidGeom = createShulkerPartGeometry(Three, 16, 12, 16, [0, 0], true);
                    lidGeom.translate(0, 2.0 * PIXEL, 0);

                    const baseGeom = createShulkerPartGeometry(Three, 16, 8, 16, [0, 28], false);
                    baseGeom.translate(0, -4.0 * PIXEL, 0);

                    const mat = createLitMaterial({
                        transparent: true,
                        alphaTest: 0.5,
                        side: Three.FrontSide,
                        depthWrite: true,
                        visible: false
                    });
                    if (item.enchanted) applyGlintToMaterial(Three, mat, false);

                    shulkerGroup.add(new Three.Mesh(lidGeom, mat));
                    shulkerGroup.add(new Three.Mesh(baseGeom, mat));

                    const shulkerEntry = {
                        d: (entry && entry.d) ? entry.d : { r: [75, 315, 0], t: [0, 2.5, 0], s: [0.375, 0.375, 0.375] },
                        dl: (entry && entry.dl) ? entry.dl : null
                    };
                    applyMinecraftItemTransform(Three, shulkerGroup, shulkerEntry, isRightArm);
                    group.add(shulkerGroup);

                    loadItemTexture(`textures/shulker/${cleanId}.png`, `textures/items/${cleanId}.png`, `textures/blocks/${cleanId}.png`).then(tex => {
                        if (group.userData.renderId !== currentRenderId) return;
                        if (tex) {
                            mat.map = tex;
                            mat.visible = true;
                            mat.needsUpdate = true;
                        }
                    });
                    return;
                }

                if (cleanId === "conduit") {
                    // Authentic 3D Conduit Shell (6x6x6, uv [0, 0] on 32x16 texture)
                    const conduitGroup = new Three.Group();
                    const conduitGeom = createMinecraftEntityBoxGeometry(Three, 6, 6, 6, [0, 0], 0, 16, 32);
                    const mat = createLitMaterial({
                        transparent: true,
                        alphaTest: 0.5,
                        side: Three.FrontSide,
                        depthWrite: true,
                        visible: false
                    });
                    if (item.enchanted) applyGlintToMaterial(Three, mat, false);
                    conduitGroup.add(new Three.Mesh(conduitGeom, mat));

                    const conduitEntry = {
                        d: (entry && entry.d) ? entry.d : { r: [75, 315, 0], t: [0, 2.5, 0], s: [0.5, 0.5, 0.5] },
                        dl: (entry && entry.dl) ? entry.dl : null
                    };
                    applyMinecraftItemTransform(Three, conduitGroup, conduitEntry, isRightArm);
                    group.add(conduitGroup);

                    loadItemTexture("textures/entity/conduit/base.png").then(tex => {
                        if (group.userData.renderId !== currentRenderId) return;
                        if (tex) {
                            mat.map = tex;
                            mat.visible = true;
                            mat.needsUpdate = true;
                        }
                    });
                    return;
                }

                if (cleanId === "trident") {
                    const mat = createLitMaterial({
                        forceSinglePass: true,
                        transparent: true,
                        alphaTest: 0.5,
                        side: Three.DoubleSide,
                        depthWrite: true,
                        visible: false
                    });
                    if (item.enchanted) applyGlintToMaterial(Three, mat, false);

                    // The boxes of TridentModel
                    const boxes = [
                        [-0.5, 2, -0.5, 1, 25, 1, 0, 6], [-1.5, 0, -0.5, 3, 2, 1, 4, 0], [-2.5, -3, -0.5, 1, 4, 1, 4, 3],
                        [-0.5, -4, -0.5, 1, 4, 1, 0, 0], [1.5, -3, -0.5, 1, 4, 1, 4, 3, 1, 4, 1, 1]
                    ];
                    addSpecialItemModel(Three, group, createVanillaGeometry(Three, boxes, 32, 32), mat, entry, isRightArm);

                    loadItemTexture("textures/entity/trident/trident.png").then(tex => {
                        if (group.userData.renderId !== currentRenderId) return;
                        if (tex) {
                            mat.map = tex;
                            mat.visible = true;
                            mat.needsUpdate = true;
                        }
                    });
                    return;
                }

                if (cleanId.includes("copper_golem_statue")) {
                    // Full 3D Copper Golem Statue: Body, Head, Nose, Rod, Arms, Legs matching official Model
                    const statueGroup = new Three.Group();

                    const bodyGeom = createBoxGeometry(Three, 8, 6, 6, [0, 15], 0, 64, 64);
                    bodyGeom.translate(0, -3.0 * PIXEL, 0);

                    const headGeom = createBoxGeometry(Three, 8, 5, 10, [0, 0], 0.015, 64, 64);
                    headGeom.translate(0, 2.5 * PIXEL, 1.0 * PIXEL);

                    const noseGeom = createBoxGeometry(Three, 2, 3, 2, [56, 0], 0, 64, 64);
                    noseGeom.translate(0, 1.5 * PIXEL, 6.0 * PIXEL);

                    const rodLowerGeom = createBoxGeometry(Three, 2, 4, 2, [37, 8], 0, 64, 64);
                    rodLowerGeom.translate(0, 7.0 * PIXEL, 1.0 * PIXEL);

                    const rodBulbGeom = createBoxGeometry(Three, 4, 4, 4, [37, 0], 0, 64, 64);
                    rodBulbGeom.translate(0, 11.0 * PIXEL, 1.0 * PIXEL);

                    const rArmGeom = createBoxGeometry(Three, 3, 10, 4, [36, 16], 0, 64, 64);
                    rArmGeom.translate(-5.5 * PIXEL, -5.0 * PIXEL, 0);

                    const lArmGeom = createBoxGeometry(Three, 3, 10, 4, [50, 16], 0, 64, 64);
                    lArmGeom.translate(5.5 * PIXEL, -5.0 * PIXEL, 0);

                    const rLegGeom = createBoxGeometry(Three, 4, 5, 4, [0, 27], 0, 64, 64);
                    rLegGeom.translate(-2.0 * PIXEL, -8.5 * PIXEL, 0);

                    const lLegGeom = createBoxGeometry(Three, 4, 5, 4, [16, 27], 0, 64, 64);
                    lLegGeom.translate(2.0 * PIXEL, -8.5 * PIXEL, 0);

                    const mat = createLitMaterial({
                        transparent: true,
                        alphaTest: 0.5,
                        side: Three.FrontSide,
                        depthWrite: true,
                        visible: false
                    });
                    if (item.enchanted) applyGlintToMaterial(Three, mat, false);

                    statueGroup.add(new Three.Mesh(bodyGeom, mat));
                    statueGroup.add(new Three.Mesh(headGeom, mat));
                    statueGroup.add(new Three.Mesh(noseGeom, mat));
                    statueGroup.add(new Three.Mesh(rodLowerGeom, mat));
                    statueGroup.add(new Three.Mesh(rodBulbGeom, mat));
                    statueGroup.add(new Three.Mesh(rArmGeom, mat));
                    statueGroup.add(new Three.Mesh(lArmGeom, mat));
                    statueGroup.add(new Three.Mesh(rLegGeom, mat));
                    statueGroup.add(new Three.Mesh(lLegGeom, mat));

                    applyMinecraftItemTransform(Three, statueGroup, entry, isRightArm);
                    group.add(statueGroup);

                    let entityBase = "copper_golem";
                    if (cleanId.includes("oxidized")) entityBase = "copper_golem_oxidized";
                    else if (cleanId.includes("weathered")) entityBase = "copper_golem_weathered";
                    else if (cleanId.includes("exposed")) entityBase = "copper_golem_exposed";

                    loadItemTexture(`textures/entity/copper_golem/${entityBase}.png`).then(tex => {
                        if (group.userData.renderId !== currentRenderId) return;
                        if (tex) {
                            mat.map = tex;
                            mat.visible = true;
                            mat.needsUpdate = true;
                        }
                    });
                    return;
                }

                if (cleanId === "potion" || cleanId === "splash_potion" || cleanId === "lingering_potion" || cleanId === "tipped_arrow") {
                    getPotionOrArrowCanvas(cleanId, item.color).then(canvas => {
                        if (group.userData.renderId !== currentRenderId) return;
                        if (canvas) {
                            const geom = getOrCreateExtrudedGeometry(Three, canvas, `${cleanId}_potion_${item.color || "default"}`);
                            const tex = new Three.CanvasTexture(canvas);
                            tex.userData.isDynamic = true;
                            configureTexture(tex);
                            const mat = createLitMaterial({
                                map: tex,
                                forceSinglePass: true,
                                transparent: true,
                                alphaTest: 0.5,
                                side: Three.DoubleSide,
                                depthWrite: true
                            });
                            if (item.enchanted) applyGlintToMaterial(Three, mat, false);
                            const mesh = new Three.Mesh(geom, mat);
                            applyMinecraftItemTransform(Three, mesh, entry, isRightArm);
                            group.add(mesh);
                        }
                    });
                    return;
                }

                if (entry.t === "model" && entry.elements && entry.elements.length > 0) {
                    // 3D Block Model (elements cuboids)
                    const blockGroup = new Three.Group();
                    renderVanillaElementModel(Three, blockGroup, entry.elements, currentRenderId, group, item.enchanted);
                    applyMinecraftItemTransform(Three, blockGroup, entry, isRightArm);
                    group.add(blockGroup);
                } else {
                    const isLeather = cleanId.startsWith("leather_") || cleanId === "leather_horse_armor";
                    const activeColor = (item.color !== null && item.color !== undefined) ? item.color : (isLeather ? 0xa06540 : null);

                    const trim = /_(helmet|chestplate|leggings|boots)$/.test(cleanId) ? item.trim : null;
                    if (activeColor !== null || trim) {
                        // Dyed or trimmed 2D item (e.g. leather armor held in hand)
                        getLayeredItemCanvas(cleanId, activeColor, trim, item.asset).then(canvas => {
                            if (group.userData.renderId !== currentRenderId) return;
                            if (canvas) {
                                const geom = getOrCreateExtrudedGeometry(Three, canvas, `${cleanId}_dyed_${activeColor}_${Boolean(trim)}`);
                                const tex = new Three.CanvasTexture(canvas);
                                tex.userData.isDynamic = true;
                                configureTexture(tex);
                                const mat = createLitMaterial({
                                    map: tex,
                                    forceSinglePass: true,
                                    transparent: true,
                                    alphaTest: 0.5,
                                    side: Three.DoubleSide,
                                    depthWrite: true
                                });
                                if (item.enchanted) applyGlintToMaterial(Three, mat, false);
                                const mesh = new Three.Mesh(geom, mat);
                                applyMinecraftItemTransform(Three, mesh, entry, isRightArm);
                                group.add(mesh);
                            }
                        });
                    } else {
                        // 2D Extruded Item / Tool / Bow / Crossbow (official Minecraft display transforms)
                        let activeTex = entry.tex;
                        const isDynamicItem = (cleanId === "clock" || cleanId === "compass" || cleanId === "recovery_compass");
                        let initialFrame = -1;
                        if (isDynamicItem) {
                            preloadDynamicTextures(cleanId, cleanId === "clock" ? 64 : 32);
                            if (cleanId === "clock") {
                                const worldTime = instance?.data?.worldTime;
                                if (worldTime !== null && worldTime !== undefined) {
                                    const timeFraction = (((worldTime - 6000) % 24000 + 24000) % 24000) / 24000;
                                    initialFrame = Math.floor(timeFraction * 64 + 0.5) % 64;
                                } else {
                                    initialFrame = Math.floor((performance.now() / 100) % 64);
                                }
                            } else {
                                const handItem = itemInArm(instance?.data || {}, isRightArm);
                                const angle = handItem?.targetAngle ?? item.targetAngle;
                                if (typeof angle === "number" && instance) {
                                    const visY = (((instance.track.yaw || 0) / 360) % 1 + 1) % 1;
                                    const rot = ((0.75 - visY + angle / 64) % 1 + 1) % 1;
                                    initialFrame = (16 + Math.round(rot * 32)) % 32;
                                } else {
                                    initialFrame = Math.floor((performance.now() / 80) % 32);
                                }
                            }
                            if (initialFrame >= 0) {
                                const frameStr = String(initialFrame).padStart(2, "0");
                                activeTex = `textures/items/${cleanId}_${frameStr}.png`;
                            }
                        }

                        loadItemTexture(activeTex, entry.tex, `textures/blocks/${cleanId}.png`).then(tex => {
                            if (group.userData.renderId !== currentRenderId) return;
                            if (tex && tex.image) {
                                const geom = getOrCreateExtrudedGeometry(Three, tex.image, entry.tex);
                                const tintHex = getTextureTintColor(entry.tex || cleanId);
                                const isTranslucent = cleanId.includes("glass") || (entry.tex && (entry.tex.includes("glass") || entry.tex.includes("ice") || entry.tex.includes("water")));
                                const mat = createLitMaterial({
                                    color: tintHex !== null ? tintHex : 0xffffff,
                                    map: tex,
                                    forceSinglePass: !isTranslucent,
                                    transparent: true,
                                    alphaTest: isTranslucent ? 0.05 : 0.5,
                                    side: Three.DoubleSide,
                                    depthWrite: true
                                });
                                if (item.enchanted) applyGlintToMaterial(Three, mat, false);
                                const mesh = new Three.Mesh(geom, mat);
                                applyMinecraftItemTransform(Three, mesh, entry, isRightArm);
                                group.add(mesh);

                                if (isDynamicItem && instance) {
                                    if (!instance.dynamicHeldItems) instance.dynamicHeldItems = [];
                                    instance.dynamicHeldItems.push({
                                        type: cleanId,
                                        mesh: mesh,
                                        mat: mat,
                                        item: item,
                                        isRightArm: isRightArm,
                                        lastFrame: initialFrame
                                    });
                                }
                            }
                        });
                    }
                }
            });
        }

        function updateEquipment(instance, equipment) {
            if (!instance.parts || !instance.parts.equipGroups) return;
            const groups = instance.parts.equipGroups;

            // Clear all equipment groups
            clearEquipment(groups);
            instance.dynamicHeldItems = [];
            instance.elytraWings = null;
            instance.cape = null;
            instance.shoulderParrots = [];
            instance.heldItems = [];

            equipment ||= {};

            function createArmorMat(asset, isLeggings, color, isEnchanted) {
                const mat = createLitMaterial({
                    // Without this, transparent materials with two sides are drawn twice and updated every time, which is very slow
                    forceSinglePass: true,
                    transparent: true,
                    alphaTest: 0.5,
                    side: Three.DoubleSide,
                    depthWrite: true,
                    polygonOffset: true,
                    polygonOffsetFactor: isLeggings ? -2 : -3,
                    polygonOffsetUnits: isLeggings ? -2 : -3,
                    visible: false // until the texture is loaded, so a missing one does not show as a white box
                });
                if (asset === "leather" && (color === null || color === undefined)) {
                    color = 0xA06540;
                }
                if (color !== null && color !== undefined) {
                    mat.color.setHex(color);
                }
                loadArmorTexture(asset, isLeggings).then(tex => {
                    if (tex) {
                        mat.map = tex;
                        mat.visible = true;
                        mat.needsUpdate = true;
                    }
                });
                if (isEnchanted) {
                    applyGlintToMaterial(Three, mat, true);
                }
                return mat;
            }

            /** For a second layer on the armor. A higher level is further outside. */
            function createArmorOverlayMat(texture, level, isLeggings, isEnchanted) {
                const mat = createLitMaterial({
                    forceSinglePass: true,
                    transparent: true,
                    alphaTest: 0.5,
                    side: Three.DoubleSide,
                    depthWrite: true,
                    polygonOffset: true,
                    polygonOffsetFactor: (isLeggings ? -2 : -3) - level * 0.2,
                    polygonOffsetUnits: (isLeggings ? -2 : -3) - level * 0.2,
                    visible: false
                });
                texture.then(tex => {
                    if (tex) {
                        mat.map = tex;
                        mat.visible = true;
                        mat.needsUpdate = true;
                    }
                });
                if (isEnchanted) {
                    applyGlintToMaterial(Three, mat, true);
                }
                return mat;
            }

            function addArmor(slot, item) {
                const isLeggings = slot === "LEGS";
                const mats = [createArmorMat(item.asset, isLeggings, item.color, item.enchanted)];
                if (item.asset === "leather") {
                    mats.push(createArmorOverlayMat(loadArmorTexture("leather", isLeggings, true), 1, isLeggings, item.enchanted));
                }
                if (item.trim) {
                    mats.push(createArmorOverlayMat(loadTrimTexture(item.trim, item.asset, isLeggings), 2, isLeggings, item.enchanted));
                }
                for (const mat of mats) {
                    const armorParts = {};
                    createVanillaLayer(Three, `PLAYER_ARMOR_${slot}`, mat, armorParts);
                    for (const name of PLAYER_PARTS) {
                        if (name === "root" || !armorParts[name]) continue;
                        const [part] = armorParts[name];
                        part.position.set(0, 0, 0); // the part of the player is already there
                        groups[`vanilla_${name}`].add(part);
                    }
                }
            }

            // 1. HELMET / WORN HEADS
            if (equipment.head && equipment.head.id) {
                const headCleanId = equipment.head.id.replace(/^minecraft:/, "");
                if (headCleanId === "piglin_head") {
                    const mat = createLitMaterial({
                        transparent: true,
                        alphaTest: 0.5,
                        side: Three.FrontSide,
                        depthWrite: true,
                        visible: false
                    });
                    if (equipment.head.enchanted) applyGlintToMaterial(Three, mat, true);

                    const piglinGroup = new Three.Group();
                    const headGeom = createBoxGeometry(Three, 10, 8, 8, [0, 0, 10, 8, 8], 0.1, 64, 64);
                    piglinGroup.add(new Three.Mesh(headGeom, mat));

                    const snoutGeom = createBoxGeometry(Three, 4, 4, 1, [31, 1, 4, 4, 1], 0.1, 64, 64);
                    const snoutMesh = new Three.Mesh(snoutGeom, mat);
                    snoutMesh.position.set(0, -2 * PIXEL, 4.5 * PIXEL);
                    piglinGroup.add(snoutMesh);

                    const lTuskGeom = createBoxGeometry(Three, 1, 2, 1, [2, 4, 1, 2, 1], 0, 64, 64);
                    const lTuskMesh = new Three.Mesh(lTuskGeom, mat);
                    lTuskMesh.position.set(2.5 * PIXEL, -3 * PIXEL, 4.5 * PIXEL);
                    piglinGroup.add(lTuskMesh);

                    const rTuskGeom = createBoxGeometry(Three, 1, 2, 1, [2, 0, 1, 2, 1], 0, 64, 64);
                    const rTuskMesh = new Three.Mesh(rTuskGeom, mat);
                    rTuskMesh.position.set(-2.5 * PIXEL, -3 * PIXEL, 4.5 * PIXEL);
                    piglinGroup.add(rTuskMesh);

                    // Ears drooping outward at 30 degrees
                    const lEarGeom = createBoxGeometry(Three, 1, 5, 4, [51, 6, 1, 5, 4], 0, 64, 64);
                    lEarGeom.translate(0.5 * PIXEL, -2.5 * PIXEL, 0);
                    const lEarGroup = new Three.Group();
                    lEarGroup.position.set(4.5 * PIXEL, 2 * PIXEL, 0);
                    lEarGroup.rotation.z = 30 * Math.PI / 180;
                    lEarGroup.add(new Three.Mesh(lEarGeom, mat));
                    piglinGroup.add(lEarGroup);

                    const rEarGeom = createBoxGeometry(Three, 1, 5, 4, [39, 6, 1, 5, 4], 0, 64, 64);
                    rEarGeom.translate(-0.5 * PIXEL, -2.5 * PIXEL, 0);
                    const rEarGroup = new Three.Group();
                    rEarGroup.position.set(-4.5 * PIXEL, 2 * PIXEL, 0);
                    rEarGroup.rotation.z = -30 * Math.PI / 180;
                    rEarGroup.add(new Three.Mesh(rEarGeom, mat));
                    piglinGroup.add(rEarGroup);

                    piglinGroup.position.set(0, 4 * PIXEL, 0);
                    groups.head.add(piglinGroup);

                    loadItemTexture("textures/items/piglin_head.png").then(tex => {
                        if (tex) {
                            mat.map = tex;
                            mat.visible = true;
                            mat.needsUpdate = true;
                        }
                    });
                } else if (headCleanId === "dragon_head") {
                    const mat = createLitMaterial({
                        transparent: true,
                        alphaTest: 0.5,
                        side: Three.FrontSide,
                        depthWrite: true,
                        visible: false
                    });
                    if (equipment.head.enchanted) applyGlintToMaterial(Three, mat, true);

                    const dragonGroup = new Three.Group();
                    const upperHeadGeom = createBoxGeometry(Three, 16, 16, 16, [112, 30, 16, 16, 16], 0, 256, 256);
                    dragonGroup.add(new Three.Mesh(upperHeadGeom, mat));

                    const lipGeom = createBoxGeometry(Three, 12, 5, 16, [176, 44, 12, 5, 16], 0, 256, 256);
                    const lipMesh = new Three.Mesh(lipGeom, mat);
                    lipMesh.position.set(0, -1.5 * PIXEL, 14 * PIXEL);
                    dragonGroup.add(lipMesh);

                    const jawGeom = createBoxGeometry(Three, 12, 4, 16, [176, 65, 12, 4, 16], 0, 256, 256);
                    const jawMesh = new Three.Mesh(jawGeom, mat);
                    jawMesh.position.set(0, -6 * PIXEL, 14 * PIXEL);
                    dragonGroup.add(jawMesh);

                    const rHornGeom = createBoxGeometry(Three, 2, 4, 6, [0, 0, 2, 4, 6], 0, 256, 256, false);
                    const rHornMesh = new Three.Mesh(rHornGeom, mat);
                    rHornMesh.position.set(4 * PIXEL, 10 * PIXEL, -2 * PIXEL);
                    dragonGroup.add(rHornMesh);

                    const lHornGeom = createBoxGeometry(Three, 2, 4, 6, [0, 0, 2, 4, 6], 0, 256, 256, true);
                    const lHornMesh = new Three.Mesh(lHornGeom, mat);
                    lHornMesh.position.set(-4 * PIXEL, 10 * PIXEL, -2 * PIXEL);
                    dragonGroup.add(lHornMesh);

                    const rNostrilGeom = createBoxGeometry(Three, 2, 2, 4, [112, 0, 2, 2, 4], 0, 256, 256, false);
                    const rNostrilMesh = new Three.Mesh(rNostrilGeom, mat);
                    rNostrilMesh.position.set(4 * PIXEL, 2 * PIXEL, 20 * PIXEL);
                    dragonGroup.add(rNostrilMesh);

                    const lNostrilGeom = createBoxGeometry(Three, 2, 2, 4, [112, 0, 2, 2, 4], 0, 256, 256, true);
                    const lNostrilMesh = new Three.Mesh(lNostrilGeom, mat);
                    lNostrilMesh.position.set(-4 * PIXEL, 2 * PIXEL, 20 * PIXEL);
                    dragonGroup.add(lNostrilMesh);

                    dragonGroup.scale.set(0.75, 0.75, 0.75);
                    dragonGroup.position.set(0, 4 * PIXEL, -2 * PIXEL);
                    groups.head.add(dragonGroup);

                    loadItemTexture("textures/items/dragon_head.png").then(tex => {
                        if (tex) {
                            mat.map = tex;
                            mat.visible = true;
                            mat.needsUpdate = true;
                        }
                    });
                } else if (headCleanId.endsWith("_head") || headCleanId.endsWith("_skull")) {
                    // Player heads and the remaining mob heads, 1.1875x the size of the player's head like in vanilla
                    const mat = createLitMaterial({
                        transparent: true,
                        alphaTest: 0.5,
                        side: Three.FrontSide,
                        depthWrite: true,
                        visible: false
                    });
                    if (equipment.head.enchanted) applyGlintToMaterial(Three, mat, true);

                    const skullGroup = new Three.Group();
                    skullGroup.add(new Three.Mesh(createBoxGeometry(Three, 8, 8, 8, [0, 0, 8, 8, 8], 0, skullTextureHeight(headCleanId), 64), mat));
                    if (headCleanId === "player_head") {
                        skullGroup.add(new Three.Mesh(createBoxGeometry(Three, 8, 8, 8, [32, 0, 8, 8, 8], 0.25, 64, 64), mat));
                    }
                    skullGroup.scale.set(1.1875, 1.1875, 1.1875);
                    skullGroup.position.set(0, 4 * PIXEL, 0);
                    groups.head.add(skullGroup);

                    const skinUrl = equipment.head.asset;
                    const texPromise = (headCleanId === "player_head" && skinUrl?.startsWith("http"))
                        ? loadSkinTexture(skinUrl).then(res => res ? res.texture : null)
                        : loadItemTexture(`textures/items/${headCleanId}.png`);
                    texPromise.then(tex => {
                        if (tex) {
                            mat.map = tex;
                            mat.visible = true;
                            mat.needsUpdate = true;
                        }
                    });
                } else if (!equipment.head.asset) {
                    // Blocks without an armor texture (e.g. carved pumpkin) are worn as a 10px block facing forward
                    const elements = itemRegistry[headCleanId]?.elements;
                    if (elements) {
                        const blockGroup = new Three.Group();
                        renderVanillaElementModel(Three, blockGroup, elements, groups.head.userData.renderId, groups.head, equipment.head.enchanted);
                        blockGroup.scale.set(0.625, 0.625, 0.625);
                        blockGroup.position.set(0, 4 * PIXEL, 0);
                        blockGroup.rotation.y = Math.PI;
                        groups.head.add(blockGroup);
                    }
                } else {
                    addArmor("HEAD", equipment.head);
                }
            }

            const { leftParrot, rightParrot } = instance.data || {};
            for (const [variant, side] of [[leftParrot, 1], [rightParrot, -1]]) {
                if (!variant) continue;
                const parrot = createShoulderParrot(Three, variant, side);
                instance.shoulderParrots.push(parrot);
                groups.vanilla_root.add(parrot.holder);
            }

            // 2. CHESTPLATE / ELYTRA / CAPE
            const { cape, elytra } = instance.data || {};
            const hasElytra = equipment.chest?.asset === "elytra" || Boolean(equipment.chest?.id?.includes("elytra"));
            if (cape && !hasElytra) {
                instance.cape = createCape(Three, cape, Boolean(equipment.chest?.asset));
                groups.vanilla_root.add(instance.cape.holder);
            }
            if (equipment.chest && equipment.chest.asset) {
                if (hasElytra) {
                    const mat = createLitMaterial({
                        forceSinglePass: true,
                        transparent: true,
                        alphaTest: 0.1,
                        side: Three.DoubleSide,
                        depthWrite: true, // otherwise armor behind the wings is drawn over them, depending on the angle
                        visible: false
                    });
                    if (equipment.chest.enchanted) {
                        applyGlintToMaterial(Three, mat, true);
                    }
                    // Players can have their own elytra, otherwise it looks like their cape
                    const ownTexture = elytra || cape ? loadCapeTexture(elytra || cape) : Promise.resolve(null);
                    ownTexture.then(tex => tex || loadItemTexture("textures/armor/wings/elytra.png")).then(tex => {
                        if (tex) {
                            mat.map = tex;
                            mat.visible = true;
                            mat.needsUpdate = true;
                        }
                    });

                    const wings = {};
                    const wingsRoot = createVanillaLayer(Three, "ELYTRA", mat, wings);
                    wingsRoot.position.z = 2 * PIXEL;
                    groups.vanilla_root.add(wingsRoot);
                    instance.elytraWings = { left: wings.left_wing[0], right: wings.right_wing[0] };
                } else {
                    addArmor("CHEST", equipment.chest);
                }
            }

            // 3. LEGGINGS
            if (equipment.legs && equipment.legs.asset) addArmor("LEGS", equipment.legs);

            // 4. BOOTS
            if (equipment.feet && equipment.feet.asset) addArmor("FEET", equipment.feet);

            // 5. HANDS
            for (const isRight of [true, false]) {
                const item = itemInArm(instance.data || {}, isRight);
                if (item?.id) createHeldItem(instance, item, isRight);
            }
        }

        // ==========================================
        // RIDEABLE VEHICLE & MOUNT MODELS
        // ==========================================
        const vehicleTextureCache = new Map();

        function loadVehicleTexture(path) {
            if (vehicleTextureCache.has(path)) return vehicleTextureCache.get(path);
            const promise = loadImage(`assets/bluemap-players-and-mounts/${path}`).then(img => img ? createTexture(img) : null);
            vehicleTextureCache.set(path, promise);
            return promise;
        }

        function createChestMesh(Three) {
            const group = new Three.Group();
            const { mat: chestMat } = createMountMaterial(Three, "textures/blocks/chest.png");

            // Minecraft Chest: Base 14x10x14 at [0, 19], Lid 14x5x14 at [0, 0], Lock 2x4x1 at [0, 0]
            const bottomGeom = createMinecraftEntityBoxGeometry(Three, 14, 10, 14, [0, 19], 0, 64, 64, true);
            bottomGeom.translate(0, -3.0 * PIXEL, 0);

            const lidGeom = createMinecraftEntityBoxGeometry(Three, 14, 5, 14, [0, 0], 0, 64, 64, true);
            lidGeom.translate(0, 3.5 * PIXEL, 0);

            const lockGeom = createMinecraftEntityBoxGeometry(Three, 2, 4, 1, [0, 0], 0, 64, 64, true);
            lockGeom.translate(0, 1.0 * PIXEL, 7.51 * PIXEL);

            group.add(new Three.Mesh(bottomGeom, chestMat));
            group.add(new Three.Mesh(lidGeom, chestMat));
            group.add(new Three.Mesh(lockGeom, chestMat));

            return group;
        }

        function createCushionMesh(Three, color = "white") {
            const { mat } = createMountMaterial(Three, `textures/entity/cushion/${(color || "white").toLowerCase()}_cushion.png`, "textures/entity/cushion/white_cushion.png");
            // From vanilla's model space to ours, like in CushionRenderer
            const model = createVanillaLayer(Three, "CUSHION", mat, {});
            const container = new Three.Group();
            container.position.y = 4 * PIXEL;
            container.rotation.z = Math.PI;
            container.add(model);
            const root = new Three.Group();
            root.add(container);
            return { root };
        }

        // The hopper item is a flat icon, so its block model is not part of the item registry
        const hopperFaces = (tex, directions) => Object.fromEntries(directions.map(d => [d, { tex: `textures/blocks/hopper_${tex}.png` }]));
        const HOPPER_SIDES = ["north", "south", "west", "east"];
        const HOPPER_ELEMENTS = [
            { from: [0, 10, 0], to: [16, 11, 16], faces: { ...hopperFaces("inside", ["down", "up"]), ...hopperFaces("outside", HOPPER_SIDES) } },
            { from: [0, 11, 0], to: [2, 16, 16], faces: { ...hopperFaces("top", ["up"]), ...hopperFaces("outside", HOPPER_SIDES) } },
            { from: [14, 11, 0], to: [16, 16, 16], faces: { ...hopperFaces("top", ["up"]), ...hopperFaces("outside", HOPPER_SIDES) } },
            { from: [2, 11, 0], to: [14, 16, 2], faces: { ...hopperFaces("top", ["up"]), ...hopperFaces("outside", ["north", "south"]) } },
            { from: [2, 11, 14], to: [14, 16, 16], faces: { ...hopperFaces("top", ["up"]), ...hopperFaces("outside", ["north", "south"]) } },
            { from: [4, 4, 4], to: [12, 10, 12], faces: { ...hopperFaces("inside", ["down"]), ...hopperFaces("outside", HOPPER_SIDES) } },
            { from: [6, 0, 6], to: [10, 4, 10], faces: { ...hopperFaces("inside", ["down"]), ...hopperFaces("outside", HOPPER_SIDES) } }
        ];

        // The block inside a minecart, with the size and height of vanilla's AbstractMinecartRenderer
        function createMinecartContents(Three, block) {
            const group = new Three.Group();
            const isLit = block.endsWith("_lit");
            const blockId = block.replace(/_lit$/, "");
            const displayOffset = blockId === "hopper" ? 1 : 6;
            group.scale.setScalar(0.75);
            group.position.set(0, (12 + (displayOffset - 8) * 0.75) * PIXEL, 0);
            group.rotation.y = Math.PI; // the front of the block faces the same way as the chest

            registryPromise.then(registry => {
                let elements = blockId === "hopper" ? HOPPER_ELEMENTS : registry[blockId]?.elements;
                if (!elements) return;
                if (isLit) {
                    elements = JSON.parse(JSON.stringify(elements).replaceAll(`${blockId}_front.png`, `${blockId}_front_on.png`));
                }
                renderVanillaElementModel(Three, group, elements, group.userData.renderId, group);
            });
            return group;
        }

        function createMinecartMesh(Three, isChest = false, block = null) {
            const root = new Three.Group();
            // Slopes turn the cart around its middle
            const slope = new Three.Group();
            slope.position.y = 6 * PIXEL;
            root.add(slope);
            const group = new Three.Group();
            group.position.y = -6 * PIXEL;
            slope.add(group);
            const { mat } = createMountMaterial(Three, "textures/entity/minecart/minecart.png");
            // From vanilla's model space to ours, like in AbstractMinecartRenderer
            const cart = new Three.Group();
            cart.position.y = 6 * PIXEL;
            cart.rotation.set(0, HALF_PI, Math.PI, "YXZ");
            cart.add(createVanillaLayer(Three, "MINECART", mat, {}));
            group.add(cart);

            if (isChest) {
                const chestMesh = createChestMesh(Three);
                chestMesh.position.set(0, 12 * PIXEL, 0); // vanilla height, see createMinecartContents
                chestMesh.scale.set(0.75, 0.75, 0.75);
                group.add(chestMesh);
            } else if (block) {
                group.add(createMinecartContents(Three, block));
            }

            return { root, slope };
        }

        // Adds a box of a vanilla model, in vanilla's model space (y points down) and with the corners and texture layout of ModelPart.Cube.
        // The texture size can differ from the size of the box, because vanilla inflates some boxes.
        function addVanillaBox(target, [x, y, z, dx, dy, dz, u, v, w = dx, h = dy, d = dz, mirror = 0, faceMask = 63], texWidth, texHeight) {
            const [x0, x1] = mirror ? [x + dx, x] : [x, x + dx];
            const y1 = y + dy, z1 = z + dz;
            const c = [[x0, y, z], [x1, y, z], [x1, y1, z], [x0, y1, z], [x0, y, z1], [x1, y, z1], [x1, y1, z1], [x0, y1, z1]];
            const faces = [
                // corners, u0, v0, u1, v1
                [[5, 4, 0, 1], u + d, v, u + d + w, v + d],
                [[2, 3, 7, 6], u + d + w, v + d, u + d + 2 * w, v],
                [[0, 4, 7, 3], u, v + d, u + d, v + d + h],
                [[1, 0, 3, 2], u + d, v + d, u + d + w, v + d + h],
                [[5, 1, 2, 6], u + d + w, v + d, u + 2 * d + w, v + d + h],
                [[4, 5, 6, 7], u + 2 * d + w, v + d, u + 2 * d + 2 * w, v + d + h]
            ];
            faces.forEach(([corners, u0, v0, u1, v1], face) => {
                if (!(faceMask >> face & 1)) return;
                // Stay slightly inside of the texture region, so the pixels next to it don't bleed in
                const eu = 0.02, ev = 0.02 * Math.sign(v1 - v0);
                const uv = [[u1 - eu, v0 + ev], [u0 + eu, v0 + ev], [u0 + eu, v1 - ev], [u1 - eu, v1 - ev]];
                const first = target.positions.length / 3;
                corners.forEach((corner, k) => {
                    target.positions.push(...c[corner].map(value => value * PIXEL));
                    target.uvs.push(uv[k][0] / texWidth, 1 - uv[k][1] / texHeight);
                });
                target.indices.push(...(mirror ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3]).map(index => first + index));
            });
        }

        function createVanillaGeometry(Three, boxes, texWidth, texHeight) {
            const target = { positions: [], uvs: [], indices: [] };
            boxes.forEach(box => addVanillaBox(target, box, texWidth, texHeight));
            const geometry = new Three.BufferGeometry();
            geometry.setAttribute("position", new Three.Float32BufferAttribute(target.positions, 3));
            geometry.setAttribute("uv", new Three.Float32BufferAttribute(target.uvs, 2));
            geometry.setIndex(target.indices);
            geometry.computeVertexNormals(); // for the light
            return geometry;
        }

        // The entity models of vanilla (layers of net.minecraft.client.model.geom.ModelLayers) in their resting pose.
        // Generated by scratch/export_entity_models, don't edit by hand.
        // t: texture size, r: root part. Parts: p: x, y, z, xRot, yRot, zRot, scale (missing values are 0, the scale is 1),
        // b: boxes for addVanillaBox, c: child parts. A name instead of a model means that both are the same.
        const VANILLA_MODELS = {
            HORSE: {"t":[64,64],"r":{"p":[0,-2.4016,0,0,0,0,1.1],"c":{"right_front_leg":{"p":[-4,14,-10],"b":[[-1,-1.01,-1.9,4,11,4,48,21,4,11,4]]},"right_hind_leg":{"p":[-4,14,7],"b":[[-1,-1.01,-1,4,11,4,48,21,4,11,4]]},"head_parts":{"p":[0,4,-12,0.5236],"b":[[-2.05,-6,-2,4,12,7,0,35,4,12,7]],"c":{"head":{"b":[[-3,-11,-2,6,5,7,0,13,6,5,7]],"c":{"right_ear":{"b":[[-2.549,-12.999,4.001,1.998,2.998,0.998,19,16,2,3,1]]},"left_ear":{"b":[[0.551,-12.999,4.001,1.998,2.998,0.998,19,16,2,3,1]]}}},"mane":{"b":[[-1,-11,5.01,2,16,2,56,36,2,16,2]]},"upper_mouth":{"b":[[-2,-11,-7,4,5,5,0,25,4,5,5]]}}},"left_hind_leg":{"p":[4,14,7],"b":[[-3,-1.01,-1,4,11,4,48,21,4,11,4,1]]},"body":{"p":[0,11,5],"b":[[-5.05,-8.05,-17.05,10.1,10.1,22.1,0,32,10,10,22]],"c":{"tail":{"p":[0,-5,2,0.5236],"b":[[-1.5,0,0,3,14,4,42,36,3,14,4]]}}},"left_front_leg":{"p":[4,14,-10],"b":[[-3,-1.01,-1.9,4,11,4,48,21,4,11,4,1]]}}}},
            HORSE_ARMOR: {"t":[64,64],"r":{"p":[0,-2.4016,0,0,0,0,1.1],"c":{"right_front_leg":{"p":[-4,14,-10],"b":[[-1.1,-1.11,-2,4.2,11.2,4.2,48,21,4,11,4]]},"right_hind_leg":{"p":[-4,14,7],"b":[[-1.1,-1.11,-1.1,4.2,11.2,4.2,48,21,4,11,4]]},"head_parts":{"p":[0,4,-12,0.5236],"b":[[-2.05,-6,-2,4,12,7,0,35,4,12,7]],"c":{"head":{"b":[[-3.1,-11.1,-2.1,6.2,5.2,7.2,0,13,6,5,7]],"c":{"right_ear":{"b":[[-2.549,-12.999,4.001,1.998,2.998,0.998,19,16,2,3,1]]},"left_ear":{"b":[[0.551,-12.999,4.001,1.998,2.998,0.998,19,16,2,3,1]]}}},"mane":{"b":[[-1.1,-11.1,4.91,2.2,16.2,2.2,56,36,2,16,2]]},"upper_mouth":{"b":[[-2.1,-11.1,-7.1,4.2,5.2,5.2,0,25,4,5,5]]}}},"left_hind_leg":{"p":[4,14,7],"b":[[-3.1,-1.11,-1.1,4.2,11.2,4.2,48,21,4,11,4,1]]},"body":{"p":[0,11,5],"b":[[-5.05,-8.05,-17.05,10.1,10.1,22.1,0,32,10,10,22]],"c":{"tail":{"p":[0,-5,2,0.5236],"b":[[-1.6,-0.1,-0.1,3.2,14.2,4.2,42,36,3,14,4]]}}},"left_front_leg":{"p":[4,14,-10],"b":[[-3.1,-1.11,-2,4.2,11.2,4.2,48,21,4,11,4,1]]}}}},
            HORSE_SADDLE: {"t":[64,64],"r":{"p":[0,-2.4016,0,0,0,0,1.1],"c":{"head_parts":{"p":[0,4,-12,0.5236],"c":{"left_saddle_mouth":{"b":[[2,-9,-6,1,2,2,29,5,1,2,2]]},"mouth_saddle_wrap":{"b":[[-2.2,-11.2,-4.2,4.4,5.4,2.4,19,0,4,5,2]]},"right_saddle_line":{"p":[0,0,0,-0.5236],"b":[[-3.1,-6,-8,0,3,16,32,2,0,3,16]]},"right_saddle_mouth":{"b":[[-3,-9,-6,1,2,2,29,5,1,2,2]]},"left_saddle_line":{"p":[0,0,0,-0.5236],"b":[[3.1,-6,-8,0,3,16,32,2,0,3,16]]},"head_saddle":{"b":[[-3.22,-11.22,-2.12,6.44,5.44,6.44,1,1,6,5,6]]}}},"body":{"p":[0,11,5],"c":{"saddle":{"b":[[-5.5,-8.5,-9.5,11,10,10,26,0,10,9,9]]}}}}}},
            DONKEY: {"t":[64,64],"r":{"p":[0,3.12208,0,0,0,0,0.87],"c":{"right_front_leg":{"p":[-4,14,-10],"b":[[-1,-1.01,-1.9,4,11,4,48,21,4,11,4]]},"right_hind_leg":{"p":[-4,14,7],"b":[[-1,-1.01,-1,4,11,4,48,21,4,11,4]]},"head_parts":{"p":[0,4,-12,0.5236],"b":[[-2.05,-6,-2,4,12,7,0,35,4,12,7]],"c":{"head":{"b":[[-3,-11,-2,6,5,7,0,13,6,5,7]],"c":{"right_ear":{"p":[-1.25,-10,4,0.2618,0,-0.2618],"b":[[-1,-7,0,2,7,1,0,12,2,7,1]]},"left_ear":{"p":[1.25,-10,4,0.2618,0,0.2618],"b":[[-1,-7,0,2,7,1,0,12,2,7,1]]}}},"mane":{"b":[[-1,-11,5.01,2,16,2,56,36,2,16,2]]},"upper_mouth":{"b":[[-2,-11,-7,4,5,5,0,25,4,5,5]]}}},"left_hind_leg":{"p":[4,14,7],"b":[[-3,-1.01,-1,4,11,4,48,21,4,11,4,1]]},"body":{"p":[0,11,5],"b":[[-5.05,-8.05,-17.05,10.1,10.1,22.1,0,32,10,10,22]],"c":{"right_chest":{"p":[-6,-8,0,0,1.5708],"b":[[-4,0,-2,8,8,3,26,21,8,8,3]]},"tail":{"p":[0,-5,2,0.5236],"b":[[-1.5,0,0,3,14,4,42,36,3,14,4]]},"left_chest":{"p":[6,-8,0,0,-1.5708],"b":[[-4,0,-2,8,8,3,26,21,8,8,3]]}}},"left_front_leg":{"p":[4,14,-10],"b":[[-3,-1.01,-1.9,4,11,4,48,21,4,11,4,1]]}}}},
            DONKEY_SADDLE: {"t":[64,64],"r":{"p":[0,3.12208,0,0,0,0,0.87],"c":{"head_parts":{"p":[0,4,-12,0.5236],"c":{"left_saddle_mouth":{"b":[[2,-9,-6,1,2,2,29,5,1,2,2]]},"mouth_saddle_wrap":{"b":[[-2.2,-11.2,-4.2,4.4,5.4,2.4,19,0,4,5,2]]},"right_saddle_line":{"p":[0,0,0,-0.5236],"b":[[-3.1,-6,-8,0,3,16,32,2,0,3,16]]},"right_saddle_mouth":{"b":[[-3,-9,-6,1,2,2,29,5,1,2,2]]},"left_saddle_line":{"p":[0,0,0,-0.5236],"b":[[3.1,-6,-8,0,3,16,32,2,0,3,16]]},"head_saddle":{"b":[[-3.22,-11.22,-2.12,6.44,5.44,6.44,1,1,6,5,6]]}}},"body":{"p":[0,11,5],"c":{"saddle":{"b":[[-5.5,-8.5,-9.5,11,10,10,26,0,10,9,9]]}}}}}},
            MULE: {"t":[64,64],"r":{"p":[0,1.92128,0,0,0,0,0.92],"c":{"right_front_leg":{"p":[-4,14,-10],"b":[[-1,-1.01,-1.9,4,11,4,48,21,4,11,4]]},"right_hind_leg":{"p":[-4,14,7],"b":[[-1,-1.01,-1,4,11,4,48,21,4,11,4]]},"head_parts":{"p":[0,4,-12,0.5236],"b":[[-2.05,-6,-2,4,12,7,0,35,4,12,7]],"c":{"head":{"b":[[-3,-11,-2,6,5,7,0,13,6,5,7]],"c":{"right_ear":{"p":[-1.25,-10,4,0.2618,0,-0.2618],"b":[[-1,-7,0,2,7,1,0,12,2,7,1]]},"left_ear":{"p":[1.25,-10,4,0.2618,0,0.2618],"b":[[-1,-7,0,2,7,1,0,12,2,7,1]]}}},"mane":{"b":[[-1,-11,5.01,2,16,2,56,36,2,16,2]]},"upper_mouth":{"b":[[-2,-11,-7,4,5,5,0,25,4,5,5]]}}},"left_hind_leg":{"p":[4,14,7],"b":[[-3,-1.01,-1,4,11,4,48,21,4,11,4,1]]},"body":{"p":[0,11,5],"b":[[-5.05,-8.05,-17.05,10.1,10.1,22.1,0,32,10,10,22]],"c":{"right_chest":{"p":[-6,-8,0,0,1.5708],"b":[[-4,0,-2,8,8,3,26,21,8,8,3]]},"tail":{"p":[0,-5,2,0.5236],"b":[[-1.5,0,0,3,14,4,42,36,3,14,4]]},"left_chest":{"p":[6,-8,0,0,-1.5708],"b":[[-4,0,-2,8,8,3,26,21,8,8,3]]}}},"left_front_leg":{"p":[4,14,-10],"b":[[-3,-1.01,-1.9,4,11,4,48,21,4,11,4,1]]}}}},
            MULE_SADDLE: {"t":[64,64],"r":{"p":[0,1.92128,0,0,0,0,0.92],"c":{"head_parts":{"p":[0,4,-12,0.5236],"c":{"left_saddle_mouth":{"b":[[2,-9,-6,1,2,2,29,5,1,2,2]]},"mouth_saddle_wrap":{"b":[[-2.2,-11.2,-4.2,4.4,5.4,2.4,19,0,4,5,2]]},"right_saddle_line":{"p":[0,0,0,-0.5236],"b":[[-3.1,-6,-8,0,3,16,32,2,0,3,16]]},"right_saddle_mouth":{"b":[[-3,-9,-6,1,2,2,29,5,1,2,2]]},"left_saddle_line":{"p":[0,0,0,-0.5236],"b":[[3.1,-6,-8,0,3,16,32,2,0,3,16]]},"head_saddle":{"b":[[-3.22,-11.22,-2.12,6.44,5.44,6.44,1,1,6,5,6]]}}},"body":{"p":[0,11,5],"c":{"saddle":{"b":[[-5.5,-8.5,-9.5,11,10,10,26,0,10,9,9]]}}}}}},
            SKELETON_HORSE: {"t":[64,64],"r":{"c":{"right_front_leg":{"p":[-4,14,-10],"b":[[-1,-1.01,-1.9,4,11,4,48,21,4,11,4]]},"right_hind_leg":{"p":[-4,14,7],"b":[[-1,-1.01,-1,4,11,4,48,21,4,11,4]]},"head_parts":{"p":[0,4,-12,0.5236],"b":[[-2.05,-6,-2,4,12,7,0,35,4,12,7]],"c":{"head":{"b":[[-3,-11,-2,6,5,7,0,13,6,5,7]],"c":{"right_ear":{"b":[[-2.549,-12.999,4.001,1.998,2.998,0.998,19,16,2,3,1]]},"left_ear":{"b":[[0.551,-12.999,4.001,1.998,2.998,0.998,19,16,2,3,1]]}}},"mane":{"b":[[-1,-11,5.01,2,16,2,56,36,2,16,2]]},"upper_mouth":{"b":[[-2,-11,-7,4,5,5,0,25,4,5,5]]}}},"left_hind_leg":{"p":[4,14,7],"b":[[-3,-1.01,-1,4,11,4,48,21,4,11,4,1]]},"body":{"p":[0,11,5],"b":[[-5.05,-8.05,-17.05,10.1,10.1,22.1,0,32,10,10,22]],"c":{"tail":{"p":[0,-5,2,0.5236],"b":[[-1.5,0,0,3,14,4,42,36,3,14,4]]}}},"left_front_leg":{"p":[4,14,-10],"b":[[-3,-1.01,-1.9,4,11,4,48,21,4,11,4,1]]}}}},
            SKELETON_HORSE_SADDLE: {"t":[64,64],"r":{"c":{"head_parts":{"p":[0,4,-12,0.5236],"c":{"left_saddle_mouth":{"b":[[2,-9,-6,1,2,2,29,5,1,2,2]]},"mouth_saddle_wrap":{"b":[[-2.2,-11.2,-4.2,4.4,5.4,2.4,19,0,4,5,2]]},"right_saddle_line":{"p":[0,0,0,-0.5236],"b":[[-3.1,-6,-8,0,3,16,32,2,0,3,16]]},"right_saddle_mouth":{"b":[[-3,-9,-6,1,2,2,29,5,1,2,2]]},"left_saddle_line":{"p":[0,0,0,-0.5236],"b":[[3.1,-6,-8,0,3,16,32,2,0,3,16]]},"head_saddle":{"b":[[-3.22,-11.22,-2.12,6.44,5.44,6.44,1,1,6,5,6]]}}},"body":{"p":[0,11,5],"c":{"saddle":{"b":[[-5.5,-8.5,-9.5,11,10,10,26,0,10,9,9]]}}}}}},
            ZOMBIE_HORSE: "SKELETON_HORSE",
            ZOMBIE_HORSE_SADDLE: "SKELETON_HORSE_SADDLE",
            UNDEAD_HORSE_ARMOR: {"t":[64,64],"r":{"c":{"right_front_leg":{"p":[-4,14,-10],"b":[[-1.1,-1.11,-2,4.2,11.2,4.2,48,21,4,11,4]]},"right_hind_leg":{"p":[-4,14,7],"b":[[-1.1,-1.11,-1.1,4.2,11.2,4.2,48,21,4,11,4]]},"head_parts":{"p":[0,4,-12,0.5236],"b":[[-2.05,-6,-2,4,12,7,0,35,4,12,7]],"c":{"head":{"b":[[-3.1,-11.1,-2.1,6.2,5.2,7.2,0,13,6,5,7]],"c":{"right_ear":{"b":[[-2.549,-12.999,4.001,1.998,2.998,0.998,19,16,2,3,1]]},"left_ear":{"b":[[0.551,-12.999,4.001,1.998,2.998,0.998,19,16,2,3,1]]}}},"mane":{"b":[[-1.1,-11.1,4.91,2.2,16.2,2.2,56,36,2,16,2]]},"upper_mouth":{"b":[[-2.1,-11.1,-7.1,4.2,5.2,5.2,0,25,4,5,5]]}}},"left_hind_leg":{"p":[4,14,7],"b":[[-3.1,-1.11,-1.1,4.2,11.2,4.2,48,21,4,11,4,1]]},"body":{"p":[0,11,5],"b":[[-5.05,-8.05,-17.05,10.1,10.1,22.1,0,32,10,10,22]],"c":{"tail":{"p":[0,-5,2,0.5236],"b":[[-1.6,-0.1,-0.1,3.2,14.2,4.2,42,36,3,14,4]]}}},"left_front_leg":{"p":[4,14,-10],"b":[[-3.1,-1.11,-2,4.2,11.2,4.2,48,21,4,11,4,1]]}}}},
            CAMEL: {"t":[128,128],"r":{"c":{"right_front_leg":{"p":[-4.9,1,-10.5],"b":[[-2.5,2,-2.5,5,21,5,0,26,5,21,5]]},"right_hind_leg":{"p":[-4.9,1,9.5],"b":[[-2.5,2,-2.5,5,21,5,94,16,5,21,5]]},"left_hind_leg":{"p":[4.9,1,9.5],"b":[[-2.5,2,-2.5,5,21,5,58,16,5,21,5]]},"body":{"p":[0,4,9.5],"b":[[-7.5,-12,-23.5,15,12,27,0,25,15,12,27]],"c":{"head":{"p":[0,-3,-19.5],"b":[[-3.5,-7,-15,7,8,19,60,24,7,8,19],[-3.5,-21,-15,7,14,7,21,0,7,14,7],[-2.5,-21,-21,5,5,6,50,0,5,5,6]],"c":{"right_ear":{"p":[-2.5,-21,-9.5],"b":[[-2.5,0.5,-1,3,1,2,67,0,3,1,2]]},"left_ear":{"p":[2.5,-21,-9.5],"b":[[-0.5,0.5,-1,3,1,2,45,0,3,1,2]]}}},"hump":{"p":[0,-12,-10],"b":[[-4.5,-5,-5.5,9,5,11,74,0,9,5,11]]},"tail":{"p":[0,-9,3.5],"b":[[-1.5,0,0,3,14,0,122,0,3,14,0]]}}},"left_front_leg":{"p":[4.9,1,-10.5],"b":[[-2.5,2,-2.5,5,21,5,0,0,5,21,5]]}}}},
            CAMEL_SADDLE: {"t":[128,128],"r":{"c":{"body":{"p":[0,4,9.5],"c":{"head":{"p":[0,-3,-19.5],"c":{"bridle":{"b":[[-3.55,-7.05,-15.05,7.1,8.1,19.1,60,87,7,8,19],[-3.55,-21.05,-15.05,7.1,14.1,7.1,21,64,7,14,7],[-2.55,-21.05,-21.05,5.1,5.1,6.1,50,64,5,5,6],[2.5,-19,-18,1,2,2,74,70,1,2,2],[-3.5,-19,-18,1,2,2,74,70,1,2,2,1]]},"reins":{"b":[[3.51,-18,-17,0,7,15,98,42,0,7,15],[-3.5,-18,-2,7,7,0,84,57,7,7,0],[-3.51,-18,-17,0,7,15,98,42,0,7,15]]}}},"saddle":{"b":[[-4.55,-17.05,-15.55,9.1,5.1,11.1,74,64,9,5,11],[-3.55,-20.05,-15.55,7.1,3.1,11.1,92,114,7,3,11],[-7.55,-12.05,-23.55,15.1,12.1,27.1,0,89,15,12,27]]}}}}}},
            CAMEL_HUSK_SADDLE: "CAMEL_SADDLE",
            LLAMA: {"t":[128,64],"r":{"c":{"head":{"p":[0,7,-6],"b":[[-2,-14,-10,4,4,9,0,0,4,4,9],[-4,-16,-6,8,18,6,0,14,8,18,6],[-4,-19,-4,3,3,2,17,0,3,3,2],[1,-19,-4,3,3,2,17,0,3,3,2]]},"right_front_leg":{"p":[-3.5,10,-5],"b":[[-2,0,-2,4,14,4,29,29,4,14,4]]},"right_hind_leg":{"p":[-3.5,10,6],"b":[[-2,0,-2,4,14,4,29,29,4,14,4]]},"right_chest":{"p":[-8.5,3,3,0,1.5708],"b":[[-3,0,0,8,8,3,45,28,8,8,3]]},"left_hind_leg":{"p":[3.5,10,6],"b":[[-2,0,-2,4,14,4,29,29,4,14,4]]},"body":{"p":[0,5,2,1.5708],"b":[[-6,-10,-7,12,18,10,29,0,12,18,10]]},"left_front_leg":{"p":[3.5,10,-5],"b":[[-2,0,-2,4,14,4,29,29,4,14,4]]},"left_chest":{"p":[5.5,3,3,0,1.5708],"b":[[-3,0,0,8,8,3,45,41,8,8,3]]}}}},
            LLAMA_DECOR: {"t":[128,64],"r":{"c":{"head":{"p":[0,7,-6],"b":[[-2.5,-14.5,-10.5,5,5,10,0,0,4,4,9],[-4.5,-16.5,-6.5,9,19,7,0,14,8,18,6],[-4.5,-19.5,-4.5,4,4,3,17,0,3,3,2],[0.5,-19.5,-4.5,4,4,3,17,0,3,3,2]]},"right_front_leg":{"p":[-3.5,10,-5],"b":[[-2.5,-0.5,-2.5,5,15,5,29,29,4,14,4]]},"right_hind_leg":{"p":[-3.5,10,6],"b":[[-2.5,-0.5,-2.5,5,15,5,29,29,4,14,4]]},"right_chest":{"p":[-8.5,3,3,0,1.5708],"b":[[-3.5,-0.5,-0.5,9,9,4,45,28,8,8,3]]},"left_hind_leg":{"p":[3.5,10,6],"b":[[-2.5,-0.5,-2.5,5,15,5,29,29,4,14,4]]},"body":{"p":[0,5,2,1.5708],"b":[[-6.5,-10.5,-7.5,13,19,11,29,0,12,18,10]]},"left_front_leg":{"p":[3.5,10,-5],"b":[[-2.5,-0.5,-2.5,5,15,5,29,29,4,14,4]]},"left_chest":{"p":[5.5,3,3,0,1.5708],"b":[[-3.5,-0.5,-0.5,9,9,4,45,41,8,8,3]]}}}},
            TRADER_LLAMA: "LLAMA",
            PIG: {"t":[64,64],"r":{"c":{"head":{"p":[0,12,-6],"b":[[-4,-4,-8,8,8,8,0,0,8,8,8],[-2,0,-9,4,3,1,16,16,4,3,1]]},"right_front_leg":{"p":[-3,18,-5],"b":[[-2,0,-2,4,6,4,0,16,4,6,4]]},"right_hind_leg":{"p":[-3,18,7],"b":[[-2,0,-2,4,6,4,0,16,4,6,4]]},"left_hind_leg":{"p":[3,18,7],"b":[[-2,0,-2,4,6,4,0,16,4,6,4,1]]},"body":{"p":[0,11,2,1.5708],"b":[[-5,-10,-7,10,16,8,28,8,10,16,8]]},"left_front_leg":{"p":[3,18,-5],"b":[[-2,0,-2,4,6,4,0,16,4,6,4,1]]}}}},
            PIG_SADDLE: {"t":[64,64],"r":{"c":{"body":{"p":[0,11,2,1.5708],"b":[[-5.5,-10.5,-7.5,11,17,9,28,8,10,16,8]]}}}},
            COLD_PIG: {"t":[64,64],"r":{"c":{"head":{"p":[0,12,-6],"b":[[-4,-4,-8,8,8,8,0,0,8,8,8],[-2,0,-9,4,3,1,16,16,4,3,1]]},"right_front_leg":{"p":[-3,18,-5],"b":[[-2,0,-2,4,6,4,0,16,4,6,4]]},"right_hind_leg":{"p":[-3,18,7],"b":[[-2,0,-2,4,6,4,0,16,4,6,4]]},"left_hind_leg":{"p":[3,18,7],"b":[[-2,0,-2,4,6,4,0,16,4,6,4,1]]},"body":{"p":[0,11,2,1.5708],"b":[[-5,-10,-7,10,16,8,28,8,10,16,8],[-5.5,-10.5,-7.5,11,17,9,28,32,10,16,8]]},"left_front_leg":{"p":[3,18,-5],"b":[[-2,0,-2,4,6,4,0,16,4,6,4,1]]}}}},
            STRIDER: {"t":[64,128],"r":{"c":{"left_leg":{"p":[4,8],"b":[[-2,0,-2,4,16,4,0,55,4,16,4]]},"right_leg":{"p":[-4,8],"b":[[-2,0,-2,4,16,4,0,32,4,16,4]]},"body":{"p":[0,2],"b":[[-8,-6,-8,16,14,16,0,0,16,14,16]],"c":{"right_top_bristle":{"p":[-8,-5,-8,0,0,-0.87266],"b":[[-12,0,0,12,0,16,16,33,12,0,16,1]]},"right_bottom_bristle":{"p":[-8,4,-8,0,0,-1.22173],"b":[[-12,0,0,12,0,16,16,65,12,0,16,1]]},"left_top_bristle":{"p":[8,-6,-8,0,0,0.87266],"b":[[0,0,0,12,0,16,16,33,12,0,16]]},"left_bottom_bristle":{"p":[8,3,-8,0,0,1.22173],"b":[[0,0,0,12,0,16,16,65,12,0,16]]},"right_middle_bristle":{"p":[-8,-1,-8,0,0,-1.13446],"b":[[-12,0,0,12,0,16,16,49,12,0,16,1]]},"left_middle_bristle":{"p":[8,-2,-8,0,0,1.13446],"b":[[0,0,0,12,0,16,16,49,12,0,16]]}}}}}},
            STRIDER_SADDLE: {"t":[64,128],"r":{"c":{"body":{"p":[0,2],"b":[[-8,-6,-8,16,14,16,0,0,16,14,16]]}}}},
            NAUTILUS: {"t":[128,128],"r":{"c":{"root":{"p":[0,29,-6],"c":{"shell":{"p":[0,-13,5],"b":[[-7,-10,-7,14,10,16,0,0,14,10,16],[-7,0,-7,14,8,20,0,26,14,8,20],[-7,0,6,14,8,0,48,26,14,8,0]]},"body":{"p":[0,-8.5,12.3],"b":[[-5,-4.51,-3,10,8,14,0,54,10,8,14],[-5,-4.51,7,10,8,0,0,76,10,8,0]],"c":{"lower_mouth":{"p":[0,1.49,7],"b":[[-4.999,-1.979,0.001,9.998,3.998,3.998,54,62,10,4,4]]},"upper_mouth":{"p":[0,-2.51,7],"b":[[-4.999,-1.999,0.001,9.998,3.998,3.998,54,54,10,4,4]]},"inner_mouth":{"p":[0,-0.51,7.5],"b":[[-3,-2,-0.5,6,4,4,54,70,6,4,4]]}}}}}}}},
            NAUTILUS_ARMOR: {"t":[128,128],"r":{"c":{"root":{"p":[0,29,-6],"c":{"body":{"p":[0,-8.5,12.3],"b":[[-5,-4.51,-3,10,8,14,0,54,10,8,14],[-5,-4.51,7,10,8,0,0,76,10,8,0]],"c":{"lower_mouth":{"p":[0,1.49,7],"b":[[-4.999,-1.979,0.001,9.998,3.998,3.998,54,62,10,4,4]]},"upper_mouth":{"p":[0,-2.51,7],"b":[[-4.999,-1.999,0.001,9.998,3.998,3.998,54,54,10,4,4]]},"inner_mouth":{"p":[0,-0.51,7.5],"b":[[-3,-2,-0.5,6,4,4,54,70,6,4,4]]}}},"shell":{"p":[0,-13,5],"b":[[-7.01,-10.01,-7.01,14.02,10.02,16.02,0,0,14,10,16],[-7.01,-0.01,-7.01,14.02,8.02,20.02,0,26,14,8,20],[-7,0,6,14,8,0,48,26,14,8,0]]}}}}}},
            NAUTILUS_SADDLE: {"t":[128,128],"r":{"c":{"root":{"p":[0,29,-6],"c":{"shell":{"p":[0,-13,5],"b":[[-7.2,-10.2,-7.2,14.4,10.4,16.4,0,0,14,10,16]]}}}}}},
            ZOMBIE_NAUTILUS: "NAUTILUS",
            ZOMBIE_NAUTILUS_CORAL: {"t":[128,128],"r":{"c":{"root":{"p":[0,29,-6],"c":{"shell":{"p":[0,-13,5],"b":[[-7,-10,-7,14,10,16,0,0,14,10,16],[-7,0,-7,14,8,20,0,26,14,8,20],[-7,0,6,14,8,0,48,26,14,8,0]],"c":{"corals":{"p":[8,4.5,-8],"c":{"yellow_coral":{"p":[0,-11,11],"c":{"yellow_coral_second":{"p":[0,0,2,0,-0.7854],"b":[[-4.5,-3.5,0,6,8,0,0,85,6,8,0]]},"yellow_coral_first":{"p":[0,0,0,0,0.7854],"b":[[-4.5,-3.5,0,6,8,0,0,85,6,8,0]]}}},"red_coral":{"c":{"red_coral_second":{"p":[-0.5,-1,1.5,0,-0.829],"b":[[-2.5,-5.5,0,4,10,0,0,112,4,10,0]]},"red_coral_first":{"p":[0,0,0,0,0.7854],"b":[[-4.5,-5.5,0,6,10,0,0,112,6,10,0]]}}},"blue_coral":{"p":[-14,0,5.5],"c":{"blue_second":{"p":[0,0,-2,0,0.7854],"b":[[-3.5,-5.5,0,5,10,0,0,102,5,10,0]]},"blue_first":{"p":[0,0,0,0,-0.7854],"b":[[-3.5,-5.5,0,5,10,0,0,102,5,10,0]]}}},"pink_coral":{"p":[-12.5,-18,11],"b":[[-4.5,4.5,0,6,0,8,-8,94,6,0,8]],"c":{"pink_coral_second":{"p":[-1.5,4.5,4,0,0,1.5708],"b":[[-3,0,-4,6,0,8,-8,94,6,0,8]]}}}}}}},"body":{"p":[0,-8.5,12.3],"b":[[-5,-4.51,-3,10,8,14,0,54,10,8,14],[-5,-4.51,7,10,8,0,0,76,10,8,0]],"c":{"lower_mouth":{"p":[0,1.49,7],"b":[[-4.999,-1.979,0.001,9.998,3.998,3.998,54,62,10,4,4]]},"upper_mouth":{"p":[0,-2.51,7],"b":[[-4.999,-1.999,0.001,9.998,3.998,3.998,54,54,10,4,4]]},"inner_mouth":{"p":[0,-0.51,7.5],"b":[[-3,-2,-0.5,6,4,4,54,70,6,4,4]]}}}}}}}},
            HAPPY_GHAST: {"t":[64,64],"r":{"p":[0,-72.048,0,0,0,0,4],"c":{"body":{"p":[0,16],"b":[[-8,-8,-8,16,16,16,0,0,16,16,16]],"c":{"tentacle0":{"p":[-3.75,7,-5,0.4],"b":[[-1,0,-1,2,5,2,0,0,2,5,2]]},"tentacle1":{"p":[1.25,7,-5,0.56829],"b":[[-1,0,-1,2,7,2,0,0,2,7,2]]},"tentacle8":{"p":[6.25,7,5,0.59787],"b":[[-1,0,-1,2,5,2,0,0,2,5,2]]},"tentacle6":{"p":[-3.75,7,5,0.34411],"b":[[-1,0,-1,2,8,2,0,0,2,8,2]]},"tentacle7":{"p":[1.25,7,5,0.5314],"b":[[-1,0,-1,2,8,2,0,0,2,8,2]]},"tentacle4":{"p":[-1.25,7,0,0.24863],"b":[[-1,0,-1,2,5,2,0,0,2,5,2]]},"tentacle5":{"p":[3.75,7,0,0.20822],"b":[[-1,0,-1,2,7,2,0,0,2,7,2]]},"tentacle2":{"p":[6.25,7,-5,0.58186],"b":[[-1,0,-1,2,4,2,0,0,2,4,2]]},"tentacle3":{"p":[-6.25,7,0,0.42823],"b":[[-1,0,-1,2,5,2,0,0,2,5,2]]}}}}}},
            HAPPY_GHAST_HARNESS: {"t":[64,64],"r":{"p":[0,-72.048,0,0,0,0,4],"c":{"harness":{"p":[0,24],"b":[[-8,-16,-8,16,16,16,0,0,16,16,16]]},"goggles":{"p":[0,9,-5.5,-0.7854],"b":[[-8.15,-2.65,-2.65,16.3,5.3,5.3,0,32,16,5,5]]}}}},
            HAPPY_GHAST_ROPES: {"t":[64,64],"r":{"p":[0,-72.048,0,0,0,0,4],"c":{"body":{"p":[0,16],"b":[[-8.2,-8.2,-8.2,16.4,16.4,16.4,0,0,16,16,16]],"c":{"tentacle0":{"p":[-3.75,7,-5,0.4],"b":[[-1.2,-0.2,-1.2,2.4,5.4,2.4,0,0,2,5,2]]},"tentacle1":{"p":[1.25,7,-5,0.56829],"b":[[-1.2,-0.2,-1.2,2.4,7.4,2.4,0,0,2,7,2]]},"tentacle8":{"p":[6.25,7,5,0.59787],"b":[[-1.2,-0.2,-1.2,2.4,5.4,2.4,0,0,2,5,2]]},"tentacle6":{"p":[-3.75,7,5,0.34411],"b":[[-1.2,-0.2,-1.2,2.4,8.4,2.4,0,0,2,8,2]]},"tentacle7":{"p":[1.25,7,5,0.5314],"b":[[-1.2,-0.2,-1.2,2.4,8.4,2.4,0,0,2,8,2]]},"tentacle4":{"p":[-1.25,7,0,0.24863],"b":[[-1.2,-0.2,-1.2,2.4,5.4,2.4,0,0,2,5,2]]},"tentacle5":{"p":[3.75,7,0,0.20822],"b":[[-1.2,-0.2,-1.2,2.4,7.4,2.4,0,0,2,7,2]]},"tentacle2":{"p":[6.25,7,-5,0.58186],"b":[[-1.2,-0.2,-1.2,2.4,4.4,2.4,0,0,2,4,2]]},"tentacle3":{"p":[-6.25,7,0,0.42823],"b":[[-1.2,-0.2,-1.2,2.4,5.4,2.4,0,0,2,5,2]]}}}}}},
            MINECART: {"t":[64,32],"r":{"c":{"left":{"p":[0,4,-7,0,3.14159],"b":[[-8,-9,-1,16,8,2,0,0,16,8,2]]},"bottom":{"p":[0,4,0,1.5708],"b":[[-10,-8,-1,20,16,2,0,10,20,16,2]]},"back":{"p":[9,4,0,0,1.5708],"b":[[-8,-9,-1,16,8,2,0,0,16,8,2]]},"front":{"p":[-9,4,0,0,4.71239],"b":[[-8,-9,-1,16,8,2,0,0,16,8,2]]},"right":{"p":[0,4,7],"b":[[-8,-9,-1,16,8,2,0,0,16,8,2]]}}}},
            CUSHION: {"t":[64,64],"r":{"c":{"cushion":{"p":[23,4,-7],"b":[[-30.995,-3.995,-0.995,15.99,3.99,15.99,0,0,16,4,16]]}}}},
            HORSE_BABY: {"t":[64,64],"r":{"c":{"right_front_leg":{"p":[-2.4,16,-5.4],"b":[[-1.5,-1,-1.5,3,9,3,0,34,3,9,3]]},"right_hind_leg":{"p":[-2.4,16,5.4],"b":[[-1.5,-1,-1.5,3,9,3,0,46,3,9,3]]},"left_hind_leg":{"p":[2.4,16,5.4],"b":[[-1.5,-1,-1.5,3,9,3,12,46,3,9,3]]},"head_parts":{"p":[0,10,-6,0.5236],"b":[[-2,-6,-2,4,8,4,30,0,4,8,4]],"c":{"head":{"p":[0,-6.0516,-0.2951],"b":[[-3,-3.9484,-6.705,6,4,9,0,0,6,4,9]],"c":{"right_ear":{"p":[-2,-4.2484,1.645,0,0,-0.2618],"b":[[-1,-2.5,-0.5,2,3,1,0,0,2,3,1]]},"left_ear":{"p":[2,-4.2484,1.9451,0,0,0.2618],"b":[[-1,-2.5,-0.8,2,3,1,0,4,2,3,1]]}}}}},"body":{"p":[0,12.5],"b":[[-4,-3.5,-7,8,7,14,0,13,8,7,14]],"c":{"tail":{"p":[0,-1,7,-1.0472],"b":[[-1.5,-1.5,-1,3,3,8,24,34,3,3,8]]}}},"left_front_leg":{"p":[2.4,16,-5.4],"b":[[-1.5,-1,-1.5,3,9,3,12,34,3,9,3]]}}}},
            SKELETON_HORSE_BABY: "HORSE_BABY",
            ZOMBIE_HORSE_BABY: "HORSE_BABY",
            DONKEY_BABY: {"t":[64,64],"r":{"c":{"body":{"p":[1,14],"b":[[-5,-3,-7,8,6,14,0,13,8,6,14]],"c":{"right_front_leg":{"p":[-2.4,3.5,-5.3],"b":[[-2.5,-1.5,-1.5,3,8,3,0,33,3,8,3]]},"right_hind_leg":{"p":[-2.4,3.5,5.4],"b":[[-2.5,-1.5,-1.5,3,8,3,0,44,3,8,3]]},"tail":{"p":[0,-1.5,6.5,-0.2618],"c":{"tail_r1":{"p":[0,0,0,-0.7418],"b":[[-2.5,-1,-0.5,3,3,8,24,33,3,3,8]]}}},"left_hind_leg":{"p":[2.25,3.5,5.25],"b":[[-2.5,-1.5,-1.5,3,8,3,12,44,3,8,3]]},"head_parts":{"p":[0,-3,-5],"c":{"head":{"p":[0,-5,-3],"c":{"head_r1":{"p":[0,-1,1,0.3927],"b":[[-4,-3.6,-8.4,6,4,9,0,0,6,4,9]]},"right_ear":{"p":[-2,-3.5,-1,0.48,0,-0.48],"b":[[-2,-6.5,-0.3,2,7,1,22,0,2,7,1,1]]},"left_ear":{"p":[2,-3.5,-1,0.48,0,0.48],"b":[[-2,-6.5,-0.3,2,7,1,0,0,2,7,1]]}}},"neck_r1":{"p":[0,0,0,0.3927],"b":[[-3,-6,-3,4,8,4,30,9,4,8,4]]}}},"left_front_leg":{"p":[2.4,3.5,-5.3],"b":[[-2.5,-1.5,-1.5,3,8,3,12,33,3,8,3]]}}}}}},
            MULE_BABY: "DONKEY_BABY",
            CAMEL_BABY: {"t":[64,64],"r":{"c":{"right_front_leg":{"p":[-3,11.5,-5.5],"b":[[-1.5,-0.5,-1.5,3,13,3,36,14,3,13,3]]},"right_hind_leg":{"p":[-3,11.5,5.5],"b":[[-1.5,-0.5,-1.5,3,13,3,0,38,3,13,3]]},"left_hind_leg":{"p":[3,11.5,5.5],"b":[[-1.5,-0.5,-1.5,3,13,3,12,38,3,13,3]]},"body":{"p":[0,7],"b":[[-4.5,-4,-8,9,8,16,0,14,9,8,16]],"c":{"head":{"p":[0,1,-7.5],"b":[[-2.5,-3,-7.5,5,5,7,20,0,5,5,7],[-2.5,-12,-7.5,5,9,5,0,0,5,9,5],[-2.5,-12,-10.5,5,4,3,0,14,5,4,3]],"c":{"right_ear":{"p":[-2.5,-11,-4],"b":[[-3,-0.5,-1,3,1,2,37,0,3,1,2]]},"left_ear":{"p":[2.5,-11,-4],"b":[[0,-0.5,-1,3,1,2,47,0,3,1,2]]}}},"tail":{"p":[0,-1.5,8.05],"b":[[-1.5,-0.5,0,3,9,0,50,38,3,9,0]]}}},"left_front_leg":{"p":[3,11.5,-5.5],"b":[[-1.5,-0.5,-1.5,3,13,3,48,14,3,13,3]]}}}},
            LLAMA_BABY: {"t":[64,64],"r":{"c":{"head":{"p":[0,12,-4],"b":[[-3,-9,-4,6,11,4,0,0,6,11,4],[-1.5,-7,-7,3,3,3,0,15,3,3,3],[0.5,-11,-3,2,2,2,20,4,2,2,2],[-2.5,-11,-3,2,2,2,20,0,2,2,2]]},"right_front_leg":{"p":[-2.5,16.5,-3.5],"b":[[-1.4,-0.5,-1.5,3,8,3,0,34,3,8,3]]},"right_hind_leg":{"p":[-2.5,16.5,4.5],"b":[[-1.4,-0.5,-1.5,3,8,3,0,45,3,8,3]]},"right_chest":{"p":[-8.5,4,3,0,1.5708],"b":[[-3,0,0,8,8,3,45,28,8,8,3]]},"left_hind_leg":{"p":[2.5,16.5,4.5],"b":[[-1.6,-0.5,-1.5,3,8,3,12,45,3,8,3]]},"body":{"p":[0,14,2.5],"b":[[-4,-3,-8.5,8,6,13,0,15,8,6,13]]},"left_front_leg":{"p":[2.5,16.5,-3.5],"b":[[-1.6,-0.5,-1.5,3,8,3,12,34,3,8,3]]},"left_chest":{"p":[5.5,4,3,0,1.5708],"b":[[-3,0,0,8,8,3,45,41,8,8,3]]}}}},
            TRADER_LLAMA_BABY: "LLAMA_BABY",
            LLAMA_BABY_DECOR: {"t":[64,64],"r":{"c":{"head":{"p":[0,12,-4],"b":[[-3.2,-9.2,-4.2,6.4,11.4,4.4,0,0,6,11,4],[-1.7,-7.2,-7.2,3.4,3.4,3.4,0,15,3,3,3],[0.3,-11.2,-3.2,2.4,2.4,2.4,20,4,2,2,2],[-2.7,-11.2,-3.2,2.4,2.4,2.4,20,0,2,2,2]]},"right_front_leg":{"p":[-2.5,16.5,-3.5],"b":[[-1.6,-0.7,-1.7,3.4,8.4,3.4,0,34,3,8,3]]},"right_hind_leg":{"p":[-2.5,16.5,4.5],"b":[[-1.6,-0.7,-1.7,3.4,8.4,3.4,0,45,3,8,3]]},"right_chest":{"p":[-8.5,4,3,0,1.5708],"b":[[-3.2,-0.2,-0.2,8.4,8.4,3.4,45,28,8,8,3]]},"left_hind_leg":{"p":[2.5,16.5,4.5],"b":[[-1.8,-0.7,-1.7,3.4,8.4,3.4,12,45,3,8,3]]},"body":{"p":[0,14,2.5],"b":[[-4.2,-3.2,-8.7,8.4,6.4,13.4,0,15,8,6,13]]},"left_front_leg":{"p":[2.5,16.5,-3.5],"b":[[-1.8,-0.7,-1.7,3.4,8.4,3.4,12,34,3,8,3]]},"left_chest":{"p":[5.5,4,3,0,1.5708],"b":[[-3.2,-0.2,-0.2,8.4,8.4,3.4,45,41,8,8,3]]}}}},
            PIG_BABY: {"t":[32,32],"r":{"c":{"head":{"p":[0,19,-2],"b":[[-3.525,-5.025,-5.025,7.05,6.05,6.05,0,15,7,6,6],[-1.515,-1.99,-6.015,3.03,2.03,1.03,6,27,3,2,1]]},"right_front_leg":{"p":[-2.5,22,-3],"b":[[-1,0,-1,2,2,2,23,0,2,2,2]]},"right_hind_leg":{"p":[-2.5,22,4],"b":[[-1,0,-1,2,2,2,23,4,2,2,2]]},"left_hind_leg":{"p":[2.5,22,4],"b":[[-1,0,-1,2,2,2,0,4,2,2,2]]},"body":{"p":[0,19,0.5],"b":[[-3.5,-3,-4.5,7,6,9,0,0,7,6,9]]},"left_front_leg":{"p":[2.5,22,-3],"b":[[-1,0,-1,2,2,2,0,0,2,2,2]]}}}},
            STRIDER_BABY: {"t":[32,32],"r":{"c":{"left_leg":{"p":[1.5,20],"b":[[-1,0,-1,2,4,2,8,24,2,4,2]]},"right_leg":{"p":[-1.5,20],"b":[[-1,0,-1,2,4,2,0,24,2,4,2]]},"body":{"p":[0,17.25],"b":[[-3.5,-3.75,-4,7,7,8,0,0,7,7,8]],"c":{"bristle0":{"p":[0,-4.25,2],"b":[[-3.5,-2.5,0,7,3,0,0,21,7,3,0]]},"bristle2":{"p":[0,-4.25,-2],"b":[[-3.5,-2.5,0,7,3,0,0,15,7,3,0]]},"bristle1":{"p":[0,-4.25],"b":[[-3.5,-2.5,0,7,3,0,0,18,7,3,0]]}}}}}},
            NAUTILUS_BABY: {"t":[64,64],"r":{"c":{"root":{"p":[-0.5,28,-0.5],"c":{"shell":{"p":[3,-8,-2],"b":[[-6,-4,-1,7,4,7,0,0,7,4,7],[-6,0,-1,7,4,9,0,11,7,4,9],[-6,0,5,7,4,0,23,11,7,4,0]]},"body":{"p":[0.5,-5,3],"b":[[-2.5,-3.01,-1,5,4,7,0,24,5,4,7],[-2.5,-3.01,4.1,5,4,0,0,35,5,4,0]],"c":{"lower_mouth":{"p":[0,-0.01,3.9],"b":[[-2.499,-0.999,0.001,4.998,1.998,1.998,24,28,5,2,2]]},"upper_mouth":{"p":[0,-2.01,3.9],"b":[[-2.499,-0.999,0.001,4.998,1.998,1.998,24,24,5,2,2]]},"inner_mouth":{"p":[0,-1.01,4.9],"b":[[-1.5,-1,-1,3,2,2,24,32,3,2,2]]}}}}}}}},
            HAPPY_GHAST_BABY: {"t":[64,64],"r":{"p":[0,1.2008,0,0,0,0,0.95],"c":{"body":{"p":[0,16],"b":[[-8,-8,-8,16,16,16,0,0,16,16,16]],"c":{"tentacle0":{"p":[-3.75,7,-5,0.4],"b":[[-1,0,-1,2,5,2,0,0,2,5,2]]},"tentacle1":{"p":[1.25,7,-5,0.56829],"b":[[-1,0,-1,2,7,2,0,0,2,7,2]]},"inner_body":{"p":[0,8],"b":[[-7.5,-15.5,-7.5,15,15,15,0,32,16,16,16]]},"tentacle8":{"p":[6.25,7,5,0.59787],"b":[[-1,0,-1,2,5,2,0,0,2,5,2]]},"tentacle6":{"p":[-3.75,7,5,0.34411],"b":[[-1,0,-1,2,8,2,0,0,2,8,2]]},"tentacle7":{"p":[1.25,7,5,0.5314],"b":[[-1,0,-1,2,8,2,0,0,2,8,2]]},"tentacle4":{"p":[-1.25,7,0,0.24863],"b":[[-1,0,-1,2,5,2,0,0,2,5,2]]},"tentacle5":{"p":[3.75,7,0,0.20822],"b":[[-1,0,-1,2,7,2,0,0,2,7,2]]},"tentacle2":{"p":[6.25,7,-5,0.58186],"b":[[-1,0,-1,2,4,2,0,0,2,4,2]]},"tentacle3":{"p":[-6.25,7,0,0.42823],"b":[[-1,0,-1,2,5,2,0,0,2,5,2]]}}}}}},
            PLAYER: {"t":[64,64],"r":{"c":{"head":{"b":[[-4,-8,-4,8,8,8,0,0,8,8,8]],"c":{"hat":{"b":[[-4.5,-8.5,-4.5,9,9,9,32,0,8,8,8]]}}},"right_arm":{"p":[-5,2],"b":[[-3,-2,-2,4,12,4,40,16,4,12,4]],"c":{"right_sleeve":{"b":[[-3.25,-2.25,-2.25,4.5,12.5,4.5,40,32,4,12,4]]}}},"left_leg":{"p":[1.9,12],"b":[[-2,0,-2,4,12,4,16,48,4,12,4]],"c":{"left_pants":{"b":[[-2.25,-0.25,-2.25,4.5,12.5,4.5,0,48,4,12,4]]}}},"left_arm":{"p":[5,2],"b":[[-1,-2,-2,4,12,4,32,48,4,12,4]],"c":{"left_sleeve":{"b":[[-1.25,-2.25,-2.25,4.5,12.5,4.5,48,48,4,12,4]]}}},"right_leg":{"p":[-1.9,12],"b":[[-2,0,-2,4,12,4,0,16,4,12,4]],"c":{"right_pants":{"b":[[-2.25,-0.25,-2.25,4.5,12.5,4.5,0,32,4,12,4]]}}},"body":{"b":[[-4,0,-2,8,12,4,16,16,8,12,4]],"c":{"jacket":{"b":[[-4.25,-0.25,-2.25,8.5,12.5,4.5,16,32,8,12,4]]}}}}}},
            PLAYER_SLIM: {"t":[64,64],"r":{"c":{"head":{"b":[[-4,-8,-4,8,8,8,0,0,8,8,8]],"c":{"hat":{"b":[[-4.5,-8.5,-4.5,9,9,9,32,0,8,8,8]]}}},"right_arm":{"p":[-5,2],"b":[[-2,-2,-2,3,12,4,40,16,3,12,4]],"c":{"right_sleeve":{"b":[[-2.25,-2.25,-2.25,3.5,12.5,4.5,40,32,3,12,4]]}}},"left_leg":{"p":[1.9,12],"b":[[-2,0,-2,4,12,4,16,48,4,12,4]],"c":{"left_pants":{"b":[[-2.25,-0.25,-2.25,4.5,12.5,4.5,0,48,4,12,4]]}}},"left_arm":{"p":[5,2],"b":[[-1,-2,-2,3,12,4,32,48,3,12,4]],"c":{"left_sleeve":{"b":[[-1.25,-2.25,-2.25,3.5,12.5,4.5,48,48,3,12,4]]}}},"right_leg":{"p":[-1.9,12],"b":[[-2,0,-2,4,12,4,0,16,4,12,4]],"c":{"right_pants":{"b":[[-2.25,-0.25,-2.25,4.5,12.5,4.5,0,32,4,12,4]]}}},"body":{"b":[[-4,0,-2,8,12,4,16,16,8,12,4]],"c":{"jacket":{"b":[[-4.25,-0.25,-2.25,8.5,12.5,4.5,16,32,8,12,4]]}}}}}},
            PLAYER_ARMOR_HEAD: {"t":[64,32],"r":{"c":{"head":{"b":[[-5,-9,-5,10,10,10,0,0,8,8,8]],"c":{"hat":{"b":[[-5.5,-9.5,-5.5,11,11,11,32,0,8,8,8]]}}}}}},
            PLAYER_ARMOR_CHEST: {"t":[64,32],"r":{"c":{"right_arm":{"p":[-5,2],"b":[[-4,-3,-3,6,14,6,40,16,4,12,4]]},"left_arm":{"p":[5,2],"b":[[-2,-3,-3,6,14,6,40,16,4,12,4,1]]},"body":{"b":[[-5,-1,-3,10,14,6,16,16,8,12,4]]}}}},
            PLAYER_ARMOR_LEGS: {"t":[64,32],"r":{"c":{"left_leg":{"p":[1.9,12],"b":[[-2.4,-0.4,-2.4,4.8,12.8,4.8,0,16,4,12,4,1]]},"right_leg":{"p":[-1.9,12],"b":[[-2.4,-0.4,-2.4,4.8,12.8,4.8,0,16,4,12,4]]},"body":{"b":[[-4.5,-0.5,-2.5,9,13,5,16,16,8,12,4]]}}}},
            PLAYER_ARMOR_FEET: {"t":[64,32],"r":{"c":{"left_leg":{"p":[1.9,12],"b":[[-2.9,-0.9,-2.9,5.8,13.8,5.8,0,16,4,12,4,1]]},"right_leg":{"p":[-1.9,12],"b":[[-2.9,-0.9,-2.9,5.8,13.8,5.8,0,16,4,12,4]]}}}},
            PLAYER_SLIM_ARMOR_CHEST: "PLAYER_ARMOR_CHEST",
            ELYTRA: {"t":[64,32],"r":{"c":{"right_wing":{"p":[-5,0,0,0.2618,0,0.2618],"b":[[-1,-1,-1,12,22,4,22,0,10,20,2,1]]},"left_wing":{"p":[5,0,0,0.2618,0,-0.2618],"b":[[-11,-1,-1,12,22,4,22,0,10,20,2]]}}}},
            PARROT: {"t":[32,32],"r":{"c":{"head":{"p":[0,15.69,-2.76],"b":[[-1,-1.5,-1,2,3,2,2,2,2,3,2]],"c":{"beak1":{"p":[0,-0.5,-1.5],"b":[[-0.5,-1,-0.5,1,2,1,11,7,1,2,1]]},"beak2":{"p":[0,-1.75,-2.45],"b":[[-0.5,0,-0.5,1,2,1,16,7,1,2,1]]},"feather":{"p":[0,-2.15,0.15,-0.2214],"b":[[0,-4,-2,0,5,4,2,18,0,5,4]]},"head2":{"p":[0,-2,-1],"b":[[-1,-0.5,-2,2,1,4,10,0,2,1,4]]}}},"left_leg":{"p":[1,22,-1.05,-0.0299],"b":[[-0.5,0,-0.5,1,2,1,14,18,1,2,1]]},"right_wing":{"p":[-1.5,16.94,-2.76,-0.6981,-3.14159],"b":[[-0.5,0,-1.5,1,5,3,19,8,1,5,3]]},"right_leg":{"p":[-1,22,-1.05,-0.0299],"b":[[-0.5,0,-0.5,1,2,1,14,18,1,2,1]]},"tail":{"p":[0,21.07,1.16,1.015],"b":[[-1.5,-1,-1,3,4,1,22,1,3,4,1]]},"left_wing":{"p":[1.5,16.94,-2.76,-0.6981,-3.14159],"b":[[-0.5,0,-1.5,1,5,3,19,8,1,5,3]]},"body":{"p":[0,16.5,-3,0.4937],"b":[[-1.5,0,-1.5,3,6,3,2,8,3,6,3]]}}}},
            PLAYER_SPIN_ATTACK: {"t":[64,64],"r":{"c":{"box1":{"p":[0,0,0,0,0,0,1.5],"b":[[-8,0,-8,16,32,16,0,0,16,32,16]]},"box0":{"p":[0,0,0,0,0,0,0.75],"b":[[-8,-9.6,-8,16,32,16,0,0,16,32,16]]}}}}
        };
        const vanillaGeometryCache = new Map();

        /**
         * Creates a layer of a vanilla model. All groups are added to parts by their name, so the parts of several layers
         * (like a horse and its saddle) can be moved together. mat is a material or a function that returns the material of a part.
         */
        function createVanillaLayer(Three, layer, mat, parts, skipPart = () => false) {
            const model = typeof VANILLA_MODELS[layer] === "string" ? VANILLA_MODELS[VANILLA_MODELS[layer]] : VANILLA_MODELS[layer];
            const [texWidth, texHeight] = model.t;
            const create = (part, name, path) => {
                const [x = 0, y = 0, z = 0, xRot = 0, yRot = 0, zRot = 0, scale = 1] = part.p || [];
                const group = new Three.Group();
                group.position.set(x * PIXEL, y * PIXEL, z * PIXEL);
                group.rotation.set(xRot, yRot, zRot, "ZYX");
                group.scale.setScalar(scale);
                group.userData.rest = { position: group.position.clone(), rotation: group.rotation.clone() };
                if (part.b) {
                    if (!vanillaGeometryCache.has(path)) {
                        const geometry = createVanillaGeometry(Three, part.b, texWidth, texHeight);
                        geometry.userData.isCached = true;
                        vanillaGeometryCache.set(path, geometry);
                    }
                    group.add(new Three.Mesh(vanillaGeometryCache.get(path), typeof mat === "function" ? mat(name) : mat));
                }
                for (const [childName, child] of Object.entries(part.c || {})) {
                    if (!skipPart(childName)) group.add(create(child, childName, `${path}/${childName}`));
                }
                (parts[name] ||= []).push(group);
                return group;
            };
            return create(model.r, "root", layer);
        }

        // In the order of the bits of hiddenLayers
        const SKIN_LAYERS = ["hat", "jacket", "left_sleeve", "right_sleeve", "left_pants", "right_pants"];
        const PLAYER_OVERLAY_PARTS = new Set(SKIN_LAYERS);
        const PLAYER_PARTS = ["root", "head", "body", "right_arm", "left_arm", "right_leg", "left_leg"];

        /**
         * Creates a player from vanilla's model. pose contains the parts in vanilla's model space, they are moved by posePlayer.
         * The other parts are attached to them, for things that are built with y pointing up: torso has its origin in the middle
         * of the body, the head, arms and legs at the joint.
         */
        function createPlayerModel(Three, baseMaterial, overlayMaterial, isSlim = false) {
            const root = new Three.Group();
            // The rotation of the whole player and the size, see AvatarRenderer
            const tilt = new Three.Group();
            tilt.scale.setScalar(0.9375);
            root.add(tilt);
            const model = new Three.Group();
            model.position.y = 1.501;
            model.rotation.x = Math.PI;
            tilt.add(model);

            const layerParts = {};
            model.add(createVanillaLayer(Three, isSlim ? "PLAYER_SLIM" : "PLAYER",
                name => PLAYER_OVERLAY_PARTS.has(name) ? overlayMaterial : baseMaterial, layerParts));
            const pose = Object.fromEntries(PLAYER_PARTS.map(name => [name, layerParts[name][0]]));
            const attach = (name, x = 0, y = 0) => {
                const group = new Three.Group();
                group.position.set(x * PIXEL, y * PIXEL, 0);
                group.rotation.x = Math.PI;
                pose[name].add(group);
                return group;
            };
            const armCenter = isSlim ? 0.5 : 1;
            return {
                root, tilt, pose, isSlim,
                layers: SKIN_LAYERS.map(name => layerParts[name][0]),
                torso: attach("body", 0, 6),
                head: attach("head"),
                rightArm: attach("right_arm", -armCenter),
                leftArm: attach("left_arm", armCenter),
                rightLeg: attach("right_leg"),
                leftLeg: attach("left_leg")
            };
        }

        // The cape of vanilla's PlayerCapeModel. Capes are 64x32.
        const CAPE_BOX = [-5, 0, -1, 10, 16, 1, 0, 0];

        function createCape(Three, url, hasChestplate) {
            const mat = createLitMaterial({ side: Three.FrontSide, visible: false });
            loadCapeTexture(url).then(tex => {
                if (tex) { mat.map = tex; mat.visible = true; mat.needsUpdate = true; }
            });
            if (!vanillaGeometryCache.has("cape")) {
                const geometry = createVanillaGeometry(Three, [CAPE_BOX], 64, 32);
                geometry.userData.isCached = true;
                vanillaGeometryCache.set("cape", geometry);
            }
            const cloth = new Three.Group();
            cloth.position.z = 2 * PIXEL;
            cloth.add(new Three.Mesh(vanillaGeometryCache.get("cape"), mat));
            const holder = new Three.Group(); // moves like the body
            holder.add(cloth);
            // Behind a chestplate, see CapeLayer
            const offset = hasChestplate ? new Three.Vector3(0, -0.053125, 0.06875) : new Three.Vector3();
            return { holder, cloth, offset };
        }

        const CAPE_FOLLOW_SPEED = 20 / 3; // like vanilla's 0.25 per tick, but for any frame rate
        const X_AXIS = new Three.Vector3(1, 0, 0), Y_AXIS = new Three.Vector3(0, 1, 0), Z_AXIS = new Three.Vector3(0, 0, 1);
        const capeRotation = new Three.Quaternion();

        /** A cape follows its player with a delay. Like ClientAvatarState, AvatarRenderer.extractCapeState and PlayerCapeModel. */
        function animateCape(Three, instance, bodyYaw, delta) {
            const { cape, track: { position, speed }, parts: { pose } } = instance;
            const motion = instance.capeMotion ||= { cloak: position.clone(), last: position.clone(), bob: 0, distance: 0 };
            const { cloak, last } = motion;
            const decay = Math.exp(-CAPE_FOLLOW_SPEED * delta);
            for (const axis of ["x", "y", "z"]) {
                // How far it stays behind at this speed
                const lag = delta > 0 ? (position[axis] - last[axis]) / delta / CAPE_FOLLOW_SPEED : 0;
                cloak[axis] = position[axis] - lag + (cloak[axis] - last[axis] + lag) * decay;
                if (Math.abs(cloak[axis] - position[axis]) > 10) cloak[axis] = position[axis]; // teleported
            }
            last.copy(position);
            motion.bob += (Math.min(0.1, speed / 20) - motion.bob) * (1 - Math.pow(0.6, delta * 20));
            motion.distance += speed * delta * 0.6;
            if (!cape) return;

            const toRad = Three.MathUtils.degToRad;
            const sin = Math.sin(toRad(bodyYaw)), cos = -Math.cos(toRad(bodyYaw));
            const x = cloak.x - position.x, y = cloak.y - position.y, z = cloak.z - position.z;
            const flap = Math.max(-6, Math.min(32, y * 10)) + Math.sin(motion.distance * 6) * 32 * motion.bob;
            const lean = Math.max(0, Math.min(150, (x * sin + z * cos) * 100));
            const sideways = Math.max(-20, Math.min(20, (x * cos - z * sin) * 100));
            cape.cloth.quaternion.setFromAxisAngle(X_AXIS, toRad(6 + lean / 2 + flap))
                .multiply(capeRotation.setFromAxisAngle(Z_AXIS, toRad(sideways / 2)))
                .multiply(capeRotation.setFromAxisAngle(Y_AXIS, toRad(180 - sideways / 2)));
            cape.holder.position.copy(pose.body.position).add(cape.offset);
            cape.holder.rotation.copy(pose.body.rotation);
        }

        function createShoulderParrot(Three, variant, side) {
            const { mat } = createMountMaterial(Three, `textures/entity/parrot/parrot_${variant === "gray" ? "grey" : variant}.png`);
            const parts = {};
            const holder = new Three.Group();
            holder.position.x = side * 0.4;
            holder.add(createVanillaLayer(Three, "PARROT", mat, parts));
            return { holder, parts };
        }

        /** Like ParrotOnShoulderLayer and ParrotModel, a parrot looks to the same place as its player. */
        function animateShoulderParrot({ holder, parts }, head, isCrouching, walkPos, walkAmount) {
            holder.position.y = isCrouching ? -1.3 : -1.5;
            parts.head[0].rotation.x = head.x;
            parts.head[0].rotation.y = head.y;
            parts.tail[0].rotation.x = parts.tail[0].userData.rest.rotation.x + Math.cos(walkPos * 0.6662) * 0.3 * walkAmount;
            parts.left_wing[0].rotation.z = -0.0873;
            parts.right_wing[0].rotation.z = 0.0873;
        }

        // Swimming strokes and kicks, like in HumanoidModel.setupSwimAnimation
        function poseSwimming(pose, limbPos, moveRightArm, moveLeftArm) {
            const stroke = limbPos % 26;
            const spread = time => time * time - 65 * time;
            let x = 0, right, left;
            if (stroke < 14) {
                const turn = 1.8707964 * spread(stroke) / spread(14);
                left = Math.PI + turn;
                right = Math.PI - turn;
            } else if (stroke < 22) {
                const progress = (stroke - 14) / 8;
                x = HALF_PI * progress;
                left = 5.012389 - 1.8707964 * progress;
                right = 1.2707963 + 1.8707964 * progress;
            } else {
                x = HALF_PI - HALF_PI * (stroke - 22) / 4;
                left = right = Math.PI;
            }
            if (moveLeftArm) pose.left_arm.rotation.set(x, Math.PI, left);
            if (moveRightArm) pose.right_arm.rotation.set(x, Math.PI, right);
            pose.left_leg.rotation.x = 0.3 * Math.cos(limbPos * 0.33333334 + Math.PI);
            pose.right_leg.rotation.x = 0.3 * Math.cos(limbPos * 0.33333334);
        }

        const isUsingArm = (flags, isRight) => Boolean(flags & USING_ITEM) && isRight === !(flags & USING_LEFT_ARM);
        const TWO_HANDED_POSES = new Set(["bow", "crossbow", "crossbow_hold"]);

        function getArmPose(data, isRight, { flags, swing }) {
            const item = itemInArm(data, isRight);
            const isUsing = isUsingArm(flags, isRight);
            if (!item?.id) return "empty";
            if (isChargedCrossbow(data, isRight, flags) && !swing) return "crossbow_hold";
            if (item.use && (isUsing || item.use.pose === "spear")) return item.use.pose;
            return swing?.isStab && swing.isRight === isRight ? "spear" : "item";
        }

        /** Moves the arms depending on the items in them, like AvatarRenderer.getArmPose and HumanoidModel do it. */
        function poseArms(pose, data, track, head, { isCrouching, isInAirOrWater }) {
            const { flags, useTicks } = track;
            const isMainRight = !data.leftHanded;
            const poseOf = isRight => getArmPose(data, isRight, track);
            const mainPose = poseOf(isMainRight);
            let otherPose = poseOf(!isMainRight);
            if (TWO_HANDED_POSES.has(mainPose)) otherPose = itemInArm(data, !isMainRight)?.id ? "item" : "empty";
            const [right, left] = isMainRight ? [mainPose, otherPose] : [otherPose, mainPose];

            const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
            const poseArm = isRight => {
                const side = isRight ? 1 : -1;
                const arm = (isRight ? pose.right_arm : pose.left_arm).rotation, other = (isRight ? pose.left_arm : pose.right_arm).rotation;
                const item = itemInArm(data, isRight);
                switch (isRight ? right : left) {
                    case "empty":
                        arm.y = 0;
                        break;
                    case "item":
                        arm.set(arm.x * 0.5 - Math.PI / 10, 0, arm.z);
                        break;
                    case "block":
                        arm.x = arm.x * 0.5 - 0.9424779 + clamp(head.x, -1.3962634, 0.43633232);
                        arm.y = -side * Math.PI / 6 + clamp(head.y, -Math.PI / 6, Math.PI / 6);
                        break;
                    case "trident":
                        arm.set(arm.x * 0.5 - Math.PI, 0, arm.z);
                        break;
                    case "bow":
                        arm.x = other.x = -HALF_PI + head.x;
                        arm.y = -side * 0.1 + head.y;
                        other.y = side * 0.5 + head.y;
                        break;
                    case "crossbow": {
                        const progress = clamp(useTicks / (item.use.chargeTime || 25), 0, 1);
                        arm.x = -0.97079635;
                        arm.y = -side * 0.8;
                        other.x = -0.97079635 + (-HALF_PI + 0.97079635) * progress;
                        other.y = side * (0.4 + 0.45 * progress);
                        break;
                    }
                    case "crossbow_hold":
                        arm.x = -HALF_PI + head.x + 0.1;
                        arm.y = -side * 0.3 + head.y;
                        other.x = -1.5 + head.x;
                        other.y = side * 0.6 + head.y;
                        break;
                    case "brush":
                        arm.set(arm.x * 0.5 - Math.PI / 5, 0, arm.z);
                        break;
                    case "spyglass":
                        arm.x = clamp(head.x - 1.9198622 - (isCrouching ? 0.2617994 : 0), -2.4, 3.3);
                        arm.y = head.y - side * 0.2617994;
                        break;
                    case "eat":
                    case "drink": {
                        // The game only shows crumbs for this. Here the item is brought to the mouth, and moves a bit every 4 ticks.
                        const raised = Math.sin(Math.min(1, useTicks / 5) * HALF_PI);
                        const chewing = Math.abs(Math.sin(useTicks * Math.PI / 4)) * 0.12 * raised;
                        const rest = arm.x * 0.5 - Math.PI / 10;
                        arm.x = rest + (clamp(head.x, -1.2, 0.6) - 1.62 + chewing - rest) * raised;
                        arm.y = (head.y - side * 0.6) * raised;
                        break;
                    }
                    case "toot_horn":
                        arm.x = clamp(head.x, -1.2, 1.2) - 1.4835298;
                        arm.y = head.y - side * Math.PI / 6;
                        break;
                    case "spear":
                        arm.x = clamp(-HALF_PI + head.x + 0.8 - (isInAirOrWater ? 0.9599311 : 0), -Math.PI * 2 / 3, Math.PI / 6);
                        arm.y = clamp(-side * 0.1 + head.y, -Math.PI / 3, Math.PI / 3);
                        if (isUsingArm(flags, isRight) && item.use?.spear) {
                            const use = spearUse(useTicks, item.use.spear);
                            arm.y -= side * use.swayFast * use.swayIntensity * Math.PI / 180;
                            arm.z -= side * use.swaySlow * use.swayIntensity * 0.5 * Math.PI / 180;
                            arm.x += (-40 * use.raiseStart + 30 * use.raiseMiddle - 20 * use.raiseEnd + 20 * use.lower + 10 * use.raiseBack
                                + 0.6 * use.swaySlow * use.swayIntensity) * Math.PI / 180;
                        }
                        break;
                }
            };

            const isUsing = Boolean(flags & USING_ITEM);
            const isRightFirst = isUsing ? isUsingArm(flags, true) : TWO_HANDED_POSES.has(otherPose) ? isMainRight : !isMainRight;
            poseArm(isRightFirst);
            const firstPose = isRightFirst ? right : left;
            if (!TWO_HANDED_POSES.has(firstPose) && firstPose !== "trident") poseArm(!isRightFirst);
            return { right, left };
        }

        const progress = (value, from, to) => Math.max(0, Math.min(1, (value - from) / (to - from)));

        /** Hitting or placing something, see HumanoidModel.setupAttackAnimation. */
        function poseSwing(pose, { progress: swing, isRight, isStab, isBodyOnly }, head) {
            if (swing <= 0) return;
            const turn = Math.sin(Math.sqrt(swing) * 2 * Math.PI) * 0.2 * (isRight ? 1 : -1);
            const { right_arm: right, left_arm: left } = pose;
            pose.body.rotation.y = turn;
            right.position.x = -Math.cos(turn) * 5 * PIXEL;
            right.position.z = Math.sin(turn) * 5 * PIXEL;
            left.position.x = Math.cos(turn) * 5 * PIXEL;
            left.position.z = -Math.sin(turn) * 5 * PIXEL;
            const arm = (isRight ? right : left).rotation;
            if (isStab) {
                const { back, forward, end } = stabPhases(swing);
                arm.x += (90 * back - 120 * forward + 30 * end) * Math.PI / 180;
                return;
            }
            right.rotation.y += turn;
            left.rotation.y += turn;
            left.rotation.x += turn;
            if (isBodyOnly) return;
            const middle = Math.sin(swing * Math.PI);
            arm.x -= Math.sin((1 - (1 - swing) ** 4) * Math.PI) * 1.2 - middle * (head.x - 0.7) * 0.75;
            arm.y += turn * 2;
            arm.z -= middle * 0.4;
        }

        /** The phases of a stab with a spear, see SpearAnimations.thirdPersonAttackHand. */
        function stabPhases(swing) {
            const last = progress(swing, 0.4, 1);
            return {
                back: (1 - Math.cos(Math.PI * progress(swing, 0, 0.05))) / 2,
                forward: progress(swing, 0.05, 0.2) ** 2,
                end: last === 0 || last === 1 ? last : last < 0.5 ? Math.pow(2, 20 * last - 10) / 2 : (2 - Math.pow(2, -20 * last + 10)) / 2
            };
        }

        /** The movement of a stabbing item in the hand, see SpearAnimations.thirdPersonAttackItem. */
        function stabItemMatrix(Three, swing, reach) {
            const { forward, end } = stabPhases(swing);
            return new Three.Matrix4().makeTranslation(0, -0.125, 0.125)
                .multiply(new Three.Matrix4().makeRotationX(-Three.MathUtils.degToRad(70 * (forward - end))))
                .multiply(new Three.Matrix4().makeTranslation(0, 0.125 + reach * (forward - end), -0.125));
        }

        /** How far a charge with a spear is, see SpearAnimations.UseParams. */
        function spearUse(ticks, [delay, dismount, knockback, damage]) {
            const elastic = x => {
                if (x === 0 || x === 1) return x;
                const wave = Math.sin((20 * x - 11.125) * 1.3962634801864624) / 2;
                return x < 0.5 ? -Math.pow(2, 20 * x - 10) * wave : Math.pow(2, -20 * x + 10) * wave + 1;
            };
            const raise = progress(ticks, 0, delay);
            const lower = 1 - (1 - elastic(progress(ticks - 20, delay + knockback - 40, delay + knockback))) ** 3;
            const raiseBack = progress(ticks, delay + damage - 5, delay + damage);
            const sway = progress(ticks, delay + dismount - 20, delay + dismount);
            const swayIntensity = 2 * Math.sqrt(1 - (sway - 1) ** 2) - 2 * (1 - Math.sqrt(1 - raiseBack * raiseBack));
            return {
                raise, lower, raiseBack, sway, swayIntensity,
                raiseStart: progress(raise, 0, 0.5), raiseMiddle: progress(raise, 0.5, 0.8), raiseEnd: progress(raise, 0.8, 1),
                swaySlow: Math.sin(ticks * 19 * Math.PI / 180) * swayIntensity, swayFast: Math.sin(ticks * 30 * Math.PI / 180) * swayIntensity
            };
        }

        /** The movement of a spear in the hand, see SpearAnimations.thirdPersonUseItem. */
        function spearItemMatrix(Three, ticks, spear, side) {
            const { raise, raiseBack, sway } = spearUse(ticks, spear);
            const rotateAround = (rotation, y, z) => new Three.Matrix4().makeTranslation(0, y, z).multiply(rotation)
                .multiply(new Three.Matrix4().makeTranslation(0, -y, -z));
            const out = 1 - (1 + 2.70158 * (-raise) ** 3 + 1.70158 * raise * raise); // Ease.outBack of 1 - raise
            const toRad = Three.MathUtils.degToRad;
            return new Three.Matrix4().makeTranslation(0, 0, -spear[4] * (out - raiseBack))
                .multiply(rotateAround(new Three.Matrix4().makeRotationX(-toRad(70 * (raise - raiseBack))), -0.03125, 0.125))
                .multiply(rotateAround(new Three.Matrix4().makeRotationY(toRad(side * 90 * (raise - sway))), 0, 0.125));
        }

        // ---- Effects
        function getEffectMaterial(instance, texture) {
            const { effectMaterials } = instance;
            if (!effectMaterials.has(texture)) {
                const { mat } = createMountMaterial(Three, texture);
                mat.userData.isShared = true; // disposed with the player
                effectMaterials.set(texture, mat);
            }
            return effectMaterials.get(texture);
        }

        // Fire glows, so its materials are the same for all players
        let flameMaterials = null;
        function getFlameMaterials() {
            return flameMaterials ||= ["textures/blocks/fire_0.png", "textures/blocks/fire_1.png"].map(texture => {
                const mat = new Three.MeshBasicMaterial({ side: Three.DoubleSide, alphaTest: 0.5, visible: false });
                mat.userData.isShared = true;
                loadItemTexture(texture).then(tex => {
                    if (tex) { mat.map = tex; mat.visible = true; mat.needsUpdate = true; }
                });
                return mat;
            });
        }

        /** Mixes the color with red, like OverlayTexture. */
        function addHurtEffect(material, uniform) {
            addEffect(material, "player_hurt", (shader, addLight) => {
                addLight();
                shader.uniforms.uHurt = uniform;
                shader.fragmentShader = shader.fragmentShader
                    .replace("#include <common>", "#include <common>\nuniform float uHurt;")
                    .replace("#include <dithering_fragment>", "#include <dithering_fragment>\ngl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(1.0, 0.0, 0.0), uHurt);");
            });
        }

        /** The flames of FlameFeatureRenderer, for an entity with this height and a width of 1. They look to positive z. */
        function getFlameGeometry(height) {
            const key = `flame/${height}`;
            if (!vanillaGeometryCache.has(key)) {
                const geometry = new Three.BufferGeometry();
                const positions = [], uvs = [], indices = [];
                let left = height / 1.4, half = 0.5, z = 0.3 - Math.floor(left) * 0.02;
                for (let i = 0; left > 0; i++, left -= 0.45, half *= 0.9, z -= 0.03) {
                    const bottom = i * 0.45, u = Math.floor(i / 2) % 2;
                    positions.push(-half, bottom, z, half, bottom, z, half, bottom + 1.4, z, -half, bottom + 1.4, z);
                    uvs.push(u, 0, 1 - u, 0, 1 - u, 1, u, 1);
                    geometry.addGroup(indices.length, 6, i % 2);
                    indices.push(...[0, 1, 2, 0, 2, 3].map(index => i * 4 + index));
                }
                geometry.setAttribute("position", new Three.Float32BufferAttribute(positions, 3));
                geometry.setAttribute("uv", new Three.Float32BufferAttribute(uvs, 2));
                geometry.setIndex(indices);
                geometry.userData.isCached = true;
                vanillaGeometryCache.set(key, geometry);
            }
            return vanillaGeometryCache.get(key);
        }

        function animateEffects(instance, now, { isSpinning, isCrouching, isLying }) {
            const { parts, track: { flags } } = instance;
            const isHurt = Boolean(flags & (HURT | DEAD));
            if (isHurt && !instance.hurt.value) instance.walkAmount = 1.5; // the legs kick
            instance.hurt.value = isHurt ? 0.302 : 0;

            // The swirl of a trident with riptide, see SpinAttackEffectModel
            if (isSpinning && !parts.spin) {
                parts.spin = {};
                parts.pose.root.add(createVanillaLayer(Three, "PLAYER_SPIN_ATTACK", getEffectMaterial(instance, "textures/entity/trident/trident_riptide.png"), parts.spin));
            }
            if (parts.spin) {
                parts.spin.root[0].visible = isSpinning;
                ["box0", "box1"].forEach((name, index) => {
                    parts.spin[name][0].rotation.y = -(now / 50 * (50 + index * 5) % 360) * Math.PI / 180;
                });
            }

            const isBurning = Boolean(flags & BURNING);
            if (isBurning && !parts.flames) {
                parts.flames = new Three.Mesh(getFlameGeometry(3), getFlameMaterials());
                parts.flames.scale.setScalar(0.6 * 1.4);
                parts.root.add(parts.flames);
            }
            if (parts.flames) {
                parts.flames.visible = isBurning;
                parts.flames.geometry = getFlameGeometry(isLying ? 1 : isCrouching ? 2.5 : 3);
                const view = app.mapViewer.camera?.matrixWorld.elements;
                if (view) parts.flames.rotation.y = Math.atan2(view[8], view[10]) - parts.root.rotation.y;
            }
        }

        // ---- Fishing
        function addHook(instance, hook, maps, time) {
            let entry = instance.hooks.find(({ id }) => id === hook.id);
            if (!entry) instance.hooks.push(entry = { id: hook.id, track: createTrack() });
            if (instance.hooks.length > 3) instance.hooks.shift();
            updateTrack(entry.track, { ...hook, maps }, 0, time);
        }

        const LINE_SEGMENTS = 16;

        /** The bobber and the line to the rod, see FishingHookRenderer. */
        function animateFishing(instance, bodyYaw, time) {
            const { data, track, hooks } = instance;
            // The newest one that was already there. The recording can start a moment later than the throw.
            const hook = track.flags & FISHING ? hooks.findLast(entry => entry.track.samples[0]?.[0] <= time + 200) : null;
            if (!hook) {
                if (instance.fishing) instance.fishing.visible = false;
                return;
            }
            if (!instance.fishing) {
                const size = 0.25;
                if (!vanillaGeometryCache.has("bobber")) {
                    const geometry = new Three.PlaneGeometry(size * 2, size * 2);
                    geometry.userData.isCached = true;
                    vanillaGeometryCache.set("bobber", geometry);
                }
                const line = new Three.Line(new Three.BufferGeometry(), fishingLineMaterial);
                line.geometry.setAttribute("position", new Three.BufferAttribute(new Float32Array((LINE_SEGMENTS + 1) * 3), 3));
                line.frustumCulled = false; // the points change all the time
                instance.fishing = new Three.Group();
                instance.fishing.add(new Three.Mesh(vanillaGeometryCache.get("bobber"), getEffectMaterial(instance, "textures/entity/fishing/fishing_hook.png")), line);
                instance.fishing.userData.light = new Three.Vector2();
                playerContainer.add(instance.fishing);
            }
            playTrack(hook.track, time);
            instance.fishing.userData.light.copy(hook.track.light);
            const { fishing } = instance;
            const [bobber, line] = fishing.children;
            fishing.visible = true;
            fishing.position.copy(hook.track.position);
            if (app.mapViewer.camera) bobber.quaternion.setFromRotationMatrix(app.mapViewer.camera.matrixWorld);

            const isCrouching = Boolean(track.flags & CROUCHING), scale = data.scale || 1;
            const isRight = cleanItemId(data.equipment?.mainHand) === "fishing_rod" ? !data.leftHanded : Boolean(data.leftHanded);
            const yaw = bodyYaw * Math.PI / 180, sin = Math.sin(yaw), cos = Math.cos(yaw);
            const side = (isRight ? 0.35 : -0.35) * scale, forward = 0.8 * scale;
            const eyes = (track.flags & (SWIMMING | GLIDING) ? 0.4 : isCrouching ? 1.27 : 1.62) * scale;
            const start = track.position, end = hook.track.position;
            const x = start.x - cos * side - sin * forward - end.x;
            const y = start.y + eyes - (isCrouching ? 0.1875 : 0) - 0.45 * scale - end.y - 0.25;
            const z = start.z - sin * side + cos * forward - end.z;
            const points = line.geometry.attributes.position;
            for (let i = 0; i <= LINE_SEGMENTS; i++) {
                const t = i / LINE_SEGMENTS;
                points.setXYZ(i, x * t, y * (t * t + t) / 2 + 0.25, z * t);
            }
            points.needsUpdate = true;
        }
        const fishingLineMaterial = new Three.LineBasicMaterial({ color: 0x000000 });

        /** Moves the parts of a player, like AvatarRenderer and HumanoidModel do it. Angles are in vanilla's model space. */
        function posePlayer(Three, instance, bodyYaw, isSitting, now, delta) {
            const { parts: { root, tilt, pose }, data, track, elytraWings } = instance;
            const toRad = Three.MathUtils.degToRad;
            const isSleeping = Boolean(data.sleeping);
            const isGliding = Boolean(track.flags & GLIDING) && !isSleeping;
            const isDying = track.deadTicks > 0;
            const isSpinning = Boolean(track.flags & SPINNING) && !isSleeping && !isDying;
            const isSwimming = Boolean(track.flags & SWIMMING) && !isGliding && !isSleeping && !isSpinning;
            const isCrouching = Boolean(track.flags & CROUCHING) && !isSitting && !isSwimming && !isGliding && !isSleeping;

            // The whole player
            const scale = data.scale || 1;
            root.scale.setScalar(scale);
            root.rotation.set(0, -toRad(bodyYaw), 0);
            tilt.position.set(0, 0, 0);
            tilt.rotation.set(0, 0, 0, "ZYX");
            if (isDying) {
                // Falls over
                tilt.rotation.z = -HALF_PI * Math.min(1, Math.sqrt(Math.max(0, track.deadTicks - 1) / 20 * 1.6));
            } else if (isSpinning) {
                tilt.rotation.set(HALF_PI + toRad(track.pitch), -toRad(75) * (now / 50 % 4.8), 0, "XYZ");
            } else if (isSleeping) {
                // LivingEntityRenderer.sleepDirectionToRotation
                const bedRotation = { south: 90, west: 0, north: 270, east: 180 }[String(data.sleepDirection || "").toLowerCase()];
                root.rotation.y = toRad(bedRotation ?? bodyYaw);
                tilt.rotation.set(0, HALF_PI, HALF_PI);
                if (bedRotation !== undefined) tilt.position.x = 1.62 - 0.1 / scale; // the head is on the pillow
            } else if (isGliding) {
                tilt.rotation.x = HALF_PI + toRad(track.pitch);
            } else if (isSwimming) {
                tilt.rotation.x = HALF_PI + (track.flags & CRAWLING ? 0 : toRad(track.pitch));
                tilt.position.set(0, -1, -0.3).applyEuler(tilt.rotation);
            } else if (isCrouching) {
                tilt.position.y = -2 * PIXEL;
            }

            for (const name of PLAYER_PARTS) {
                pose[name].position.copy(pose[name].userData.rest.position);
                pose[name].rotation.set(0, 0, 0);
            }

            // Head
            const headYaw = ((track.headYaw - bodyYaw + 540) % 360 + 360) % 360 - 180;
            if (!isSleeping) {
                pose.head.rotation.set(isGliding || isSwimming ? -Math.PI / 4 : toRad(track.pitch), toRad(headYaw), 0);
            }

            // Arms and legs
            updateWalkAnimation(instance, isSitting || isSleeping || isGliding ? 0 : track.speed, delta);
            const amount = isSitting || isSleeping || isGliding ? 0 : Math.min(1, instance.walkAmount);
            const swing = Math.cos(instance.walkPos * 0.6662) * amount;
            pose.right_arm.rotation.x = -swing;
            pose.left_arm.rotation.x = swing;
            pose.right_leg.rotation.set(swing * 1.4, 0.005, 0.005);
            pose.left_leg.rotation.set(-swing * 1.4, -0.005, -0.005);
            if (isSitting) {
                pose.right_arm.rotation.x -= Math.PI / 5;
                pose.left_arm.rotation.x -= Math.PI / 5;
                pose.right_leg.rotation.set(-1.4137167, Math.PI / 10, 0.07853982);
                pose.left_leg.rotation.set(-1.4137167, -Math.PI / 10, -0.07853982);
            }
            const head = { x: isGliding ? -Math.PI / 4 : isSleeping ? 0 : toRad(track.pitch), y: isSleeping ? 0 : toRad(headYaw) };
            const armPoses = isSleeping ? {} : poseArms(pose, data, track, head, { isCrouching, isInAirOrWater: isGliding || isSwimming });
            if (track.swing && !isSleeping) poseSwing(pose, track.swing, head);
            if (isCrouching) {
                pose.body.rotation.x = 0.5;
                pose.right_arm.rotation.x += 0.4;
                pose.left_arm.rotation.x += 0.4;
                pose.right_leg.position.z += 4 * PIXEL;
                pose.left_leg.position.z += 4 * PIXEL;
                pose.head.position.y += 4.2 * PIXEL;
                for (const name of ["body", "right_arm", "left_arm"]) pose[name].position.y += 3.2 * PIXEL;
            }
            // Slow movement of the arms while idle, see AnimationUtils.bobModelPart
            const age = now * 0.02 + instance.idleOffset * 7;
            const bobX = Math.sin(age * 0.067) * 0.05, bobZ = Math.cos(age * 0.09) * 0.05 + 0.05;
            if (armPoses.right !== "spyglass") {
                pose.right_arm.rotation.x += bobX;
                pose.right_arm.rotation.z += bobZ;
            }
            if (armPoses.left !== "spyglass") {
                pose.left_arm.rotation.x -= bobX;
                pose.left_arm.rotation.z -= bobZ;
            }
            if (isSwimming) {
                const { swing, flags } = track;
                const isFree = isRight => !(flags & USING_ITEM) && armPoses[isRight ? "right" : "left"] !== "spear" && swing?.isRight !== isRight;
                poseSwimming(pose, instance.walkPos, isFree(true), isFree(false));
            }
            animateHeldItems(Three, instance, { x: pose.head.rotation.x, y: pose.head.rotation.y }, isSleeping);

            animateCape(Three, instance, bodyYaw, delta);
            instance.parts.layers.forEach((layer, index) => { layer.visible = !((data.hiddenLayers || 0) & 1 << index); });
            animateEffects(instance, now, { isSpinning, isCrouching, isLying: isSwimming || isGliding || isSpinning });
            for (const parrot of instance.shoulderParrots) {
                animateShoulderParrot(parrot, { x: toRad(track.pitch), y: toRad(headYaw) }, isCrouching, instance.walkPos, amount);
            }

            // Elytra, see ElytraAnimationState
            if (elytraWings) {
                let x = 0.2617994, y = 0, z = -0.2617994;
                if (isGliding) {
                    // Spread, but folded while diving
                    const spread = 1 - Math.pow(Math.max(0, Math.sin(toRad(track.pitch))), 1.5);
                    x += (0.34906584 - x) * spread;
                    z += (-HALF_PI - z) * spread;
                } else if (isCrouching) {
                    [x, y, z] = [0.6981317, 0.08726646, -0.7853982];
                }
                elytraWings.left.rotation.set(x, y, z);
                elytraWings.right.rotation.set(x, -y, -z);
                elytraWings.left.position.y = elytraWings.right.position.y = isCrouching ? 3 * PIXEL : 0;
            }
        }

        function createMountMaterial(Three, texturePath, fallbackPath = null) {
            const mat = createLitMaterial({
                side: Three.DoubleSide,
                alphaTest: 0.5,
                depthWrite: true,
                visible: false // until the texture is loaded
            });
            const setTexture = tex => {
                if (tex) { mat.map = tex; mat.visible = true; mat.needsUpdate = true; }
            };
            if (texturePath) {
                loadVehicleTexture(texturePath).then(tex => tex || (fallbackPath && loadVehicleTexture(fallbackPath))).then(setTexture);
            }
            return { mat, setTexture };
        }

        /** Creates a mount from layers with a model layer, a material and optionally a filter for its parts. */
        function createMount(Three, layers) {
            // From vanilla's model space to ours, like in LivingEntityRenderer
            const model = new Three.Group();
            model.position.y = 1.501;
            model.rotation.x = Math.PI;
            const parts = {};
            for (const { layer, mat, skipPart } of layers) {
                model.add(createVanillaLayer(Three, layer, mat, parts, skipPart));
            }
            const root = new Three.Group();
            root.add(model);
            return { root, parts };
        }

        const equipmentTexture = (folder, name = "saddle") => `textures/entity/equipment/${folder}/${name}.png`;
        const withoutChests = hasChest => (name => !hasChest && name.endsWith("_chest"));

        // Parts of vanilla's BoatModel and RaftModel: position, rotation and boxes with origin, size and texture offset
        const HALF_PI = Math.PI / 2;
        const boatPaddles = (y, leftUv, rightUv) => ({
            leftPaddle: { pos: [3, y, 9], boxes: [[[-1, 0, -5], [2, 2, 18], leftUv], [[-1.001, -3, 8], [1, 6, 7], leftUv]] },
            rightPaddle: { pos: [3, y, -9], boxes: [[[-1, 0, -5], [2, 2, 18], rightUv], [[0.001, -3, 8], [1, 6, 7], rightUv]] }
        });
        const boatChest = (y) => ({
            chestBottom: { pos: [-2, y, -6], rot: [0, -HALF_PI, 0], boxes: [[[0, 0, 0], [12, 8, 12], [0, 76]]] },
            chestLid: { pos: [-2, y - 4, -6], rot: [0, -HALF_PI, 0], boxes: [[[0, 0, 0], [12, 4, 12], [0, 59]]] },
            chestLock: { pos: [-1, y - 1, -1], rot: [0, -HALF_PI, 0], boxes: [[[0, 0, 0], [2, 4, 1], [0, 59]]] }
        });
        const BOAT_PARTS = {
            bottom: { pos: [0, 3, 1], rot: [HALF_PI, 0, 0], boxes: [[[-14, -9, -3], [28, 16, 3], [0, 0]]] },
            back: { pos: [-15, 4, 4], rot: [0, 3 * HALF_PI, 0], boxes: [[[-13, -7, -1], [18, 6, 2], [0, 19]]] },
            front: { pos: [15, 4, 0], rot: [0, HALF_PI, 0], boxes: [[[-8, -7, -1], [16, 6, 2], [0, 27]]] },
            right: { pos: [0, 4, -9], rot: [0, Math.PI, 0], boxes: [[[-14, -7, -1], [28, 6, 2], [0, 35]]] },
            left: { pos: [0, 4, 9], boxes: [[[-14, -7, -1], [28, 6, 2], [0, 43]]] },
            ...boatPaddles(-5, [62, 0], [62, 20])
        };
        const RAFT_PARTS = {
            // The two layers are 0.02 pixels apart, so the faces between them don't flicker
            bottom: {
                pos: [0, -2.1, 1], rot: [HALF_PI, 0, 0],
                boxes: [[[-14, -11, -4], [28, 20, 4], [0, 0]], [[-14, -9, -8.02], [28, 16, 4], [0, 0]]]
            },
            ...boatPaddles(-4, [0, 24], [40, 24])
        };
        const BOAT_CHEST_PARTS = boatChest(-5);
        const RAFT_CHEST_PARTS = boatChest(-10.1);

        // Vanilla's AbstractBoatModel.animatePaddle. A time of 0 is the pose of a resting paddle.
        function updateBoatPaddleTransform(paddleGroup, isLeft, rowingTime = 0) {
            const lerp = (min, max, sin) => min + (max - min) * (sin + 1) / 2;
            const xRot = lerp(-1.0471976, -0.2617994, Math.sin(-rowingTime));
            const yRot = lerp(-0.7853982, 0.7853982, Math.sin(-rowingTime + 1));
            paddleGroup.rotation.set(xRot, isLeft ? yRot : Math.PI - yRot, 0.19634955, "ZYX");
        }

        function createBoatMesh(Three, woodType = "oak", isChest = false) {
            const cleanWood = (woodType || "oak").toLowerCase();
            const isRaft = cleanWood.includes("bamboo");
            const textureFolder = isChest ? "chest_boat" : "boat";
            const textureHeight = isChest ? 128 : 64;

            const mat = createLitMaterial({
                color: 0xffffff,
                side: Three.DoubleSide,
                alphaTest: 0.5,
                depthWrite: true
            });
            loadVehicleTexture(`textures/entity/${textureFolder}/${cleanWood}.png`)
                .then(tex => tex || loadVehicleTexture(`textures/entity/${textureFolder}/oak.png`))
                .then(tex => {
                    if (tex) { mat.map = tex; mat.needsUpdate = true; }
                });

            // From vanilla's model space to ours, like in AbstractBoatRenderer
            const model = new Three.Group();
            model.position.y = 6 * PIXEL;
            model.rotation.set(Math.PI, HALF_PI, 0);

            const parts = {
                ...(isRaft ? RAFT_PARTS : BOAT_PARTS),
                ...(isChest ? (isRaft ? RAFT_CHEST_PARTS : BOAT_CHEST_PARTS) : {})
            };
            const groups = {};
            for (const [name, part] of Object.entries(parts)) {
                const group = new Three.Group();
                group.position.set(...part.pos.map(value => value * PIXEL));
                if (part.rot) group.rotation.set(...part.rot, "ZYX");
                for (const [origin, size, uv] of part.boxes) {
                    group.add(new Three.Mesh(createVanillaGeometry(Three, [[...origin, ...size, ...uv]], 128, textureHeight), mat));
                }
                model.add(group);
                groups[name] = group;
            }
            updateBoatPaddleTransform(groups.leftPaddle, true);
            updateBoatPaddleTransform(groups.rightPaddle, false);

            const root = new Three.Group();
            root.add(model);
            return { root: root, mat: mat, isRaft: isRaft, leftPaddle: groups.leftPaddle, rightPaddle: groups.rightPaddle };
        }

        function createPigMesh(Three, variant = "temperate", isSaddled = false) {
            const cleanVariant = (variant || "temperate").toLowerCase();
            const base = createMountMaterial(Three, `textures/entity/pig/pig_${cleanVariant}.png`, "textures/entity/pig/pig_temperate.png");
            const layers = [{ layer: cleanVariant === "cold" ? "COLD_PIG" : "PIG", mat: base.mat }];
            if (isSaddled) layers.push({ layer: "PIG_SADDLE", mat: createMountMaterial(Three, equipmentTexture("pig_saddle")).mat });
            return createMount(Three, layers);
        }

        // The coat of a horse with its markings on top
        async function loadHorseTexture(Three, coatPath, markingsPath) {
            const [coat, markings] = await Promise.all([loadVehicleTexture(coatPath), loadVehicleTexture(markingsPath)]);
            if (!coat || !markings) return coat;
            const canvas = document.createElement("canvas");
            canvas.width = coat.image.width;
            canvas.height = coat.image.height;
            const ctx = canvas.getContext("2d");
            ctx.drawImage(coat.image, 0, 0);
            ctx.drawImage(markings.image, 0, 0);
            const tex = new Three.CanvasTexture(canvas);
            tex.userData.isDynamic = true; // belongs to this horse only, so it is disposed with it
            return configureTexture(tex);
        }

        function createHorseMesh(Three, type = "horse", variant = "brown", markings = "none", isSaddled = false, armor = null, armorColor = null, hasChest = false) {
            const cleanType = (type || "horse").toLowerCase();
            const kind = ["donkey", "mule", "skeleton_horse", "zombie_horse"].includes(cleanType) ? cleanType : "horse";
            const isHorse = kind === "horse";
            const fileNames = { donkey: "donkey", mule: "mule", skeleton_horse: "horse_skeleton", zombie_horse: "horse_zombie" };
            const coatPath = `textures/entity/horse/${fileNames[kind] || `horse_${(variant || "brown").toLowerCase().replace(/[\s_]/g, "")}`}.png`;
            const cleanMarkings = (markings || "none").toLowerCase().replace(/[\s_]/g, "");

            let base;
            if (isHorse && cleanMarkings !== "none") {
                base = createMountMaterial(Three, null);
                loadHorseTexture(Three, coatPath, `textures/entity/horse/horse_markings_${cleanMarkings}.png`).then(base.setTexture);
            } else {
                base = createMountMaterial(Three, coatPath);
            }
            const layers = [{ layer: kind.toUpperCase(), mat: base.mat, skipPart: withoutChests(hasChest) }];

            if (armor && (isHorse || kind === "zombie_horse")) {
                const armorLayer = isHorse ? "HORSE_ARMOR" : "UNDEAD_HORSE_ARMOR";
                const cleanArmor = armor.toLowerCase().replace("golden", "gold");
                const armorMat = createMountMaterial(Three, equipmentTexture("horse_body", cleanArmor)).mat;
                layers.push({ layer: armorLayer, mat: armorMat });
                if (cleanArmor === "leather") {
                    armorMat.color.setHex(armorColor ?? 0xA06540);
                    const overlayMat = createMountMaterial(Three, equipmentTexture("horse_body", "leather_overlay")).mat;
                    overlayMat.polygonOffset = true;
                    overlayMat.polygonOffsetFactor = -1;
                    overlayMat.polygonOffsetUnits = -1;
                    layers.push({ layer: armorLayer, mat: overlayMat });
                }
            }
            if (isSaddled) {
                const saddleFolder = kind === "donkey" || kind === "mule" ? `${kind}_saddle` : "horse_saddle";
                layers.push({ layer: `${kind.toUpperCase()}_SADDLE`, mat: createMountMaterial(Three, equipmentTexture(saddleFolder)).mat });
            }
            return createMount(Three, layers);
        }

        function createStriderMesh(Three, isSaddled = false, isCold = false) {
            const layers = [{ layer: "STRIDER", mat: createMountMaterial(Three, `textures/entity/strider/${isCold ? "strider_cold" : "strider"}.png`).mat }];
            if (isSaddled) layers.push({ layer: "STRIDER_SADDLE", mat: createMountMaterial(Three, equipmentTexture("strider_saddle")).mat });
            return createMount(Three, layers);
        }

        function createCamelMesh(Three, isSaddled = false, isHusk = false) {
            const kind = isHusk ? "camel_husk" : "camel";
            const layers = [{ layer: "CAMEL", mat: createMountMaterial(Three, `textures/entity/camel/${kind}.png`).mat }];
            if (isSaddled) layers.push({ layer: `${kind.toUpperCase()}_SADDLE`, mat: createMountMaterial(Three, equipmentTexture(`${kind}_saddle`)).mat });
            return createMount(Three, layers);
        }

        function createLlamaMesh(Three, variant = "creamy", carpetColor = null, isTrader = false, hasChest = false) {
            const cleanVariant = (variant || "creamy").toLowerCase();
            const skipPart = withoutChests(hasChest);
            const base = createMountMaterial(Three, `textures/entity/llama/llama_${cleanVariant}.png`, "textures/entity/llama/llama_creamy.png");
            const layers = [{ layer: isTrader ? "TRADER_LLAMA" : "LLAMA", mat: base.mat, skipPart }];
            const decor = carpetColor || (isTrader ? "trader_llama" : null);
            if (decor) layers.push({ layer: "LLAMA_DECOR", mat: createMountMaterial(Three, equipmentTexture("llama_body", decor)).mat, skipPart });
            return createMount(Three, layers);
        }

        function createNautilusMesh(Three, isZombie = false, isSaddled = false, armor = null, variant = null) {
            const hasCorals = isZombie && variant === "warm";
            const texture = hasCorals ? "zombie_nautilus_coral" : isZombie ? "zombie_nautilus" : "nautilus";
            const layers = [{
                layer: hasCorals ? "ZOMBIE_NAUTILUS_CORAL" : isZombie ? "ZOMBIE_NAUTILUS" : "NAUTILUS",
                mat: createMountMaterial(Three, `textures/entity/nautilus/${texture}.png`).mat
            }];
            if (armor) layers.push({ layer: "NAUTILUS_ARMOR", mat: createMountMaterial(Three, equipmentTexture("nautilus_body", armor.toLowerCase().replace("golden", "gold"))).mat });
            if (isSaddled) layers.push({ layer: "NAUTILUS_SADDLE", mat: createMountMaterial(Three, equipmentTexture("nautilus_saddle")).mat });
            return createMount(Three, layers);
        }

        function createHappyGhastMesh(Three, harnessColor = null) {
            const layers = [{ layer: "HAPPY_GHAST", mat: createMountMaterial(Three, "textures/entity/ghast/happy_ghast.png").mat }];
            if (harnessColor) {
                layers.push({ layer: "HAPPY_GHAST_ROPES", mat: createMountMaterial(Three, "textures/entity/ghast/happy_ghast_ropes.png").mat });
                const cleanColor = harnessColor.toLowerCase().replace(/_harness$/, "");
                layers.push({ layer: "HAPPY_GHAST_HARNESS", mat: createMountMaterial(Three, equipmentTexture("happy_ghast_body", `${cleanColor}_harness`)).mat });
            }
            const mount = createMount(Three, layers);
            if (harnessColor) {
                mount.ropes = mount.parts.root[1];
                // The harness squeezes the body, see HappyGhastModel
                mount.parts.body.forEach(body => body.scale.setScalar(0.9375));
            }
            return mount;
        }

        // Babies have their own models and textures. Returns null for mobs without a baby.
        function createBabyMesh(Three, type, vehicleData) {
            const variant = (vehicleData.variant || "").toLowerCase();
            const horseVariant = variant.replace(/[\s_]/g, "") || "brown";
            const [texture, fallback] = {
                horse: [`horse/horse_${horseVariant}`, "horse/horse_brown"],
                donkey: ["horse/donkey"],
                mule: ["horse/mule"],
                skeleton_horse: ["horse/horse_skeleton"],
                zombie_horse: ["horse/horse_zombie"],
                camel: ["camel/camel"],
                llama: [`llama/llama_${variant || "creamy"}`, "llama/llama_creamy"],
                trader_llama: [`llama/llama_${variant || "creamy"}`, "llama/llama_creamy"],
                pig: [`pig/pig_${variant || "temperate"}`, "pig/pig_temperate"],
                strider: [`strider/${variant === "strider_cold" ? "strider_cold" : "strider"}`],
                nautilus: ["nautilus/nautilus"],
                happy_ghast: ["ghast/happy_ghast"]
            }[type] || [];
            if (!texture) return null;
            const path = name => `textures/entity/${name}_baby.png`;

            let base;
            const markings = (vehicleData.markings || "none").toLowerCase().replace(/[\s_]/g, "");
            if (type === "horse" && markings !== "none") {
                base = createMountMaterial(Three, null);
                loadHorseTexture(Three, path(texture), path(`horse/horse_markings_${markings}`)).then(base.setTexture);
            } else {
                base = createMountMaterial(Three, path(texture), fallback && path(fallback));
            }
            const skipPart = withoutChests(false);
            const layers = [{ layer: `${type.toUpperCase()}_BABY`, mat: base.mat, skipPart }];
            if (type === "trader_llama") {
                layers.push({ layer: "LLAMA_BABY_DECOR", mat: createMountMaterial(Three, equipmentTexture("llama_body", "trader_llama_baby")).mat, skipPart });
            }
            return createMount(Three, layers);
        }

        function createVehicleModel(Three, vehicleData) {
            if (!vehicleData) return null;
            const type = (vehicleData.type || "").toLowerCase();
            const baby = vehicleData.baby ? createBabyMesh(Three, type, vehicleData) : null;
            if (baby) return baby;
            if (type.includes("minecart")) {
                return createMinecartMesh(Three, Boolean(vehicleData.chest || type.includes("chest")), vehicleData.variant);
            } else if (type.includes("boat") || type.includes("raft")) {
                return createBoatMesh(Three, vehicleData.variant, Boolean(vehicleData.chest || type.includes("chest")));
            } else if (type.includes("pig")) {
                return createPigMesh(Three, vehicleData.variant, Boolean(vehicleData.saddled));
            } else if (type.includes("horse") || type.includes("donkey") || type.includes("mule") || type.includes("skeleton_horse") || type.includes("zombie_horse")) {
                return createHorseMesh(
                    Three,
                    type,
                    vehicleData.variant,
                    vehicleData.markings,
                    Boolean(vehicleData.saddled),
                    vehicleData.armor,
                    vehicleData.armorColor,
                    Boolean(vehicleData.chest)
                );
            } else if (type.includes("llama")) {
                return createLlamaMesh(
                    Three,
                    vehicleData.variant || "creamy",
                    vehicleData.armor,
                    type.includes("trader") || vehicleData.variant === "trader_llama",
                    Boolean(vehicleData.chest)
                );
            } else if (type.includes("strider")) {
                return createStriderMesh(Three, Boolean(vehicleData.saddled), vehicleData.variant === "strider_cold");
            } else if (type.includes("camel")) {
                return createCamelMesh(Three, Boolean(vehicleData.saddled), type.includes("husk"));
            } else if (type.includes("nautilus")) {
                return createNautilusMesh(
                    Three,
                    type.includes("zombie"),
                    Boolean(vehicleData.saddled),
                    vehicleData.armor,
                    vehicleData.variant
                );
            } else if (type.includes("ghast")) {
                return createHappyGhastMesh(Three, vehicleData.armor || (vehicleData.saddled ? "white" : null));
            } else if (type.includes("cushion")) {
                return createCushionMesh(Three, vehicleData.variant);
            }
            return null;
        }

        const BOAT_QUAD_LEASH_OFFSETS = [
            new Three.Vector3(-0.525, 0.495, 0.88),
            new Three.Vector3(-0.525, 0.495, -0.88),
            new Three.Vector3(0.525, 0.495, -0.88),
            new Three.Vector3(0.525, 0.495, 0.88)
        ];
        const GHAST_QUAD_LEASH_OFFSETS = [
            new Three.Vector3(-1.875, 0.125, 1.625),
            new Three.Vector3(-1.875, 0.125, -1.875),
            new Three.Vector3(1.875, 0.125, -1.875),
            new Three.Vector3(1.875, 0.125, 1.625)
        ];

        function getOrCreateLeashGroup(Three, vRecord) {
            if (!vRecord.leashGroup) {
                const group = new Three.Group();
                const leashMat = createLitMaterial({
                    color: 0x5a3921,
                    side: Three.DoubleSide
                });
                const cylinders = [];
                for (let i = 0; i < 4; i++) {
                    const geom = new Three.CylinderGeometry(0.02, 0.02, 1, 4);
                    const mesh = new Three.Mesh(geom, leashMat);
                    group.add(mesh);
                    cylinders.push(mesh);
                }
                group.userData = { cylinders, leashMat, light: vRecord.track.light };
                playerContainer.add(group);
                vRecord.leashGroup = group;
            }
            return vRecord.leashGroup;
        }

        function updateQuadLeashes(Three, vRecord, holder) {
            if (!vRecord || !holder) return;
            const leashGroup = getOrCreateLeashGroup(Three, vRecord);
            const cylinders = leashGroup.userData.cylinders;

            const isGhastHolder = Boolean(holder.isGhast);
            const isBoatVehicle = Boolean(vRecord.isBoatOrRaft);

            const count = (isGhastHolder && isBoatVehicle) ? 4 : 1;

            const vRot = vRecord.root.rotation.y;
            const hRot = holder.root.rotation.y;

            for (let i = 0; i < 4; i++) {
                if (i >= count) {
                    cylinders[i].visible = false;
                    continue;
                }

                let pStart;
                if (isBoatVehicle) {
                    pStart = BOAT_QUAD_LEASH_OFFSETS[i].clone();
                } else {
                    pStart = new Three.Vector3(0, 0.5, 0);
                }
                pStart.multiplyScalar(vRecord.root.scale.x).applyAxisAngle(new Three.Vector3(0, 1, 0), vRot);
                pStart.add(vRecord.track.position);

                let pEnd;
                if (isGhastHolder) {
                    pEnd = GHAST_QUAD_LEASH_OFFSETS[i].clone();
                } else {
                    pEnd = new Three.Vector3(0, 0.5, 0);
                }
                pEnd.multiplyScalar(holder.root.scale.x).applyAxisAngle(new Three.Vector3(0, 1, 0), hRot);
                pEnd.add(holder.track.position);

                const deltaVec = new Three.Vector3().subVectors(pEnd, pStart);
                const dist = deltaVec.length();

                if (dist < 0.01) {
                    cylinders[i].visible = false;
                } else {
                    cylinders[i].visible = true;
                    cylinders[i].position.set(
                        (pStart.x + pEnd.x) * 0.5,
                        (pStart.y + pEnd.y) * 0.5,
                        (pStart.z + pEnd.z) * 0.5
                    );
                    cylinders[i].scale.set(1, dist, 1);
                    const dir = deltaVec.normalize();
                    cylinders[i].quaternion.setFromUnitVectors(new Three.Vector3(0, 1, 0), dir);
                }
            }
            leashGroup.visible = Boolean(vRecord.root.visible && holder.root.visible && playerContainer.visible);
        }

        function destroyVehicleRecord(vRecord) {
            if (!vRecord) return;
            if (vRecord.leashGroup) {
                vRecord.leashGroup.traverse(child => {
                    if (child.geometry && !child.geometry.userData?.isCached) {
                        child.geometry.dispose();
                    }
                    if (child.material) {
                        child.material.dispose();
                    }
                });
                if (vRecord.leashGroup.parent) {
                    vRecord.leashGroup.parent.remove(vRecord.leashGroup);
                }
                vRecord.leashGroup = null;
            }
            if (!vRecord.root) return;
            vRecord.root.traverse(child => {
                if (child.geometry && !child.geometry.userData?.isCached) {
                    child.geometry.dispose();
                }
                if (child.material) {
                    const mats = Array.isArray(child.material) ? child.material : [child.material];
                    mats.forEach(m => {
                        if (m.userData?.isShared) return;
                        if (m.map?.userData?.isDynamic) m.map.dispose();
                        m.dispose();
                    });
                }
            });
            if (vRecord.root.parent) {
                vRecord.root.parent.remove(vRecord.root);
            }
        }

        const activeVehicles = new Map();

        function destroyPlayerModel(parts) {
            if (!parts) return;
            if (parts.equipGroups) {
                clearEquipment(parts.equipGroups);
            }
            if (parts.root) {
                parts.root.traverse(child => {
                    if (child.geometry && !child.geometry.userData?.isCached) {
                        child.geometry.dispose();
                    }
                });
                if (parts.root.parent) {
                    parts.root.parent.remove(parts.root);
                }
            }
        }

        // BlueMap moves the name of a player on its own. It has to stay above the model, and following a player gets smoother.
        function takeOverNativeMarker(instance, marker) {
            releaseNativeMarker(instance);
            instance.nativeMarker = marker;
            const { updateFromData } = Object.getPrototypeOf(marker);
            marker.updateFromData = data => updateFromData.call(marker, {
                ...data,
                position: { x: marker.position.x, y: marker.position.y - 1.8, z: marker.position.z },
                rotation: { ...marker.data.rotation }
            });
        }

        function releaseNativeMarker(instance) {
            if (instance.nativeMarker) delete instance.nativeMarker.updateFromData;
            instance.nativeMarker = null;
        }

        function destroyPlayerInstance(instance) {
            if (!instance) return;
            releaseNativeMarker(instance);
            instance.isDestroyed = true;
            instance.dynamicHeldItems = [];
            destroyPlayerModel(instance.parts);
            if (instance.fishing) {
                instance.fishing.children[1].geometry.dispose();
                playerContainer.remove(instance.fishing);
            }
            if (instance.baseMaterial) instance.baseMaterial.dispose();
            if (instance.overlayMaterial) instance.overlayMaterial.dispose();
            for (const material of instance.effectMaterials.values()) material.dispose();
        }

        function createPlayerInstance(data, dataTime) {
            const isSlimInitial = Boolean(data.slim);

            const baseMaterial = createLitMaterial({
                color: 0xffffff,
                side: Three.FrontSide
            });
            baseMaterial.userData.isShared = true;

            const overlayMaterial = createLitMaterial({
                color: 0xffffff,
                transparent: true,
                alphaTest: 0.5,
                depthWrite: true,
                side: Three.FrontSide,
                polygonOffset: true,
                polygonOffsetFactor: -1,
                polygonOffsetUnits: -1
            });
            overlayMaterial.userData.isShared = true;
            const hurt = { value: 0 };
            addHurtEffect(baseMaterial, hurt);
            addHurtEffect(overlayMaterial, hurt);

            let parts = createPlayerModel(Three, baseMaterial, overlayMaterial, isSlimInitial);
            setupEquipmentGroups(parts);

            playerContainer.add(parts.root);

            const instance = {
                data: data,
                parts: parts,
                baseMaterial: baseMaterial,
                overlayMaterial: overlayMaterial,
                dynamicHeldItems: [],
                track: createTrack(),
                effectMaterials: new Map(),
                idleOffset: (data.uuid ? (data.uuid.split('').reduce((acc, c) => acc + c.charCodeAt(0), 0) % 100) * 0.1 : Math.random() * 10),
                elytraWings: null,
                shoulderParrots: [],
                heldItems: [],
                updates: [],
                hooks: [],
                fishing: null,
                hurt,
                dataTime
            };

            if (data.equipment) {
                updateEquipment(instance, data.equipment);
            }

            applySkin(instance, data);
            return instance;
        }


        function syncVehicleData(vData, time) {
            if (!vData || !vData.id) return null;
            const vId = vData.id;
            const typeKey = `${vData.type}_${vData.variant || ""}_${vData.markings || ""}_${Boolean(vData.saddled)}_${Boolean(vData.chest)}_${vData.armor || ""}_${vData.armorColor || ""}_${Boolean(vData.baby)}`;

            let vRecord = activeVehicles.get(vId);
            const track = vRecord?.track || createTrack(); // keep moving if only the look changes
            if (!vRecord || vRecord.typeKey !== typeKey) {
                if (vRecord) {
                    destroyVehicleRecord(vRecord);
                    activeVehicles.delete(vId);
                }
                const modelObj = createVehicleModel(Three, vData);
                if (modelObj && modelObj.root) {
                    playerContainer.add(modelObj.root);
                    const typeStr = (vData.type || "").toLowerCase();
                    const isBoatOrRaft = typeStr.includes("boat") || typeStr.includes("raft");
                    const isMinecart = typeStr.includes("minecart");
                    const isLlama = typeStr.includes("llama");
                    const isHorseFamily = (typeStr.includes("horse") || typeStr.includes("donkey") || typeStr.includes("mule")) && !isLlama;
                    const isCamel = typeStr.includes("camel");
                    const isStrider = typeStr.includes("strider");
                    const isNautilus = typeStr.includes("nautilus");
                    const isGhast = typeStr.includes("ghast");
                    const isPig = typeStr.includes("pig");
                    const isCushion = typeStr.includes("cushion");

                    vRecord = {
                        id: vId,
                        root: modelObj.root,
                        typeKey: typeKey,
                        modelObj: modelObj,
                        isBoatOrRaft: isBoatOrRaft,
                        isMinecart: isMinecart,
                        isHorseFamily: isHorseFamily,
                        rearingPose: !vData.baby ? REARING_POSES.adult : typeStr.includes("horse") ? REARING_POSES.foal : REARING_POSES.donkeyFoal,
                        isLlama: isLlama,
                        isCamel: isCamel,
                        isStrider: isStrider,
                        isNautilus: isNautilus,
                        isGhast: isGhast,
                        isPig: isPig,
                        isCushion: isCushion,
                        track,
                        maps: vData.maps || [],
                        riders: new Set(),
                        leashed: Boolean(vData.leashed),
                        leashHolderId: vData.leashHolderId || null,
                        leashGroup: null
                    };
                    activeVehicles.set(vId, vRecord);
                }
            }

            if (vRecord) {
                updateTrack(track, vData, (vData.paddleLeft ? LEFT_PADDLE : 0) | (vData.paddleRight ? RIGHT_PADDLE : 0) | (vData.rearing || 0) << REARING_SHIFT, time);
                vRecord.leashed = Boolean(vData.leashed);
                vRecord.leashHolderId = vData.leashHolderId || null;
                if (vData.maps) vRecord.maps = vData.maps;
                vRecord.root.scale.setScalar(vData.scale || 1);
            }
            return vRecord;
        }

        let lastPlayersText = null;
        let lastPlayersUpdate = performance.now();
        let lastVehiclesText = null;
        let cachedVehiclesList = [];
        let cachedPlayersList = [];
        // When these lists were up to date, in the time of the server
        let vehiclesTime = 0;
        let playersTime = 0;
        // Everything that is not loaded on the server, because no player is near it
        let unloaded = { version: 0, at: 0, vehicles: [], mannequins: [] };

        async function fetchUnloaded(version, signal) {
            if (!version || version === unloaded.version) return;
            const response = await fetch(`assets/bluemap-players-and-mounts/unloaded.json?_t=${version}`, { signal });
            if (!response.ok) return;
            const { at, vehicles = [], mannequins = [] } = await response.json();
            unloaded = { version, at, vehicles, mannequins };
        }

        // There can be thousands of mobs, so only the ones on the visible part of the map are drawn. BlueMap shows the details
        // of the map up to the same distance.
        function isNearby(data) {
            const { controlsManager, data: { loadedHiresViewDistance = 100 } = {} } = app.mapViewer;
            const mapId = getCurrentMapId();
            if (mapId && !data.maps?.includes(mapId)) return false;
            const center = controlsManager?.position;
            return !center || Math.hypot(data.x - center.x, data.z - center.z) < loadedHiresViewDistance + 50;
        }

        function isEquipmentEqual(eq1, eq2) {
            if (eq1 === eq2) return true;
            if (!eq1 || !eq2) return false;
            const slots = ['mainHand', 'offHand', 'head', 'chest', 'legs', 'feet'];
            for (let i = 0; i < 6; i++) {
                const s = slots[i];
                const item1 = eq1[s];
                const item2 = eq2[s];
                if (item1 === item2) continue;
                if (!item1 || !item2) return false;
                if (item1.id !== item2.id || item1.asset !== item2.asset || item1.color !== item2.color || item1.enchanted !== item2.enchanted) {
                    return false;
                }
                if (item1.use?.pose !== item2.use?.pose) return false;
                if (item1.trim?.pattern !== item2.trim?.pattern || item1.trim?.material !== item2.trim?.material) {
                    return false;
                }
                // Banner and shield designs
                if (item1.baseColor !== item2.baseColor || JSON.stringify(item1.patterns) !== JSON.stringify(item2.patterns)) {
                    return false;
                }
            }
            return true;
        }

        /** Changes the look of a player at the same time as the movement, which is shown with a delay. */
        function applyUpdates(instance, time) {
            const { track, updates } = instance;
            let update = null;
            while (updates.length > 0) {
                const { data, dataTime } = update ? { data: update.data, dataTime: update.time } : instance;
                // There isn't an update for every moment. If something needs the next one already, it happened a bit earlier.
                const isNeeded = (track.use && track.useStart > dataTime) || (track.flags & SITTING && !data.sitting);
                if (updates[0].time > time && !isNeeded) break;
                update = updates.shift();
            }
            if (!update) return;

            const previous = instance.data;
            instance.data = update.data;
            instance.dataTime = update.time;
            if (skinUrlOf(update.data) !== instance.skinUrl || Boolean(update.data.slim) !== Boolean(previous.slim)) applySkin(instance, update.data);
            if (!isEquipmentEqual(previous.equipment, update.data.equipment)
                || ["cape", "elytra", "leftParrot", "rightParrot", "leftHanded"].some(key => previous[key] !== update.data[key])) {
                updateEquipment(instance, update.data.equipment);
            }
        }

        let isFetchingPlayers = false;

        async function fetchPlayers() {
            // On a slow connection, an older update must not finish after a newer one
            if (isFetchingPlayers) return;
            isFetchingPlayers = true;
            try {
                const signal = AbortSignal.timeout(FETCH_TIMEOUT);
                const [response, vehiclesResponse] = await Promise.all([
                    fetch(`${DATA_PATH}?_t=${Date.now()}`, { signal }).catch(() => null),
                    fetch(`assets/bluemap-players-and-mounts/vehicles.json?_t=${Date.now()}`, { signal }).catch(() => null)
                ]);

                if (vehiclesResponse?.ok) {
                    try {
                        const vText = await vehiclesResponse.text();
                        if (vText !== lastVehiclesText) {
                            const { vehicles, unloaded: unloadedVersion, at } = JSON.parse(vText);
                            await fetchUnloaded(unloadedVersion, signal);
                            cachedVehiclesList = vehicles || [];
                            vehiclesTime = at;
                            lastVehiclesText = vText; // only now, so it is tried again if something failed
                            measureServerClock(at);
                        }
                    } catch (_) {}
                }
                if (response?.ok) {
                    try {
                        const pText = await response.text();
                        if (pText !== lastPlayersText) {
                            const { players, at } = JSON.parse(pText);
                            lastPlayersText = pText;
                            lastPlayersUpdate = performance.now();
                            cachedPlayersList = players || [];
                            playersTime = at;
                            measureServerClock(at);
                        }
                    } catch (_) {}
                }
                if (performance.now() - lastPlayersUpdate > PLAYER_DATA_TIMEOUT) {
                    cachedPlayersList = [];
                }

                // Real players are always drawn, mannequins have no name
                const loadedUuids = new Set(cachedPlayersList.map(pData => pData.uuid));
                const players = [
                    ...cachedPlayersList.filter(pData => pData.name || isNearby(pData)).map(data => ({ data, time: playersTime })),
                    ...unloaded.mannequins.filter(pData => !loadedUuids.has(pData.uuid) && isNearby(pData)).map(data => ({ data, time: unloaded.at }))
                ];

                const loadedIds = new Set(cachedVehiclesList.map(vData => vData.id));
                const riddenIds = new Set(players.map(({ data }) => data.vehicleId));
                const isNeeded = vData => riddenIds.has(vData.id) || isNearby(vData);
                const vehicles = [
                    ...cachedVehiclesList.filter(isNeeded).map(data => ({ data, time: vehiclesTime })),
                    ...unloaded.vehicles.filter(vData => !loadedIds.has(vData.id) && isNeeded(vData)).map(data => ({ data, time: unloaded.at })),
                    // The ones that are not in the list, because only ridden vehicles are shown
                    ...players.filter(({ data }) => data.vehicleData).map(({ data, time }) => ({ data: data.vehicleData, time }))
                ];

                const activeVehicleIds = new Set();
                for (const { data, time } of vehicles) {
                    activeVehicleIds.add(data.id);
                    try {
                        syncVehicleData(data, time);
                    } catch (error) {
                        reportError(`Could not update a ${data.type}`, error);
                    }
                }

                // Reset riders before processing player attachments. There must be no await between this and adding the riders
                // below, otherwise a frame can be rendered in between, in which every vehicle looks empty.
                for (const vRec of activeVehicles.values()) {
                    vRec.riders.clear();
                }

                const activeUuids = new Set();

                for (const { data: pData, time } of players) {
                    activeUuids.add(pData.uuid);
                    try {
                        let instance = loadedPlayers.get(pData.uuid);

                        pData.vehicleId ??= pData.vehicleData?.id;
                        activeVehicles.get(pData.vehicleId)?.riders.add(pData.uuid);

                        if (!instance) {
                            instance = createPlayerInstance(pData, time);
                            loadedPlayers.set(pData.uuid, instance);
                        } else {
                            instance.updates.push({ time, data: pData });
                            if (instance.updates.length > 20) instance.updates.shift();
                            // The movement in another world is shown immediately
                            if (instance.track.world !== pData.maps?.[0]) applyUpdates(instance, Infinity);
                        }
                        const flags = (pData.crouching ? CROUCHING : 0) | (pData.fallFlying ? GLIDING : 0) | (pData.swimming ? SWIMMING : 0)
                            | (pData.crawling ? CRAWLING : 0) | (pData.sitting ? SITTING : 0) | (pData.sitting && !pData.vehicle ? ON_GROUND : 0)
                            | (pData.actions || 0);
                        if (pData.hook) addHook(instance, pData.hook, pData.maps, time);
                        updateTrack(instance.track, pData, flags, time);
                    } catch (error) {
                        reportError("Could not update a player", error);
                    }
                }

                for (const [uuid, instance] of loadedPlayers.entries()) {
                    if (!activeUuids.has(uuid)) {
                        destroyPlayerInstance(instance);
                        loadedPlayers.delete(uuid);
                    }
                }

                // Remove everything that is gone or too far away
                for (const [vId, vRecord] of activeVehicles.entries()) {
                    if (!activeVehicleIds.has(vId)) {
                        destroyVehicleRecord(vRecord);
                        activeVehicles.delete(vId);
                    }
                }
            } catch (error) {
                reportError("Could not update the map", error);
            } finally {
                isFetchingPlayers = false;
            }
        }

        function updateDynamicHeldItems(instance, now) {
            if (!instance.dynamicHeldItems || instance.dynamicHeldItems.length === 0) return;
            for (let i = 0; i < instance.dynamicHeldItems.length; i++) {
                const dyn = instance.dynamicHeldItems[i];
                if (!dyn.mat) continue;

                let targetFrame = 0;
                if (dyn.type === "clock") {
                    const worldTime = instance.data?.worldTime;
                    if (worldTime !== null && worldTime !== undefined) {
                        const timeFraction = (((worldTime - 6000) % 24000 + 24000) % 24000) / 24000;
                        targetFrame = Math.floor(timeFraction * 64 + 0.5) % 64;
                    } else {
                        // Non-overworld dimension (Nether / End): spin continuously
                        targetFrame = Math.floor((now / 100) % 64);
                    }
                } else if (dyn.type === "compass" || dyn.type === "recovery_compass") {
                    const handItem = itemInArm(instance.data || {}, dyn.isRightArm);
                    const angleFromEntityToPos = handItem?.targetAngle;
                    if (typeof angleFromEntityToPos === "number") {
                        const visualRotationY = ((instance.track.yaw / 360) % 1 + 1) % 1;
                        const rot = ((0.75 - visualRotationY + angleFromEntityToPos / 64) % 1 + 1) % 1;
                        targetFrame = (16 + Math.round(rot * 32)) % 32;
                    } else {
                        // No target (e.g. Nether/End without lodestone, or recovery compass before death): spin continuously
                        targetFrame = Math.floor((now / 80) % 32);
                    }
                }

                if (targetFrame !== dyn.lastFrame) {
                    dyn.lastFrame = targetFrame;
                    const frameStr = String(targetFrame).padStart(2, "0");
                    const texPath = `textures/items/${dyn.type}_${frameStr}.png`;
                    const cached = dynamicTextureCache.get(texPath);
                    if (cached) {
                        dyn.mat.map = cached;
                        dyn.mat.needsUpdate = true;
                    } else {
                        loadItemTexture(texPath).then(tex => {
                            if (tex) {
                                dynamicTextureCache.set(texPath, tex);
                                if (dyn.mat && dyn.lastFrame === targetFrame) {
                                    dyn.mat.map = tex;
                                    dyn.mat.needsUpdate = true;
                                }
                            }
                        });
                    }
                }
            }
        }

        // The pose of a horse that stands on its hind legs, from AbstractEquineModel and the models of the babies. Angles, and in
        // pixels: how far the front legs move, where the head moves to
        const REARING_POSES = {
            adult: { head: 0.2617994, frontLegs: -Math.PI / 3, hindLegs: Math.PI / 12, legsUp: 12, legsBack: 4, headUp: 8, headZ: -4 },
            foal: { head: 0.2617994, frontLegs: -Math.PI / 3, hindLegs: Math.PI / 12, legsUp: 4, legsBack: 0, headUp: 2, headZ: -4 },
            // Its legs are attached to the body
            donkeyFoal: { head: -0.2617994, frontLegs: 0, hindLegs: Math.PI / 3, legsUp: 1, legsBack: 0.5, headUp: 0, headZ: -3.6, hindLegsY: -0.3 }
        };

        // Moves the parts of a mount. Rotations around x are the same in vanilla's model space and in ours.
        function animateMount(vRecord, limbSwing, limbSwingAmount, isRidden, now) {
            const { parts, ropes } = vRecord.modelObj;
            const each = (name, action) => parts[name]?.forEach(part => action(part, part.userData.rest));
            const rotateX = (name, angle) => each(name, (part, rest) => { part.rotation.x = rest.rotation.x + angle; });
            const trot = Math.cos(limbSwing * 0.6662) * limbSwingAmount;

            // Reins are only visible while riding
            for (const name of ["left_saddle_line", "right_saddle_line", "reins"]) {
                each(name, part => { part.visible = isRidden; });
            }

            if (vRecord.isHorseFamily) {
                const { track: { rearing = 0 }, rearingPose: pose } = vRecord, walking = 1 - rearing;
                const kick = Math.cos(now / 50 * 0.6 + Math.PI);
                rotateX("left_front_leg", (pose.frontLegs + kick) * rearing - trot * 0.8 * walking);
                rotateX("right_front_leg", (pose.frontLegs - kick) * rearing + trot * 0.8 * walking);
                rotateX("left_hind_leg", pose.hindLegs * rearing + trot * 0.5 * walking);
                rotateX("right_hind_leg", pose.hindLegs * rearing - trot * 0.5 * walking);
                rotateX("body", -Math.PI / 4 * rearing);
                for (const name of ["left_front_leg", "right_front_leg"]) {
                    each(name, (leg, rest) => {
                        leg.position.y = rest.position.y - pose.legsUp * PIXEL * rearing;
                        leg.position.z = rest.position.z + pose.legsBack * PIXEL * rearing;
                    });
                }
                if (pose.hindLegsY !== undefined) {
                    // The game calculates the right leg from the height that the left one has already moved to
                    let height = parts.left_hind_leg[0].userData.rest.position.y;
                    for (const name of ["left_hind_leg", "right_hind_leg"]) {
                        height += (pose.hindLegsY * PIXEL - height) * rearing;
                        each(name, leg => { leg.position.y = height; });
                    }
                }
                each("head_parts", (head, rest) => {
                    head.rotation.x = pose.head * rearing + rest.rotation.x * walking;
                    head.position.y = rest.position.y - pose.headUp * PIXEL * rearing;
                    head.position.z = rest.position.z + (pose.headZ * PIXEL - rest.position.z) * rearing;
                });

                // Tail swish of about half a second, every 8 to 18 seconds
                if (!vRecord.nextTailSwish) vRecord.nextTailSwish = now + 3000 + Math.random() * 8000;
                if (now > vRecord.nextTailSwish) {
                    vRecord.swishAnimStart = now;
                    vRecord.nextTailSwish = now + 8000 + Math.random() * 10000;
                }
                const swishTime = vRecord.swishAnimStart ? (now - vRecord.swishAnimStart) / 1000 : 1;
                const swishAngle = swishTime < 0.5 ? Math.cos(swishTime * 20 * 0.7) * Math.sin(swishTime * 2 * Math.PI) * 0.85 : 0;
                const ageScale = pose === REARING_POSES.adult ? 1 : 0.5;
                each("tail", (tail, rest) => {
                    tail.position.y = rest.position.y + limbSwingAmount * ageScale * PIXEL;
                    tail.position.z = rest.position.z + limbSwingAmount * ageScale * 2 * PIXEL;
                    tail.rotation.x = rest.rotation.x + limbSwingAmount * 0.75;
                    tail.rotation.y = rest.rotation.y + swishAngle;
                });
            } else if (vRecord.isStrider) {
                const swing = Math.sin(limbSwing * 0.8888) * 1.5 * limbSwingAmount;
                rotateX("right_leg", swing);
                rotateX("left_leg", -swing);
                each("body", (body, rest) => { body.position.y = rest.position.y - Math.sin(limbSwing * 1.5) * 2 * limbSwingAmount * PIXEL; });
                for (let i = 0; i < 3; i++) rotateX(`bristle${i}`, Math.sin(now * 0.003 + i * 0.7) * 0.08); // babies
                ["right_top", "right_middle", "right_bottom", "left_top", "left_middle", "left_bottom"].forEach((name, index) => {
                    each(`${name}_bristle`, (bristle, rest) => { bristle.rotation.z = rest.rotation.z + Math.sin(now * 0.003 + index * 0.7) * 0.08; });
                });
            } else if (vRecord.isCamel) {
                // Camels move both legs of a side together
                rotateX("right_front_leg", trot * 1.4);
                rotateX("right_hind_leg", trot * 1.4);
                rotateX("left_front_leg", -trot * 1.4);
                rotateX("left_hind_leg", -trot * 1.4);
                rotateX("head", Math.sin(limbSwing * 0.6662) * 0.06 * limbSwingAmount);
                each("tail", (tail, rest) => { tail.rotation.z = rest.rotation.z + trot * 0.15; });
            } else if (vRecord.isPig || vRecord.isLlama) {
                rotateX("right_front_leg", trot * 1.4);
                rotateX("left_hind_leg", trot * 1.4);
                rotateX("left_front_leg", -trot * 1.4);
                rotateX("right_hind_leg", -trot * 1.4);
            } else if (vRecord.isGhast) {
                // Vanilla's HappyGhastHarnessModel: over the eyes while ridden, otherwise on the forehead
                each("goggles", goggles => {
                    goggles.position.y = (isRidden ? 14 : 9) * PIXEL;
                    goggles.rotation.x = isRidden ? 0 : -0.7854;
                });
                if (ropes) ropes.visible = Boolean(vRecord.leashed || vRecord.isLeashTarget);
                for (let i = 0; i < 9; i++) {
                    // 0.3 per tick, like in GhastModel
                    each(`tentacle${i}`, tentacle => { tentacle.rotation.x = 0.2 * Math.sin(now * 0.006 + i) + 0.4; });
                }
            }
        }

        let lastFrameTime = performance.now();

        function updateScene(now) {
            const delta = Math.max(0, Math.min((now - lastFrameTime) / 1000, 0.1));
            lastFrameTime = now;

            // Animate dynamic multi-frame textures (e.g. sculk sensor, stonecutter saw, prismarine, etc.)
            if (activeAnimatedTextures.length > 0) {
                for (let i = 0; i < activeAnimatedTextures.length; i++) {
                    const anim = activeAnimatedTextures[i];
                    anim.timer += delta;
                    const stepDuration = anim.frameDurations ? anim.frameDurations[anim.currentStep] : anim.uniformDuration;
                    if (anim.timer >= stepDuration) {
                        anim.timer = 0;
                        anim.currentStep = (anim.currentStep + 1) % anim.totalSteps;
                        const frameIdx = anim.frameSequence ? anim.frameSequence[anim.currentStep] : anim.currentStep;
                        anim.ctx.clearRect(0, 0, anim.w, anim.w);
                        anim.ctx.drawImage(anim.img, 0, frameIdx * anim.w, anim.w, anim.w, 0, 0, anim.w, anim.w);
                        anim.tex.needsUpdate = true;
                    }
                }
            }

            // Advance enchantment glint animation time
            glintUniforms.uGlintTime.value += delta;

            // Corrections of the clock are only visible as a bit faster or slower movement
            const clockError = serverClock.target - (serverClock.offset ?? 0);
            if (serverClock.offset !== null) serverClock.offset += Math.max(-delta * 100, Math.min(delta * 100, clockError));
            const time = playbackTime(now);
            const currentMapId = getCurrentMapId();

            // Sync 3D player models container visibility with BlueMap "Players" marker set
            let markerSetVisible = true;
            if (app.playerMarkerManager) {
                try {
                    const pSet = app.playerMarkerManager.getPlayerMarkerSet(false);
                    if (pSet) {
                        markerSetVisible = Boolean(pSet.visible);
                    }
                } catch (_) {}
            }
            updateMapLight();
            playerContainer.visible = markerSetVisible;
            if (!markerSetVisible) return;

            // Vehicles first, because their riders look to the front of them
            for (const vRec of activeVehicles.values()) {
                vRec.isLeashTarget = false;
            }

            for (const vRecord of activeVehicles.values()) {
                try {
                    // Dimension and map visibility check
                    let isVisible = !currentMapId || (vRecord.maps || []).includes(currentMapId);
                    vRecord.root.visible = isVisible && playerContainer.visible;
                    if (!isVisible) {
                        if (vRecord.leashGroup) vRecord.leashGroup.visible = false;
                        continue;
                    }

                    const { track } = vRecord;
                    playTrack(track, time, vRecord.isMinecart);
                    vRecord.root.userData.light = track.light;
                    vRecord.root.position.copy(track.position);
                    vRecord.root.rotation.y = -Three.MathUtils.degToRad(track.yaw);
                    if (vRecord.modelObj.slope) vRecord.modelObj.slope.rotation.x = -Three.MathUtils.degToRad(track.pitch);

                    // Update leashes (quad leashes for boat to happy ghast, or single lead)
                    if (vRecord.leashHolderId && activeVehicles.has(vRecord.leashHolderId)) {
                        const holder = activeVehicles.get(vRecord.leashHolderId);
                        holder.isLeashTarget = true;
                        updateQuadLeashes(Three, vRecord, holder);
                    } else if (vRecord.leashGroup) {
                        vRecord.leashGroup.visible = false;
                    }

                    // Animate each boat paddle while it is used, with the speed of vanilla (0.3926991 per tick)
                    if (vRecord.modelObj && vRecord.modelObj.leftPaddle && vRecord.modelObj.rightPaddle) {
                        vRecord.rowingTimeLeft = track.flags & LEFT_PADDLE ? (vRecord.rowingTimeLeft || 0) + delta * 7.853982 : 0;
                        vRecord.rowingTimeRight = track.flags & RIGHT_PADDLE ? (vRecord.rowingTimeRight || 0) + delta * 7.853982 : 0;
                        updateBoatPaddleTransform(vRecord.modelObj.leftPaddle, true, vRecord.rowingTimeLeft);
                        updateBoatPaddleTransform(vRecord.modelObj.rightPaddle, false, vRecord.rowingTimeRight);
                    }

                    if (vRecord.modelObj?.parts) {
                        const isRidden = Boolean(vRecord.riders && vRecord.riders.size > 0);
                        updateWalkAnimation(vRecord, track.speed, delta);
                        animateMount(vRecord, vRecord.walkPos, vRecord.walkAmount, isRidden, now);
                    }
                } catch (error) {
                    reportError("Could not move a vehicle", error);
                }
            }

            for (const instance of loadedPlayers.values()) {
                try {
                    applyUpdates(instance, time);
                    const { parts, track, data } = instance;

                    // Dimension and map visibility check
                    let isVisible = !currentMapId || (data.maps || []).includes(currentMapId);
                    if (isVisible && app.playerMarkerManager) {
                        try {
                            const nativeMarker = app.playerMarkerManager.getPlayerMarker(data.uuid);
                            if (nativeMarker) {
                                if (nativeMarker.data?.foreign || !nativeMarker.visible) {
                                    isVisible = false;
                                } else if (nativeMarker !== instance.nativeMarker) {
                                    takeOverNativeMarker(instance, nativeMarker);
                                }
                            }
                        } catch (_) {}
                    }

                    parts.root.visible = isVisible;
                    if (!isVisible) {
                        if (instance.fishing) instance.fishing.visible = false;
                        releaseNativeMarker(instance);
                        continue;
                    }

                    playTrack(track, time);
                    instance.parts.root.userData.light = track.light;
                    if (track.deadTicks >= 20) parts.root.visible = false; // gone, until the player comes back
                    parts.root.position.copy(track.position);

                    const vRecord = activeVehicles.get(data.vehicleId);
                    const isSitting = Boolean(track.flags & SITTING);

                    let bodyYaw = track.yaw;
                    if (vRecord?.isBoatOrRaft) {
                        bodyYaw = vRecord.track.yaw;
                    } else if (vRecord && isSitting && !vRecord.isMinecart && !vRecord.isCushion) {
                        // On a mob the body looks to the front of it and only follows the head a bit, like in LivingEntityRenderer
                        const headTurn = Math.max(-85, Math.min(85, angleBetween(vRecord.track.yaw, track.headYaw)));
                        bodyYaw = track.headYaw - headTurn;
                        if (headTurn * headTurn > 2500) bodyYaw += headTurn * 0.2;
                    }
                    if (track.flags & ON_GROUND) parts.root.position.y -= 9.375 * PIXEL * (data.scale || 1);

                    if (instance.nativeMarker) {
                        const { position, data: { rotation } } = instance.nativeMarker;
                        // 1.8 blocks like BlueMap does it, which is always 0.14 blocks below the top of a helmet
                        position.set(track.position.x, track.position.y + 1.94 * (data.scale || 1) - 0.14, track.position.z);
                        rotation.yaw = track.headYaw;
                        rotation.pitch = track.pitch;
                    }

                    posePlayer(Three, instance, bodyYaw, isSitting, now, delta);
                    animateFishing(instance, bodyYaw, time);

                    // Dynamic held items (Clock, Compass, Recovery Compass)
                    if (instance.dynamicHeldItems && instance.dynamicHeldItems.length > 0) {
                        updateDynamicHeldItems(instance, now);
                    }
                } catch (error) {
                    reportError("Could not move a player", error);
                }
            }
        }

        let animId = null;
        // The time of the frame is the same for everything in it. performance.now() would depend on how long the code before took,
        // which makes movement look uneven.
        function animate(now = performance.now()) {
            // Request the next frame first, so an error doesn't stop the animation
            animId = requestAnimationFrame(animate);
            if (window.__bpmState) window.__bpmState.animFrame = animId;
            try {
                updateScene(now);
            } catch (error) {
                reportError("Could not draw a frame", error);
            }
        }

        const pollId = setInterval(fetchPlayers, POLL_INTERVAL);
        fetchPlayers();
        animId = requestAnimationFrame(animate);

        window.__bpmState = {
            interval: pollId,
            animFrame: animId,
            container: playerContainer,
            loadedPlayers: loadedPlayers,
            activeVehicles: activeVehicles,
            destroyAll: () => {
                for (const instance of loadedPlayers.values()) {
                    destroyPlayerInstance(instance);
                }
                loadedPlayers.clear();
                for (const vRecord of activeVehicles.values()) {
                    destroyVehicleRecord(vRecord);
                }
                activeVehicles.clear();
            }
        };

        console.log("[BlueMap-Players-And-Mounts] Loaded successfully!");
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", init);
    } else {
        init();
    }
})();
