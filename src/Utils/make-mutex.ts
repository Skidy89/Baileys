const settled = Promise.resolve()
const noop = () => {}

/**
 * FIFO mutex as a promise chain: each task starts once the task queued before it settles,
 * whether that one resolved or threw. Same order and error behaviour as async-mutex's
 * runExclusive, with less work per task on hot paths (every message and receipt).
 */
export const makeMutex = () => {
	let tail: Promise<void> = settled

	return {
		mutex<T>(code: () => Promise<T> | T): Promise<T> {
			const run = tail.then(() => code())
			tail = run.then(noop, noop)
			return run
		}
	}
}

export type Mutex = ReturnType<typeof makeMutex>

export const makeKeyedMutex = () => {
	const tails = new Map<string, Promise<void>>()

	return {
		mutex<T>(key: string, task: () => Promise<T> | T): Promise<T> {
			const run = (tails.get(key) ?? settled).then(() => task())
			const tail: Promise<void> = run.then(release, release)
			tails.set(key, tail)
			return run

			function release() {
				// only delete it if no task was queued for this key after ours
				if (tails.get(key) === tail) tails.delete(key)
			}
		}
	}
}

export type KeyedMutex = ReturnType<typeof makeKeyedMutex>
