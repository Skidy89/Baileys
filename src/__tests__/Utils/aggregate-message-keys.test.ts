import { aggregateMessageKeysNotFromMe } from '../../Utils/messages/content'

describe('aggregateMessageKeysNotFromMe', () => {
	it('skips incomplete keys and returns a nullable participant as absent', () => {
		const result = aggregateMessageKeysNotFromMe([
			{ remoteJid: null, id: 'missing-chat', fromMe: false },
			{ remoteJid: 'chat', id: null, fromMe: false },
			{ remoteJid: 'chat', id: 'message', participant: null, fromMe: false }
		])

		expect(result).toEqual([{ jid: 'chat', participant: undefined, messageIds: ['message'] }])
	})

	it('keeps distinct chat and participant pairs separate when their joined keys collide', () => {
		const result = aggregateMessageKeysNotFromMe([
			{ remoteJid: 'chat', participant: 'sender:one', id: 'first', fromMe: false },
			{ remoteJid: 'chat:sender', participant: 'one', id: 'second', fromMe: false },
			{ remoteJid: 'chat', participant: 'sender:one', id: 'third', fromMe: false },
			{ remoteJid: 'chat', participant: 'sender:one', id: 'mine', fromMe: true }
		])

		expect(result).toEqual([
			{ jid: 'chat', participant: 'sender:one', messageIds: ['first', 'third'] },
			{ jid: 'chat:sender', participant: 'one', messageIds: ['second'] }
		])
	})
})
