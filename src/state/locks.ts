const topicLocks = new Map<string, Promise<void>>();

/**
 * Run an async function with a simple per-topic lock so that only one
 * operation for a given (groupChatId, topicId) runs at a time.
 *
 * This is intentionally minimal and in-memory only; it's sufficient for the
 * single-process bot we're running.
 */
export async function withTopicLock<T>(
  groupChatId: string,
  topicId: string,
  fn: () => Promise<T>
): Promise<T> {
  const key = `${groupChatId}:${topicId}`;

  const previous = topicLocks.get(key) ?? Promise.resolve();

  let releaseCurrent!: () => void;
  const current = new Promise<void>((resolve) => {
    releaseCurrent = resolve;
  });

  // Chain the current lock after the previous one.
  topicLocks.set(
    key,
    previous.then(() => current)
  );

  // Wait for any previous work on this topic to finish.
  await previous;

  try {
    return await fn();
  } finally {
    // Release this lock and clean up if we're still the latest entry.
    releaseCurrent();
    if (topicLocks.get(key) === current) {
      topicLocks.delete(key);
    }
  }
}





