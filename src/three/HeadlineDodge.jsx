import { useFrame, useThree } from '@react-three/fiber';
import { Vector3 } from 'three';
import { modelFootprint } from './modelFootprint';
import { TUNING } from '../sections/headlineLayout';
import { headlineBands, tickHeadline } from '../sections/headlineDodge';

const point = new Vector3();
const corner = new Vector3();

const DEBUG =
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).get(TUNING.debugParam) === TUNING.debugValue;

// Project the sample groups into the hero's pixel space and collapse them to
// one left/right extent per text row. `base` is the model's final assembled
// pose (used while the parts fly in), `live` is each mesh's current pose.
function projectEdges({ groups, object, camera, width, height, bands, base, debugPoints }) {
  const edges = bands ? bands.rows.map(() => ({ L: Infinity, R: -Infinity })) : null;
  let footprintL = Infinity;
  let footprintR = -Infinity;
  let sampleIndex = 0;

  for (const group of groups) {
    const matrix = base ? object.matrixWorld : group.mesh.matrixWorld;
    const points = base ? group.base : group.points;
    for (let i = 0; i < points.length; i += 3) {
      point.set(points[i], points[i + 1], points[i + 2]).applyMatrix4(matrix).project(camera);
      if (point.z < -1 || point.z > 1) continue;
      const px = (point.x * 0.5 + 0.5) * width;
      const py = (-point.y * 0.5 + 0.5) * height;

      if (px < footprintL) footprintL = px;
      if (px > footprintR) footprintR = px;
      if (DEBUG && debugPoints && sampleIndex % 8 === 0) debugPoints.push(px, py);
      sampleIndex += 1;

      if (!edges) continue;
      for (let r = 0; r < bands.rows.length; r += 1) {
        const band = bands.rows[r];
        if (py < band.bandTop || py > band.bandBottom) continue;
        if (px < edges[r].L) edges[r].L = px;
        if (px > edges[r].R) edges[r].R = px;
      }
    }
  }

  if (!edges) return null;
  for (const edge of edges) {
    if (!Number.isFinite(edge.L)) edge.L = Number.isFinite(footprintL) ? footprintL : 0;
    if (!Number.isFinite(edge.R)) edge.R = Number.isFinite(footprintR) ? footprintR : width;
  }
  return edges;
}

function projectBoxes(boxes, object, camera, width, height) {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const box of boxes) {
    const { min, max } = box;
    for (let i = 0; i < 8; i += 1) {
      corner
        .set(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z)
        .applyMatrix4(object.matrixWorld)
        .project(camera);
      if (corner.z < -1 || corner.z > 1) continue;
      const px = (corner.x * 0.5 + 0.5) * width;
      const py = (-corner.y * 0.5 + 0.5) * height;
      if (px < x0) x0 = px;
      if (px > x1) x1 = px;
      if (py < y0) y0 = py;
      if (py > y1) y1 = py;
    }
  }
  return Number.isFinite(x0) ? { x0, y0, x1, y1 } : null;
}

// Projects the assembled model's outline (or its Box3 fallback) and drives the
// hero headline.
//
// Mounted inside the Canvas. OrbitControls runs at priority -1, the model and
// CameraRig at 0 before this component, so the camera and the model's matrices
// are both current for this frame. HeadphoneModel publishes the samples;
// everything here is read-only with respect to the scene.
export default function HeadlineDodge({ dragging, reduceMotion }) {
  const camera = useThree((s) => s.camera);

  useFrame((state, delta) => {
    const { object, samples, boxes, assembled, assembleProgress } = modelFootprint;
    const { width, height } = state.size;
    // The model projects into the canvas (which loses a scrollbar's width), but
    // the headline is laid out against the page's own viewport. The solver's
    // right margin must be measured from the page edge, not the canvas edge.
    const pageWidth = typeof window === 'undefined' ? width : window.innerWidth;
    const pageHeight = typeof window === 'undefined' ? height : window.innerHeight;
    const bands = headlineBands();
    let rect = null;
    let liveEdges = null;
    let finalEdges = null;
    const debugPoints = DEBUG ? [] : null;

    if (object) {
      // Model parts were moved in their own frame callback; refresh the whole
      // subtree before reading mesh matrices.
      object.updateWorldMatrix(true, true);
      camera.updateMatrixWorld();
      if (boxes?.length) rect = projectBoxes(boxes, object, camera, width, height);

      if (samples?.length) {
        // While the parts are flying in, the layout holds the final assembled
        // pose: the model's own matrixWorld plus the baked base vertices.
        if (assembleProgress < 1) {
          finalEdges = projectEdges({
            groups: samples,
            object,
            camera,
            width,
            height,
            bands,
            base: true,
            debugPoints,
          });
        }
        liveEdges = projectEdges({
          groups: samples,
          object,
          camera,
          width,
          height,
          bands,
          base: false,
          debugPoints,
        });
      }
    }

    // If the model never appears, give the shared intro timeline a deadline so
    // the headline can settle instead of waiting forever at progress 0.
    const fallbackProgress =
      state.clock.elapsedTime * 1000 > TUNING.intro.maxWaitMs ? 1 : 0;

    tickHeadline({
      dt: Math.min(delta, 1 / 20),
      liveEdges,
      finalEdges,
      rect,
      assembled,
      assembleProgress: object ? assembleProgress : fallbackProgress,
      dragging,
      reduced: reduceMotion,
      viewport: { width: pageWidth, height: pageHeight },
      debugPoints,
    });
  });

  return null;
}
