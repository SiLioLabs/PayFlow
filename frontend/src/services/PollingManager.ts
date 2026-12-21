import { fetchEvents, type ContractEvent } from "../stellar";

type Listener = (data: {
  events: ContractEvent[];
  error: string | null;
  loading: boolean;
  nextCursor: string | undefined;
}) => void;

interface PollEntry {
  eventName: string;
  address?: string;
  listeners: Set<Listener>;
  timerId: ReturnType<typeof setTimeout> | null;
  currentInterval: number;
  lastEvents: ContractEvent[];
  lastError: string | null;
  nextCursor: string | undefined;
  loading: boolean;
}

interface TaskEntry {
  callback: () => void | Promise<void>;
  timerId: ReturnType<typeof setTimeout> | null;
  interval: number;
  currentInterval: number;
  maxInterval: number;
  running: boolean;
}

class PollingManagerClass {
  private entries = new Map<string, PollEntry>();
  private tasks = new Map<string, TaskEntry>();
  private baseInterval = 5000;
  private maxInterval = 60000;
  private isVisible = true;
  private visibilityListenerAttached = false;
  private taskCounter = 0;

  constructor() {
    if (typeof document !== "undefined" && document.addEventListener) {
      this.isVisible = document.visibilityState === "visible";
      if (!this.visibilityListenerAttached) {
        document.addEventListener("visibilitychange", this.handleVisibilityChange);
        this.visibilityListenerAttached = true;
      }
    }
  }

  private handleVisibilityChange = () => {
    this.isVisible = document.visibilityState === "visible";
    if (this.isVisible) {
      for (const [key, entry] of this.entries.entries()) {
        if (entry.listeners.size > 0 && !entry.timerId) {
          this.schedulePoll(key, entry);
        }
      }
      for (const [key, task] of this.tasks.entries()) {
        if (!task.timerId) {
          this.scheduleTask(key, task);
        }
      }
    } else {
      for (const entry of this.entries.values()) {
        if (entry.timerId) {
          clearTimeout(entry.timerId);
          entry.timerId = null;
        }
      }
      for (const task of this.tasks.values()) {
        if (task.timerId) {
          clearTimeout(task.timerId);
          task.timerId = null;
        }
      }
    }
  };

  private getKey(eventName: string, address?: string): string {
    return `${eventName}:${address || ""}`;
  }

  public subscribe(eventName: string, address: string | undefined, listener: Listener): () => void {
    const key = this.getKey(eventName, address);
    let entry = this.entries.get(key);

    if (!entry) {
      entry = {
        eventName,
        address,
        listeners: new Set(),
        timerId: null,
        currentInterval: this.baseInterval,
        lastEvents: [],
        lastError: null,
        nextCursor: undefined,
        loading: false,
      };
      this.entries.set(key, entry);
    }

    entry.listeners.add(listener);

    // Immediately notify with current state
    listener({
      events: entry.lastEvents,
      error: entry.lastError,
      loading: entry.loading,
      nextCursor: entry.nextCursor,
    });

    if (entry.listeners.size === 1) {
      this.poll(key, entry);
    }

    return () => {
      if (entry) {
        entry.listeners.delete(listener);
        if (entry.listeners.size === 0) {
          if (entry.timerId) {
            clearTimeout(entry.timerId);
            entry.timerId = null;
          }
          this.entries.delete(key);
        }
      }
    };
  }

  public retry(eventName: string, address?: string) {
    const key = this.getKey(eventName, address);
    const entry = this.entries.get(key);
    if (entry) {
      if (entry.timerId) {
        clearTimeout(entry.timerId);
        entry.timerId = null;
      }
      entry.currentInterval = this.baseInterval;
      if (this.isVisible) {
        this.poll(key, entry);
      } else {
        this.schedulePoll(key, entry);
      }
    }
  }

  /**
   * Register an arbitrary polling callback with visibility-aware scheduling.
   * Returns an unsubscribe function that clears the timer and removes the task.
   */
  public registerPoll(
    callback: () => void | Promise<void>,
    interval: number = this.baseInterval,
    options?: { maxInterval?: number }
  ): () => void {
    const key = `task:${++this.taskCounter}`;
    const task: TaskEntry = {
      callback,
      timerId: null,
      interval,
      currentInterval: interval,
      maxInterval: options?.maxInterval ?? Math.max(interval, this.maxInterval),
      running: false,
    };
    this.tasks.set(key, task);

    if (this.isVisible) {
      this.scheduleTask(key, task);
    }

    return () => {
      const existing = this.tasks.get(key);
      if (existing) {
        if (existing.timerId) {
          clearTimeout(existing.timerId);
          existing.timerId = null;
        }
        this.tasks.delete(key);
      }
    };
  }

  /** Alias for registerPoll for non-event polling sites. */
  public registerTask(
    callback: () => void | Promise<void>,
    interval?: number,
    options?: { maxInterval?: number }
  ): () => void {
    return this.registerPoll(callback, interval, options);
  }

  /** Clear all pending timers (useful for tests and teardown). */
  public clearAllTimers(): void {
    for (const entry of this.entries.values()) {
      if (entry.timerId) {
        clearTimeout(entry.timerId);
        entry.timerId = null;
      }
    }
    for (const task of this.tasks.values()) {
      if (task.timerId) {
        clearTimeout(task.timerId);
        task.timerId = null;
      }
    }
  }

  private scheduleTask(key: string, task: TaskEntry) {
    if (task.timerId) {
      clearTimeout(task.timerId);
      task.timerId = null;
    }
    if (!this.isVisible) return;
    task.timerId = setTimeout(() => this.runTask(key, task), task.currentInterval);
  }

  private async runTask(key: string, task: TaskEntry) {
    task.timerId = null;
    if (!this.isVisible || !this.tasks.has(key) || task.running) return;
    task.running = true;
    try {
      await task.callback();
      task.currentInterval = task.interval;
    } catch (e) {
      task.currentInterval = Math.min(task.currentInterval * 2, task.maxInterval);
      console.error("Error in PollingManager task:", e);
    } finally {
      task.running = false;
      if (this.tasks.has(key)) {
        this.scheduleTask(key, task);
      }
    }
  }

  private async poll(key: string, entry: PollEntry) {
    if (!this.isVisible) {
      if (entry.timerId) {
        clearTimeout(entry.timerId);
        entry.timerId = null;
      }
      return;
    }

    entry.loading = true;
    this.notify(entry);

    try {
      const result = await fetchEvents(entry.eventName, entry.address);
      entry.lastEvents = Array.isArray(result?.events) ? result.events : [];
      entry.nextCursor = result?.nextCursor;
      entry.lastError = null;
      entry.currentInterval = this.baseInterval;
    } catch (e) {
      entry.lastError = e instanceof Error ? e.message : "Failed to fetch events";
      entry.currentInterval = Math.min(entry.currentInterval * 2, this.maxInterval);
    } finally {
      entry.loading = false;
      this.notify(entry);
      this.schedulePoll(key, entry);
    }
  }

  private schedulePoll(key: string, entry: PollEntry) {
    if (entry.timerId) {
      clearTimeout(entry.timerId);
      entry.timerId = null;
    }
    if (this.isVisible && entry.listeners.size > 0) {
      entry.timerId = setTimeout(() => this.poll(key, entry), entry.currentInterval);
    }
  }

  private notify(entry: PollEntry) {
    const state = {
      events: entry.lastEvents,
      error: entry.lastError,
      loading: entry.loading,
      nextCursor: entry.nextCursor,
    };
    entry.listeners.forEach((listener) => {
      try {
        listener(state);
      } catch (e) {
        console.error("Error in PollingManager listener:", e);
      }
    });
  }
}

export const PollingManager = new PollingManagerClass();
