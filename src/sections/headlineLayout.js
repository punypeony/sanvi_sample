// Pure layout solver for the hero headline.
//
// The words are fixed to two columns either side of the model:
//
//   Layer        [model]        layer,
//   by                          silence.
//
// Given the words' natural metrics, each row's model edge and the viewport, it
// returns the two column x positions, the row tops and the largest scale that
// keeps every word clear of the model. No DOM, no React, no side effects.

export const TUNING = {
  padding: 16, // clear space between a column and the model edge, px
  margins: 40, // minimum distance from the viewport edges, px
  // Half a pixel of slack on the margins: antialiased glyph edges cannot
  // resolve more, and the solver should not discard a visually identical fit.
  fitTolerance: 0.5,
  minScale: 0.6,
  maxScale: 1,
  rowTightness: 0.9, // row step = lineHeight * scale * this
  sampleCount: 2000, // vertices kept for the outline pass
  outlineBandPad: 0.1, // fraction of a row above/below its band
  binarySteps: 8,
  smoothing: {
    edges: 8, // low-pass rate for row edges, /s
    idle: 7, // word easing while the model rests, /s
    dragging: 14, // word easing while a drag is in flight, /s
    scale: 2.3, // ~3x slower than position, so the type never breathes
    maxSpeed: 2600, // px/s ceiling, so a fast drag cannot fling the words
    deadZone: 2, // px of slack: the idle float must not shimmer the text
    scaleDeadZone: 0.001,
  },
  intro: {
    seed: 20260117,
    explodeDistancePx: [180, 420], // how far a letter starts from its place
    rotationDeg: 28,
    scaleRange: [0.85, 1.25],
    blurPx: 8,
    staggerFraction: 0.25, // letters finish at different times, all by P = 1
    outlineStrokePx: 1.5,
    lockOvershootPx: 2,
    fadeFrom: 0.6, // eyebrow / swatches / CTAs fade between these two
    fadeTo: 1,
    blendMs: 400, // live dodge blend after P reaches 1
    maxWaitMs: 6000, // reveal fallback if the model never publishes samples
  },
  minDodgeWidth: 768,
  debugParam: 'debug',
  debugValue: 'headline',
};

// Fixed assignment, in reading order: left column rows 1-2, right column rows 1-2.
export const COLUMNS = [
  [0, 1], // "Layer", "by"
  [2, 3], // "layer,", "silence."
];
export const ROW_COUNT = 2;

const clamp = (value, min, max) => (value < min ? min : value > max ? max : value);

// Largest scale in [minScale, maxScale] that puts both columns clear of every
// row's model edge, inside the side margins, and clear of each other.
/**
 * @param {{widths: number[], inkLefts?: number[], inkRights?: number[],
 *          fontSize: number, lineHeight: number, top: number}} wordMetrics
 * @param {{L: number, R: number}[]} rowEdges model edge per row, viewport px
 * @param {{width: number, height: number}} viewport
 * @returns {{leftColumnX: number, rightColumnX: number, scale: number, rowY: number[]}}
 */
export function layoutHeadline(wordMetrics, rowEdges, viewport) {
  const { widths, lineHeight, top } = wordMetrics;

  // The title's negative tracking can push the last glyph past the word's
  // layout box (and pull a period inside it), so model clearance and the
  // viewport margins are measured to the visible ink, not the advance box.
  const inkLeft = (i) => (Number.isFinite(wordMetrics.inkLefts?.[i]) ? wordMetrics.inkLefts[i] : 0);
  const inkRight = (i) =>
    Number.isFinite(wordMetrics.inkRights?.[i]) ? wordMetrics.inkRights[i] : widths[i];

  const columnReach = (column, scale) => {
    let left = Infinity;
    let right = -Infinity;
    for (const i of column) {
      left = Math.min(left, inkLeft(i) * scale);
      right = Math.max(right, inkRight(i) * scale);
    }
    return { left, right };
  };

  const solveAt = (scale) => {
    const step = lineHeight * scale * TUNING.rowTightness;
    const rowY = [];
    for (let r = 0; r < ROW_COUNT; r += 1) rowY.push(top + r * step);

    // Left column: its rightmost ink sits `padding` clear of the model, on
    // every row — so the column x is the leftmost of those requirements.
    let leftColumnX = Infinity;
    for (let r = 0; r < COLUMNS[0].length; r += 1) {
      const i = COLUMNS[0][r];
      const edge = rowEdges?.[r]?.L;
      if (Number.isFinite(edge)) {
        leftColumnX = Math.min(leftColumnX, edge - TUNING.padding - inkRight(i) * scale);
      }
    }

    // Right column: its leftmost ink sits `padding` clear of the model, on
    // the row with the widest reach.
    let rightColumnX = -Infinity;
    for (let r = 0; r < COLUMNS[1].length; r += 1) {
      const i = COLUMNS[1][r];
      const edge = rowEdges?.[r]?.R;
      if (Number.isFinite(edge)) {
        rightColumnX = Math.max(rightColumnX, edge + TUNING.padding - inkLeft(i) * scale);
      }
    }

    if (!Number.isFinite(leftColumnX)) leftColumnX = viewport.width * 0.34;
    if (!Number.isFinite(rightColumnX)) rightColumnX = viewport.width * 0.66;

    const leftReach = columnReach(COLUMNS[0], scale);
    const rightReach = columnReach(COLUMNS[1], scale);
    const fits =
      leftColumnX + leftReach.left >= TUNING.margins - TUNING.fitTolerance &&
      rightColumnX + rightReach.right <=
        viewport.width - TUNING.margins + TUNING.fitTolerance &&
      leftColumnX + leftReach.right + TUNING.padding <= rightColumnX + rightReach.left;

    return { leftColumnX, rightColumnX, scale, rowY, fits };
  };

  // The common case at wide sizes: the natural headline still fits untouched.
  const full = solveAt(TUNING.maxScale);
  if (full.fits) return full;

  // Largest scale that satisfies both columns.
  let lo = TUNING.minScale;
  let hi = TUNING.maxScale;
  let best = null;
  for (let i = 0; i < TUNING.binarySteps; i += 1) {
    const mid = (lo + hi) / 2;
    const attempt = solveAt(mid);
    if (attempt.fits) {
      best = attempt;
      lo = mid;
    } else {
      hi = mid;
    }
  }
  if (best) return best;

  // Even the floor does not fit. The model clearance wins over the side
  // margins: the right column may eat into its margin (or run off the edge as
  // a last resort) rather than land on the model. The columns stay apart, so
  // no word can ever land on another word.
  const floor = solveAt(TUNING.minScale);
  const leftReach = columnReach(COLUMNS[0], TUNING.minScale);
  const rightReach = columnReach(COLUMNS[1], TUNING.minScale);
  let leftColumnX = Math.max(TUNING.margins - leftReach.left, floor.leftColumnX);
  let rightColumnX = Math.max(
    floor.rightColumnX,
    leftColumnX + leftReach.right + TUNING.padding - rightReach.left
  );
  const onScreenX = viewport.width - rightReach.right;
  if (rightColumnX > onScreenX) rightColumnX = Math.max(floor.rightColumnX, onScreenX);
  // Never let the fallback pull the columns into each other: overflow off the
  // right edge instead.
  rightColumnX = Math.max(
    rightColumnX,
    leftColumnX + leftReach.right + TUNING.padding - rightReach.left
  );
  leftColumnX = clamp(leftColumnX, 0, viewport.width);
  return { ...floor, leftColumnX, rightColumnX };
}
