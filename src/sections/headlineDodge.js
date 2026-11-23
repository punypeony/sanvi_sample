import { COLUMNS, ROW_COUNT, TUNING, layoutHeadline } from './headlineLayout';

// Driver for the hero headline: owns the smoothing state, calls the solver,
// writes transforms straight to the word wrappers and drives the intro letters
// from the model's own assembly progress. It is ticked from the R3F frame loop
// (HeadlineDodge), after the camera rig has written the camera, so the words
// never trail the model by a frame. No React state, ever.

const state = {
  words: null, // [{ el, innerEl, introEl, restLeft, restTop }]
  metrics: null, // { widths, fontSize, lineHeight, top, left, right }
  ready: false, // metrics measured after the webfont landed
  solved: false, // the first layout has been placed and drawn
  current: [], // per word: absolute { x, y, s } being drawn
  edges: null, // smoothed, padded row edges
  plan: null, // last solved { leftColumnX, rightColumnX, scale, rowY }
  bandScale: 1, // scale the row bands were last solved for
  ui: [], // eyebrow / swatches / CTAs, faded during the intro
  intro: null, // letter layers while the intro is in flight
  introDone: false, // one-shot: never replays after an explode
  introEdges: null, // final assembled edges, used for the 400ms hand-off
  introBlend: 1, // 0..1 after the intro
  registeredAt: 0,
  debug: null,
};

if (typeof window !== 'undefined' && import.meta.env.DEV) {
  // Read-only handle for local visual checks; no app code reads it.
  window.__headlineDriver = state;
}

const clamp = (value, min, max) => (value < min ? min : value > max ? max : value);
const smoothstep = (a, b, value) => {
  const t = clamp((value - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const easeOutCubic = (value) => 1 - Math.pow(1 - value, 3);
const cloneEdges = (edges) => edges.map((edge) => ({ L: edge.L, R: edge.R }));
const lerpEdges = (a, b, t) => a.map((edge, i) => ({
  L: edge.L + (b[i].L - edge.L) * t,
  R: edge.R + (b[i].R - edge.R) * t,
}));

// Deterministic per-letter layout. Same seed => same explosion on every load.
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DEBUG =
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).get(TUNING.debugParam) === TUNING.debugValue;

function write(word, current) {
  const dx = current.x - word.restLeft;
  const dy = current.y - word.restTop;
  const last = word.last;
  if (
    last &&
    Math.abs(last.x - dx) < 0.01 &&
    Math.abs(last.y - dy) < 0.01 &&
    Math.abs(last.s - current.s) < 0.0005
  ) {
    return;
  }
  word.last = { x: dx, y: dy, s: current.s };
  word.el.style.transform = `translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0) scale(${current.s.toFixed(4)})`;
}

function findUi(words) {
  const hero = words[0]?.el?.closest('.hero');
  if (!hero) return [];
  return [
    hero.querySelector('.hero-eyebrow'),
    hero.querySelector('.hero-actions'),
    hero.querySelector('.nr-picker'),
  ].filter(Boolean);
}

function startUiFade() {
  for (const el of state.ui) el.style.transition = 'none';
}

function setUiOpacity(alpha) {
  for (const el of state.ui) {
    const value = alpha.toFixed(3);
    if (el.style.opacity !== value) el.style.opacity = value;
  }
}

function clearUi() {
  for (const el of state.ui) {
    el.style.opacity = '';
    el.style.transition = '';
  }
}

function removeIntroDom() {
  if (!state.words) return;
  for (const word of state.words) {
    word.el.classList.remove('is-split');
    if (word.introEl) word.introEl.replaceChildren();
  }
}

function teardownIntro() {
  if (!state.intro) return;
  removeIntroDom();
  state.intro = null;
}

export function registerHeadline({ words, metrics, viewport }) {
  teardownIntro();
  state.words = words.map((word) => ({
    ...word,
    last: null,
  }));
  state.metrics = metrics;
  state.ui = findUi(state.words);
  state.current = [];
  state.edges = null;
  state.plan = null;
  state.bandScale = 1;
  state.solved = false;
  state.introEdges = null;
  state.introBlend = 1;
  state.registeredAt = typeof performance === 'undefined' ? 0 : performance.now();
  // Keep introDone and ready across a resize; a genuinely new page resets them
  // through clearHeadline().
  void viewport;
}

export function markHeadlineReady() {
  state.ready = true;
}

export function isHeadlineSolved() {
  return state.solved;
}

// Temporary diagnostics for local verification; cheap and read-only.
export function headlineState() {
  return {
    ready: state.ready,
    solved: state.solved,
    introDone: state.introDone,
    introBlend: state.introBlend,
    words: state.words?.length ?? 0,
    current: state.current,
    plan: state.plan,
    edges: state.edges,
    metrics: state.metrics,
  };
}

export function clearHeadline() {
  teardownIntro();
  clearUi();
  if (state.debug?.root.parentNode) state.debug.root.parentNode.removeChild(state.debug.root);
  if (state.words) {
    for (const word of state.words) {
      word.el.style.transform = '';
      word.el.classList.remove('is-split');
    }
  }
  state.words = null;
  state.metrics = null;
  state.ready = false;
  state.solved = false;
  state.current = [];
  state.edges = null;
  state.plan = null;
  state.bandScale = 1;
  state.ui = [];
  state.intro = null;
  state.introDone = false;
  state.introEdges = null;
  state.introBlend = 1;
  state.debug = null;
}

// Row bands are needed before the solver runs, because the outline pass is
// projected into them. They follow the previous frame's solved scale; the
// difference is imperceptible at these scales.
export function headlineBands() {
  const metrics = state.metrics;
  if (!metrics) return null;
  const scale = state.plan?.scale ?? state.bandScale ?? 1;
  const height = metrics.lineHeight * scale;
  const step = height * TUNING.rowTightness;
  const pad = height * TUNING.outlineBandPad;
  const rows = [];
  for (let r = 0; r < ROW_COUNT; r += 1) {
    const top = metrics.top + r * step;
    rows.push({ top, bottom: top + height, bandTop: top - pad, bandBottom: top + height + pad });
  }
  return { rows, scale };
}

function buildIntro(plan, viewport) {
  removeIntroDom();
  const rng = mulberry32(TUNING.intro.seed);
  const letters = [];
  const heroX = viewport.width * 0.5;
  const heroY = viewport.height * 0.5;
  const trackScale = state.current[0]?.s ?? plan.scale;

  for (let w = 0; w < state.words.length; w += 1) {
    const word = state.words[w];
    const inner = word.innerEl;
    const introEl = word.introEl;
    const textNode = inner?.firstChild;
    if (!introEl || !textNode || textNode.nodeType !== 3) continue;
    const text = textNode.nodeValue ?? '';
    if (!text) continue;

    const innerRect = inner.getBoundingClientRect();
    const wordRect = word.el.getBoundingClientRect();
    const range = document.createRange();
    const row = COLUMNS[0].includes(w) ? COLUMNS[0].indexOf(w) : COLUMNS[1].indexOf(w);
    const targetX = COLUMNS[0].includes(w) ? plan.leftColumnX : plan.rightColumnX;
    const targetY = plan.rowY[row];
    const vertical = targetY + (innerRect.top - wordRect.top) + innerRect.height * 0.5;

    introEl.replaceChildren();
    word.el.classList.add('is-split');
    for (let i = 0; i < text.length; i += 1) {
      range.setStart(textNode, i);
      range.setEnd(textNode, i + 1);
      const rect = range.getBoundingClientRect();
      const left = (rect.left - innerRect.left) / trackScale;
      const width = rect.width / trackScale;
      const span = document.createElement('span');
      span.className = 'hero-word-letter';
      span.textContent = text[i];
      span.setAttribute('aria-hidden', 'true');
      span.style.left = `${left.toFixed(2)}px`;
      introEl.appendChild(span);

      const centerX = targetX + left * trackScale + rect.width * 0.5;
      const centerY = vertical;
      let angle = Math.atan2(centerY - heroY, centerX - heroX);
      if (!Number.isFinite(angle) || (Math.abs(centerX - heroX) < 2 && Math.abs(centerY - heroY) < 2)) {
        angle = rng() * Math.PI * 2;
      }
      angle += (rng() - 0.5) * 0.5;
      const distance =
        TUNING.intro.explodeDistancePx[0] +
        rng() * (TUNING.intro.explodeDistancePx[1] - TUNING.intro.explodeDistancePx[0]);

      letters.push({
        el: span,
        dirX: Math.cos(angle),
        dirY: Math.sin(angle),
        distance,
        rotation: (rng() * 2 - 1) * TUNING.intro.rotationDeg,
        startScale:
          TUNING.intro.scaleRange[0] +
          rng() * (TUNING.intro.scaleRange[1] - TUNING.intro.scaleRange[0]),
        blur: rng() * TUNING.intro.blurPx,
        delay: rng() * TUNING.intro.staggerFraction,
        word: w,
        width,
      });
    }
  }

  state.intro = { letters, scale: trackScale };
}

function updateIntro(P, scale) {
  const intro = state.intro;
  if (!intro) return;
  const stagger = Math.max(0.0001, 1 - TUNING.intro.staggerFraction);
  const stroke = TUNING.intro.outlineStrokePx;

  for (const letter of intro.letters) {
    const p = clamp((P - letter.delay) / stagger, 0, 1);
    const eased = easeOutCubic(p);
    const left = 1 - eased;
    let dx = letter.dirX * letter.distance * left;
    let dy = letter.dirY * letter.distance * left;

    // A tiny overshoot in the last stretch, like a part clicking into place.
    if (p > 0.82) {
      const t = (p - 0.82) / 0.18;
      const lock =
        Math.sin(t * Math.PI * 2) * Math.exp(-3 * t) * TUNING.intro.lockOvershootPx;
      dy += p >= 1 ? 0 : lock;
    }

    const rotation = letter.rotation * left;
    const letterScale = 1 + (letter.startScale - 1) * left;
    const blur = letter.blur * left;
    const fill = smoothstep(0.7, 1, p);
    const strokeAlpha = 1 - smoothstep(0.55, 0.95, p);

    const safeScale = Math.max(0.2, scale);
    letter.el.style.transform = `translate3d(${(dx / safeScale).toFixed(2)}px, ${(dy / safeScale).toFixed(2)}px, 0) rotate(${rotation.toFixed(2)}deg) scale(${letterScale.toFixed(4)})`;
    letter.el.style.filter = blur > 0.05 ? `blur(${(blur / safeScale).toFixed(2)}px)` : '';
    letter.el.style.color = `rgba(255,255,255,${fill.toFixed(3)})`;
    letter.el.style.setProperty(
      '-webkit-text-stroke',
      `${((stroke * strokeAlpha) / safeScale).toFixed(2)}px rgba(255,255,255,${(0.6 * strokeAlpha).toFixed(3)})`
    );
  }
}

function finishIntro(scale, edges) {
  if (state.intro) {
    updateIntro(1, scale);
    teardownIntro();
  }
  state.introDone = true;
  state.introBlend = 0;
  state.introEdges = edges ? cloneEdges(edges) : state.edges ? cloneEdges(state.edges) : null;
  clearUi();
}

/**
 * One frame of the headline dodge.
 *
 * @param {{dt: number, liveEdges: ({L: number, R: number}[] | null),
 *          finalEdges: ({L: number, R: number}[] | null),
 *          rect: ({x0: number, y0: number, x1: number, y1: number} | null),
 *          assembled: boolean, assembleProgress: number, dragging: boolean,
 *          reduced: boolean, viewport: {width: number, height: number},
 *          debugPoints: number[]}} frame
 */
export function tickHeadline({
  dt,
  liveEdges,
  finalEdges,
  rect,
  assembled,
  assembleProgress,
  dragging,
  reduced,
  viewport,
  debugPoints,
}) {
  const { words, metrics } = state;
  if (!words || !metrics || !state.ready) return;

  const d = Math.min(Math.max(dt, 0), 1 / 20);
  const narrow = viewport.width < TUNING.minDodgeWidth;
  const P = clamp(Number.isFinite(assembleProgress) ? assembleProgress : 1, 0, 1);
  // During the load assembly `assembled` is still false, but the headline must
  // already hold the final-pose layout and run the letter intro. Once the
  // progress reaches 1, only the genuinely assembled / idle model may dodge.
  const canDodge = (assembled || P < 1) && !reduced && !narrow;

  let targetEdges = null;
  if (canDodge) {
    const live = liveEdges ?? (rect ? [{ L: rect.x0, R: rect.x1 }, { L: rect.x0, R: rect.x1 }] : null);
    const final = finalEdges ?? live;
    if (!state.introDone) {
      // Hold the final assembled pose while the parts are still flying in.
      targetEdges = final;
    } else if (state.introBlend < 1 && state.introEdges && live) {
      targetEdges = lerpEdges(state.introEdges, live, easeOutCubic(state.introBlend));
    } else {
      targetEdges = live;
    }
  }

  const firstSolve = !state.solved;
  const waited = performance.now() - state.registeredAt;

  if (firstSolve && !targetEdges && canDodge && waited < TUNING.intro.maxWaitMs) {
    return; // wait for the first silhouette (or the headline reveal deadline)
  }
  // The model never showed up in time: reveal the resting headline rather than
  // freezing it half-exploded forever.
  const dodgeThisFrame = canDodge && !!targetEdges;
  if (!dodgeThisFrame) targetEdges = null;

  if (targetEdges) {
    if (!state.edges) {
      state.edges = cloneEdges(targetEdges);
    } else if (!reduced) {
      const k = 1 - Math.exp(-TUNING.smoothing.edges * d);
      for (let i = 0; i < state.edges.length; i += 1) {
        const target = targetEdges[i] ?? targetEdges[targetEdges.length - 1];
        if (!target) continue;
        state.edges[i].L += (target.L - state.edges[i].L) * k;
        state.edges[i].R += (target.R - state.edges[i].R) * k;
      }
    } else {
      state.edges = cloneEdges(targetEdges);
    }
  } else {
    state.edges = null;
  }

  const plan = state.edges ? layoutHeadline(metrics, state.edges, viewport) : null;
  if (plan) {
    state.plan = plan;
    state.bandScale = plan.scale;
  } else {
    state.plan = null;
    state.bandScale = 1;
  }

  const snap = firstSolve || state.current.length !== words.length;
  const rate = dragging ? TUNING.smoothing.dragging : TUNING.smoothing.idle;
  const k = 1 - Math.exp(-rate * d);
  const kScale = 1 - Math.exp(-TUNING.smoothing.scale * d);
  const maxStep = TUNING.smoothing.maxSpeed * d;
  const dead = TUNING.smoothing.deadZone;
  const targets = [];

  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    const column = COLUMNS[0].includes(i) ? 0 : 1;
    const row = COLUMNS[column].indexOf(i);
    const target = plan
      ? {
          x: column === 0 ? plan.leftColumnX : plan.rightColumnX,
          y: plan.rowY[row],
          s: plan.scale,
        }
      : { x: word.restLeft, y: word.restTop, s: 1 };
    targets.push(target);
  }

  const applySnap = snap || reduced || narrow;
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    const target = targets[i];
    let current = state.current[i];

    if (!current || applySnap) {
      current = { x: target.x, y: target.y, s: target.s };
      state.current[i] = current;
    } else {
      const dx = target.x - current.x;
      if (Math.abs(dx) > dead) current.x += clamp(dx * k, -maxStep, maxStep);
      const dy = target.y - current.y;
      if (Math.abs(dy) > dead) current.y += clamp(dy * k, -maxStep, maxStep);
      if (Math.abs(target.s - current.s) > TUNING.smoothing.scaleDeadZone) {
        current.s += (target.s - current.s) * kScale;
      }
    }
    write(word, current);
  }

  const currentScale = state.current[0]?.s ?? plan?.scale ?? 1;

  if (firstSolve) {
    const introWanted = !reduced && !narrow && P < 1 && !state.introDone && plan !== null;
    if (introWanted) {
      startUiFade();
      buildIntro(plan, viewport);
      updateIntro(P, currentScale);
    } else {
      state.introDone = true;
      state.introBlend = 1;
      state.introEdges = null;
      clearUi();
    }
    state.solved = true;
  } else if (!state.introDone) {
    if (P >= 1) {
      finishIntro(currentScale, targetEdges);
    } else if (state.intro) {
      updateIntro(P, currentScale);
    }
  }

  if (!state.introDone && !reduced && !narrow) {
    const alpha = smoothstep(TUNING.intro.fadeFrom, TUNING.intro.fadeTo, P);
    setUiOpacity(alpha);
  }

  if (state.introDone && state.introBlend < 1) {
    state.introBlend = Math.min(1, state.introBlend + (d * 1000) / TUNING.intro.blendMs);
    if (state.introBlend >= 1) state.introEdges = null;
  }

  drawDebug({ debugPoints, plan });
}

// ---- Optional dev helper: ?debug=headline --------------------------------

function ensureDebug() {
  if (state.debug || !DEBUG) return state.debug;
  const root = document.createElement('div');
  root.setAttribute('aria-hidden', 'true');
  root.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:40;';
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;';
  root.appendChild(canvas);
  document.body.appendChild(root);
  state.debug = { root, canvas, ctx: canvas.getContext('2d'), width: 0, height: 0 };
  return state.debug;
}

function drawDebug({ debugPoints, plan }) {
  if (!DEBUG) return;
  const debug = ensureDebug();
  if (!debug?.ctx) return;
  const width = window.innerWidth;
  const height = window.innerHeight;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (debug.width !== width || debug.height !== height) {
    debug.width = width;
    debug.height = height;
    debug.canvas.width = Math.round(width * dpr);
    debug.canvas.height = Math.round(height * dpr);
  }
  const ctx = debug.ctx;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const bands = headlineBands();
  if (bands) {
    for (const row of bands.rows) {
      ctx.strokeStyle = 'rgba(96,165,250,0.55)';
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      ctx.moveTo(0, row.bandTop);
      ctx.lineTo(width, row.bandTop);
      ctx.moveTo(0, row.bandBottom);
      ctx.lineTo(width, row.bandBottom);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  if (debugPoints?.length) {
    ctx.fillStyle = 'rgba(74,222,128,0.8)';
    for (let i = 0; i < debugPoints.length; i += 2) {
      ctx.fillRect(debugPoints[i], debugPoints[i + 1], 1.5, 1.5);
    }
  }

  if (state.edges) {
    ctx.font = '11px monospace';
    for (let r = 0; r < state.edges.length; r += 1) {
      const band = bands?.rows[r];
      const top = band ? band.bandTop : 0;
      const bottom = band ? band.bandBottom : height;
      const edge = state.edges[r];
      ctx.strokeStyle = 'rgba(251,191,36,0.9)';
      ctx.beginPath();
      ctx.moveTo(edge.L, top);
      ctx.lineTo(edge.L, bottom);
      ctx.moveTo(edge.R, top);
      ctx.lineTo(edge.R, bottom);
      ctx.stroke();
      ctx.fillStyle = 'rgba(251,191,36,0.95)';
      ctx.fillText(`L${r} ${edge.L.toFixed(0)}`, edge.L - 46, top - 4);
      ctx.fillText(`R${r} ${edge.R.toFixed(0)}`, edge.R + 4, top - 4);
    }
    if (plan) {
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.fillText(`scale ${plan.scale.toFixed(3)}`, 12, 18);
    }
  }
}
