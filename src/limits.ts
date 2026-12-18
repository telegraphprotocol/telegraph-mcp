import { createHash } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const day = (offset = 0) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

// A lock older than this was left by a process that died holding it, so it is taken over.
const LOCK_STALE_MS = 5_000;
// How long to keep trying before going on without the lock, rather than refusing the user's ask.
const LOCK_WAIT_MS = 10_000;

const sleep = (ms: number) => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// What the asks paid from this home folder have cost today (UTC), in a file, so
// a restart does not reset the daily limit. A cost is recorded before the
// payment is signed and given back if nothing was charged, so asks running at
// the same time cannot all pass the check. The file is shared: every app
// pointed at the same TELEGRAPH_HOME reads and writes this count, so the limit
// holds per home folder, not per app. Reading the total, checking it against the
// limit and writing it back happen under a lock file, so two apps sharing a home
// folder can neither both decide there is room nor lose each other's spending.
export class SpendLog {
  private file: string;

  constructor(home: string) {
    this.file = join(home, "spend.json");
  }

  private read(): Record<string, number> {
    try {
      return existsSync(this.file) ? JSON.parse(readFileSync(this.file, "utf8")) : {};
    } catch {
      return {};
    }
  }

  today(): number {
    return this.read()[day()] ?? 0;
  }

  /**
   * Puts `usd` aside for an ask about to be made, unless that would pass the
   * day's limit (`limitUsd`; 0 means none). `today` is the total before this
   * one, for the message a refusal gives the user. The whole read, check and
   * write is one locked step: without it two apps sharing a home folder both
   * read the same total, both decide there is room, and both spend.
   */
  reserve(usd: number, limitUsd: number): { ok: boolean; today: number } {
    return this.mutate<{ ok: boolean; today: number }>((all) => {
      const today = all[day()] ?? 0;
      // The rounded total is compared, so an ask that lands exactly on the limit is not
      // refused by a floating-point remainder (0.1 + 1.1 is 1.2000000000000002).
      const next = round(today + usd);
      if (limitUsd > 0 && next > limitUsd) return { all, result: { ok: false, today } };
      all[day()] = next;
      return { all, result: { ok: true, today } };
    });
  }

  // Corrects a reservation once the real cost is known. Negative gives it back.
  add(usd: number) {
    this.mutate((all) => {
      all[day()] = Math.max(0, round((all[day()] ?? 0) + usd));
      return { all, result: undefined };
    });
  }

  // Reads the file, lets `fn` change it, and writes it back, with no other
  // process in between. Written to a temporary file and renamed, which is
  // atomic, so a crash still leaves a whole file.
  private mutate<T>(fn: (all: Record<string, number>) => { all: Record<string, number>; result: T }): T {
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    const release = this.lock();
    try {
      // Keep a week, so the file stays small.
      const { all, result } = fn(Object.fromEntries(Object.entries(this.read()).filter(([k]) => k >= day(-7))));
      const tmp = join(dirname(this.file), `spend.${process.pid}.tmp`);
      writeFileSync(tmp, JSON.stringify(all) + "\n", { mode: 0o600 });
      renameSync(tmp, this.file);
      return result;
    } finally {
      release();
    }
  }

  // Creating a file that must not already exist is atomic, so exactly one
  // process holds the lock.
  private lock(): () => void {
    const path = this.file + ".lock";
    const until = Date.now() + LOCK_WAIT_MS;
    for (;;) {
      try {
        closeSync(openSync(path, "wx", 0o600));
        return () => rmSync(path, { force: true });
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
        // A process killed while holding the lock leaves the file behind. shortcut: taking
        // it over is best-effort: two processes that both see the same stale lock can both
        // end up holding one. Needs a process that died mid-write; a lock is held for ms.
        try {
          if (Date.now() - statSync(path).mtimeMs > LOCK_STALE_MS) rmSync(path, { force: true });
        } catch {
          // It was released or taken over while we looked: try again.
        }
        // shortcut: after LOCK_WAIT_MS the count is written unlocked, as it was before
        // this lock existed. Refusing the ask instead would turn a stuck lock file into
        // an outage; the day's total can then overshoot by one ask, as it used to.
        if (Date.now() > until) return () => {};
        sleep(20);
      }
    }
  }
}

const round = (usd: number) => Math.round(usd * 1e6) / 1e6;

// Answers an identical ask from the one in flight, or from the last successful
// one, so an agent that retries is not charged twice.
export class Dedupe<T> {
  private inflight = new Map<string, Promise<T>>();
  private recent = new Map<string, { at: number; value: T }>();

  constructor(private windowMs: number) {}

  // How many answers are held: 0 once the window has passed.
  get size() {
    return this.recent.size;
  }

  async run(key: string, paid: (value: T) => boolean, fn: () => Promise<T>): Promise<{ value: T; repeated: boolean }> {
    const hit = this.recent.get(key);
    if (hit && Date.now() - hit.at < this.windowMs) return { value: hit.value, repeated: true };
    const running = this.inflight.get(key);
    if (running) return { value: await running, repeated: true };
    const p = fn();
    this.inflight.set(key, p);
    try {
      const value = await p;
      if (paid(value)) {
        // Drop answers past the window, so a long-running server does not hold
        // every answer it has ever given.
        for (const [k, v] of this.recent) if (Date.now() - v.at >= this.windowMs) this.recent.delete(k);
        this.recent.set(key, { at: Date.now(), value });
      }
      return { value, repeated: false };
    } finally {
      this.inflight.delete(key);
    }
  }
}

// The same ask gives the same key, whatever order the model sent the fields in.
export const requestKey = (path: string, body: unknown) =>
  createHash("sha256")
    .update(path)
    .update(
      JSON.stringify(body, (_k, v) =>
        v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v,
      ) ?? "",
    )
    .digest("hex");
