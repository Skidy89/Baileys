const settled = Promise.resolve();
const noop = () => { };
/**
 * FIFO mutex as a promise chain: each task starts once the task queued before it settles,
 * whether that one resolved or threw. Same order and error behaviour as async-mutex's
 * runExclusive, with less work per task on hot paths (every message and receipt).
 */
export const makeMutex = () => {
    let tail = settled;
    return {
        mutex(code) {
            const run = tail.then(() => code());
            tail = run.then(noop, noop);
            return run;
        }
    };
};
export const makeKeyedMutex = () => {
    const tails = new Map();
    return {
        mutex(key, task) {
            const run = (tails.get(key) ?? settled).then(() => task());
            const tail = run.then(release, release);
            tails.set(key, tail);
            return run;
            function release() {
                // only delete it if no task was queued for this key after ours
                if (tails.get(key) === tail)
                    tails.delete(key);
            }
        }
    };
};
//# sourceMappingURL=make-mutex.js.map