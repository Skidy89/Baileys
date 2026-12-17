import { appStateExpandKeys } from '@skidy89/signal-protocol'
import { hkdf } from '../../Utils/crypto'
import { LT_HASH_ANTI_TAMPERING, subtractThenAddLtHashJs } from '../../Utils/app-state/lt-hash'

// value MACs are 32 bytes; this answer matches whatsapp-rust-bridge, which ran this hash before
const BASE = Buffer.alloc(128, 1)
const SUBTRACT = [Buffer.alloc(32, 2)]
const ADD = [Buffer.alloc(32, 3), Buffer.alloc(32, 4)]
const EXPECTED =
	'e524596beb22b4eec54e95d42c310be567e1ffcfd1e68e2f6ba1f90f0d4e5ad3a14be5dda2f019f67b0f4ffdba124c87444364ee42d20b7bd5b42562a601199c88cc693a539e58e2aacb65683884ca7426ebf5b443818307bbadc1e1859fe623eea3f1fe219ceaadb25c03e00c0e20dd5dee967e150c7464c355233d93a99020'

describe('app state LTHash', () => {
	it('gives the known hash for 32 byte value MACs', () => {
		expect(LT_HASH_ANTI_TAMPERING.subtractThenAdd(BASE, SUBTRACT, ADD).toString('hex')).toBe(EXPECTED)
	})

	it('the JS fallback for older skid-signal gives the same hash', () => {
		expect(subtractThenAddLtHashJs(BASE, SUBTRACT, ADD).toString('hex')).toBe(EXPECTED)
	})

	it('adding then subtracting the same items gives the base back', () => {
		const added = LT_HASH_ANTI_TAMPERING.subtractThenAdd(BASE, [], ADD)
		expect(Buffer.from(LT_HASH_ANTI_TAMPERING.subtractThenAdd(added, ADD, []))).toEqual(BASE)
	})

	it('accepts a Uint8Array view without copying the caller data', () => {
		const backing = new Uint8Array(140)
		backing.set(BASE, 6)
		const view = backing.subarray(6, 134)
		expect(LT_HASH_ANTI_TAMPERING.subtractThenAdd(view, SUBTRACT, ADD).toString('hex')).toBe(EXPECTED)
		expect(Buffer.from(view)).toEqual(BASE)
	})
})

describe('app state key expansion', () => {
	it('native expansion matches HKDF "WhatsApp Mutation Keys"', () => {
		const key = Buffer.alloc(32, 5)
		const expanded = hkdf(key, 160, { info: 'WhatsApp Mutation Keys' })
		const keys = appStateExpandKeys(key)
		expect(Buffer.from(keys.index)).toEqual(expanded.subarray(0, 32))
		expect(Buffer.from(keys.valueEncryption)).toEqual(expanded.subarray(32, 64))
		expect(Buffer.from(keys.valueMac)).toEqual(expanded.subarray(64, 96))
		expect(Buffer.from(keys.snapshotMac)).toEqual(expanded.subarray(96, 128))
		expect(Buffer.from(keys.patchMac)).toEqual(expanded.subarray(128, 160))
	})
})
