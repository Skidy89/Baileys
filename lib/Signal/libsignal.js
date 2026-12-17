import { LRUCache } from 'lru-cache';
import { isHostedLidUser, isHostedPnUser, isLidUser, isPnUser, jidDecode, transferDevice, WAJIDDomains } from '../WABinary/index.js';
import { LIDMappingStore } from './lid-mapping.js';
import { GroupCipher, GroupSessionBuilder, SenderKeyName, SenderKeyRecord, SenderKeyDistributionMessage, ProtocolAddress } from '@skidy89/signal-protocol';
import { SessionBuilder, SessionRecord, SessionCipher } from '@skidy89/signal-protocol';
import { extractIdentityFromPkmsg } from '@skidy89/signal-protocol/dist/signal/util.js';
/**
 * Resolve a signal-protocol-address string (`user[_domainType].device`) to its
 * post-LID-mapping form. If `id` is already a LID/HOSTED_LID address, or no PN
 * mapping exists, it's returned unchanged.
 *
 * Lifted from `signalStorage()`'s closure (where it was hidden as a private
 * helper) so the repository methods can pre-resolve before acquiring locks —
 * otherwise `transactWith` would lock the raw PN id while
 * `loadSession`/`storeSession`/`saveIdentity` internally rewrite to the LID
 * form, letting two callers think they're touching different records when
 * they're actually mutating the same underlying storage row.
 */
async function resolveSignalAddressId(id, lidMapping) {
    if (!id.includes('.'))
        return id;
    const [deviceId, device] = id.split('.');
    const [user, domainType_] = deviceId.split('_');
    const domainType = parseInt(domainType_ || '0');
    if (domainType === WAJIDDomains.LID || domainType === WAJIDDomains.HOSTED_LID)
        return id;
    const pnJid = `${user}${device !== '0' ? `:${device}` : ''}@${domainType === WAJIDDomains.HOSTED ? 'hosted' : 's.whatsapp.net'}`;
    const lidForPN = await lidMapping.getLIDForPN(pnJid);
    if (lidForPN) {
        const lidAddr = jidToSignalProtocolAddress(lidForPN);
        return lidAddr.toString();
    }
    return id;
}
/** group (`123-456@g.us`, `120363...@g.us`) and broadcast (`status@broadcast`, `123@broadcast`) JIDs */
const SENDER_KEY_GROUP_ID = /^(?:\d+(?:-\d+)?@g\.us|(?:status|\d+)@broadcast)$/;
export function makeLibSignalRepository(auth, logger, pnToLIDFunc, getUSyncDevices) {
    const lidMapping = new LIDMappingStore(auth.keys, logger, pnToLIDFunc);
    const storage = signalStorage(auth, lidMapping);
    // Bound delegate so repository methods can pre-resolve before acquiring locks.
    const resolveLIDSignalAddress = (id) => resolveSignalAddressId(id, lidMapping);
    /**
     * Build a per-call `signalStorage` instance whose resolver returns
     * `wireJid` for `rawAddr` (and falls through to the standard `lidMapping`
     * lookup for any other id libsignal might pass — e.g. the participant
     * field on a sender-key operation, which is not the one we pre-resolved).
     *
     * This is what closes the TOCTOU on resolved-address divergence: the
     * outer transactWith locks on `wireJid`, and every storage call libsignal
     * makes inside that scope uses the SAME `wireJid` for the row it
     * reads/writes — no independent re-resolution that could land on a
     * different row if the mapping changed mid-flight.
     */
    const pinResolutionForStorage = (rawAddr, wireJid) => signalStorage(auth, lidMapping, async (id) => {
        if (id === rawAddr)
            return wireJid;
        return resolveSignalAddressId(id, lidMapping);
    });
    // Baileys' `addTransactionCapability` returns a store with `transactWith`
    // implemented; narrow to the record-transaction variant so the internal
    // call sites don't have to null-check the (publicly optional) method.
    const parsedKeys = auth.keys;
    const migratedSessionCache = new LRUCache({
        // shortcut: entries beyond 2048 can be evicted before three days; raise only if migration churn warrants it.
        // bounded by maxSize with unit sizes, not max: max preallocates every slot (about 80 KB per cache per socket)
        maxSize: 2048,
        sizeCalculation: () => 1,
        ttl: 3 * 24 * 60 * 60 * 1000, // 3 days
        updateAgeOnGet: true
    });
    const ensureSenderKeyAndCreateSkdm = async (group, meId) => {
        const senderName = jidToSignalSenderKeyName(group, meId);
        const senderNameStr = senderName.toString();
        const { [senderNameStr]: senderKey } = await auth.keys.get('sender-key', [senderNameStr]);
        if (!senderKey) {
            await storage.storeSenderKey(senderName, new SenderKeyRecord());
        }
        const skdm = await new GroupSessionBuilder(storage).create(senderName);
        return { senderName, skdm };
    };
    const repository = {
        decryptGroupMessage({ group, authorJid, msg }) {
            const senderName = jidToSignalSenderKeyName(group, authorJid);
            const cipher = new GroupCipher(storage, senderName);
            return parsedKeys.transactWith({ records: [{ type: 'sender-key', id: senderName.toString() }] }, async () => {
                return cipher.decrypt(msg);
            });
        },
        async processSenderKeyDistributionMessage({ item, authorJid }) {
            const builder = new GroupSessionBuilder(storage);
            if (!item.groupId) {
                throw new Error('Group ID is required for sender key distribution message');
            }
            // groupId comes from the sender and becomes part of a key store id (a file name in
            // useMultiFileAuthState), so only accept well-formed group and broadcast JIDs
            if (!SENDER_KEY_GROUP_ID.test(item.groupId)) {
                throw new Error('Invalid group ID in sender key distribution message');
            }
            const senderName = jidToSignalSenderKeyName(item.groupId, authorJid);
            const senderMsg = new SenderKeyDistributionMessage(null, null, null, null, item.axolotlSenderKeyDistributionMessage);
            const senderNameStr = senderName.toString();
            // The "ensure a SenderKeyRecord exists" check runs INSIDE the
            // per-record transactWith below. The previous pre-lock get + write
            // here was both redundant and unsafe: a concurrent
            // `processSenderKeyDistributionMessage` (or any other writer to the
            // same sender-key record) could commit a populated record between
            // our pre-lock read and our pre-lock write, which our write would
            // then clobber with an empty record. Removing it eliminates that
            // race window without changing observable behavior — the in-lock
            // re-check handles the first-time-seeing-this-sender case.
            return parsedKeys.transactWith({ records: [{ type: 'sender-key', id: senderNameStr }] }, async () => {
                const { [senderNameStr]: senderKey } = await auth.keys.get('sender-key', [senderNameStr]);
                if (!senderKey) {
                    await storage.storeSenderKey(senderName, new SenderKeyRecord());
                }
                await builder.process(senderName, senderMsg);
            });
        },
        async decryptMessage({ jid, type, ciphertext }) {
            const addr = jidToSignalProtocolAddress(jid);
            const addrStr = addr.toString();
            // Pre-resolve the wire id ONCE, then thread it through libsignal's
            // internal storage calls via a pinned `signalStorage` instance.
            // Without pinning, `storage.loadSession`/`storeSession`/`saveIdentity`
            // each independently re-resolve via `lidMapping` — if a mapping
            // change lands between our pre-resolve (for the lock) and any of
            // those internal calls, the actual row hit can drift away from
            // the locked record. Pinning makes the entire operation use
            // `wireJid` everywhere `addrStr` would appear.
            const wireJid = await resolveLIDSignalAddress(addrStr);
            const pinnedStorage = pinResolutionForStorage(addrStr, wireJid);
            const session = new SessionCipher(pinnedStorage, addr);
            // H1 fix: pkmsg identity-key save runs INSIDE the per-jid transaction
            // scope, sharing the session+identity-key locks with the decrypt
            // itself. Previously the save happened before the transaction was
            // opened, so a concurrent send for the same jid could load the stale
            // session under its own meId-keyed lock and then commit it back over
            // the cleared one.
            const records = [{ type: 'session', id: wireJid }];
            if (type === 'pkmsg') {
                records.push({ type: 'identity-key', id: wireJid });
            }
            async function doDecrypt() {
                let result;
                switch (type) {
                    case 'pkmsg':
                        result = await session.decryptPreKeyWhisperMessage(ciphertext);
                        break;
                    case 'msg':
                        result = await session.decryptWhisperMessage(ciphertext);
                        break;
                }
                return result;
            }
            return parsedKeys.transactWith({ records }, async () => {
                if (type === 'pkmsg') {
                    const identityKey = extractIdentityFromPkmsg(ciphertext);
                    if (identityKey) {
                        const identityChanged = await pinnedStorage.saveIdentity(addrStr, identityKey);
                        if (identityChanged) {
                            if (logger) {
                                logger.info({ jid, addr: addrStr }, 'identity key changed or new contact, session will be re-established');
                            }
                        }
                    }
                }
                return await doDecrypt();
            });
        },
        async encryptMessage({ jid, data }) {
            const addr = jidToSignalProtocolAddress(jid);
            const addrStr = addr.toString();
            // Pre-resolve + pin so libsignal's internal storage calls use the
            // same wire id we lock on (see decryptMessage for rationale).
            const wireJid = await resolveLIDSignalAddress(addrStr);
            const pinnedStorage = pinResolutionForStorage(addrStr, wireJid);
            const cipher = new SessionCipher(pinnedStorage, addr);
            return parsedKeys.transactWith({ records: [{ type: 'session', id: wireJid }] }, async () => {
                const { type: sigType, body } = await cipher.encrypt(data);
                const type = sigType === 3 ? 'pkmsg' : 'msg';
                return { type, ciphertext: body };
            });
        },
        async encryptGroupMessage({ group, meId, data }) {
            const senderName = jidToSignalSenderKeyName(group, meId);
            return parsedKeys.transactWith({ records: [{ type: 'sender-key', id: senderName.toString() }] }, async () => {
                const { skdm, ciphertext } = await new GroupCipher(storage, senderName).encryptWithSkdm(data);
                return { ciphertext, senderKeyDistributionMessage: skdm.serialize() };
            });
        },
        async getSenderKeyDistributionMessage({ group, meId }) {
            const senderName = jidToSignalSenderKeyName(group, meId);
            return parsedKeys.transactWith({ records: [{ type: 'sender-key', id: senderName.toString() }] }, async () => {
                const { skdm } = await ensureSenderKeyAndCreateSkdm(group, meId);
                return skdm.serialize();
            });
        },
        async hasSenderKey({ group, meId }) {
            const senderName = jidToSignalSenderKeyName(group, meId).toString();
            const { [senderName]: key } = await auth.keys.get('sender-key', [senderName]);
            return !!key;
        },
        async getSessionInfo(jid) {
            const addr = jidToSignalProtocolAddress(jid).toString();
            const session = (await storage.loadSession(addr));
            if (!session) {
                logger?.debug({ jid, addr }, 'no Signal session found while inspecting retry');
                return null;
            }
            const open = session.getOpenSession?.();
            const baseKey = open?.indexInfo?.baseKey;
            const registrationId = open?.registrationId;
            if (!baseKey || typeof registrationId !== 'number') {
                return null;
            }
            return { baseKey, registrationId };
        },
        async injectE2ESession({ jid, session }) {
            if (logger) {
                logger.trace({ jid }, 'injecting E2EE session');
            }
            const addr = jidToSignalProtocolAddress(jid);
            const addrStr = addr.toString();
            // Pre-resolve + pin so libsignal's internal storage calls use the
            // same wire id we lock on (see decryptMessage for rationale).
            const wireJid = await resolveLIDSignalAddress(addrStr);
            const pinnedStorage = pinResolutionForStorage(addrStr, wireJid);
            const cipher = new SessionBuilder(pinnedStorage, addr);
            return parsedKeys.transactWith({ records: [{ type: 'session', id: wireJid }] }, async () => {
                // libsignal runtime accepts an absent prekey (initOutgoing checks `device.preKey && ...`)
                // but the bundled .d.ts marks it required.
                await cipher.initOutgoing(session);
            });
        },
        jidToSignalProtocolAddress(jid) {
            return jidToSignalProtocolAddress(jid).toString();
        },
        // Optimized direct access to LID mapping store
        lidMapping,
        async validateSession(jid) {
            try {
                const addr = jidToSignalProtocolAddress(jid);
                const session = await storage.loadSession(addr.toString());
                if (!session) {
                    return { exists: false, reason: 'no session' };
                }
                if (!session.haveOpenSession()) {
                    return { exists: false, reason: 'no open session' };
                }
                return { exists: true };
            }
            catch (error) {
                console.error({ error, jid }, 'validateSession failed');
                return { exists: false, reason: 'validation error' };
            }
        },
        async deleteSession(jids) {
            if (!jids.length)
                return;
            // Convert JIDs to signal addresses, pre-resolve each to its wire id
            // so the lock and the actual session-row deletion target the SAME
            // storage record (PN → LID mapping is transparent inside
            // `signalStorage`, so without pre-resolution the lock could be on
            // the PN form while the delete lands on the LID form).
            const sessionUpdates = {};
            const sessionAddrs = [];
            for (const jid of jids) {
                const addr = jidToSignalProtocolAddress(jid).toString();
                const wireJid = await resolveLIDSignalAddress(addr);
                sessionUpdates[wireJid] = null;
                sessionAddrs.push(wireJid);
            }
            // H4 fix: lock by the actual session record ids instead of a synthetic
            // `delete-N-sessions` key. Now serializes against concurrent
            // encrypt/decrypt transactions for any of these jids.
            return parsedKeys.transactWith({ records: sessionAddrs.map(id => ({ type: 'session', id })) }, async () => {
                await auth.keys.set({ session: sessionUpdates });
            });
        },
        close() {
            migratedSessionCache.clear();
            lidMapping.close();
        },
        async migrateSession(fromJid, toJid) {
            if (!fromJid || (!isLidUser(toJid) && !isHostedLidUser(toJid)))
                return { migrated: 0, skipped: 0, total: 0 };
            // Only support PN to LID migration
            if (!isPnUser(fromJid) && !isHostedPnUser(fromJid)) {
                return { migrated: 0, skipped: 0, total: 1 };
            }
            const { user } = jidDecode(fromJid);
            let syncedDevices = [];
            try {
                syncedDevices = getUSyncDevices ? await getUSyncDevices(fromJid) : [];
            }
            catch (err) {
                if (logger)
                    logger.warn({ err, fromJid }, 'USync device lookup failed, using cached device list for session migration');
                const { [user]: cachedDevices = [] } = await parsedKeys.get('device-list', [user]);
                syncedDevices = cachedDevices.map(device => {
                    if (device === '99')
                        return `${user}:99@hosted`;
                    return device === '0' ? `${user}@s.whatsapp.net` : `${user}:${device}@s.whatsapp.net`;
                });
            }
            const deviceJids = [...new Set([fromJid, ...syncedDevices])].filter(jid => {
                const decoded = jidDecode(jid);
                if (!decoded || decoded.user !== user || (!isPnUser(jid) && !isHostedPnUser(jid)))
                    return false;
                return !migratedSessionCache.has(`${decoded.user}.${decoded.device || 0}`);
            });
            if (logger)
                logger.debug({
                    fromJid,
                    deviceCandidates: deviceJids.length,
                    devices: deviceJids
                }, 'device list collected for session migration');
            const migrationOps = deviceJids.map(jid => {
                const lidWithDevice = transferDevice(jid, toJid);
                const fromDecoded = jidDecode(jid);
                const toDecoded = jidDecode(lidWithDevice);
                return {
                    fromJid: jid,
                    toJid: lidWithDevice,
                    pnUser: fromDecoded.user,
                    lidUser: toDecoded.user,
                    deviceId: fromDecoded.device || 0,
                    fromAddr: jidToSignalProtocolAddress(jid),
                    toAddr: jidToSignalProtocolAddress(lidWithDevice)
                };
            });
            const sessionRecords = [];
            for (const op of migrationOps) {
                sessionRecords.push({ type: 'session', id: op.fromAddr.toString() });
                sessionRecords.push({ type: 'session', id: op.toAddr.toString() });
            }
            return parsedKeys.transactWith({
                records: sessionRecords
            }, async () => {
                const totalOps = migrationOps.length;
                let migratedCount = 0;
                // Bulk fetch PN sessions - already exist (verified during device discovery)
                const pnAddrStrings = Array.from(new Set(migrationOps.map(op => op.fromAddr.toString())));
                const pnSessions = await parsedKeys.get('session', pnAddrStrings);
                // Prepare bulk session updates (PN → LID migration + deletion)
                const sessionUpdates = {};
                for (const op of migrationOps) {
                    const pnAddrStr = op.fromAddr.toString();
                    const lidAddrStr = op.toAddr.toString();
                    const pnSession = pnSessions[pnAddrStr];
                    if (pnSession) {
                        // Session exists (guaranteed from device discovery)
                        const fromSession = SessionRecord.deserialize(pnSession);
                        if (fromSession.haveOpenSession()) {
                            // Queue for bulk update: copy to LID, delete from PN
                            sessionUpdates[lidAddrStr] = fromSession.serialize();
                            sessionUpdates[pnAddrStr] = null;
                            migratedCount++;
                        }
                    }
                }
                // Single bulk session update for all migrations
                if (migratedCount > 0) {
                    await parsedKeys.set({ session: sessionUpdates });
                    if (logger)
                        logger.debug({ migratedSessions: migratedCount }, 'bulk session migration complete');
                    // Cache device-level migrations
                    for (const op of migrationOps) {
                        if (sessionUpdates[op.toAddr.toString()]) {
                            const deviceKey = `${op.pnUser}.${op.deviceId}`;
                            migratedSessionCache.set(deviceKey, true);
                        }
                    }
                }
                const skippedCount = totalOps - migratedCount;
                return { migrated: migratedCount, skipped: skippedCount, total: totalOps };
            });
        }
    };
    return repository;
}
const jidToSignalProtocolAddress = (jid) => {
    const decoded = jidDecode(jid);
    const { user, device, server, domainType } = decoded;
    if (!user) {
        throw new Error(`JID decoded but user is empty: "${jid}" -> user: "${user}", server: "${server}", device: ${device}`);
    }
    const signalUser = domainType !== WAJIDDomains.WHATSAPP ? `${user}_${domainType}` : user;
    const finalDevice = device || 0;
    if (device === 99 && decoded.server !== 'hosted' && decoded.server !== 'hosted.lid') {
        throw new Error('Unexpected non-hosted device JID with device 99. This ID seems invalid. ID:' + jid);
    }
    return new ProtocolAddress(signalUser, finalDevice);
};
const jidToSignalSenderKeyName = (group, user) => {
    return new SenderKeyName(group, jidToSignalProtocolAddress(user));
};
function signalStorage({ creds, keys }, lidMapping, 
/**
 * Optional pinned-resolution override. When the repository methods
 * pre-resolve `addrStr → wireJid` to scope a `transactWith` lock, they
 * pass a per-call `signalStorage` instance with `pinnedResolver` set so
 * libsignal's internal storage calls don't independently re-resolve
 * (which would TOCTOU against a mid-flight LID mapping change — see
 * Stage 3 round 2 commit). The function receives the same raw `id`
 * libsignal would pass and returns the wire form to use, bypassing
 * any consult of `lidMapping`.
 */
pinnedResolver) {
    const resolveLIDSignalAddress = pinnedResolver ?? ((id) => resolveSignalAddressId(id, lidMapping));
    return {
        loadSession: async (id) => {
            try {
                const wireJid = await resolveLIDSignalAddress(id);
                const { [wireJid]: sess } = await keys.get('session', [wireJid]);
                if (sess) {
                    return SessionRecord.deserialize(sess);
                }
            }
            catch (e) {
                return null;
            }
            return null;
        },
        storeSession: async (id, session) => {
            const wireJid = await resolveLIDSignalAddress(id);
            await keys.set({ session: { [wireJid]: session.serialize() } });
        },
        isTrustedIdentity: () => {
            return true; // TOFU - Trust on First Use (same as WhatsApp Web)
        },
        loadIdentityKey: async (id) => {
            const wireJid = await resolveLIDSignalAddress(id);
            const { [wireJid]: key } = await keys.get('identity-key', [wireJid]);
            return key || undefined;
        },
        saveIdentity: async (id, identityKey) => {
            const wireJid = await resolveLIDSignalAddress(id);
            // H3 fix: the read-then-write sequence and the cross-type
            // session+identity-key write run inside a single transactWith. The
            // commit lands as ONE state.set covering both types — readers can
            // no longer observe `session=null` paired with the OLD identity-key.
            const txKeys = keys;
            return txKeys.transactWith({
                records: [
                    { type: 'identity-key', id: wireJid },
                    { type: 'session', id: wireJid }
                ]
            }, async () => {
                const { [wireJid]: existingKey } = await txKeys.get('identity-key', [wireJid]);
                const keysMatch = existingKey?.length === identityKey.length && existingKey.every((byte, i) => byte === identityKey[i]);
                if (existingKey && !keysMatch) {
                    // Identity changed — clear session and update key atomically.
                    await txKeys.set({
                        session: { [wireJid]: null },
                        'identity-key': { [wireJid]: identityKey }
                    });
                    return true;
                }
                if (!existingKey) {
                    // New contact - Trust on First Use (TOFU)
                    await txKeys.set({ 'identity-key': { [wireJid]: identityKey } });
                    return true;
                }
                return false;
            });
        },
        loadPreKey: async (id) => {
            const keyId = id.toString();
            const { [keyId]: key } = await keys.get('pre-key', [keyId]);
            if (key) {
                return {
                    privKey: key.private,
                    pubKey: key.public
                };
            }
        },
        removePreKey: (id) => keys.set({ 'pre-key': { [id]: null } }),
        loadSignedPreKey: () => {
            const key = creds.signedPreKey;
            return {
                privKey: key.keyPair.private,
                pubKey: key.keyPair.public
            };
        },
        loadSenderKey: async (senderKeyName) => {
            const keyId = senderKeyName.toString();
            const { [keyId]: key } = await keys.get('sender-key', [keyId]);
            if (key) {
                return SenderKeyRecord.deserialize(key);
            }
            return new SenderKeyRecord();
        },
        storeSenderKey: async (senderKeyName, key) => {
            const keyId = senderKeyName.toString();
            await keys.set({ 'sender-key': { [keyId]: key.serialize() } });
        },
        getOurRegistrationId: () => creds.registrationId,
        getOurIdentity: () => {
            const { signedIdentityKey } = creds;
            return {
                privKey: signedIdentityKey.private,
                pubKey: signedIdentityKey.public
            };
        }
    };
}
//# sourceMappingURL=libsignal.js.map