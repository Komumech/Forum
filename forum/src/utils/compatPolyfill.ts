// Early ES runtime safety polyfills for older Android WebViews and mobile browsers
// (e.g. Phoenix Browser / Chromium < 122 missing ES2025 Iterator or Promise.withResolvers).
try {
  const g: any = typeof globalThis !== 'undefined' ? globalThis : window;
  if (typeof g.globalThis === 'undefined') {
    g.globalThis = g;
  }

  if (typeof g.Iterator === 'undefined') {
    let iterProto: any = null;
    try {
      if (typeof Symbol !== 'undefined' && Symbol.iterator && Array.prototype[Symbol.iterator]) {
        iterProto = Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]()));
      }
    } catch {
      iterProto = null;
    }

    const IteratorCompat: any = function Iterator() {};
    if (iterProto && typeof iterProto === 'object') {
      IteratorCompat.prototype = iterProto;
      try {
        if (!iterProto.constructor) {
          Object.defineProperty(iterProto, 'constructor', {
            value: IteratorCompat,
            writable: true,
            configurable: true,
            enumerable: false,
          });
        }
      } catch {
        // ignore read-only prototype
      }
    }

    IteratorCompat.from = function from(iterable: any) {
      if (iterable == null) throw new TypeError('Iterator.from requires an object');
      if (typeof Symbol !== 'undefined' && typeof iterable[Symbol.iterator] === 'function') {
        return iterable[Symbol.iterator]();
      }
      if (typeof iterable.next === 'function') {
        return iterable;
      }
      throw new TypeError('Object is not iterable');
    };

    g.Iterator = IteratorCompat;
  }

  if (typeof Object.hasOwn !== 'function') {
    Object.hasOwn = function hasOwn(obj: unknown, prop: PropertyKey): boolean {
      if (obj == null) throw new TypeError('Cannot convert undefined or null to object');
      return Object.prototype.hasOwnProperty.call(Object(obj), prop);
    };
  }

  if (typeof Promise !== 'undefined' && typeof (Promise as any).withResolvers !== 'function') {
    (Promise as any).withResolvers = function withResolvers<T>() {
      let resolve!: (value: T | PromiseLike<T>) => void;
      let reject!: (reason?: unknown) => void;
      const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      return { promise, resolve, reject };
    };
  }
} catch {
  // never break app boot on polyfill check
}
