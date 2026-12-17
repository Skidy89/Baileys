import { describe, expect, it, jest } from '@jest/globals'
import P from 'pino'
import { proto } from '../../../WAProto/index.js'
import { AbstractSocketClient } from '../../Socket/Client/types'
import type { ConnectionState } from '../../Types'
import { type BinaryNode, decodeBinaryNode } from '../../WABinary'

/** Socket client that completes the (mocked) Noise handshake and lets each test answer pings */
class FakeSocketClient extends AbstractSocketClient {
	open = false
	closed = false
	onSentNode?: (node: BinaryNode, cb?: (err?: Error) => void) => boolean
	get isOpen() {
		return this.open
	}
	get isClosed() {
		return this.closed
	}
	get isClosing() {
		return false
	}
	get isConnecting() {
		return !this.open && !this.closed
	}
	connect() {}
	async close() {
		if (this.closed) return
		this.open = false
		this.closed = true
		this.emit('close')
	}
	pause() {}
	resume() {}
	send(data: Uint8Array | string, cb?: (err?: Error) => void) {
		if (typeof data === 'string') {
			cb?.()
			return true
		}

		// handshake messages are raw protobuf, not binary nodes: answer the client hello with a server hello
		void decodeBinaryNode(Buffer.from(data))
			.then(node => {
				if (this.onSentNode?.(node, cb)) return
				cb?.()
			})
			.catch(() => {
				cb?.()
				if (this.open) {
					queueMicrotask(() => this.emit('frame', proto.HandshakeMessage.encode({ serverHello: {} }).finish()))
				}
			})
		return true
	}
}

let nextFrames: BinaryNode[] = []

jest.unstable_mockModule('../../Utils/noise-handler', () => ({
	verifyNoiseCertificateChain: () => {},
	makeNoiseHandler: () => ({
		encodeFrame: (data: Uint8Array) => data,
		encrypt: (data: Uint8Array) => data,
		processHandshake: async () => new Uint8Array(),
		finishInit: async () => {},
		decodeFrame: async (_data: Uint8Array, onFrame: (frame: BinaryNode) => void) => {
			const frames = nextFrames
			nextFrames = []
			for (const frame of frames) onFrame(frame)
		}
	})
}))

jest.unstable_mockModule('../../Socket/Client/index', () => ({
	AbstractSocketClient,
	WebSocketClient: FakeSocketClient
}))

const { DEFAULT_CONNECTION_CONFIG } = await import('../../Defaults')
const { makeSocket } = await import('../../Socket/socket')
const { DisconnectReason } = await import('../../Types')
const { initAuthCreds } = await import('../../Utils/auth-utils')

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

const waitForClose = async (updates: Partial<ConnectionState>[], timeoutMs: number) => {
	const deadline = Date.now() + timeoutMs
	while (Date.now() < deadline && !updates.some(u => u.connection === 'close')) await sleep(20)
	return updates.find(u => u.connection === 'close')
}

const statusCode = (update?: Partial<ConnectionState>) =>
	(update?.lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode

const isPingIq = (node: BinaryNode) => node.tag === 'iq' && node.attrs.type === 'get' && node.attrs.xmlns === 'w:p'

const setup = (keepAliveIntervalMs: number) => {
	const creds = initAuthCreds()
	creds.me = { id: '15550000001:1@s.whatsapp.net', name: 'Test User' }
	const sock = makeSocket({
		...DEFAULT_CONNECTION_CONFIG,
		logger: P({ level: 'silent' }),
		markOnlineOnConnect: false,
		keepAliveIntervalMs,
		auth: { creds, keys: { get: async () => ({}), set: async () => {} } }
	})
	const ws = sock.ws as unknown as FakeSocketClient
	const updates: Partial<ConnectionState>[] = []
	sock.ev.on('connection.update', update => updates.push(update))
	const deliver = (frame: BinaryNode) => {
		nextFrames = [frame]
		ws.emit('message', Buffer.alloc(0))
	}

	const open = async () => {
		ws.open = true
		ws.emit('open')
		await sleep(20)
	}

	return { sock, ws, updates, deliver, open, teardown: () => sock.end(undefined) }
}

describe('keep-alive ping handling', () => {
	it('ends the connection when a keep-alive ping fails to send', async () => {
		const { ws, updates, open, teardown } = setup(60)
		ws.onSentNode = (node, cb) => {
			if (!isPingIq(node)) return false
			cb?.(new Error('write ECONNRESET'))
			return true
		}

		try {
			await open()
			const close = await waitForClose(updates, 3000)
			expect(close).toBeDefined()
			expect(statusCode(close)).toBe(DisconnectReason.connectionLost)
		} finally {
			await teardown()
		}
	})

	it('ends the connection when pings go unanswered while other frames still arrive', async () => {
		const { ws, updates, deliver, open, teardown } = setup(60)
		const refresher = setInterval(() => {
			if (ws.isOpen) deliver({ tag: 'presence', attrs: { from: '15550000002@s.whatsapp.net', type: 'available' } })
		}, 25)
		try {
			await open()
			// the ping waits the interval plus 5 seconds for a reply
			const close = await waitForClose(updates, 12_000)
			expect(close).toBeDefined()
			expect(statusCode(close)).toBe(DisconnectReason.connectionLost)
		} finally {
			clearInterval(refresher)
			await teardown()
		}
	}, 20_000)

	it.each(['result', 'error'])('keeps a quiet connection open while pings get a %s reply', async type => {
		let answered = 0
		const { ws, updates, deliver, open, teardown } = setup(50)
		ws.onSentNode = (node, cb) => {
			if (!isPingIq(node)) return false
			cb?.()
			answered += 1
			queueMicrotask(() =>
				deliver({
					tag: 'iq',
					attrs: { from: 's.whatsapp.net', type, id: node.attrs.id!, t: '1700000000' },
					content:
						type === 'error' ? [{ tag: 'error', attrs: { code: '503', text: 'service-unavailable' } }] : undefined
				})
			)
			return true
		}

		try {
			await open()
			await sleep(240)
			expect(answered).toBeGreaterThanOrEqual(1)
			expect(updates.find(u => u.connection === 'close')).toBeUndefined()
		} finally {
			await teardown()
		}
	})
})
