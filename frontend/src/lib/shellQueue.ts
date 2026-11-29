let queueHint: string | null = null;
const listeners = new Set<(value: string | null) => void>();

export function setShellQueueHint(message: string | null): void {
  queueHint = message;
  for (const listener of listeners) {
    listener(queueHint);
  }
}

export function getShellQueueHint(): string | null {
  return queueHint;
}

export function subscribeShellQueueHint(listener: (value: string | null) => void): () => void {
  listeners.add(listener);
  listener(queueHint);
  return () => listeners.delete(listener);
}