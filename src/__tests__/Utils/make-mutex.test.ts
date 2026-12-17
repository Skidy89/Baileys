import { describe, expect, it } from '@jest/globals'
import { makeKeyedMutex, makeMutex } from '../../Utils/make-mutex'

const tick = () => new Promise(resolve => setTimeout(resolve, 1))

describe('makeMutex', () => {
	it('runs tasks one at a time in order and keeps going after a failure', async () => {
		const { mutex } = makeMutex()
		const log: string[] = []
		let running = 0
		const task = (name: string, fail = false) =>
			mutex(async () => {
				expect(++running).toBe(1)
				await tick()
				log.push(name)
				running--
				if (fail) throw new Error(name)
				return name
			})

		const results = await Promise.allSettled([task('a'), task('b', true), task('c'), mutex(() => 'd')])
		expect(log).toEqual(['a', 'b', 'c'])
		expect(results.map(r => (r.status === 'fulfilled' ? r.value : (r.reason as Error).message))).toEqual([
			'a',
			'b',
			'c',
			'd'
		])
		await expect(
			mutex(() => {
				throw new Error('sync')
			})
		).rejects.toThrow('sync')
	})
})

describe('makeKeyedMutex', () => {
	it('serializes a key, runs other keys alongside, and keeps going after a failure', async () => {
		const km = makeKeyedMutex()
		const log: string[] = []
		const task = (key: string, name: string) =>
			km.mutex(key, async () => {
				log.push(`${name}:start`)
				await tick()
				log.push(`${name}:end`)
			})

		await Promise.all([task('x', 'x1'), task('x', 'x2'), task('y', 'y1')])
		expect(log.indexOf('x1:end')).toBeLessThan(log.indexOf('x2:start'))
		expect(log.indexOf('y1:start')).toBeLessThan(log.indexOf('x1:end'))

		await expect(km.mutex('x', () => Promise.reject(new Error('boom')))).rejects.toThrow('boom')
		await expect(km.mutex('x', () => 'after')).resolves.toBe('after')
	})
})
