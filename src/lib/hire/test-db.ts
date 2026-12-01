// Shared scripted-db helper for recruitment tests: each awaited query chain
// resolves to the next queued result; an Error result rejects.
export type DbState = { results: unknown[]; calls: { method: string; args: unknown[] }[] };

export function makeFakeClient(dbState: DbState) {
  const makeChain = (): unknown =>
    new Proxy(function () {}, {
      get(_t, prop) {
        if (prop === "then") {
          const r = dbState.results.length ? dbState.results.shift() : [];
          return (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
            r instanceof Error ? Promise.reject(r).then(res, rej) : Promise.resolve(r).then(res, rej);
        }
        return (...args: unknown[]) => {
          dbState.calls.push({ method: String(prop), args });
          return makeChain();
        };
      },
    });
  const client = {
    select: (...a: unknown[]) => {
      dbState.calls.push({ method: "select", args: a });
      return makeChain();
    },
    insert: (...a: unknown[]) => {
      dbState.calls.push({ method: "insert", args: a });
      return makeChain();
    },
    update: (...a: unknown[]) => {
      dbState.calls.push({ method: "update", args: a });
      return makeChain();
    },
    delete: (...a: unknown[]) => {
      dbState.calls.push({ method: "delete", args: a });
      return makeChain();
    },
    transaction: async (cb: (tx: unknown) => Promise<unknown>) => {
      dbState.calls.push({ method: "transaction", args: ["start"] });
      try {
        return await cb(client);
      } finally {
        dbState.calls.push({ method: "transaction", args: ["end"] });
      }
    },
  };
  return client;
}
