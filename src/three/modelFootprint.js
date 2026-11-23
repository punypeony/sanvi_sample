// The model's silhouette, shared between the R3F scene and the headline layout.
//
// HeadphoneModel publishes the assembled silhouette once (mesh-local sample
// points plus each mesh, and the same points baked into the model's own space
// for the final assembled pose) and its own load-assembly progress.
// HeadlineDodge projects them after the camera rig has written the frame's
// camera.
export const modelFootprint = {
  object: null, // Object3D the samples belong to; its matrixWorld places them
  samples: null, // [{ mesh, points: Float32Array (mesh-local), base: Float32Array (model-local) }]
  boxes: null, // THREE.Box3[] fallback: headband, left cup, right cup
  sampleFallback: false, // true when the vertex pass failed and boxes are used
  assembled: false, // false while exploded, in flight, on tour or scrolling
  assembleProgress: 0, // 0..1, the model's own load-up assembly
};

if (import.meta.env.DEV && typeof window !== 'undefined') {
  // Read-only handle for local visual checks; no app code reads it.
  window.__modelFootprint = modelFootprint;
}
