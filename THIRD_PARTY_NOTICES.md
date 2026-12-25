# Third-party notices

Pump Engine's original source code and documentation are released under the [MIT License](LICENSE). The third-party files and materials identified below remain under their respective licenses. Installing or redistributing dependencies does not change their terms. The project license does not grant rights in third-party assets, user-created games or uploads, external services, or third-party trademarks.

## Bundled font software

The web app serves these font files locally. Their upstream license texts are shipped beside the files and copied by the web build.

| Files | Copyright / upstream | License |
|---|---|---|
| `web/public/fonts/geist-sans-*.woff2` | The Geist Project Authors ([source](https://github.com/vercel/geist-font)) | [SIL Open Font License 1.1](web/public/fonts/OFL-Geist.txt) |
| `web/public/fonts/space-grotesk-*.woff2` | The Space Grotesk Project Authors ([source](https://github.com/floriankarsten/space-grotesk)) | [SIL Open Font License 1.1](web/public/fonts/OFL-Space-Grotesk.txt) |

## Adapted character models

The models below are redistributed under [Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/). Model names, authors, source links, license and adaptation notes are also retained in the relevant generated source files.

- `engine/bodies/player.js`: **Anime male character - PSX style**, by [xym-biomech](https://sketchfab.com/xymbionix), [original model](https://sketchfab.com/3d-models/anime-male-character-psx-style-2481e2e3fb094b4183bdd87fd00a9cba). Adapted by slimming the model, fitting the engine skeleton and repacking the texture.
- `engine/bodies/genie.js`: **Dancing Genie**, by [pierson3972](https://sketchfab.com/pierson3972), [original model](https://sketchfab.com/3d-models/dancing-genie-4a782e717e924f1eaf5be4fba1c0ab7a). Adapted by slimming the model, fitting the engine skeleton and repacking the texture.

## Dependencies and creator content

The dependency lockfiles identify runtime and development packages, each governed by its own license and notices. Preserve those notices when distributing builds or vendoring packages, including the rendering, physics, wallet and server libraries. Provider credentials, hosted services, public branding or trademarks and assets distributed by individual creators are not licensed by this repository solely because the source code is open. Pack assets are governed by their selected terms (CC0, CC BY, or CC BY-NC as applicable); creator ownership and applicable third-party terms remain in force.

## Curated environment assets (CC0)

The 51 static model and texture files in `engine/curated-library/` are adaptations of open assets distributed by their original creators through Poly Haven. Their source and local hashes, original input sizes, individual creator credits, physical dimensions and map roles are retained in `engine/curated-assets-catalog.js`. These assets are **not** relicensed under MIT. They remain available under the [CC0 1.0 Universal Public Domain Dedication](https://creativecommons.org/publicdomain/zero/1.0/); see the [original asset license](https://polyhaven.com/license) for the source's terms. Attribution is optional under CC0 and provided here for provenance.

- [Barrel 03](https://polyhaven.com/a/barrel_03), Serhii Khromov: packed into a self-contained GLB with embedded 1K PBR textures.
- [Utility Box 02](https://polyhaven.com/a/utility_box_02), James Ray Cock: packed into a self-contained GLB with embedded 1K PBR textures.
- [Metal Toolbox](https://polyhaven.com/a/metal_toolbox), Mateusz Sadek: packed into a self-contained GLB with embedded 1K PBR textures.
- [Concrete Floor Damaged 01](https://polyhaven.com/a/concrete_floor_damaged_01), Rob Tuytel: 1K color, OpenGL normal, roughness and ambient occlusion maps.

JPEG maps are re-encoded (quality 88, no chroma subsampling) to limit transfer size; the original source checksums and the adapted SHA-256 digests are both recorded. No external website or provider is contacted by a running game.

Additional photographed material sets (CC0):
- [Leafy Grass](https://polyhaven.com/a/leafy_grass), Charlotte Baglioni / Poly Haven: 1K color, normal, roughness and AO.
- [Forest Floor](https://polyhaven.com/a/forest_floor), eye-candy.xyz / Poly Haven: 1K color, normal, roughness and AO.
- [Rock Surface](https://polyhaven.com/a/rock_surface), Amal Kumar / Poly Haven: 1K color, normal, roughness and AO.
- [Asphalt 02](https://polyhaven.com/a/asphalt_02), Rob Tuytel / Poly Haven: 1K color, normal, roughness and AO.
- [Brick Wall 001](https://polyhaven.com/a/brick_wall_001), Rob Tuytel / Dimitrios Savva / Poly Haven: 1K color, normal, roughness and AO.
- [Wood Planks](https://polyhaven.com/a/wood_planks), Amal Kumar / Poly Haven: 1K color, normal, roughness and AO.
- [Sand 02](https://polyhaven.com/a/sand_02), Charlotte Baglioni / Poly Haven: 1K color, normal, roughness and AO.
- [Snow 01](https://polyhaven.com/a/snow_01), Rob Tuytel / Poly Haven: 1K color, normal, roughness and AO.

Additional authored static GLB environment models (CC0, 1K embedded PBR maps, original mesh data unchanged):
- [Rock 07](https://polyhaven.com/a/rock_07), Jenelle van Heerden.
- [Tree Stump 01](https://polyhaven.com/a/tree_stump_01), Rob Tuytel.
- [Fern 02](https://polyhaven.com/a/fern_02), Rob Tuytel and Rico Cilliers.
- [Dead Tree Trunk](https://polyhaven.com/a/dead_tree_trunk), Rob Tuytel.
- [Street Lamp 01](https://polyhaven.com/a/street_lamp_01) and [Street Lamp 02](https://polyhaven.com/a/street_lamp_02), Josh Dean.
- [Concrete Road Barrier](https://polyhaven.com/a/concrete_road_barrier), Amal Kumar.
- [Wooden Crate 01](https://polyhaven.com/a/wooden_crate_01) and [Planter Box 01](https://polyhaven.com/a/planter_box_01), James Ray Cock.
- [Old Tyre](https://polyhaven.com/a/old_tyre) and [Rollershutter Door](https://polyhaven.com/a/rollershutter_door), MP.
- [Large Castle Door](https://polyhaven.com/a/large_castle_door), Tina.

## Curated animated humanoid (CC0)

- `quaternius-mannequin`: unchanged Godot GLB from **Universal Animation Library (Standard)**, authored by [Quaternius](https://quaternius.com/packs/universalanimationlibrary.html). The [creator's original OpenGameArt upload](https://opengameart.org/content/universal-animation-library) and its bundled License.txt explicitly dedicate the asset to the public domain under [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/). The archive member, download URI, archive size and hashes, extracted GLB SHA-256, and reviewed clip names are recorded in the catalog. Material colors and all source mesh/rig/animation data are original and unchanged.

## Technical knowledge references

`genie/techniques/catalog.json` incorporates attributed, text-only material from [Blueprint Bin](https://blueprintbin.com/) at [portons/blueprintbin, edd8a6088a08743f4f8d97315dd09dfad9176e0b](https://github.com/portons/blueprintbin/tree/edd8a6088a08743f4f8d97315dd09dfad9176e0b/content), licensed under [Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/); see [the original content-license notice](https://github.com/portons/blueprintbin/blob/edd8a6088a08743f4f8d97315dd09dfad9176e0b/CONTENT-LICENSE.md). The snapshot selects descriptive text, provenance/evidence, and goal/pack metadata, omits illustrations and upstream code, and reorganizes the data for bounded offline lookup. All 223 guides retain their referenced repository, revision, upstream-license label and evidence. Upstream projects' own licenses remain in force, and an unclear license is not permission to copy. Pump Engine's own retrieval and integration code is MIT; the reference content retains CC BY 4.0.

## Compiled WebAssembly

`engine/tiles-wasm.js` is compiled from this project's own recipes by `scripts/build-tiles.mjs` with [AssemblyScript](https://github.com/AssemblyScript/assemblyscript) (Apache License 2.0). It contains a few mathematical functions of its standard library.
