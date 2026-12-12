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
  Object.freeze({
    id: "labs-mai-voice-2.1",
    upstreamId: "mai-voice-2-1",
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
  ["labs-mai-voice-2.1", "mai-voice-2-1"],
  ["mai-voice-2-1", "mai-voice-2-1"],
  ["mai-voice-2.1", "mai-voice-2-1"],
]);

export const DEFAULT_MODEL = "labs-mai-image-2.7";
export const DEFAULT_VOICE_MODEL = "labs-mai-voice-2.1";
export const DEFAULT_VOICE = "en-US-Harper";
export const DEFAULT_STYLE = "neutral";

export function models() {
  return MODEL_LIST.map(({ upstreamId: _upstreamId, ...model }) => ({ ...model }));
}

export function resolveModel(value) {
  const candidate = String(value || DEFAULT_MODEL).trim().toLowerCase();
  const upstream = ALIASES.get(candidate);
  if (!upstream) {
    const error = new Error(
      "Unknown model. Use labs-mai-image-2.7-flash, labs-mai-image-2.7, or labs-mai-voice-2.1.",
    );
    error.status = 400;
    error.code = "invalid_model";
    throw error;
  }
  return upstream;
}

export function isVoiceModel(value) {
  try {
    return resolveModel(value) === "mai-voice-2-1";
  } catch {
    return false;
  }
}

export function normalizeModel(value) {
  const upstream = resolveModel(value);
  if (upstream === "mai-image-2-7-flash") return "labs-mai-image-2.7-flash";
  if (upstream === "mai-voice-2-1") return "labs-mai-voice-2.1";
  return "labs-mai-image-2.7";
}

export function canonicalModel(upstream) {
  return normalizeModel(upstream);
}
