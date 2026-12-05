const MODEL_LIST = Object.freeze([
  Object.freeze({
    id: "labs-mai-image-2.7-flash",
    upstreamId: "mai-image-2-7-flash",
    object: "model",
    created: 0,
    owned_by: "microsoft-ai",
  }),
  Object.freeze({
    id: "labs-mai-image-2.7",
    upstreamId: "mai-image-2-7",
    object: "model",
    created: 0,
    owned_by: "microsoft-ai",
  }),
]);

const ALIASES = new Map([
  ["labs-mai-image-2.7-flash", "mai-image-2-7-flash"],
  ["labs-mai-image-2.7", "mai-image-2-7"],
  ["mai-image-2-7-flash", "mai-image-2-7-flash"],
  ["mai-image-2.7-flash", "mai-image-2-7-flash"],
  ["mai-image-2-7", "mai-image-2-7"],
  ["mai-image-2.7", "mai-image-2-7"],
]);

export const DEFAULT_MODEL = "labs-mai-image-2.7-flash";

export function models() {
  return MODEL_LIST.map(({ upstreamId: _upstreamId, ...model }) => ({ ...model }));
}

export function resolveModel(value) {
  const candidate = String(value || DEFAULT_MODEL).trim().toLowerCase();
  const upstream = ALIASES.get(candidate);
  if (!upstream) {
    const error = new Error(
      "Unknown model. Use labs-mai-image-2.7-flash or labs-mai-image-2.7.",
    );
    error.status = 400;
    error.code = "invalid_model";
    throw error;
  }
  return upstream;
}

export function normalizeModel(value) {
  const upstream = resolveModel(value);
  return upstream === "mai-image-2-7-flash"
    ? "labs-mai-image-2.7-flash"
    : "labs-mai-image-2.7";
}

export function canonicalModel(upstream) {
  return normalizeModel(upstream);
}
