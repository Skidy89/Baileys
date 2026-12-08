import { describe, expect, it } from '@jest/globals'
import { createCipheriv, hkdfSync } from 'node:crypto'
import { proto } from '../../../WAProto/index.js'
import { decryptBotReplyNode, prepareMessageForBot } from '../../Utils/msmsg'

const hkdf = (ikm: Uint8Array, info: Uint8Array) => Buffer.from(hkdfSync('sha256', ikm, Buffer.alloc(0), info, 32))

const encrypt = (secret: Buffer, ctx: { botJid: string; target: string; id: string }, plaintext: Buffer) => {
	const k1 = hkdf(secret, Buffer.from('Bot Message'))
	const key = hkdf(k1, Buffer.from(ctx.id + ctx.target + ctx.botJid))
	const iv = Buffer.alloc(12, 7)
	const cipher = createCipheriv('aes-256-gcm', key, iv)
	cipher.setAAD(Buffer.concat([Buffer.from(ctx.id), Buffer.from([0]), Buffer.from(ctx.botJid)]))
	return { iv, payload: Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]) }
}

describe('bot reply decryption', () => {
	it('decrypts with the target message secret and bound context', () => {
		const secret = Buffer.alloc(32, 3)
		const context = { botJid: 'meta@bot', target: '123@lid', id: 'target-message' }
		const plaintext = Buffer.from('decoded bot response')
		const encrypted = encrypt(secret, context, plaintext)
		const content = proto.MessageSecretMessage.encode({ encIv: encrypted.iv, encPayload: encrypted.payload }).finish()
		expect(
			decryptBotReplyNode({
				content,
				stanzaId: context.id,
				info: {},
				messageSecret: secret,
				targetSenderJid: context.target,
				botJid: context.botJid
			})
		).toEqual(plaintext)
	})

	it('rejects a tampered authenticated payload', () => {
		const secret = Buffer.alloc(32, 3)
		const context = { botJid: 'meta@bot', target: '123@lid', id: 'target-message' }
		const encrypted = encrypt(secret, context, Buffer.from('response'))
		const payload = Buffer.from(encrypted.payload)
		payload[payload.length - 1] ^= 1
		const content = proto.MessageSecretMessage.encode({ encIv: encrypted.iv, encPayload: payload }).finish()
		expect(() =>
			decryptBotReplyNode({
				content,
				stanzaId: context.id,
				info: {},
				messageSecret: secret,
				targetSenderJid: context.target,
				botJid: context.botJid
			})
		).toThrow()
	})

	it('rejects an envelope without an IV', () => {
		const content = proto.MessageSecretMessage.encode({ encPayload: Buffer.from([1]) }).finish()
		expect(() =>
			decryptBotReplyNode({
				content,
				stanzaId: 'reply',
				info: {},
				messageSecret: Buffer.alloc(32),
				targetSenderJid: '123@lid',
				botJid: 'meta@bot'
			})
		).toThrow('bot reply without encrypted payload')
	})
})

describe('bot message preparation', () => {
	it('keeps the existing secret on repeated preparation', () => {
		const message: proto.IMessage = {}
		prepareMessageForBot(message, 'meta@bot')
		const secret = message.messageContextInfo?.messageSecret
		expect(secret).toHaveLength(32)
		prepareMessageForBot(message, 'meta@bot')
		expect(message.messageContextInfo?.messageSecret).toBe(secret)
	})
})
