# BlueMap Players & Mounts

![BlueMap Players & Mounts](https://raw.githubusercontent.com/syrupderg/bluemap-players-and-mounts/main/banner.png)

A mod for Fabric, NeoForge and Forge servers, and a plugin for Paper, Purpur, Spigot and Sponge servers, that shows live 3D players on your [BlueMap](https://bluemap.bluecolored.de/), with their mounts, boats and minecarts. Everything is animated and moves like in the game.

This is an unofficial add-on, it is not made by the developers of BlueMap.

![Players riding a horse and a camel, with a llama and a happy ghast](https://raw.githubusercontent.com/syrupderg/bluemap-players-and-mounts/main/gallery1.png)

![A sleeping and a sitting player at a campfire at night](https://raw.githubusercontent.com/syrupderg/bluemap-players-and-mounts/main/gallery2.png)

If something looks wrong, please [open an issue](https://github.com/syrupderg/bluemap-players-and-mounts/issues).

## Features

- **Players** with their own skin, cape, armor with trims, elytra, held items and enchantment glint, in their real size and with the parrots on their shoulders. Hidden layers of the skin stay hidden.
- **Using items**: eating and drinking, drawing bows and crossbows, blocking with a shield, throwing tridents, charging with spears, spyglasses, goat horns, brushes and fishing rods
- **Hitting, breaking and placing**: every swing of an arm, and stabbing with spears
- **Effects**: getting hurt, dying, burning, spinning with a trident, and the line and bobber of fishing rods
- **Light**: everything is shaded like the map. It gets dark at night and in caves, and brighter next to a torch.
- **Poses** like in the game: walking, sneaking, swimming, crawling, gliding, sleeping and sitting
- **Mounts:** horses, donkeys, mules, camels, llamas, pigs, striders, nautiluses and happy ghasts, with their babies, saddles, armor, carpets and harnesses. Horses, donkeys and mules also rear.
- **Vehicles:** boats, rafts, minecarts with their contents, and cushions
- **Mannequins**

## Requirements

| | |
|---|---|
| Java | 25 or newer |
| [BlueMap](https://bluemap.bluecolored.de/) | 5.27 or newer, for your server and your version of Minecraft |
| [Fabric](https://fabricmc.net/use/server/) | Minecraft 26.1 to 26.4.1, with [Fabric API](https://modrinth.com/mod/fabric-api) and Fabric Loader 0.20.1 or newer |
| or [NeoForge](https://neoforged.net/) | Minecraft 26.1 to 26.4.1 |
| or [Forge](https://files.minecraftforge.net/) | Minecraft 26.1 to 26.3 |
| or [Paper](https://papermc.io/) | Minecraft 26.1.1 to 26.4.1 |
| or [Purpur](https://purpurmc.org/) | Minecraft 26.1.2 to 26.4.1 |
| or [Spigot](https://www.spigotmc.org/) | Minecraft 26.1.2 to 26.4.1 |
| or [SpongeVanilla](https://spongepowered.org/) | Minecraft 26.1.2 to 26.4.1 |

There are two files:

- `bluemap-players-and-mounts-<version>-mod.jar` is the mod for Fabric, NeoForge and Forge
- `bluemap-players-and-mounts-<version>-plugin.jar` is the plugin for Paper, Purpur, Spigot and SpongeVanilla

Folia is not supported.

It is only needed on the server. Players and visitors of the map don't have to install anything.

## Installation

1. Install BlueMap and make sure that your map works.
2. Put the mod into the `mods` folder of your server, or the plugin into the `plugins` folder. On SpongeVanilla, the plugin belongs into the `mods` folder. On Fabric, you also need Fabric API.
3. Restart the server and reload the map in your browser.

The textures are taken from the Minecraft client that BlueMap downloads, so `accept-download` has to be `true` in BlueMap's `core.conf`. BlueMap needs that anyway.

## Configuration

The settings are in `config/bluemap-players-and-mounts.json`, or in `plugins/BlueMapPlayersAndMounts/bluemap-players-and-mounts.json` on Paper, Purpur and Spigot. Restart the server after changing them.

| Option | Default | What it does |
|---|---|---|
| `enabled` | `true` | Draws mounts and vehicles. If it is `false`, only players and mannequins are drawn. |
| `standaloneVehicles` | `"auto"` | Also draws mounts and vehicles that nobody is riding: `"true"`, `"false"` or `"auto"`. With `"auto"` they are drawn, unless `suppressBakedVehicles` is `false` and BlueMap Entities already does it. |
| `suppressBakedVehicles` | `true` | Stops BlueMap Entities from drawing the same mounts and vehicles a second time, see [below](#using-it-with-bluemap-entities). |
| `showUntamedMobs` | `true` | If it is `false`, mounts are only drawn while they are tamed, equipped or ridden. |
| `rememberUnloaded` | `true` | Keeps mounts, vehicles and mannequins on the map while no player is near them, where they were last seen. |

All of them are inside of `vehicles`:

```json
{
  "vehicles": {
    "enabled": true,
    "standaloneVehicles": "auto",
    "suppressBakedVehicles": true,
    "showUntamedMobs": true,
    "rememberUnloaded": true
  }
}
```

## Using it with BlueMap Entities

[BlueMap Entities](https://modrinth.com/plugin/bluemap-entities) puts mobs on the map as well, but they only move when BlueMap updates that part of the map. Both mods work together:

- **BlueMap Players & Mounts** draws players, mannequins, mounts and vehicles. They move all the time.
- **BlueMap Entities** draws all other mobs, like cows, villagers and creepers.

For this, a small resource pack called `bpm-vehicle-suppression` is created in BlueMap's `packs` folder. It hides the mounts and vehicles of BlueMap Entities.

On Paper, Purpur and Spigot, BlueMap Entities has to be in `plugins/BlueMap/packs`, not in `plugins`. On SpongeVanilla, it has to be in `config/bluemap/packs`.

Run `/bluemap force-update` once after you installed or removed one of the mods, or changed the options above. Otherwise old mobs stay on the map until BlueMap updates it. This can take a while on big maps.

With `standaloneVehicles` set to `"false"`, BlueMap Entities draws the mounts and vehicles too, so the ones that somebody is riding can be on the map twice.

## What visitors of your map can see

Everyone who can open your map can see the name, position, pose, armor and held items of the players on it. The data is in `players.json` and `vehicles.json` in BlueMap's web folder.

Players are hidden if

- BlueMap hides them, for example with `hide-sneaking`, `hidden-game-modes` or `live-player-markers` in BlueMap's `plugin.conf`
- they are invisible or in spectator mode
- a vanish plugin hides them (only on Paper, Purpur, Spigot and SpongeVanilla, and not if `hide-vanished` is `false` in BlueMap's `plugin.conf`)
- they are in a world without a map

The mount or vehicle of a hidden player is hidden as well.

## Known limitations

- Everything on the map is shown about two seconds later than it happens. This way movement is smooth, although the map only asks for new positions once per second.
- Mobs, vehicles and mannequins are only drawn near the visible part of the map, a bit further than BlueMap shows its detailed blocks. You can change that distance in the settings of the map ("Hires layer"). Players are always drawn.
- Minecraft only loads the area around players. Mounts, vehicles and mannequins outside of it stay where they were last seen, and ones that no player has been near since this mod was installed are not on the map. At most 1000 of them are remembered.
- Armor and items of other mods have no textures.
- Armor trims from data packs are not drawn.

## Troubleshooting

- **The map looks outdated, for example new buildings are missing:** your browser can keep old parts of the map for up to a day. Reload the page with Ctrl + F5.
- **The map is there, but without players and mobs:** close other tabs with the same map. A browser only allows a few connections to a website at the same time, and BlueMap needs one for each tab.

## Building

```sh
./gradlew build
```

The mod and the plugin are then in `build/libs`. You need Java 25.

To release a new version, change `version` in `gradle.properties`, describe it in `CHANGELOG.md` and push both to `main`. GitHub then builds it and creates the release.

---

This is not an official Minecraft product. It is not approved by or associated with Mojang or Microsoft, and it is not part of BlueMap.
