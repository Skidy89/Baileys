import { Boom } from '@hapi/boom'
import { resolve } from 'node:path'
import { readFile } from 'node:fs/promises'
import readline from 'readline'
import { LRUCache } from 'lru-cache'
import makeWASocket, { type AnyMessageContent, delay, DisconnectReason, type GroupMetadata, generateWAMessageFromContent, isJidBroadcast, isJidNewsletter, isLidUser, isPnUser, makeCacheableSignalKeyStore, prepareWAMessageMedia, proto, useSqliteAuthState, type WAVersion } from '../src'
import P from 'pino'

import qrcode from 'qrcode-terminal'
import { generateRichResponseMessage, type RichResponseFragment, type RichResponseMessageContent } from '../src/Utils/messages/rich-response'
import { injectRichPayload, RICH_CONTEXT } from './rich-payload'


const logger = P({
  level: 'info'
})

const getTestImage = () => readFile(resolve('vendor/s.jpg'))



const doReplies = process.argv.includes('--do-reply')
const usePairingCode = process.argv.includes('--use-pairing-code')
const testCallAudio = process.argv.includes('--test-call-audio')

let commandSocket: ReturnType<typeof makeWASocket> | undefined
let commandReady = false


// Bound group metadata memory and refresh it periodically.
const groups = new LRUCache<string, GroupMetadata>({ max: 500, ttl: 5 * 60_000 })

// Read line interface
const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
const question = (text: string) => new Promise<string>((resolve) => rl.question(text, resolve))


const auth = await useSqliteAuthState({ dbPath: 'baileys_session/test.db' })
const keys = makeCacheableSignalKeyStore(auth.state.keys, logger)
let reconnectAttempts = 0
let reconnectTimer: NodeJS.Timeout | undefined
let shuttingDown = false

// start a connection
const startSock = async() => {
	const WA_VERSION: WAVersion = [2, 3000, 1050189019]

	const sock = makeWASocket({
		version: WA_VERSION,
		logger: logger,
		auth: { creds: auth.state.creds, keys },
		waWebSocketUrl: 'wss://web.whatsapp.com/ws/chat',
		// use safari as the browser, so that companion registration works
		browser: ['baileys', "Safari", '1.0.0'],
		companionPlatformDisplay: 'Chrome (Windows)',	
		supportGroupHistory: true,
        shouldIgnoreJid: (jid) => isJidBroadcast(jid)  || isJidNewsletter(jid),
		cachedGroupMetadata: async (jid) => {
			const cached = groups.get(jid)
			if (cached) return cached
			const metadata = await sock.groupMetadata(jid)
			groups.set(jid, metadata)
			return metadata
		},
		countryCode: "MX",
		preferLidForLogin: true
	})
	commandSocket = sock




	// Pairing code for Web clients
	if (usePairingCode && !sock.authState.creds.registered) {
		// todo move to QR event
		const phoneNumber = await question('Please enter your phone number:\n')
		const code = await sock.requestPairingCode(phoneNumber, "OPENWA32")
		console.log(`Pairing code: ${code}`)
	}

	const sendMessageWTyping = async(msg: AnyMessageContent, jid: string) => {
		await sock.presenceSubscribe(jid)
		await delay(500)

		await sock.sendPresenceUpdate('composing', jid)
		await delay(2000)

		await sock.sendPresenceUpdate('paused', jid)

		await sock.sendMessage(jid, msg)
	}

	// the process function lets you process all events that just occurred
	// efficiently in a batch
	sock.ev.process(
		// events is a map for event name => event data
		async(events) => {
			if (events['call']) {
				console.log('call updates', events['call'].map(({ id, status, from }) => ({ id, status, from })))
			}
			if (events['call'] && testCallAudio) {
				for (const update of events['call']) {
					if (update.status !== 'offer') continue
					try {
						const call = await sock.acceptCall(update.id, { audioFile: resolve('vendor/test.mp3') })
						console.log(`Accepted call ${call.callId} with vendor/test.mp3`)
					} catch (error) {
						logger.error({ err: error, callId: update.id }, 'failed to accept call for audio example')
					}
				}
			}

			// something about the connection changed
			// maybe it closed, or we received all offline message or connection opened
			if(events['connection.update']) {
				const update = events['connection.update']
				const { connection, lastDisconnect, qr } = update
				if (qr) {
					qrcode.generate(qr, { small: true })
				}
				if (connection === 'open') {
					commandReady = true
					reconnectAttempts = 0
					
				}
				if(connection === 'close') {
					commandReady = false
					// reconnect if not logged out
					if ((lastDisconnect?.error as Boom)?.output?.statusCode === DisconnectReason.loggedOut) {
						console.log('Connection closed. You are logged out.')
					} else if (!shuttingDown && !reconnectTimer) {
						const reconnectDelay = Math.min(30_000, 1_000 * 2 ** reconnectAttempts++)
						reconnectTimer = setTimeout(() => {
							reconnectTimer = undefined
							void startSock().catch(err => logger.error({ err }, 'failed to reconnect'))
						}, reconnectDelay)
					}
				}
				logger.info({ connection }, 'connection update')
			}

			// credentials updated -- save them
			if(events['creds.update']) {
				await auth.saveCreds()
			}

			if(events['labels.association']) {
				console.log(events['labels.association'])
			}


			if(events['labels.edit']) {
				console.log(events['labels.edit'])
			}

			// history received
			if(events['messaging-history.set']) {
				const { chats, contacts, messages, isLatest, progress, syncType } = events['messaging-history.set']
				if (syncType === proto.HistorySync.HistorySyncType.ON_DEMAND) {
					logger.info({ count: messages.length }, 'received on-demand history')
				}
				console.log(`recv ${chats.length} chats, ${contacts.length} contacts, ${messages.length} msgs (is latest: ${isLatest}, progress: ${progress}%), type: ${syncType}`)
			}

			// received a new message
      if (events['messages.upsert']) {
        const upsert = events['messages.upsert']
        logger.info({ type: upsert.type, count: upsert.messages.length }, 'received messages')

        if (!!upsert.requestId) {
          console.log("placeholder message received for request of id=" + upsert.requestId, upsert)
        }



        if (upsert.type === 'notify') {
          for (const msg of upsert.messages) {
			console.log(JSON.stringify(msg, null, 2))
            if (msg.message?.conversation || msg.message?.extendedTextMessage?.text) {
              const text = msg.message?.conversation || msg.message?.extendedTextMessage?.text
              if (text == "requestPlaceholder" && !upsert.requestId) {
                const messageId = await sock.requestPlaceholderResend(msg.key)
                console.log('requested placeholder resync, id=', messageId)
              }
              // go to an old chat and send this
              if (text == "onDemandHistSync") {
                const messageId = await sock.fetchMessageHistory(50, msg.key, msg.messageTimestamp!)
                console.log('requested on-demand sync, id=', messageId)
              }
			  if (text == "exit") {
				console.log('exiting...')
				process.exit(0)
			  }
			  if (!text) continue
			  
			

			  if (text == "changelabel") {
				await sock.updateMemberLabel(msg.key.remoteJid!, "mi puta madre!!!")
			  }
			  if (text == "pn") {
				await sock.sendMessage(msg.key.remoteJid!, { requestPhoneNumber: true })
				return
			  }
			  if (text == "rich" || text == "richall") {
				const jid = msg.key.remoteJid
				const image = (url: string): RichResponseFragment => ({ inlineImage: { imageUrl: { imagePreviewUrl: url, imageHighResUrl: url, sourceUrl: url }, alignment: proto.AIRichResponseInlineImageMetadata.AIRichResponseImageAlignment.AI_RICH_RESPONSE_IMAGE_LAYOUT_CENTER_ALIGNED } })
				const gifUrl = 'https://raw.githubusercontent.com/Skidy89/skidy89/main/source/main.gif'
				const unifiedImage = (url: string, mimeType = 'image/svg+xml') => ({ __typename: 'GenAIImagePrimitive', full_image: { __typename: 'GenAIMediaItem', url, mime_type: mimeType }, preview_image: { __typename: 'GenAIMediaItem', url, mime_type: mimeType } })
				// shortcut: unified image URLs omit uploaded media metadata, add it if a client rejects remote assets.
				const richResponse: RichResponseFragment[] = [
					{ dynamic: { type: proto.AIRichResponseDynamicMetadata.AIRichResponseDynamicMetadataType.AI_RICH_RESPONSE_DYNAMIC_METADATA_TYPE_GIF, url: gifUrl } },
					image("https://readme-typing-svg.demolab.com?font=Geist+Mono&weight=700&size=32&duration=3500&pause=1000&color=FF00FF&center=true&vCenter=true&width=500&lines=Hi+there!;I'm+Skid.;TypeScript+Developer;WhatsApp+Bot+Developer"),
					image('https://img.shields.io/badge/Discord-Skid%230000-ff00ff?style=for-the-badge&logo=discord&logoColor=white&color=ff00ff&labelColor=1a001f'),
					image('https://komarev.com/ghpvc/?username=skidy89&label=Profile+Views&color=ff00ff&style=for-the-badge&color=ff00ff&labelColor=1a001f'),
					image('https://img.shields.io/github/followers/skidy89?style=for-the-badge&color=ff00ff&labelColor=1a001f'),
					image('https://img.shields.io/github/stars/skidy89?style=for-the-badge&color=ff00ff&labelColor=1a001f'),
					{ text: '# About Me' },
					{ code: `const skid = {
    language: ["TypeScript", "JavaScript", "Rust"],
    database: ["SQLite"],
    interests: ["WhatsApp Bots", "Performance Optimization", "Reverse Engineering", "Backend Development"],
    currentlyWorkingOn: ["Open Wa (Whatsapp Bot)", "Node_characterai", "Libsignal-plugins"],
}`, language: 'typescript' },
					image('https://skillicons.dev/icons?i=ts,js,nodejs,sqlite,rust,git,github,vscode&theme=dark'),
					image('https://github-profile-summary-cards.vercel.app/api/cards/profile-details?username=skidy89&theme=midnight_purple'),
					image('https://github-profile-summary-cards.vercel.app/api/cards/stats?username=skidy89&theme=midnight_purple'),
					{ gridImage: { gridImageUrl: { imagePreviewUrl: gifUrl, imageHighResUrl: gifUrl }, imageUrls: [{ imagePreviewUrl: gifUrl, imageHighResUrl: gifUrl }] } },
					{ table: [['Language', 'TypeScript'], ['Database', 'SQLite']], title: 'Profile' },
					{ map: { centerLatitude: 19.4326, centerLongitude: -99.1333, latitudeDelta: 0.1, longitudeDelta: 0.1, annotations: [{ annotationNumber: 1, latitude: 19.4326, longitude: -99.1333, title: 'Mexico City' }] } },
					{ latex: { text: 'E = mc²', expressions: [{ latexExpression: 'E=mc^2' }] } },
					{ contentItems: { contentType: proto.AIRichResponseContentItemsMetadata.ContentType.CAROUSEL, itemsMetadata: [{ reelItem: { title: 'Profile GIF', profileIconUrl: gifUrl, thumbnailUrl: gifUrl, videoUrl: gifUrl } }] } },
					{ unknown: true },
					{ dynamic: { type: proto.AIRichResponseDynamicMetadata.AIRichResponseDynamicMetadataType.AI_RICH_RESPONSE_DYNAMIC_METADATA_TYPE_IMAGE, url: gifUrl } },
					{ dynamic: { type: proto.AIRichResponseDynamicMetadata.AIRichResponseDynamicMetadataType.AI_RICH_RESPONSE_DYNAMIC_METADATA_TYPE_UNKNOWN, url: gifUrl } },
					{ submessage: { messageType: proto.AIRichResponseSubMessageType.AI_RICH_RESPONSE_INLINE_IMAGE, imageMetadata: { imageUrl: { imagePreviewUrl: gifUrl }, alignment: proto.AIRichResponseInlineImageMetadata.AIRichResponseImageAlignment.AI_RICH_RESPONSE_IMAGE_LAYOUT_LEADING_ALIGNED } } },
					{ submessage: { messageType: proto.AIRichResponseSubMessageType.AI_RICH_RESPONSE_INLINE_IMAGE, imageMetadata: { imageUrl: { imagePreviewUrl: gifUrl }, alignment: proto.AIRichResponseInlineImageMetadata.AIRichResponseImageAlignment.AI_RICH_RESPONSE_IMAGE_LAYOUT_TRAILING_ALIGNED } } },
					{ contentItems: { contentType: proto.AIRichResponseContentItemsMetadata.ContentType.DEFAULT, itemsMetadata: [{ reelItem: { title: 'Profile GIF', profileIconUrl: gifUrl, thumbnailUrl: gifUrl, videoUrl: gifUrl } }] } },
					...Object.values(proto.AIRichResponseCodeMetadata.AIRichResponseCodeHighlightType).filter((highlight): highlight is number => typeof highlight === 'number').map(highlight => ({ submessage: { messageType: proto.AIRichResponseSubMessageType.AI_RICH_RESPONSE_CODE, codeMetadata: { codeLanguage: 'typescript', codeBlocks: [{ highlightType: highlight, codeContent: 'const skid = true' }] } } } as RichResponseFragment))
				]
				const unifiedPrimitives = [
					unifiedImage(gifUrl, 'image/gif'),
					unifiedImage("https://readme-typing-svg.demolab.com?font=Geist+Mono&weight=700&size=32&duration=3500&pause=1000&color=FF00FF&center=true&vCenter=true&width=500&lines=Hi+there!;I'm+Skid.;TypeScript+Developer;WhatsApp+Bot+Developer"),
					unifiedImage('https://img.shields.io/badge/Discord-Skid%230000-ff00ff?style=for-the-badge&logo=discord&logoColor=white&color=ff00ff&labelColor=1a001f'),
					unifiedImage('https://komarev.com/ghpvc/?username=skidy89&label=Profile+Views&color=ff00ff&style=for-the-badge&color=ff00ff&labelColor=1a001f'),
					unifiedImage('https://img.shields.io/github/followers/skidy89?style=for-the-badge&color=ff00ff&labelColor=1a001f'),
					unifiedImage('https://img.shields.io/github/stars/skidy89?style=for-the-badge&color=ff00ff&labelColor=1a001f'),
					unifiedImage('https://skillicons.dev/icons?i=ts,js,nodejs,sqlite,rust,git,github,vscode&theme=dark'),
					unifiedImage('https://github-profile-summary-cards.vercel.app/api/cards/profile-details?username=skidy89&theme=midnight_purple'),
					unifiedImage('https://github-profile-summary-cards.vercel.app/api/cards/stats?username=skidy89&theme=midnight_purple'),
					{ __typename: 'GenAICodeUXPrimitive', language: 'typescript', code_blocks: [{ content: 'const rich = "rendered"', type: 'DEFAULT' }] },
					{ __typename: 'GenAILatexUXPrimitive', latex_expression: 'E=mc^2' },
					{ __typename: 'GenATableUXPrimitive', title: 'Render test', rows: [{ is_header: true, cells: ['Type', 'Status'], markdown_cells: [{ text: 'Type', inline_entities: [] }, { text: 'Status', inline_entities: [] }] }, { is_header: false, cells: ['table', 'test'], markdown_cells: [{ text: 'table', inline_entities: [] }, { text: 'test', inline_entities: [] }] }] },
					{ __typename: 'GenAIReelPrimitive', creator: 'Skid', reels_url: gifUrl, thumbnail_url: gifUrl, avatar_url: gifUrl },
					{ __typename: 'GenAIPostPrimitive', username: 'skidy89', title: 'Rich response test', subtitle: 'Post primitive', thumbnail_url: gifUrl, profile_picture_url: gifUrl, post_url: gifUrl, post_deeplink: gifUrl, post_caption: 'Testing GenAIPostPrimitive', is_verified: false, is_carousel: false },
					{ __typename: 'GenAIMetadataTextPrimitive', text: 'Metadata text test' },
					{ __typename: 'GenAISpacerPrimitive', spacing: 2 },
					{ __typename: 'GenAIImaginePrimitive', imagine_type: 'IMAGE', media: { url: gifUrl }, status: { status: 'READY' } },
					{ __typename: 'GenAIBotProgressStatusPrimitive', title: 'Progress status test', is_in_progress: true },
					{ __typename: 'GenAIBotThinkingStatusPrimitive', title: 'Thinking status test', is_in_progress: false },
					{ __typename: 'GenAISearchResultPrimitive', sources: [{ source_url: 'https://example.com', source_display_name: 'Example', source_subtitle: 'Render test', source_type: 'WEB' }] },
					{ __typename: 'GenAIProductItemCardPrimitive', title: 'Demo product', brand: 'Example', price: '$1.00', product_url: 'https://example.com', image: { url: gifUrl }, additional_images: [] },
					{ __typename: 'GenAITaskPrimitive', task_id: 'rich-render-test', title: 'Task test', subtitle: 'Render only', prompt_to_run: 'No action; render test', status: 'COMPLETED' },
					{ __typename: 'GenAIFilePrimitive', url: 'https://example.com', title: 'Render test file', file_extension: 'txt', file_length: 0, page_count: 1 },
					{ __typename: 'GenAIBrowserTaskPrimitive', browser_task_id: 'rich-render-test', title: 'Browser task test', status: 'completed', current_site: { domain: 'example.com' } },
					{ __typename: 'FOABloksPrimitive', type: 'render_test', data: '{}', uuid: 'rich-render-test', versioning_id: '1' },
					{ __typename: 'FOATextPrimitive', text: 'FOA text render test' },
					{ __typename: 'GenAIFollowUpSuggestionPillPrimitive', prompt_text: 'Follow-up render test' },
					{ __typename: 'GenAIMetaSubsQuotaUpsellPrimitive', title: 'Quota test', body: 'Render test only', meter_usage_type: 'RENDER_TEST', buttons: [] },
					{ __typename: 'GenAIMuseConnectorActionCardPrimitive', action: 'CONNECT', connector_id: 'render-test', title: 'Connector test', action_url: 'https://example.com', cta_label: 'Open example' },
					{ __typename: 'GenAISecureCredentialRequestPrimitive', request_id: 'rich-render-test', title: 'Credential card render test', subtitle: 'Render test only. Do not enter credentials.', host: 'example.com', page_url: 'https://example.com/', fields: [{ label: 'Dummy field (leave blank)', name: 'USERNAME' }], status: 'PENDING' },
					{ __typename: 'GenAISpaceCardPrimitive', display_name: 'Render test', source: 'LOCAL', can_open: false, share_url: 'https://example.com', source_url: 'https://example.com', slug: 'render-test' },
					{ __typename: 'GenAIDividerPrimitive' },
					{ __typename: 'GenAIMarkdownTextUXPrimitive', text: '[Profile website](https://skidy89.github.io/) · [Discord](https://discord.com/users/1036735119282675763)', inline_entities: [] }
				]
				const richFragmentMessages: RichResponseMessageContent[] = richResponse.map(fragment => {
					const hasUnifiedSection = 'text' in fragment || 'table' in fragment || 'code' in fragment
					const fragmentName = 'submessage' in fragment ? `submessage type ${fragment.submessage.messageType}` : Object.keys(fragment)[0]
					return {
						richResponse: [fragment],
						...(!hasUnifiedSection && {
							unifiedPrimitives: [{ __typename: 'GenAIMarkdownTextUXPrimitive', text: `Test placeholder: ${fragmentName}`, inline_entities: [] }]
						})
					}
				})
				const messages: RichResponseMessageContent[] = text == 'richall'
					? [
						...richFragmentMessages,
						...unifiedPrimitives.map(primitive => ({ richResponse: [{ text: primitive.__typename }], unifiedPrimitives: [primitive] })),
						{ richResponse: [{ text: 'Unknown message type' }], messageType: proto.AIRichResponseMessageType.AI_RICH_RESPONSE_TYPE_UNKNOWN },
						{ richResponse: [], unifiedResponse: { data: Buffer.from(JSON.stringify({ response_id: 'richall', sections: [{ view_model: { primitive: { __typename: 'GenAIMarkdownTextUXPrimitive', text: 'Test placeholder: raw unified response', inline_entities: [] }, __typename: 'GenAISingleLayoutViewModel' } }] })) }, originalRecipientMetadata: { data: Buffer.from(JSON.stringify({ response_id: 'richall-original', sections: [] })) } }
					]
					: richFragmentMessages
				for (const content of messages) {
					console.log('sending rich response to', jid, 'with content', content)
					const richMessage = generateRichResponseMessage({ ...content, contextInfo: RICH_CONTEXT, richPayload: injectRichPayload('Rich response test message') })
					const msg = generateWAMessageFromContent(jid!, { botForwardedMessage: { message: richMessage } }, { userJid: sock.user?.id! })
					await sock.relayMessage(jid!, msg.message!, { messageId: msg.key.id! })
					const edit = generateWAMessageFromContent(jid!, {
						botForwardedMessage: {
							message: {
								protocolMessage: {
									key: msg.key,
									type: proto.Message.ProtocolMessage.Type.MESSAGE_EDIT,
									editedMessage: msg.message
								}
							}
						}
					}, { userJid: sock.user?.id! })
					await sock.relayMessage(jid!, edit.message!, { messageId: edit.key.id! })
				}
			  }
			  if (text == "test") {
				console.time("test")
				const p = Date.now()
				const result = await sock.sendMessage(msg.key.remoteJid!, { text: 'Hello there!' })
				console.timeEnd("test")
				const end = Date.now()
				const toMB = (bytes: number) => (bytes / 1024 / 1024).toFixed(2)
				
				await sock.sendMessage(msg.key.remoteJid!, { text: `Response time: ${end - p}ms
					memory Usage:
					rss: ${toMB(process.memoryUsage().rss)} MB
					heapTotal: ${toMB(process.memoryUsage().heapTotal)} MB
					heapUsed: ${toMB(process.memoryUsage().heapUsed)} MB`, edit: result?.key })
			  }
			  if (text === 'test3') {
				const image = await getTestImage()
				if (!image) continue
				const prepared = await prepareWAMessageMedia(
					{ image },
					{ upload: sock.waUploadToServer, logger }
				)
				await sock.relayMessage(msg.key.remoteJid!, { imageMessage: prepared.imageMessage }, {})
			  }

              if (!msg.key.fromMe && doReplies && !isJidNewsletter(msg.key?.remoteJid!)) {

                console.log('replying to', msg.key.remoteJid)
                await sock!.readMessages([msg.key])
                await sendMessageWTyping({ text: 'Hello there!' }, msg.key.remoteJid!)
              }
            }
          }
        }
      }


		}
	)

	return sock
}

rl.on('line', line => {
	const [command, ...args] = line.trim().split(/\s+/)
	if (command !== 'call') return
	const target = args[0]
	if (!target) {
		console.log('Usage: call <jid>')
		return
	}
	if (!commandReady || !commandSocket) {
		console.log('Wait until WhatsApp is connected before starting a call')
		return
	}
	const sock = commandSocket
	void (async () => {
		console.log(`Calling ${target}; waiting for the server offer ACK`)
		const call = await sock.startCall(target, { audioFile: resolve('vendor/test.mp3') })
		console.log(`Call ${call.callId} was offered with vendor/test.mp3`)
	})().catch(error => logger.error({ err: error, to: target }, 'failed to start example audio call'))
})

void startSock().catch(err => logger.error({ err }, 'failed to start socket'))

process.once('SIGINT', () => {
	shuttingDown = true
	if (reconnectTimer) clearTimeout(reconnectTimer)
	commandSocket?.end(new Error('Interrupted'))
	rl.close()
	void auth.close()
})
