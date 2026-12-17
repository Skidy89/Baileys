/**
 * Offline benchmark for Bun AOT (no WhatsApp connection needed).
 *
 *   bun compile scripts/bench-aot.ts --outfile /tmp/bench && /tmp/bench [idle]
 *   bun scripts/bench-aot.ts [idle]        # JIT, for comparison
 *   /tmp/bench signal                      # one workload only
 *
 * Prints one JSON line: import time, the time of each workload and memory at the end.
 */
const t0 = performance.now()
const B = await import('../src/index')
const importMs = performance.now() - t0
const mem = () => {
	const m = process.memoryUsage()
	return { rssMB: +(m.rss / 1048576).toFixed(1), heapMB: +(m.heapUsed / 1048576).toFixed(1), extMB: +(m.external / 1048576).toFixed(1) }
}

if (process.argv.includes('idle')) {
	console.log(JSON.stringify({ importMs: +importMs.toFixed(1), ...mem() }))
	process.exit(0)
}

const { makeLibSignalRepository } = await import('../src/Signal/libsignal')
const { proto, encodeBinaryNode, decodeBinaryNode, initAuthCreds, addTransactionCapability, Curve, generateSignalPubKey, generateWAMessageFromContent, makeEventBuffer, LT_HASH_ANTI_TAMPERING } = B as any
const results: Record<string, number> = {}
const only = process.argv[2]
const mem2: Record<string, number> = {}
const time = async (name: string, fn: () => unknown | Promise<unknown>) => {
	if (only && only !== name) return
	const s = performance.now()
	await fn()
	results[name] = +(performance.now() - s).toFixed(1)
}

const msg = proto.Message.fromObject({
	extendedTextMessage: {
		text: 'hola '.repeat(40),
		contextInfo: { stanzaId: 'ABCDEF0123456789', participant: '5215555555555@s.whatsapp.net', quotedMessage: { conversation: 'citado' }, mentionedJid: ['5215555555555@s.whatsapp.net'] }
	},
	messageContextInfo: { deviceListMetadata: {}, messageSecret: Buffer.alloc(32, 7) }
})
const msgBytes = proto.Message.encode(msg).finish()

await time('proto', () => {
	for (let i = 0; i < 50_000; i++) proto.Message.decode(proto.Message.encode(proto.Message.decode(msgBytes)).finish())
})

const node = {
	tag: 'message',
	attrs: { id: '3EB0ABCDEF012345', to: '5215555555555@s.whatsapp.net', type: 'text', t: '1700000000' },
	content: [
		{ tag: 'enc', attrs: { v: '2', type: 'msg' }, content: Buffer.alloc(300, 1) },
		{ tag: 'participants', attrs: {}, content: Array.from({ length: 8 }, (_, i) => ({ tag: 'to', attrs: { jid: `52155555555${i}@s.whatsapp.net` }, content: [{ tag: 'enc', attrs: { v: '2', type: 'pkmsg' }, content: Buffer.alloc(200, i) }] })) }
	]
}
await time('binary', async () => {
	for (let i = 0; i < 20_000; i++) await decodeBinaryNode(encodeBinaryNode(node))
})

await time('generate', () => {
	for (let i = 0; i < 20_000; i++) generateWAMessageFromContent('5215555555555@s.whatsapp.net', { conversation: 'hola ' + i }, { userJid: '5215550000000@s.whatsapp.net' })
})

const party = (withRepo = true) => {
	const creds = initAuthCreds()
	const data: Record<string, Record<string, unknown>> = {}
	const store = {
		get: async (type: string, ids: string[]) => Object.fromEntries(ids.map(id => [id, data[type]?.[id]]).filter(([, v]) => v)),
		set: async (d: Record<string, Record<string, unknown>>) => {
			for (const type in d) for (const id in d[type]) { data[type] ??= {}; if (d[type][id] == null) delete data[type][id]; else data[type][id] = d[type][id] }
		}
	}
	const keys = addTransactionCapability(store, undefined, { maxCommitRetries: 1, delayBetweenTriesMs: 0 })
	return { creds, keys, store, data, repo: withRepo ? makeLibSignalRepository({ creds, keys }, undefined) : (undefined as any) }
}
await time('signal', async () => {
	const alice = party()
	const bob = party()
	const preKey = Curve.generateKeyPair()
	bob.data['pre-key'] = { '1': preKey }
	await alice.repo.injectE2ESession({
		jid: '222@s.whatsapp.net',
		session: {
			registrationId: bob.creds.registrationId,
			identityKey: generateSignalPubKey(bob.creds.signedIdentityKey.public),
			signedPreKey: { keyId: bob.creds.signedPreKey.keyId, publicKey: generateSignalPubKey(bob.creds.signedPreKey.keyPair.public), signature: bob.creds.signedPreKey.signature },
			preKey: { keyId: 1, publicKey: generateSignalPubKey(preKey.public) }
		}
	})
	for (let i = 0; i < 2_000; i++) {
		const a = await alice.repo.encryptMessage({ jid: '222@s.whatsapp.net', data: msgBytes })
		await bob.repo.decryptMessage({ jid: '111@s.whatsapp.net', type: a.type, ciphertext: a.ciphertext })
		const b = await bob.repo.encryptMessage({ jid: '111@s.whatsapp.net', data: msgBytes })
		await alice.repo.decryptMessage({ jid: '222@s.whatsapp.net', type: b.type, ciphertext: b.ciphertext })
	}
	alice.repo.close?.()
	bob.repo.close?.()
})

await time('events', async () => {
	const ev = makeEventBuffer({ level: 'silent', child() { return this }, trace() {}, debug() {}, info() {}, warn() {}, error() {} })
	let n = 0
	ev.on('messages.upsert', ({ messages }: { messages: unknown[] }) => { n += messages.length })
	for (let r = 0; r < 20; r++) {
		ev.buffer()
		for (let i = 0; i < 2_000; i++) {
			ev.emit('messages.upsert', { type: 'notify', messages: [{ key: { remoteJid: `${i % 50}@s.whatsapp.net`, id: `${r}-${i}`, fromMe: false }, message: { conversation: 'x' }, messageTimestamp: 1 }] })
			ev.emit('chats.update', [{ id: `${i % 50}@s.whatsapp.net`, unreadCount: 1 }])
		}
		await ev.flush()
	}
	if (!n) throw new Error('no events')
})

await time('lthash', async () => {
	let hash = new Uint8Array(128)
	const macs = Array.from({ length: 64 }, (_, i) => Buffer.alloc(32, i))
	for (let i = 0; i < 2_000; i++) hash = await LT_HASH_ANTI_TAMPERING.subtractThenAdd(hash, macs.slice(0, 32), macs.slice(32))
})

// memory each extra socket costs (subbots): sockets that connect to a local server that never answers
if (only === 'sockets') {
	const server = Bun.serve({ port: 0, fetch: (req, srv) => (srv.upgrade(req) ? undefined : new Response('')), websocket: { message() {} } })
	const silent = { level: 'silent', child() { return this }, trace() {}, debug() {}, info() {}, warn() {}, error() {} }
	const make = () => {
		const { creds, store: keys } = party(false)
		return (B as any).default({ auth: { creds, keys }, logger: silent, waWebSocketUrl: `ws://127.0.0.1:${server.port}`, connectTimeoutMs: 60_000 })
	}
	make().end(undefined)
	await Bun.sleep(100)
	Bun.gc(true)
	const before = process.memoryUsage()
	const socks = Array.from({ length: 100 }, make)
	await Bun.sleep(300)
	Bun.gc(true)
	const after = process.memoryUsage()
	mem2.socketKB = Math.round((after.rss - before.rss) / 1024 / 100)
	mem2.socketHeapKB = Math.round((after.heapUsed - before.heapUsed) / 1024 / 100)
	for (const s of socks) s.end(undefined)
	server.stop(true)
}

;(globalThis as any).gc?.()
console.log(JSON.stringify({ importMs: +importMs.toFixed(1), ...results, ...mem2, totalMs: +Object.values(results).reduce((a, b) => a + b, 0).toFixed(1), ...mem() }))
process.exit(0)
