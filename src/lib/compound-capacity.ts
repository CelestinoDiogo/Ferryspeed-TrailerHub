export const COMPOUND_CAPACITY = 80;

export const COMPOUND_POSITIONS = Array.from(
  { length: COMPOUND_CAPACITY },
  (_, index) => `P${String(index + 1).padStart(2, "0")}`,
);
