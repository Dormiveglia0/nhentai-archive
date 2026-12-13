export const duration = { fast: 0.18, base: 0.3, slow: 0.52, pageEnter: 0.28 } as const;

export const ease = {
  standard: [0.22, 1, 0.36, 1],
  exit: [0.4, 0, 1, 1],
  spring: { type: "spring", stiffness: 360, damping: 28, mass: 0.9 },
  snappy: { type: "spring", stiffness: 460, damping: 32, mass: 0.8 },
} as const;

export const stagger = { base: 0.045, maxDelay: 0.3 } as const;
