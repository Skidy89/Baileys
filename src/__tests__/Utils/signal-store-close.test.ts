import { describe, expect, it, jest } from '@jest/globals'
import type { CacheStore, SignalDataSet, SignalKeyStore } from '../../Types'
import { makeCacheableSignalKeyStore } from '../../Utils/auth/utils'

const makeStore = (): SignalKeyStore => {
	const values = new Map<string, unknown>()
	return {
		get: async (type, ids) =>
			Object.fromEntries(
				ids.flatMap(id => {
					const value = values.get(`${type}:${id}`)
					return value === undefined ? [] : [[id, value]]
				})
			) as never,
		set: async (data: SignalDataSet) => {
			for (const [type, bucket] of Object.entries(data)) {
				for (const [id, value] of Object.entries(bucket || {})) values.set(`${type}:${id}`, value)
			}
		}
	}
}

describe('cacheable auth key store close', () => {
	it('stops the timer of its own cache and keeps working', async () => {
		const clearInterval = jest.spyOn(globalThis, 'clearInterval')
		const keys = makeCacheableSignalKeyStore(makeStore())

		keys.close?.()

		expect(clearInterval).toHaveBeenCalled()
		await keys.set({ session: { id: Uint8Array.from([3]) } })
		expect(await keys.get('session', ['id'])).toEqual({ id: Uint8Array.from([3]) })
		clearInterval.mockRestore()
	})

	it('leaves a caller-provided cache alone', () => {
		const close = jest.fn()
		const cache: CacheStore = { get: () => undefined, set: () => {}, del: () => {}, flushAll: () => {}, close }

		makeCacheableSignalKeyStore(makeStore(), undefined, cache).close?.()

		expect(close).not.toHaveBeenCalled()
	})
})
