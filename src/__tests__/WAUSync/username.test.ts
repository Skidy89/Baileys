import { describe, expect, it } from '@jest/globals'
import { USyncUsernameProtocol } from '../../WAUSync/Protocols/USyncUsernameProtocol'

describe('USyncUsernameProtocol', () => {
	it('reads username content from decoded bytes or a caller supplied string', () => {
		const protocol = new USyncUsernameProtocol()
		expect(protocol.parser({ tag: 'username', attrs: {}, content: Buffer.from('alice') })).toBe('alice')
		expect(protocol.parser({ tag: 'username', attrs: {}, content: 'alice' })).toBe('alice')
	})
})
