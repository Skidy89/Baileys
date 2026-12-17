/**
 * FIFO mutex as a promise chain: each task starts once the task queued before it settles,
 * whether that one resolved or threw. Same order and error behaviour as async-mutex's
 * runExclusive, with less work per task on hot paths (every message and receipt).
 */
export declare const makeMutex: () => {
    mutex<T>(code: () => Promise<T> | T): Promise<T>;
};
export type Mutex = ReturnType<typeof makeMutex>;
export declare const makeKeyedMutex: () => {
    mutex<T>(key: string, task: () => Promise<T> | T): Promise<T>;
};
export type KeyedMutex = ReturnType<typeof makeKeyedMutex>;
//# sourceMappingURL=make-mutex.d.ts.map