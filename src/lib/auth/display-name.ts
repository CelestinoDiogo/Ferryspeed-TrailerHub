export function resolveTrailerHubDisplayName(input: {
  displayName?: string | null;
  metadataFullName?: string | null;
  metadataName?: string | null;
  email?: string | null;
  fallback?: string;
}) {
  const candidates = [input.displayName, input.metadataFullName, input.metadataName, input.email];

  for (const candidate of candidates) {
    const trimmed = candidate?.trim();
    if (trimmed) {
      return trimmed;
    }
  }

  return input.fallback ?? "Ferryspeed User";
}
