var __classPrivateFieldGet = (this && this.__classPrivateFieldGet) || function (receiver, state, kind, f) {
    if (kind === "a" && !f) throw new TypeError("Private accessor was defined without a getter");
    if (typeof state === "function" ? receiver !== state || !f : !state.has(receiver)) throw new TypeError("Cannot read private member from an object whose class did not declare it");
    return kind === "m" ? f : kind === "a" ? f.call(receiver) : f ? f.value : state.get(receiver);
};
var __classPrivateFieldSet = (this && this.__classPrivateFieldSet) || function (receiver, state, value, kind, f) {
    if (kind === "m") throw new TypeError("Private method is not writable");
    if (kind === "a" && !f) throw new TypeError("Private accessor was defined without a setter");
    if (typeof state === "function" ? receiver !== state || !f : !state.has(receiver)) throw new TypeError("Cannot write private member to an object whose class did not declare it");
    return (kind === "a" ? f.call(receiver, value) : f ? f.value = value : state.set(receiver, value)), value;
};
var _BinaryNodeBuffer_buffer, _BinaryNodeBuffer_length;
import * as constants from './constants.js';
import { jidDecode } from './jid-utils.js';
// shortcut: threshold is tuned for Node's buffer encoder; rebenchmark for other runtimes.
const DIRECT_STRING_WRITE_MIN_LENGTH = 24;
// shortcut: assumes the default token table is stable; custom maps keep the object lookup.
const DEFAULT_TOKEN_MAP = new Map(Object.entries(constants.TOKEN_MAP));
const packNibble = (char) => {
    switch (char) {
        case 45:
            return 10;
        case 46:
            return 11;
        case 0:
            return 15;
        default:
            if (char >= 48 && char <= 57)
                return char - 48;
            throw new Error(`invalid byte for nibble "${String.fromCharCode(char)}"`);
    }
};
const packHex = (char) => {
    if (char >= 48 && char <= 57)
        return char - 48;
    if (char >= 65 && char <= 70)
        return char - 55;
    if (char >= 97 && char <= 102)
        return char - 87;
    if (char === 0)
        return 15;
    throw new Error(`Invalid hex char "${String.fromCharCode(char)}"`);
};
const getPackedStringType = (str, maxLength) => {
    if (!str || str.length > maxLength)
        return undefined;
    let nibble = true;
    let hex = true;
    for (let i = 0; i < str.length; i++) {
        const char = str.charCodeAt(i);
        if (char >= 48 && char <= 57)
            continue;
        if (char === 45 || char === 46) {
            hex = false;
            continue;
        }
        nibble = false;
        if (char < 65 || char > 70)
            hex = false;
        if (!nibble && !hex)
            return undefined;
    }
    return nibble ? 'nibble' : hex ? 'hex' : undefined;
};
class BinaryNodeBuffer {
    constructor() {
        _BinaryNodeBuffer_buffer.set(this, Buffer.allocUnsafe(128));
        _BinaryNodeBuffer_length.set(this, 0);
    }
    writeByte(value) {
        var _a, _b;
        this.ensureCapacity(1);
        __classPrivateFieldGet(this, _BinaryNodeBuffer_buffer, "f")[__classPrivateFieldSet(this, _BinaryNodeBuffer_length, (_b = __classPrivateFieldGet(this, _BinaryNodeBuffer_length, "f"), _a = _b++, _b), "f"), _a] = value & 0xff;
    }
    writeBytes(bytes) {
        this.ensureCapacity(bytes.length);
        __classPrivateFieldGet(this, _BinaryNodeBuffer_buffer, "f").set(bytes, __classPrivateFieldGet(this, _BinaryNodeBuffer_length, "f"));
        __classPrivateFieldSet(this, _BinaryNodeBuffer_length, __classPrivateFieldGet(this, _BinaryNodeBuffer_length, "f") + bytes.length, "f");
    }
    writeString(value, byteLength) {
        this.ensureCapacity(byteLength);
        __classPrivateFieldSet(this, _BinaryNodeBuffer_length, __classPrivateFieldGet(this, _BinaryNodeBuffer_length, "f") + __classPrivateFieldGet(this, _BinaryNodeBuffer_buffer, "f").write(value, __classPrivateFieldGet(this, _BinaryNodeBuffer_length, "f"), byteLength, 'utf-8'), "f");
    }
    toBuffer() {
        const output = Buffer.allocUnsafe(__classPrivateFieldGet(this, _BinaryNodeBuffer_length, "f"));
        __classPrivateFieldGet(this, _BinaryNodeBuffer_buffer, "f").copy(output, 0, 0, __classPrivateFieldGet(this, _BinaryNodeBuffer_length, "f"));
        return output;
    }
    ensureCapacity(additional) {
        const required = __classPrivateFieldGet(this, _BinaryNodeBuffer_length, "f") + additional;
        if (required <= __classPrivateFieldGet(this, _BinaryNodeBuffer_buffer, "f").length)
            return;
        const capacity = Math.max(__classPrivateFieldGet(this, _BinaryNodeBuffer_buffer, "f").length * 2, required);
        const buffer = Buffer.allocUnsafe(capacity);
        __classPrivateFieldGet(this, _BinaryNodeBuffer_buffer, "f").copy(buffer, 0, 0, __classPrivateFieldGet(this, _BinaryNodeBuffer_length, "f"));
        __classPrivateFieldSet(this, _BinaryNodeBuffer_buffer, buffer, "f");
    }
}
_BinaryNodeBuffer_buffer = new WeakMap(), _BinaryNodeBuffer_length = new WeakMap();
export const encodeBinaryNode = (node, opts = constants, buffer = undefined) => {
    const output = buffer ?? new BinaryNodeBuffer();
    if (output instanceof BinaryNodeBuffer)
        output.writeByte(0);
    encodeBinaryNodeInner(node, opts, output);
    return output instanceof BinaryNodeBuffer ? output.toBuffer() : Buffer.from(output);
};
const encodeBinaryNodeInner = ({ tag, attrs, content }, opts, buffer) => {
    const { TAGS, TOKEN_MAP } = opts;
    const tokenMap = TOKEN_MAP === constants.TOKEN_MAP ? DEFAULT_TOKEN_MAP : undefined;
    const pushByte = (value) => {
        if (buffer instanceof BinaryNodeBuffer)
            buffer.writeByte(value);
        else
            buffer.push(value & 0xff);
    };
    const pushInt = (value, n, littleEndian = false) => {
        for (let i = 0; i < n; i++) {
            const curShift = littleEndian ? i : n - 1 - i;
            pushByte((value >> (curShift * 8)) & 0xff);
        }
    };
    const pushBytes = (bytes) => {
        if (buffer instanceof BinaryNodeBuffer) {
            buffer.writeBytes(bytes);
            return;
        }
        for (let i = 0; i < bytes.length; i++) {
            buffer.push(bytes[i]);
        }
    };
    const pushInt16 = (value) => {
        pushByte(value >> 8);
        pushByte(value);
    };
    const pushInt20 = (value) => {
        pushByte(value >> 16);
        pushByte(value >> 8);
        pushByte(value);
    };
    const writeByteLength = (length) => {
        if (length >= 4294967296) {
            throw new Error('string too large to encode: ' + length);
        }
        if (length >= 1 << 20) {
            pushByte(TAGS.BINARY_32);
            pushInt(length, 4); // 32 bit integer
        }
        else if (length >= 256) {
            pushByte(TAGS.BINARY_20);
            pushInt20(length);
        }
        else {
            pushByte(TAGS.BINARY_8);
            pushByte(length);
        }
    };
    const writeStringRaw = (str) => {
        if (buffer instanceof BinaryNodeBuffer && str.length >= DIRECT_STRING_WRITE_MIN_LENGTH) {
            const byteLength = Buffer.byteLength(str, 'utf-8');
            writeByteLength(byteLength);
            buffer.writeString(str, byteLength);
            return;
        }
        const bytes = Buffer.from(str, 'utf-8');
        writeByteLength(bytes.length);
        pushBytes(bytes);
    };
    const writeJid = ({ domainType, device, user, server }) => {
        if (typeof device !== 'undefined') {
            pushByte(TAGS.AD_JID);
            pushByte(domainType || 0);
            pushByte(device || 0);
            writeString(user);
        }
        else {
            pushByte(TAGS.JID_PAIR);
            if (user.length) {
                writeString(user);
            }
            else {
                pushByte(TAGS.LIST_EMPTY);
            }
            writeString(server);
        }
    };
    const writePackedBytes = (str, type) => {
        if (str.length > TAGS.PACKED_MAX) {
            throw new Error('Too many bytes to pack');
        }
        pushByte(type === 'nibble' ? TAGS.NIBBLE_8 : TAGS.HEX_8);
        let roundedLength = Math.ceil(str.length / 2.0);
        if (str.length % 2 !== 0) {
            roundedLength |= 128;
        }
        pushByte(roundedLength);
        const packFunction = type === 'nibble' ? packNibble : packHex;
        const strLengthHalf = Math.floor(str.length / 2);
        for (let i = 0; i < strLengthHalf; i++) {
            pushByte((packFunction(str.charCodeAt(2 * i)) << 4) | packFunction(str.charCodeAt(2 * i + 1)));
        }
        if (str.length % 2 !== 0) {
            pushByte((packFunction(str.charCodeAt(str.length - 1)) << 4) | packFunction(0));
        }
    };
    const writeString = (str) => {
        if (str === undefined || str === null) {
            pushByte(TAGS.LIST_EMPTY);
            return;
        }
        if (str === '') {
            writeStringRaw(str);
            return;
        }
        const tokenIndex = tokenMap ? tokenMap.get(str) : TOKEN_MAP[str];
        if (tokenIndex) {
            if (typeof tokenIndex.dict === 'number') {
                pushByte(TAGS.DICTIONARY_0 + tokenIndex.dict);
            }
            pushByte(tokenIndex.index);
        }
        else {
            const packedType = getPackedStringType(str, TAGS.PACKED_MAX);
            if (packedType) {
                writePackedBytes(str, packedType);
            }
            else {
                const decodedJid = jidDecode(str);
                if (decodedJid) {
                    writeJid(decodedJid);
                }
                else {
                    writeStringRaw(str);
                }
            }
        }
    };
    const writeListStart = (listSize) => {
        if (listSize === 0) {
            pushByte(TAGS.LIST_EMPTY);
        }
        else if (listSize < 256) {
            pushByte(TAGS.LIST_8);
            pushByte(listSize);
        }
        else {
            pushByte(TAGS.LIST_16);
            pushInt16(listSize);
        }
    };
    if (!tag) {
        throw new Error('Invalid node: tag cannot be undefined');
    }
    const validAttributes = Object.keys(attrs || {});
    let validAttributeCount = 0;
    for (const key of validAttributes) {
        if (attrs[key] !== undefined && attrs[key] !== null)
            validAttributeCount++;
    }
    writeListStart(2 * validAttributeCount + 1 + (typeof content !== 'undefined' ? 1 : 0));
    writeString(tag);
    for (const key of validAttributes) {
        if (typeof attrs[key] === 'string') {
            writeString(key);
            writeString(attrs[key]);
        }
    }
    if (typeof content === 'string') {
        writeString(content);
    }
    else if (Buffer.isBuffer(content) || content instanceof Uint8Array) {
        writeByteLength(content.length);
        pushBytes(content);
    }
    else if (Array.isArray(content)) {
        let validContentCount = 0;
        for (let i = 0; i < content.length; i++) {
            const item = content[i];
            if (item && (item.tag || Buffer.isBuffer(item) || item instanceof Uint8Array || typeof item === 'string')) {
                validContentCount++;
            }
        }
        writeListStart(validContentCount);
        for (let i = 0; i < content.length; i++) {
            const item = content[i];
            if (!item || !(item.tag || Buffer.isBuffer(item) || item instanceof Uint8Array || typeof item === 'string'))
                continue;
            encodeBinaryNodeInner(item, opts, buffer);
        }
    }
    else if (typeof content === 'undefined') {
        // do nothing
    }
    else {
        throw new Error(`invalid children for header "${tag}": ${content} (${typeof content})`);
    }
};
//# sourceMappingURL=encode.js.map