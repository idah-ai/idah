const DEFAULT_DELAY = 300;

interface QueuedWrite<T> {
  value: T;
  timer: ReturnType<typeof setTimeout>;
  resolve: () => void;
  reject: (reason: unknown) => void;
}

/** Debounces saves per key, so a burst of changes sends only the latest value. */
export class LatestValueWriter<T> {
  readonly #queued = new Map<string, QueuedWrite<T>>();
  readonly #saving = new Set<string>();

  constructor(
    private readonly save: (key: string, value: T) => Promise<void>,
    private readonly delay = DEFAULT_DELAY,
  ) {}

  /** Settles with the save. A value replaced before it was sent resolves without saving. */
  write(key: string, value: T): Promise<void> {
    const replaced = this.#queued.get(key);
    if (replaced) {
      clearTimeout(replaced.timer);
      replaced.resolve();
    }
    return new Promise((resolve, reject) => {
      this.#queued.set(key, { value, timer: this.#schedule(key), resolve, reject });
    });
  }

  /** Send queued values now, for when the page is about to go away. */
  flush(): void {
    for (const key of [...this.#queued.keys()]) void this.#send(key);
  }

  #schedule(key: string): ReturnType<typeof setTimeout> {
    return setTimeout(() => {
      // Wait for the current save so values arrive in order. The new value stays
      // queued meanwhile, so flush() can still send it.
      if (this.#saving.has(key)) this.#queued.get(key)!.timer = this.#schedule(key);
      else void this.#send(key);
    }, this.delay);
  }

  async #send(key: string): Promise<void> {
    const { value, timer, resolve, reject } = this.#queued.get(key)!;
    clearTimeout(timer);
    this.#queued.delete(key);
    this.#saving.add(key);
    try {
      await this.save(key, value);
      resolve();
    } catch (error) {
      reject(error);
    } finally {
      this.#saving.delete(key);
    }
  }
}
