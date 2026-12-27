// History contains only opaque entry IDs and public view names. Drafts and
// account-specific UI context stay in memory, never URLs or browser storage.
export type HistoryField = { kind: 'page' | 'overlay' | 'context' };
type Values = Record<string, unknown>;
type Entry = { id: string; values: Values; signature: string; scroll: [number, number] };
export interface HistoryPort {
  state(): unknown;
  hash(): string;
  push(state: unknown, hash: string): void;
  replace(state: unknown, hash: string): void;
  go(delta: number): void;
  listen(callback: (state: unknown) => void): () => void;
  scroll(): [number, number];
  restore(scroll: [number, number]): void;
}

export function viewFromHash(hash: string): Values {
  const view = hash.replace(/^#\/?/, '');
  const views: Record<string, string> = { overview: 'jars', jars: 'jars', transactions: 'transactions', lending: 'transactions', investments: 'crypto', analytics: 'analytics', character: 'character' };
  const tab = Object.hasOwn(views, view) ? views[view] : 'jars';
  return { 'navigation.tab': tab, 'navigation.jars': view === 'jars', 'navigation.section': view === 'lending' ? 'loans' : 'records' };
}
export function hashFromView(values: Values): string {
  const tab = values['navigation.tab'];
  const view = tab === 'jars' ? values['navigation.jars'] ? 'jars' : 'overview'
    : tab === 'transactions' ? values['navigation.section'] === 'loans' ? 'lending' : 'transactions'
    : tab === 'crypto' ? 'investments' : tab === 'analytics' ? 'analytics' : tab === 'character' ? 'character' : 'overview';
  return '#/' + view;
}

export class NavigationHistory {
  private values: Values = {};
  private defaults: Values = {};
  private fields = new Map<string, HistoryField>();
  private listeners = new Set<() => void>();
  private entries: Entry[] = [];
  private cursor = 0;
  private session = crypto.randomUUID();
  private queued = false;
  private started = false;
  private moving = false;
  private pendingScroll: [number, number] | null = null;
  private deferred: [string, unknown | ((previous: unknown) => unknown)][] = [];
  private owner: string | null | undefined;
  private initial: Values;
  constructor(private port: HistoryPort) { this.initial = viewFromHash(port.hash()); }
  register(key: string, initial: unknown, field: HistoryField) {
    this.fields.set(key, field);
    if (!(key in this.defaults)) this.defaults[key] = initial;
    if (!(key in this.values)) this.values = { ...this.values, [key]: key in this.initial ? this.initial[key] : initial };
  }
  get = (key: string) => this.values[key];
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private notify() { this.listeners.forEach(listener => listener()); }
  private signature(values: Values) {
    return JSON.stringify([...this.fields].sort(([a], [b]) => a.localeCompare(b)).flatMap(([key, field]) => {
      const value = values[key] ?? this.defaults[key];
      if (field.kind === 'context' || field.kind === 'overlay' && !value) return [];
      // Typing inside an open editor updates its entry, not the Back stack.
      const identity = field.kind === 'overlay' && typeof value === 'object' ? (value as { id?: string }).id || true : value;
      return [[key, identity]];
    }));
  }
  private state(entry: Entry) { return { rofinanceNavigation: { session: this.session, entry: entry.id } }; }
  start() {
    if (this.started) return () => {};
    this.started = true;
    this.entries = [this.entry()]; this.cursor = 0;
    this.port.replace(this.state(this.entries[0]), hashFromView(this.values));
    const stop = this.port.listen(state => this.pop(state));
    return () => { stop(); this.started = false; };
  }
  private entry(): Entry { return { id: crypto.randomUUID(), values: { ...this.values }, signature: this.signature(this.values), scroll: this.port.scroll() }; }
  set(key: string, update: unknown | ((previous: unknown) => unknown)) {
    // Closing an overlay may be waiting for an asynchronous history.go(). Keep
    // a rapid next click instead of allowing popstate to overwrite it.
    if (this.moving) { this.deferred.push([key, update]); return; }
    const previous = this.values[key];
    const next = typeof update === 'function' ? (update as (v: unknown) => unknown)(previous) : update;
    if (Object.is(previous, next)) return;
    if (!this.queued && !this.pendingScroll) this.pendingScroll = this.port.scroll();
    let values = this.values;
    if (this.fields.get(key)?.kind === 'page') {
      values = { ...values };
      for (const [name, field] of this.fields) if (field.kind === 'overlay') values[name] = this.defaults[name];
    } else if (this.fields.get(key)?.kind === 'overlay' && !next) {
      values = { ...values };
      for (const [name, field] of this.fields) {
        if (field.kind === 'overlay' && name.startsWith(key + '.')) values[name] = this.defaults[name];
      }
    }
    this.values = { ...values, [key]: next };
    this.notify();
    if (!this.queued) {
      this.queued = true;
      queueMicrotask(() => { this.queued = false; this.commit(); });
    }
  }
  private commit() {
    if (!this.started || this.moving) return;
    const previous = this.entries[this.cursor];
    if (this.pendingScroll) { previous.scroll = this.pendingScroll; this.pendingScroll = null; }
    const signature = this.signature(this.values);
    // New fields registered by a lazy page must not create phantom entries.
    const oldSignature = this.signature(previous.values);
    if (signature === oldSignature) { previous.values = { ...this.values }; previous.signature = signature; return; }
    const closed = [...this.fields].some(([key, field]) => field.kind === 'overlay' && previous.values[key] && !this.values[key]);
    if (closed) {
      let index = this.cursor - 1;
      while (index >= 0 && this.signature(this.entries[index].values) !== signature) index--;
      if (index >= 0) { this.moving = true; this.port.go(index - this.cursor); return; }
    }
    const entry = this.entry();
    this.entries = [...this.entries.slice(0, this.cursor + 1), entry].slice(-100);
    this.cursor = this.entries.length - 1;
    this.port.push(this.state(entry), hashFromView(this.values));
  }
  private pop(state: unknown) {
    if (!this.moving) this.entries[this.cursor].scroll = this.port.scroll();
    const marker = state && typeof state === 'object' ? (state as { rofinanceNavigation?: { session?: string; entry?: string } }).rofinanceNavigation : undefined;
    const index = marker?.session === this.session ? this.entries.findIndex(entry => entry.id === marker.entry) : -1;
    this.moving = false;
    if (index >= 0) {
      this.cursor = index;
      this.values = { ...this.defaults, ...this.entries[index].values };
      this.notify(); this.port.restore(this.entries[index].scroll);
    } else {
      // Reload, expired in-memory entries, or another account: restore only a
      // whitelisted public view, never an old editor or financial action.
      this.values = { ...this.defaults, ...viewFromHash(this.port.hash()) };
      this.entries = [this.entry()]; this.cursor = 0;
      this.port.replace(this.state(this.entries[0]), hashFromView(this.values));
      this.notify();
    }
    const deferred = this.deferred; this.deferred = [];
    // The DOM may still show the outgoing view until the deferred rAF. A quick
    // next navigation must retain the target entry's saved position, not that DOM.
    if (deferred.length) this.pendingScroll = this.entries[this.cursor].scroll;
    for (const [key, update] of deferred) this.set(key, update);
  }
  back() {
    if (!this.started || this.cursor === 0 || this.moving) return false;
    this.entries[this.cursor].scroll = this.port.scroll();
    this.moving = true; this.port.go(-1); return true;
  }
  setOwner(owner: string | null) {
    if (this.owner === owner) return;
    const changed = this.owner !== undefined;
    this.owner = owner;
    if (!changed) return;
    this.session = crypto.randomUUID(); this.moving = false; this.deferred = []; this.pendingScroll = null;
    this.values = { ...this.defaults, ...viewFromHash('#/overview') };
    this.entries = [this.entry()]; this.cursor = 0;
    if (this.started) this.port.replace(this.state(this.entries[0]), '#/overview');
    this.notify();
  }
}

export function browserHistoryPort(): HistoryPort {
  const scroller = () => document.querySelector<HTMLElement>('.mobile-app-content');
  let restoreRevision = 0;
  return {
    state: () => window.history.state, hash: () => window.location.hash,
    push: (state, hash) => { restoreRevision++; window.history.pushState(state, '', hash); },
    replace: (state, hash) => { restoreRevision++; window.history.replaceState(state, '', hash); },
    go: delta => window.history.go(delta),
    listen: callback => {
      const previous = window.history.scrollRestoration;
      window.history.scrollRestoration = 'manual';
      const handle = (event: PopStateEvent) => callback(event.state);
      window.addEventListener('popstate', handle);
      return () => { window.removeEventListener('popstate', handle); window.history.scrollRestoration = previous; };
    },
    scroll: () => { const node = scroller(); return node ? [node.scrollLeft, node.scrollTop] : [window.scrollX, window.scrollY]; },
    restore: ([left, top]) => {
      const revision = ++restoreRevision;
      window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
        if (revision !== restoreRevision) return;
        const node = scroller();
        if (node) node.scrollTo({ left, top, behavior: 'instant' }); else window.scrollTo({ left, top, behavior: 'instant' });
      }));
    },
  };
}
