/** Runs work under one name strictly one after another, such as everything that writes to one owner's sheet. */
export class Lanes {
  private readonly tails = new Map<string, Promise<unknown>>();
  run<T>(name: string, work: () => Promise<T>): Promise<T> {
    const turn = (this.tails.get(name) || Promise.resolve()).then(work, work);
    const tail = turn.catch(() => undefined).then(() => { if (this.tails.get(name) === tail) this.tails.delete(name); });
    this.tails.set(name, tail);
    return turn;
  }
}

/** Lets a fixed number of jobs run at the same time; the others wait in order. */
export class Slots {
  private readonly waiting: (() => void)[] = [];
  constructor(private free: number) {}
  async run<T>(work: () => Promise<T>): Promise<T> {
    if (this.free > 0) this.free--; else await new Promise<void>((resolve) => this.waiting.push(resolve));
    try { return await work(); }
    finally { const next = this.waiting.shift(); if (next) next(); else this.free++; }
  }
}

/** Spreads calls so that no more than `limit` start in any window. */
export class Pace {
  private readonly starts: number[] = [];
  constructor(private readonly limit: number, private readonly windowMs = 60_000, private readonly now = () => performance.now()) {}
  /** False when the turn would come later than `patience`; nothing is reserved then. */
  async turn(patience: number): Promise<boolean> {
    const now = this.now();
    while (this.starts.length && this.starts[0] <= now - this.windowMs) this.starts.shift();
    const at = this.starts.length < this.limit ? now : Math.max(now, this.starts[this.starts.length - this.limit] + this.windowMs);
    if (at - now > patience) return false;
    this.starts.push(at);
    if (at > now) await new Promise((resolve) => setTimeout(resolve, at - now));
    return true;
  }
}
