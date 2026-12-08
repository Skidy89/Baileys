import { describe, expect, it } from '@jest/globals'
import { encodeFrame } from '@skidy89/signal-protocol'
import { Curve } from '../../Utils/crypto'
import { makeNoiseHandler } from '../../Utils/noise-handler'
import type { ILogger } from '../../Utils/logger'

describe('makeNoiseHandler', () => {
	it('skips receive trace work unless trace logging is enabled', async () => {
		let traces = 0
		const logger = { level: 'info', trace: () => traces++ } as unknown as ILogger
		const noise = makeNoiseHandler({
			keyPair: Curve.generateKeyPair(),
			NOISE_HEADER: Buffer.alloc(0),
			logger
		})
		await noise.decodeFrame(encodeFrame(Buffer.from('one')), () => {})
		expect(traces).toBe(0)
		logger.level = 'trace'
		await noise.decodeFrame(encodeFrame(Buffer.from('two')), () => {})
		expect(traces).toBe(2)
	})

	it('sends the routing header only with the first frame', () => {
		const noise = makeNoiseHandler({
			keyPair: Curve.generateKeyPair(),
			NOISE_HEADER: Buffer.from([9, 8]),
			routingInfo: Buffer.from([1, 2]),
			logger: undefined
		})
		const payload = Buffer.from('payload')
		const first = noise.encodeFrame(payload)
		const second = noise.encodeFrame(new Uint8Array(payload))
		expect(first.subarray(0, 11)).toEqual(Buffer.from([69, 68, 0, 1, 0, 0, 2, 1, 2, 9, 8]))
		expect(second).toEqual(encodeFrame(payload))
	})

	it('decodes framed buffers passed directly to the native frame decoder', async () => {
		const noise = makeNoiseHandler({
			keyPair: Curve.generateKeyPair(),
			NOISE_HEADER: Buffer.alloc(0),
			logger: undefined
		})
		const payload = Buffer.from('payload')
		const frames: Uint8Array[] = []

		await noise.decodeFrame(encodeFrame(payload), frame => frames.push(frame))

		expect(frames).toEqual([payload])
	})
})
