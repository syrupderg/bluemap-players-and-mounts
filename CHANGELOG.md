# Changelog

The text below the number of a version is also the text of its release on GitHub.

## 1.1.1

**Please update if you have plugins that let something ride on players, for example name tags above their heads.** With those, the position of a hidden player could still be found in the data of the map (`vehicles.json`), although the player was not drawn. This affected versions 1.0.0 and 1.1.0.

- Fixed: the position of hidden players was published while something was riding on them. The same goes for animals that sit in a boat with a hidden player.
- Fixed: mannequins that no player is near lost their cape and their own elytra after a restart or `/bluemap reload`
- Fixed: piglins and ghasts that something is riding on were drawn as pigs and happy ghasts. They are not drawn by this mod any more.
- Fixed: a held player head without an owner had the face of the player who holds it, now it is Steve like in the game
- Fixed: held light blocks had no texture if the server runs in some languages, like Arabic or Persian
- The file of the mod now ends with `-mod.jar`, so it is easier to tell from the plugin. **Delete the old file when you update**, because it has another name.

## 1.1.0

**New: a plugin for Paper, Purpur, Spigot and SpongeVanilla.** It shows the same as the mod. This is also the first version that is not a beta.

- Download the file that ends with `-plugin.jar` and put it into the `plugins` folder, or into the `mods` folder on SpongeVanilla.
- It works on Paper for Minecraft 26.1.1 to 26.4.1, and on Purpur, Spigot and SpongeVanilla for Minecraft 26.1.2 to 26.4.1.
- It needs BlueMap 5.27 or newer and Java 25.
- Players who are hidden by a vanish plugin are not shown on the map.
- Folia is not supported.

Only Paper on Minecraft 26.4.1 was tested with a real player so far. The other servers were only tested with simulated players, and not in every version. Please [report everything that looks wrong](https://github.com/syrupderg/bluemap-players-and-mounts/issues).

The other file is the mod for Fabric, NeoForge and Forge. Nothing changed for its users.

## 1.0.0

The first public version. **This is a beta**, so please [report everything that looks wrong](https://github.com/syrupderg/bluemap-players-and-mounts/issues), with your versions of Minecraft and BlueMap and the log of your server.

BlueMap Players & Mounts shows live 3D players on your BlueMap. They walk, ride, fight, swim, glide and sleep on the map like in the game.

**What you can see**

- Players with their own skin, cape, armor with trims, elytra and held items
- Horses, donkeys, mules, camels, llamas, pigs, striders, nautiluses and happy ghasts, with their babies, saddles and armor
- Boats, rafts, minecarts with their contents, cushions and mannequins
- Movement, fighting, using items, getting hurt, rearing horses and more
- Light like on the rest of the map: dark at night and in caves, brighter next to a torch

**Requirements**

- Fabric or NeoForge for Minecraft 26.1 to 26.4.1, or Forge for Minecraft 26.1 to 26.3. The same file works on all of them.
- BlueMap 5.27 or newer, for your mod loader and your version of Minecraft
- Fabric API, only on Fabric
- Java 25

**Installation**

Put the file into the `mods` folder of your server, restart it and reload the map in your browser. Players don't have to install anything.

**Good to know**

- Only Fabric on Minecraft 26.4.1 was tested with a real player so far. The other loaders and versions were only tested with simulated players, and not every combination of them.
- Everything on the map is shown about two seconds later than it happens.
- Armor and items of other mods have no textures.

This is an unofficial add-on, it is not made by the developers of BlueMap.
