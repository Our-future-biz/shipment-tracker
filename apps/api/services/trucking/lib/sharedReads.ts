// One company's read shared by everybody who asks for it within a short time (Owl Council 4, K33 (a)): the same
// consignments are not judged again for each open browser. What was read is dropped at once when `mark` says something
// changed (the company's last event, asked from the database each time, so a change made on another instance of the app
// counts too), else after `seconds`. Requests that come while it is being read wait for the one read. A failure is never
// kept. In memory, per instance. Nobody may change what they are given.

interface Held<T> {
  mark: string;
  /** When the read started: the figures are at least this old */
  at: Date;
  value: Promise<T>;
}

export class SharedReads<T> {
  private readonly held = new Map<string, Held<T>>();

  /** `keep`: whether a finished read may be given to later requests too (one with a part missing should not be). */
  constructor(
    private readonly seconds: number,
    private readonly keep: (value: T) => boolean = () => true,
  ) {}

  async read(companyId: string, mark: string, load: () => Promise<T>, now = new Date()): Promise<{ value: T; at: Date }> {
    const age = (h: Held<T>) => now.getTime() - h.at.getTime();
    let held = this.held.get(companyId);
    // A clock set back reads again, too.
    if (!held || held.mark !== mark || age(held) < 0 || age(held) >= this.seconds * 1000) {
      for (const [id, h] of this.held) if (age(h) >= this.seconds * 1000) this.held.delete(id);
      const fresh: Held<T> = { mark, at: now, value: load() };
      const drop = () => {
        if (this.held.get(companyId) === fresh) this.held.delete(companyId);
      };
      fresh.value.then((v) => this.keep(v) || drop(), drop);
      this.held.set(companyId, fresh);
      held = fresh;
    }
    return { value: await held.value, at: held.at };
  }

  /** For the tests: nothing is held any more. */
  clear(): void {
    this.held.clear();
  }
}
