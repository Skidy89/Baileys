import { describe, expect, it } from '@jest/globals'
import { parseAndInjectE2ESessions } from '../../Utils/signal'
import type { SignalRepositoryWithLIDStore } from '../../Types/Signal'
import type { BinaryNode } from '../../WABinary'

describe('session injection', () => {
	it('processes every user in order', async () => {
		const key = (tag: string): BinaryNode => ({
			tag,
			attrs: {},
			content: [
				{ tag: 'id', attrs: {}, content: Buffer.from([0, 0, 1]) },
				{ tag: 'value', attrs: {}, content: Buffer.alloc(32, 1) },
				{ tag: 'signature', attrs: {}, content: Buffer.alloc(64, 2) }
			]
		})
		const users: BinaryNode[] = Array.from({ length: 101 }, (_, i) => ({
			tag: 'user',
			attrs: { jid: `${i}@s.whatsapp.net` },
			content: [
				{ tag: 'identity', attrs: {}, content: Buffer.alloc(32, 3) },
				{ tag: 'registration', attrs: {}, content: Buffer.from([0, 0, 0, 1]) },
				key('skey'),
				key('key')
			]
		}))
		const seen: string[] = []
		const repository = {
			injectE2ESession: async ({ jid }: { jid: string }) => {
				seen.push(jid)
			}
		} as SignalRepositoryWithLIDStore
		await parseAndInjectE2ESessions(
			{ tag: 'iq', attrs: {}, content: [{ tag: 'list', attrs: {}, content: users }] },
			repository
		)
		expect(seen).toEqual(users.map(user => user.attrs.jid))
	})
})
