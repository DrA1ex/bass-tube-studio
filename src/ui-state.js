// Pure UI state helpers for hole pin semantics and deep-cloned undo/trial snapshots.

export function cloneParams(params) {
 return structuredClone(params);
}

// A resolved 2D layout stores every hole's coordinates in holeOverrides for exact
// persistence/re-rendering, not as user-locked manual pins.
export function manualHoleOverride(params, index) {
 if (!params || params.placementResolved) return {};
 return params.holeOverrides?.[index] || {};
}

export function manualOverrideCount(params) {
 if (!params || params.placementResolved) return 0;
 return (params.holeOverrides || []).filter(o => o && Object.keys(o).length > 0).length;
}

export function releaseHolePosition(params, index) {
 const next = cloneParams(params);
 next.autoFitFolds = !next.symmetric;
 if (next.placementResolved) {
  next.placementResolved = false;
  next.holeOverrides = [];
  return next;
 }
 next.holeOverrides = Array.from({length: next.holeCount}, (_, j) => (
  j === index ? {} : {...(next.holeOverrides?.[j] || {})}
 ));
 return next;
}

export function resetHoleOverride(params, index) {
 const next = cloneParams(params);
 if (next.placementResolved) {
  next.placementResolved = false;
  next.holeOverrides = [];
  return next;
 }
 next.holeOverrides = Array.from({length: next.holeCount}, (_, j) => (
  j === index ? {} : {...(next.holeOverrides?.[j] || {})}
 ));
 return next;
}

export function createPlacementSnapshot(params, selectedHole, azimuth, draftDesign = null) {
 return {
  params: cloneParams(params),
  selectedHole,
  azimuth,
  draftDesign
 };
}
