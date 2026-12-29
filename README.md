# fantoni0.github.io

My personal webpage as cryptography research engineer. It is live at <https://fantoni0.github.io/>.

[![A field of lattice points with two basis vectors, below the name of the author](imgs/card.png)](https://fantoni0.github.io/)

The page is plain HTML, CSS and JavaScript, without dependencies, a build step or third-party requests. Its 3D figures run on a small WebGL2 renderer written for this site.

## Figures

Most figures show a piece of cryptography

| Scene | What it shows |
|---|---|
| `field` | LLL reduces the basis of a lattice, step by step |
| `tree` | A new leaf updates its path to the root of a Merkle tree |
| `sheet` | A sheet folds in half until sixteen panels become one |
| `token` | An access token exists only while three authorities hold it together |
| `matrices` | A folding scheme merges two matrices into one |
| `vote` | A secret-shared vote, recovered only with the points of all the parties |
| `hypertree` | SPHINCS signs a message, from a random leaf up to the public key |
| `search` | Many searches run downhill, and few reach the deepest valley |
| `lost` | A point outside of the lattice, on the 404 page |

## Code

- `studio.js` is the renderer: shaders, soft shadows and cameras. All the figures share one WebGL2 context.
- `scenes.js` holds the scenes, and the springs, weights and membranes that move them.
- `figures.js` sets up each scene as it approaches the viewport and handles sizing, controls and pointer input. The drawing loop stops when nothing moves and lowers the resolution on slow devices.
- `theme.js` and `main.js` handle the color theme and the navigation.

The SVG pictures in `imgs/` stand in for the figures if WebGL2 is unavailable or a rendering script fails to load. On phones the lattice starts paused. Visitors who prefer reduced motion get figures that stay still until they are used.

## Run it locally

```
python3 -m http.server
```

Then open <http://localhost:8000/>.

## License

The code is under the [MIT license](LICENSE.txt). The fonts are under the [SIL Open Font License](fonts/OFL-Geist.txt).
