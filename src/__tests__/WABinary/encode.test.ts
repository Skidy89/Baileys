import { describe, expect, it } from '@jest/globals'
import { channel } from 'node:diagnostics_channel'
import { deflateRawSync, deflateSync, gzipSync } from 'node:zlib'
import type { BinaryNode } from '../../WABinary'
import { decodeBinaryNode, decompressingIfRequired } from '../../WABinary/decode'
import { encodeBinaryNode } from '../../WABinary/encode'

describe('encodeBinaryNode', () => {
	it('preserves the encoded format for tokenized nodes and nested content', () => {
		const node = {
			tag: 'iq',
			attrs: { id: 'ABCD1234', type: 'get', xmlns: 'w:profile:picture', to: '123456789@s.whatsapp.net' },
			content: [{ tag: 'picture', attrs: { type: 'image' } }]
		}

		expect(encodeBinaryNode(node)).toEqual(
			Buffer.from('00f80a1908fb04abcd12340429164211faff85123456789f03f801f803210443', 'hex')
		)
	})

	it('preserves packed text, device JIDs, and binary payload bytes', () => {
		const textNode = {
			tag: 'message',
			attrs: { id: '3EB0A0', to: '123:4@s.whatsapp.net', type: 'text' },
			content: [{ tag: 'body', attrs: {}, content: 'hello 123456789' }]
		}
		const mediaNode = { tag: 'media', attrs: { id: '01' }, content: Buffer.from([0, 1, 2, 253, 254, 255]) }

		expect(encodeBinaryNode(textNode)).toEqual(
			Buffer.from('00f8081308fb033eb0a011f70004ff82123f0438f801f802ed75fc0f68656c6c6f20313233343536373839', 'hex')
		)
		expect(encodeBinaryNode(mediaNode)).toEqual(Buffer.from('00f8043708c7fc06000102fdfeff', 'hex'))
	})

	it('packs uppercase hex but leaves lowercase hex as UTF-8', async () => {
		const uppercase = { tag: 'message', attrs: { id: 'ABCDEF' } }
		const lowercase = { tag: 'message', attrs: { id: 'abcdef' } }
		const upperEncoded = encodeBinaryNode(uppercase)
		const lowerEncoded = encodeBinaryNode(lowercase)

		expect(upperEncoded.length).toBeLessThan(lowerEncoded.length)
		expect((await decodeBinaryNode(lowerEncoded)).attrs).toEqual(lowercase.attrs)
	})

	it('preserves odd-length nibble packing', async () => {
		const node = { tag: 'message', attrs: { id: '12-345.' } }
		const decoded = await decodeBinaryNode(encodeBinaryNode(node))

		expect(decoded.attrs).toEqual(node.attrs)
	})

	it('rejects AD JID domain types rejected by the official WAP decoder', async () => {
		const encoded = encodeBinaryNode({ tag: 'message', attrs: { from: '123:4@s.whatsapp.net' } })
		const domainOffset = encoded.indexOf(247) + 1
		encoded[domainOffset] = 130
		expect((await decodeBinaryNode(encoded)).attrs.from).toBe('123:4@hosted')
		encoded[domainOffset] = 7
		await expect(decodeBinaryNode(encoded)).rejects.toThrow('invalid AD JID domain type: 7')
		await expect(decodeBinaryNode(encoded.subarray(0, domainOffset + 1))).rejects.toThrow(
			'invalid AD JID domain type: 7'
		)
	})

	it('rejects nested JID tokens in JID text fields', async () => {
		await expect(decodeBinaryNode(Buffer.from('00f8051308fb03abcdef06f70004f782123f', 'hex'))).rejects.toThrow(
			'invalid nested JID string'
		)
	})

	it('rejects JID tokens in node tags and attribute names', async () => {
		for (const frame of ['00f804f608ff8412a345bff801f8041d5145fc030001ff', '00f80313f70004ff82123ffc0178']) {
			await expect(decodeBinaryNode(Buffer.from(frame, 'hex'))).rejects.toThrow('invalid nested JID string')
		}
	})

	it('decodes reserved nibble values like the official WAP decoder', async () => {
		const frame = Buffer.from('00f8031308ff0212c4', 'hex')
		expect((await decodeBinaryNode(frame)).attrs.id).toBe('12\uFFFD4')
		await expect(decodeBinaryNode(Buffer.from('00f8031308ff80', 'hex'))).rejects.toThrow('invalid packed string length')
	})

	it('decodes token content and empty child lists like the official WAP decoder', async () => {
		const token = await decodeBinaryNode(encodeBinaryNode({ tag: 'message', attrs: {}, content: 'decrypt-fail' }))
		const empty = await decodeBinaryNode(encodeBinaryNode({ tag: 'message', attrs: {}, content: [] }))
		expect(token.content).toEqual(Buffer.from('decrypt-fail'))
		expect(empty.content).toBeUndefined()
	})

	it('rejects null attribute names', async () => {
		await expect(decodeBinaryNode(Buffer.from('00f8031300fc0178', 'hex'))).rejects.toThrow(
			'invalid null attribute name'
		)
	})

	it('uses canonical FB and interop servers and requires their encoded server field', async () => {
		const serverOnly = Buffer.from('00f8031306fa0003', 'hex')
		const fb = Buffer.from('00f8031306f6ff82123f0004fc046576696c', 'hex')
		const interop = Buffer.from('00f8031306f5ff82123f00040002fc046576696c', 'hex')
		expect((await decodeBinaryNode(serverOnly)).attrs.from).toBe('s.whatsapp.net')
		expect((await decodeBinaryNode(fb)).attrs.from).toBe('123:4@msgr')
		expect((await decodeBinaryNode(interop)).attrs.from).toBe('2-123:4@interop')
		await expect(decodeBinaryNode(interop.subarray(0, -1))).rejects.toThrow('end of stream')
	})

	it('encodes raw UTF-8 strings without changing their content', async () => {
		const node = {
			tag: 'custom-node',
			attrs: { 'custom-attribute': 'acción-🌍'.repeat(4) },
			content: [{ tag: 'custom-child', attrs: {}, content: 'mensaje-你好'.repeat(4) }]
		}

		const decoded = await decodeBinaryNode(encodeBinaryNode(node))
		expect(decoded.attrs).toEqual(node.attrs)
		expect((decoded.content as BinaryNode[])[0]?.content).toEqual(Buffer.from('mensaje-你好'.repeat(4)))
	})

	it('continues appending to a caller supplied number buffer', () => {
		const node = { tag: 'media', attrs: { id: '01' }, content: Buffer.from([0, 1, 2, 253, 254, 255]) }
		const buffer = [0]

		const encoded = encodeBinaryNode(node, undefined, buffer)

		expect(encoded).toEqual(Buffer.from('00f8043708c7fc06000102fdfeff', 'hex'))
		expect(Buffer.from(buffer)).toEqual(encoded)
	})

	it('encodes and decodes large binary content through the growing buffer', async () => {
		const payload = Buffer.alloc(1024 * 1024, 0x5a)
		const encoded = encodeBinaryNode({ tag: 'media', attrs: { id: 'large' }, content: payload })
		const decoded = await decodeBinaryNode(encoded)

		expect(decoded.content).toEqual(payload)
	})

	it('decodes a wide node list', async () => {
		const children = Array.from({ length: 1000 }, (_, index) => ({
			tag: 'item',
			attrs: { id: String(index) },
			content: Buffer.from([index & 0xff])
		}))
		const decoded = await decodeBinaryNode(encodeBinaryNode({ tag: 'list', attrs: {}, content: children }))

		expect(decoded.content).toHaveLength(children.length)
		expect(decoded.content?.[999]).toEqual(children[999])
	})

	it('decodes compressed nodes on both sides of the synchronous inflate limit', async () => {
		for (const count of [100, 3000]) {
			const node = {
				tag: 'list',
				attrs: {},
				content: Array.from({ length: count }, (_, index) => ({
					tag: 'item',
					attrs: { id: String(index) },
					content: Buffer.alloc(128)
				}))
			}
			const raw = encodeBinaryNode(node)
			for (const compress of [deflateSync, gzipSync, deflateRawSync]) {
				const compressed = Buffer.concat([Buffer.from([2]), compress(raw.subarray(1))])
				expect(await decompressingIfRequired(compressed)).toEqual(raw.subarray(1))
				expect((await decodeBinaryNode(compressed)).content).toHaveLength(count)
			}
		}

		await expect(decodeBinaryNode(Buffer.from([2, 0, 1, 2]))).rejects.toThrow()
	})

	it('rejects invalid uncompressed frames asynchronously', async () => {
		await expect(decodeBinaryNode(Buffer.alloc(0))).rejects.toThrow()
	})

	it('reports parse timing without publishing frame contents', async () => {
		const samples: unknown[] = []
		const listener = (sample: unknown) => samples.push(sample)
		const diagnostics = channel('baileys:binary-node-parse')
		const frame = encodeBinaryNode({ tag: 'message', attrs: { id: 'ABCDEF' } })
		diagnostics.subscribe(listener)
		try {
			await decodeBinaryNode(frame)
			await expect(decodeBinaryNode(Buffer.alloc(0))).rejects.toThrow()
		} finally {
			diagnostics.unsubscribe(listener)
		}

		expect(samples).toHaveLength(2)
		expect(samples[0]).toEqual({ bytes: frame.length, compressed: false, durationMs: expect.any(Number) })
	})
})
