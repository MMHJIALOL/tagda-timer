import { previewAlg } from './cube.js';
import { installPuzzleColors } from './puzzle-colors.js';
/* ===========================================================
   Tagda Timer — flat picture of a scrambled non-cube puzzle

   cubenet.js only knows NxN. For FTO, megaminx, pyraminx, skewb, square-1
   and clock, cubing.js already ships the flat drawing the 2D preview uses:
   an SVG of the solved puzzle with one element per sticker, named
   ORBIT-l<piece>-o<orientation>. <twisty-player> paints it in a closed
   shadow root that cannot be read back, so this recolours the same SVG here
   and hands back an image a canvas can draw.
   =========================================================== */

const NS = 'http://www.w3.org/2000/svg';
const HEIGHT = 900;   // rendered well above the size it is drawn at, so it stays sharp

/** An <img> of `puzzle` (a cubing.js id) after `scramble`, cropped to the drawing. */
export async function puzzleImage(puzzle, scramble) {
  await installPuzzleColors();          // the user's own sticker colours
  const { f: puzzles } = await import('../vendor/cubing/chunks/chunk-BI4EPFJB.js');
  const [source, kpuzzle] = await Promise.all([puzzles[puzzle].svg(), puzzles[puzzle].kpuzzle()]);
  const pattern = kpuzzle.defaultPattern().applyAlg(previewAlg(scramble));

  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:0;top:0;width:800px;visibility:hidden;pointer-events:none';
  host.innerHTML = source;
  const svg = host.querySelector('svg');
  const at = (orbit, piece, ori) => svg.querySelector(`[id="${orbit}-l${piece}-o${ori}"]`);

  // Read every solved colour before writing any: each sticker is both.
  const paint = [];
  for (const { orbitName, numPieces, numOrientations: mod } of kpuzzle.definition.orbits) {
    const { pieces, orientation } = pattern.patternData[orbitName];
    for (let i = 0; i < numPieces; i++) for (let o = 0; o < mod; o++) {
      const fill = at(orbitName, pieces[i], (mod - orientation[i] + o) % mod)?.style.fill;
      const node = at(orbitName, i, o);
      if (!node) continue;
      paint.push([node, fill]);
      // Stickers drawn twice (a second view of the same piece) follow the first.
      for (const copy of svg.querySelectorAll(`[data-copy-id="${node.id}"]`)) paint.push([copy, fill]);
    }
  }
  for (const [node, fill] of paint) node.style.fill = fill || 'none';

  // The drawings carry uneven margins; crop to what is really there.
  document.body.append(host);
  const box = svg.getBBox();
  host.remove();
  const pad = box.height * 0.01;        // getBBox leaves out the outlines
  const w = box.width + pad * 2, h = box.height + pad * 2;
  svg.setAttribute('xmlns', NS);
  svg.setAttribute('viewBox', `${box.x - pad} ${box.y - pad} ${w} ${h}`);
  svg.setAttribute('width', Math.round(HEIGHT * w / h));   // Firefox draws nothing without a size
  svg.setAttribute('height', HEIGHT);

  const img = new Image();
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(svg));
  await img.decode();
  return img;
}
