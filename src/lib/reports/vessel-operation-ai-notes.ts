export const VESSEL_OPERATION_NOTES_AI_RULES = [
  "Treat operation.notes as optional factual operator context.",
  "If operation.notes is blank or null, do not create an operator-notes paragraph and do not invent operator commentary.",
  "You may rewrite operator notes into professional British English, but preserve trailer numbers exactly and preserve any explicit times exactly, including values such as 04:25.",
  "Do not invent times, causes, blame, responsibility, duration, actions taken, or unsupported conclusions.",
  "Do not state a discharge or arrival time unless that timestamp exists in the supplied trailer data as arrivedAt or dischargedAt, or the operator explicitly wrote that time in the note.",
  "Do not substitute vessel expectedArrivalAt or actualArrivalAt for a trailer discharge or arrival time.",
  "If a note says a trailer is off or not working, you may report that it was reported as not operational. Example: PRO817 off - stevedore says not working may become Trailer PRO817 was reported by the stevedore as not operational.",
  "If a matching recorded dischargedAt exists for that trailer, you may combine those facts. If no matching recorded time exists, do not add one.",
  "Do not duplicate operator notes across multiple sections; include them once where they are operationally relevant.",
].join(" ");

export const formatVesselOperationNotesForFallback = (notes?: string | null) => {
  const trimmed = notes?.trim() ?? "";
  return trimmed ? trimmed : null;
};
