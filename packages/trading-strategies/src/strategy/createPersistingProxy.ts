/** Freezes the returned value, so state cannot be edited directly and has to go through `setState()`. */
function deepFreeze(value: unknown): unknown {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

/** Hands every top-level write to `persist`, so a strategy can assign to its state like to a plain object. */
export function createPersistingProxy(
  target: Record<string, unknown>,
  persist: (snapshot: Record<string, unknown>) => void
): Record<string, unknown> {
  return new Proxy(target, {
    // Frozen, so an unpersistable nested write throws instead of vanishing on restart.
    get: (t, property, receiver) => deepFreeze(Reflect.get(t, property, receiver)),
    set: (t, property, value, receiver) => {
      Reflect.set(t, property, value, receiver);
      persist({...t});
      return true;
    },
  });
}

/** Changes the object in place, because the Proxy around it keeps pointing at the same one. */
export function replaceContents(target: Record<string, unknown>, snapshot: Record<string, unknown>): void {
  for (const key of Object.keys(target)) {
    if (!Object.hasOwn(snapshot, key)) {
      delete target[key];
    }
  }

  Object.assign(target, snapshot);
}
