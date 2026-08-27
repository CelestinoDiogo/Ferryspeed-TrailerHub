export const parseConfiguredEmailList = (...values: Array<string | undefined | null>) => {
  const emails = new Set<string>();

  for (const rawValue of values) {
    for (const part of (rawValue ?? "").split(/[\n,;]+/)) {
      const value = part.trim().toLowerCase();
      if (value) {
        emails.add(value);
      }
    }
  }

  return [...emails];
};
