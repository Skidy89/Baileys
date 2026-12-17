import { describe, expect, it } from '@jest/globals'
import type { BinaryNode } from '../../WABinary'
import { makeOfflineNodeProcessor } from '../../Utils/offline-node-processor'

describe('makeOfflineNodeProcessor', () => {
	it('preserves queued nodes and FIFO order across a closed socket', async () => {
		const count = 3000
		let isWsOpen = false
		const processed: number[] = []
		let resolveDone!: () => void
		const done = new Promise<void>(resolve => {
			resolveDone = resolve
		})
		const processor = makeOfflineNodeProcessor(
			new Map([
				[
					'message',
					async node => {
						const id = Number(node.attrs.id)
						processed.push(id)
						if (processed.length === count) resolveDone()
					}
				]
			]),
			{
				isWsOpen: () => isWsOpen,
				onUnexpectedError: error => {
					throw error
				},
				yieldToEventLoop: async () => undefined
			}
		)
		const node = (id: number) => ({ tag: 'message', attrs: { id: String(id) }, content: [] }) as BinaryNode

		processor.enqueue('message', node(1))
		processor.enqueue('message', node(2))
		isWsOpen = true
		for (let id = 3; id <= count; id++) processor.enqueue('message', node(id))
		await done

		expect(processed).toEqual(Array.from({ length: count }, (_, index) => index + 1))
	})

	it('keeps processing after a processor throws synchronously', async () => {
		const processed: string[] = []
		const errors: string[] = []
		const processor = makeOfflineNodeProcessor(
			new Map([
				[
					'message',
					((node: BinaryNode) => {
						if (node.attrs.id === 'bad') throw new Error('sync throw')
						processed.push(node.attrs.id!)
						return Promise.resolve()
					}) as (node: BinaryNode) => Promise<void>
				]
			]),
			{
				isWsOpen: () => true,
				onUnexpectedError: (error, msg) => errors.push(`${msg}: ${error.message}`),
				yieldToEventLoop: async () => undefined
			}
		)
		const node = (id: string) => ({ tag: 'message', attrs: { id }, content: [] }) as BinaryNode

		processor.enqueue('message', node('bad'))
		processor.enqueue('message', node('good'))
		await new Promise(resolve => setImmediate(resolve))

		expect(errors).toEqual(['processing offline message: sync throw'])
		expect(processed).toEqual(['good'])
	})

	it('accepts new nodes after the error hook itself throws', async () => {
		const processed: string[] = []
		let hookCalls = 0
		const processor = makeOfflineNodeProcessor(
			new Map([
				[
					'message',
					async (node: BinaryNode) => {
						if (node.attrs.id === 'bad') throw new Error('handler failed')
						processed.push(node.attrs.id!)
					}
				]
			]),
			{
				isWsOpen: () => true,
				onUnexpectedError: () => {
					hookCalls++
					if (hookCalls === 1) throw new Error('hook failed')
				},
				yieldToEventLoop: async () => undefined
			}
		)
		const node = (id: string) => ({ tag: 'message', attrs: { id }, content: [] }) as BinaryNode

		processor.enqueue('message', node('bad'))
		await new Promise(resolve => setImmediate(resolve))
		processor.enqueue('message', node('after'))
		await new Promise(resolve => setImmediate(resolve))

		expect(processed).toEqual(['after'])
	})
})
