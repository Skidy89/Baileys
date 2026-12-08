import { channel } from 'node:diagnostics_channel';
import { performance } from 'node:perf_hooks';
import { promisify } from 'util';
import { gunzip, gunzipSync, inflate, inflateRaw, inflateRawSync, inflateSync } from 'zlib';
import { MAX_WEBSOCKET_MESSAGE_SIZE } from '../Utils/constants.js';
import * as constants from './constants.js';
import { jidEncode, WAJIDDomains } from './jid-utils.js';
const inflatePromise = promisify(inflate);
const inflateRawPromise = promisify(inflateRaw);
const gunzipPromise = promisify(gunzip);
// shortcut: synchronous inflate is capped at 256 KiB, raise only after event-loop latency measurements.
const SYNC_INFLATE_LIMIT = 256 * 1024;
// Publishes timing and size without retaining message payloads.
const parseChannel = channel('baileys:binary-node-parse');
const decompressorFor = (buffer) => {
    if (buffer[0] === 31 && buffer[1] === 139 && buffer[2] === 8)
        return [gunzipSync, gunzipPromise];
    if ((buffer[0] & 15) === 8 && buffer[0] >> 4 <= 7 && ((buffer[0] << 8) | buffer[1]) % 31 === 0) {
        return [inflateSync, inflatePromise];
    }
    return [inflateRawSync, inflateRawPromise];
};
// shortcut: 100 MiB matches the WebSocket frame cap; raise it if WhatsApp requires larger inflated nodes.
export const decompressingIfRequired = async (buffer) => {
    if (2 & buffer.readUInt8()) {
        const compressed = buffer.subarray(1);
        buffer = await decompressorFor(compressed)[1](compressed, { maxOutputLength: MAX_WEBSOCKET_MESSAGE_SIZE });
    }
    else {
        // nodes with no compression have a 0x00 prefix, we remove that
        buffer = buffer.subarray(1);
    }
    return buffer;
};
export const decodeDecompressedBinaryNode = (buffer, opts, indexRef) => {
    const { DOUBLE_BYTE_TOKENS, SINGLE_BYTE_TOKENS, TAGS } = opts;
    let index = (indexRef?.index ?? 0) | 0;
    const checkEOS = (length) => {
        if (index + length > buffer.length) {
            throw new Error('end of stream');
        }
    };
    const next = () => {
        const value = buffer[index];
        index = (index + 1) | 0;
        return value;
    };
    const readByte = () => {
        checkEOS(1);
        return next();
    };
    const readBytes = (n) => {
        checkEOS(n);
        const value = buffer.subarray(index, index + n);
        index = (index + n) | 0;
        return value;
    };
    const readStringFromChars = (length) => {
        return readBytes(length).toString('utf-8');
    };
    const readInt = (n, littleEndian = false) => {
        checkEOS(n);
        let val = 0;
        for (let i = 0; i < n; i++) {
            const shift = littleEndian ? i : n - 1 - i;
            val |= next() << (shift * 8);
        }
        return n === 4 ? val >>> 0 : val;
    };
    const readInt20 = () => {
        checkEOS(3);
        return ((next() & 15) << 16) + (next() << 8) + next();
    };
    const unpackHex = (value) => {
        if (value >= 0 && value < 16) {
            return value < 10 ? '0'.charCodeAt(0) + value : 'A'.charCodeAt(0) + value - 10;
        }
        throw new Error('invalid hex: ' + value);
    };
    const unpackNibble = (value) => {
        if (value >= 0 && value <= 9) {
            return '0'.charCodeAt(0) + value;
        }
        switch (value) {
            case 10:
                return '-'.charCodeAt(0);
            case 11:
                return '.'.charCodeAt(0);
            case 12:
            case 13:
            case 14:
            case 15:
                return 0xfffd;
            default:
                throw new Error('invalid nibble: ' + value);
        }
    };
    const unpackByte = (tag, value) => {
        if (tag === TAGS.NIBBLE_8) {
            return unpackNibble(value);
        }
        else if (tag === TAGS.HEX_8) {
            return unpackHex(value);
        }
        else {
            throw new Error('unknown tag: ' + tag);
        }
    };
    const readPacked8 = (tag) => {
        const startByte = readByte();
        if (startByte === 128)
            throw new Error('invalid packed string length');
        let value = '';
        for (let i = 0; i < (startByte & 127); i++) {
            const curByte = readByte();
            value += String.fromCharCode(unpackByte(tag, (curByte & 0xf0) >> 4));
            value += String.fromCharCode(unpackByte(tag, curByte & 0x0f));
        }
        if (startByte >> 7 !== 0) {
            value = value.slice(0, -1);
        }
        return value;
    };
    const isListTag = (tag) => {
        return tag === TAGS.LIST_EMPTY || tag === TAGS.LIST_8 || tag === TAGS.LIST_16;
    };
    const readListSize = (tag) => {
        switch (tag) {
            case TAGS.LIST_EMPTY:
                return 0;
            case TAGS.LIST_8:
                return readByte();
            case TAGS.LIST_16:
                return readInt(2);
            default:
                throw new Error('invalid tag for list size: ' + tag);
        }
    };
    const readRequiredString = (tag = readByte()) => {
        if (tag === TAGS.LIST_EMPTY)
            throw new Error('invalid null string');
        // shortcut: JID and list tags occupy 245–250; revisit if TAGS changes.
        if (tag >= TAGS.INTEROP_JID && tag <= TAGS.JID_PAIR)
            throw new Error('invalid nested JID string');
        return readString(tag);
    };
    const readJidPair = () => {
        const userTag = readByte();
        const user = userTag === TAGS.LIST_EMPTY ? null : readRequiredString(userTag);
        const server = readRequiredString();
        return user === null ? server : `${user}@${server}`;
    };
    const readAdJid = () => {
        const domainType = readByte();
        let server = 's.whatsapp.net'; // default whatsapp server
        if (domainType === WAJIDDomains.LID) {
            server = 'lid';
        }
        else if ((domainType & 129) === WAJIDDomains.HOSTED) {
            server = 'hosted';
        }
        else if (domainType === WAJIDDomains.HOSTED_LID) {
            server = 'hosted.lid';
        }
        else if (domainType !== WAJIDDomains.WHATSAPP) {
            throw new Error('invalid AD JID domain type: ' + domainType);
        }
        const device = readByte();
        const user = readRequiredString();
        return jidEncode(user, server, device);
    };
    const readFbJid = () => {
        const user = readRequiredString();
        const device = readInt(2);
        readRequiredString();
        return `${user}:${device}@msgr`;
    };
    const readInteropJid = () => {
        const user = readRequiredString();
        const device = readInt(2);
        const integrator = readInt(2);
        readRequiredString();
        return `${integrator}-${user}:${device}@interop`;
    };
    const readString = (tag) => {
        if (tag >= 1 && tag < SINGLE_BYTE_TOKENS.length) {
            return SINGLE_BYTE_TOKENS[tag] || '';
        }
        switch (tag) {
            case TAGS.DICTIONARY_0:
            case TAGS.DICTIONARY_1:
            case TAGS.DICTIONARY_2:
            case TAGS.DICTIONARY_3:
                return getTokenDouble(tag - TAGS.DICTIONARY_0, readByte());
            case TAGS.LIST_EMPTY:
                return '';
            case TAGS.BINARY_8:
                return readStringFromChars(readByte());
            case TAGS.BINARY_20:
                return readStringFromChars(readInt20());
            case TAGS.BINARY_32:
                return readStringFromChars(readInt(4));
            case TAGS.JID_PAIR:
                return readJidPair();
            case TAGS.FB_JID:
                return readFbJid();
            case TAGS.INTEROP_JID:
                return readInteropJid();
            case TAGS.AD_JID:
                return readAdJid();
            case TAGS.HEX_8:
            case TAGS.NIBBLE_8:
                return readPacked8(tag);
            default:
                throw new Error('invalid string with tag: ' + tag);
        }
    };
    const readList = (tag) => {
        const items = [];
        const size = readListSize(tag);
        for (let i = 0; i < size; i++) {
            items.push(decodeNode());
        }
        return items;
    };
    const getTokenDouble = (index1, index2) => {
        const dict = DOUBLE_BYTE_TOKENS[index1];
        if (!dict) {
            throw new Error(`Invalid double token dict (${index1})`);
        }
        const value = dict[index2];
        if (typeof value === 'undefined') {
            throw new Error(`Invalid double token (${index2})`);
        }
        return value;
    };
    const decodeNode = () => {
        const listSize = readListSize(readByte());
        const header = readRequiredString();
        if (!listSize || !header.length) {
            throw new Error('invalid node');
        }
        const attrs = {};
        let data;
        // read the attributes in
        const attributesLength = (listSize - 1) >> 1;
        for (let i = 0; i < attributesLength; i++) {
            const keyTag = readByte();
            if (keyTag === TAGS.LIST_EMPTY)
                throw new Error('invalid null attribute name');
            const key = readRequiredString(keyTag);
            const value = readString(readByte());
            attrs[key] = value;
        }
        if (listSize % 2 === 0) {
            const tag = readByte();
            if (tag === TAGS.LIST_EMPTY) {
                data = undefined;
            }
            else if (isListTag(tag)) {
                data = readList(tag);
            }
            else {
                let decoded;
                switch (tag) {
                    case TAGS.BINARY_8:
                        decoded = readBytes(readByte());
                        break;
                    case TAGS.BINARY_20:
                        decoded = readBytes(readInt20());
                        break;
                    case TAGS.BINARY_32:
                        decoded = readBytes(readInt(4));
                        break;
                    default:
                        decoded = readString(tag);
                        break;
                }
                data = typeof decoded === 'string' ? Buffer.from(decoded, 'utf-8') : decoded;
            }
        }
        return {
            tag: header,
            attrs,
            content: data
        };
    };
    try {
        return decodeNode();
    }
    finally {
        if (indexRef)
            indexRef.index = index;
    }
};
const decodeBinaryNodeImpl = (buff) => {
    try {
        if (2 & buff.readUInt8()) {
            const compressed = buff.subarray(1);
            const [decompressSync, decompressAsync] = decompressorFor(compressed);
            try {
                const decompressed = decompressSync(compressed, { maxOutputLength: SYNC_INFLATE_LIMIT });
                return Promise.resolve(decodeDecompressedBinaryNode(decompressed, constants));
            }
            catch (error) {
                if (error.code !== 'ERR_BUFFER_TOO_LARGE')
                    throw error;
                return decompressAsync(compressed, { maxOutputLength: MAX_WEBSOCKET_MESSAGE_SIZE }).then(decompBuff => decodeDecompressedBinaryNode(decompBuff, constants));
            }
        }
        return Promise.resolve(decodeDecompressedBinaryNode(buff.subarray(1), constants));
    }
    catch (error) {
        return Promise.reject(error);
    }
};
export const decodeBinaryNode = (buff) => {
    if (!parseChannel.hasSubscribers)
        return decodeBinaryNodeImpl(buff);
    const start = performance.now();
    return decodeBinaryNodeImpl(buff).finally(() => {
        parseChannel.publish({ bytes: buff.length, compressed: !!(buff[0] & 2), durationMs: performance.now() - start });
    });
};
//# sourceMappingURL=decode.js.map