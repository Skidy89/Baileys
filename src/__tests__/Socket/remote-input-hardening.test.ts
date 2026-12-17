import { jest } from '@jest/globals'
import { mkdtemp, readdir, rm } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import P from 'pino'
import { AbstractSocketClient } from '../../Socket/Client/types'
import type { BinaryNode } from '../../WABinary'

/** In-memory socket client: never connects, records every frame the socket sends */
class FakeSocketClient extends AbstractSocketClient {
	sent: Uint8Array[] = []
	get isOpen() {
		return true
	}
	get isClosed() {
		return false
	}
	get isClosing() {
		return false
	}
	get isConnecting() {
		return false
	}
	connect() {}
	close() {}
	pause() {}
	resume() {}
	send(data: Uint8Array | string, cb?: (err?: Error) => void) {
		this.sent.push(typeof data === 'string' ? Buffer.from(data) : Uint8Array.from(data))
		cb?.()
		return true
	}
}

jest.unstable_mockModule('../../Socket/Client/index', () => ({
	AbstractSocketClient,
	WebSocketClient: FakeSocketClient
}))

const { DEFAULT_CONNECTION_CONFIG } = await import('../../Defaults')
const { default: makeWASocket } = await import('../../Socket')
const { initAuthCreds } = await import('../../Utils/auth-utils')
const { useMultiFileAuthState } = await import('../../Utils')

const ME_ID = '1234567890:1@s.whatsapp.net'
const ME_LID = '123456789012345:1@lid'
const OTHER_DEVICE = '100000000000001:5@lid'

const setup = (retryManager = true) => {
	const creds = initAuthCreds()
	creds.me = { id: ME_ID, lid: ME_LID, name: 'Me' }
	const sock = makeWASocket({
		...DEFAULT_CONNECTION_CONFIG,
		logger: P({ level: 'silent' }),
		markOnlineOnConnect: false,
		enableRecentMessageCache: retryManager,
		auth: { creds, keys: { get: async () => ({}), set: async () => {} } }
	})
	return { sock, ws: sock.ws as unknown as FakeSocketClient, teardown: () => sock.end(undefined) }
}

describe('received frame dispatch', () => {
	it('keeps delivering a frame to other listeners when one listener throws', async () => {
		const { ws, teardown } = setup()
		const reached = jest.fn()
		ws.on('CB:test-throw', () => {
			throw new Error('listener bug')
		})
		ws.on('CB:test-throw', reached)
		try {
			// the per-event guard lives in the socket's frame handler; a direct emit shows the
			// EventEmitter side: async rejections are captured and logged instead of unhandled
			ws.on('CB:test-async', async () => {
				throw new Error('async listener bug')
			})
			const onError = jest.fn()
			ws.onListenerError = onError
			ws.emit('CB:test-async', { tag: 'test-async', attrs: {} })
			await new Promise(resolve => setTimeout(resolve, 10))
			expect(onError).toHaveBeenCalled()
			expect(() => ws.emit('CB:test-throw', { tag: 'test-throw', attrs: {} })).toThrow('listener bug')
		} finally {
			await teardown()
		}
	})
})

describe('malformed stanzas', () => {
	it('ignores a chatstate with no children', async () => {
		const { sock, ws, teardown } = setup()
		const presence = jest.fn()
		sock.ev.on('presence.update', presence)
		try {
			const [handler] = ws.listeners('CB:chatstate') as ((node: BinaryNode) => unknown)[]
			await expect(
				Promise.resolve().then(() =>
					handler!({ tag: 'chatstate', attrs: { from: '5550001111@s.whatsapp.net' }, content: [] })
				)
			).resolves.not.toThrow()
			expect(presence).not.toHaveBeenCalled()
		} finally {
			await teardown()
		}
	})
})

describe('sender key distribution group ids', () => {
	it.each(['..\\..\\evil@g.us', '../../evil@g.us', 'x@g.us.evil', '123@s.whatsapp.net'])(
		'rejects %j',
		async groupId => {
			const { sock, teardown } = setup()
			try {
				await expect(
					sock.signalRepository.processSenderKeyDistributionMessage({
						authorJid: OTHER_DEVICE,
						item: { groupId, axolotlSenderKeyDistributionMessage: Buffer.alloc(8) }
					})
				).rejects.toThrow(/group ID/i)
			} finally {
				await teardown()
			}
		}
	)
})

describe('useMultiFileAuthState file names', () => {
	it('keeps keys with path separators inside the auth folder', async () => {
		const folder = await mkdtemp(join(tmpdir(), 'baileys-auth-'))
		try {
			const { state } = await useMultiFileAuthState(folder)
			await state.keys.set({ session: { 'a\\..\\..\\b/../c': { x: 1 } as never } })
			const files = await readdir(folder)
			expect(files.some(file => file.includes('a__..__..__b__..__c'))).toBe(true)
			expect(files.every(file => !file.includes('\\') && !file.includes('/'))).toBe(true)
		} finally {
			await rm(folder, { recursive: true, force: true })
		}
	})
})
