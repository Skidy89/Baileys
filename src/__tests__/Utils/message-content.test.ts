import { describe, expect, it } from '@jest/globals'
import { proto } from '../../../WAProto/index.js'
import { getContentType } from '../../Utils/messages/content'

describe('getContentType', () => {
	it('returns the first supported own key in enumeration order', () => {
		const content = {
			extendedTextMessage: {},
			imageMessage: {}
		} as proto.IMessage

		expect(getContentType(content)).toBe('extendedTextMessage')
	})

	it('skips sender-key distribution content and finds a later message key', () => {
		const content = {
			senderKeyDistributionMessage: {},
			conversation: 'text'
		} as proto.IMessage

		expect(getContentType(content)).toBe('conversation')
	})

	it('returns undefined when there is no content or supported key', () => {
		expect(getContentType(undefined)).toBeUndefined()
		expect(getContentType({ senderKeyDistributionMessage: {} })).toBeUndefined()
	})

	it('ignores inherited message keys', () => {
		const content = Object.create({ imageMessage: {} }) as proto.IMessage
		expect(getContentType(content)).toBeUndefined()
	})
})
