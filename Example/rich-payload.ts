import { proto, type WAMessageContent } from '../src'

// shortcut: captured Meta proof expires 2027-02-13; replace it with a fresh issued proof after expiry.
const signature = 'Bai3o+Oi+aem6jh+0L2qwpWjq1NVjyXBz8kVjIJQCBFO2c9Xfajv9K5fggD1k03tbKSiXlAmg+nIzdVLvXFKAg=='
const pubKey = 'MIICpzCCAk6gAwIBAgIUPIDLk6hOilgTHrFZyjf1ClhdgkwwCgYIKoZIzj0EAwIweTEiMCAGA1UEAwwZTWV0YSBXQSBTUyBJbnQgQ0EgMjAyNS0wOTELMAkGA1UEBhMCVVMxEzARBgNVBAgMCkNhbGlmb3JuaWExEzARBgNVBAcMCk1lbmxvIFBhcmsxHDAaBgNVBAoME01ldGEgUGxhdGZvcm1zIEluYy4wHhcNMjYwNzI4MTgzMTM5WhcNMjcwMjEzMTgzMTQ5WjAeMRwwGgYDVQQDDBNzdmM6d2EtYm90LW1zZy1sZWFmMCowBQYDK2VwAyEA68SiBNWcIK8o7CToICJj/wINTfFK6QcQzOuc8keWHlajggE8MIIBODALBgNVHQ8EBAMCB4AwHQYDVR0OBBYEFJe0hHaH1YWLP3LE1IrAUDgVgmPEMIG0BgNVHSMEgawwgamAFO81YRGUWbuc0xuufO+lFiYAOjGOoXukeTB3MSAwHgYDVQQDDBdNZXRhIFdBIEZlYXR1cmUgUm9vdCBDQTELMAkGA1UEBhMCVVMxEzARBgNVBAgMCkNhbGlmb3JuaWExEzARBgNVBAcMCk1lbmxvIFBhcmsxHDAaBgNVBAoME01ldGEgUGxhdGZvcm1zIEluYy6CFEZvL5Zv8AJ8duOmVC+Foy7F4yg7MFMGCysGAQQBgsAVAgIQBEQMQlVSSTptcmw6Ly9jZXJ0aWZpY2F0ZV9zZXJ2aWNlLndoYXRzYXBwX3NpbXBsZV9zaWduYWwvU2VyaWFsTnVtYmVyczAKBggqhkjOPQQDAgNHADBEAiApeliVkJesGAiAuwa+xcDyyxGJwjyP2Iau3B8IRZfvwgIgE0IcjyOabphKnHdvEb2BgEYdYdcGzW9s2z8VkgadL1Q='
const intermediateCertificate = 'MIIDeDCCAx2gAwIBAgIURm8vlm/wAnx246ZUL4WjLsXjKDswCgYIKoZIzj0EAwIwdzEgMB4GA1UEAwwXTWV0YSBXQSBGZWF0dXJlIFJvb3QgQ0ExCzAJBgNVBAYTAlVTMRMwEQYDVQQIDApDYWxpZm9ybmlhMRMwEQYDVQQHDApNZW5sbyBQYXJrMRwwGgYDVQQKDBNNZXRhIFBsYXRmb3JtcyBJbmMuMB4XDTI1MDkwNDE4MDU0OVoXDTI3MDkwNDE4MDU0OVoweTEiMCAGA1UEAwwZTWV0YSBXQSBTUyBJbnQgQ0EgMjAyNS0wOTELMAkGA1UEBhMCVVMxEzARBgNVBAgMCkNhbGlmb3JuaWExEzARBgNVBAcMCk1lbmxvIFBhcmsxHDAaBgNVBAoME01ldGEgUGxhdGZvcm1zIEluYy4wWTATBgcqhkjOPQIBBggqhkjOPQMBBwNCAATs+c+UVhvMBZzu4AHndKKTZASPLp2vUt1g84aUpdOFqmqCs5KEJ8Sxhi8F9GX4P7rPLjfOwfFJRA6yrp+2cX0zo4IBgzCCAX8wHQYDVR0OBBYEFO81YRGUWbuc0xuufO+lFiYAOjGOMIG0BgNVHSMEgawwgamAFNO7KMTVSYUxkL6VS3LyWJw7m76zoXukeTB3MSAwHgYDVQQDDBdNZXRhIFdBIEZlYXR1cmUgUm9vdCBDQTELMAkGA1UEBhMCVVMxEzARBgNVBAgMCkNhbGlmb3JuaWExEzARBgNVBAcMCk1lbmxvIFBhcmsxHDAaBgNVBAoME01ldGEgUGxhdGZvcm1zIEluYy6CFALbuULsZlYXxk/Cz5I35uNJkpdAMA4GA1UdDwEB/wQEAwIBhjASBgNVHRMBAf8ECDAGAQH/AgEAMEUGA1UdHwQ+MDwwOqA4oDaGNGh0dHBzOi8vbWV0YS5wdWJsaWNrZXlpbmZyYS5jb20vYXJsL3doYXRzYXBwX2ZlYXR1cmUwIAYIKwYBBQUHAQEEFDASMBAGCCsGAQUFBzABhgROb25lMBoGCWCGSAGG+EIBDQQNFgtPbmNhbGw6IHBraTAKBggqhkjOPQQDAgNJADBGAiEAq7Ycf2W/cSA2Ni3L0sgYmPmlRxkPcMgOm+ZRgkiQsdwCIQD2XRUvySFSRYJSfyQW2m4ka8N9gJ8KRMD1KTwyXghXHQ=='

const capabilities = Array.from({ length: 96 }, (_, i) => i + 1)
const sources = [1, 2, 3].map(citationNumber => ({ provider: 0, sourceQuery: '', citationNumber, sourceTitle: '' }))

export const RICH_CONTEXT: proto.IContextInfo = {
	forwardingScore: 1,
	isForwarded: true,
	expiration: 0,
	ephemeralSettingTimestamp: 1781192463,
	disappearingMode: { initiator: 0, trigger: 2, initiatedByMe: false },
	featureEligibilities: { canRequestFeedback: true, canBeReshared: true, canReceiveMultiReact: true },
	forwardedAiBotMessageInfo: { botName: 'skid', botJid: '116236878954902@bot', creatorName: 'skidyuuu' },
	forwardOrigin: 4,
	botMessageSharingInfo: { botEntryPointOrigin: 1, forwardScore: 1 }
}

export const injectRichPayload = (botDisclaimer?: string): WAMessageContent => ({
	messageContextInfo: {
		threadId: [],
		deviceListMetadata: { senderKeyIndexes: [], recipientKeyIndexes: [] },
		deviceListMetadataVersion: 2,
		botMetadata: {
			verificationMetadata: {
				proofs: [{
					certificateChain: [Buffer.from(pubKey, 'base64'), Buffer.from(intermediateCertificate, 'base64')],
					version: 1,
					useCase: proto.BotSignatureVerificationUseCaseProof.BotSignatureUseCase.WA_BOT_MSG,
					signature: Buffer.from(signature, 'base64')
				}]
			},
			messageDisclaimerText: botDisclaimer,
			capabilityMetadata: { capabilities },
			richResponseSourcesMetadata: { sources },
			botMessageOriginMetadata: {}
		}
	}
})
