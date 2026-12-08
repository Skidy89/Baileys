import { describe, expect, it } from '@jest/globals'
import type { SignalDataSet, SignalKeyStore } from '../../Types'
import { PreKeyManager } from '../../Utils/pre-key-manager'

describe('PreKeyManager', () => {
	it('applies updates without changing record prototypes and validates deletions', async () => {
		const keyPair = { public: Buffer.from([1]), private: Buffer.from([2]) }
		const keyData = Object.create(null) as NonNullable<SignalDataSet['pre-key']>
		keyData.added = keyPair
		keyData.removed = null
		keyData.__proto__ = keyPair

		const data: SignalDataSet = { 'pre-key': keyData }
		const transactionCache: SignalDataSet = { 'pre-key': { kept: keyPair, removed: keyPair } }
		const mutations: SignalDataSet = { 'pre-key': {} }
		const manager = new PreKeyManager({ get: async () => ({}), set: async () => {} } as SignalKeyStore, undefined)

		await manager.processOperations(data, 'pre-key', transactionCache, mutations, true)

		expect(transactionCache['pre-key']).toEqual({ kept: keyPair, added: keyPair, removed: null })
		expect(mutations['pre-key']).toEqual({ added: keyPair, removed: null })
		expect(Object.getPrototypeOf(transactionCache['pre-key'])).toBe(Object.prototype)
		expect(Object.hasOwn(transactionCache['pre-key']!, '__proto__')).toBe(false)
	})
})
