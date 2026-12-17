import { appStateLthash } from '@skidy89/signal-protocol';
import { hkdf } from '../crypto.js';
const LT_HASH_INFO = 'WhatsApp Patch Integrity';
const LT_HASH_SIZE = 128;
const toBuffer = (data) => Buffer.isBuffer(data) ? data : Buffer.from(data.buffer, data.byteOffset, data.byteLength);
/** Same algorithm in JS: each item is expanded to 128 bytes with HKDF, then added or subtracted as 64 u16 lanes */
const subtractThenAddJs = (base, subtract, add) => {
    const out = Buffer.from(base);
    const apply = (item, sign) => {
        const expanded = hkdf(item, LT_HASH_SIZE, { info: LT_HASH_INFO });
        for (let i = 0; i < LT_HASH_SIZE; i += 2) {
            out.writeUInt16LE((out.readUInt16LE(i) + sign * expanded.readUInt16LE(i)) & 0xffff, i);
        }
    };
    for (const item of subtract)
        apply(item, -1);
    for (const item of add)
        apply(item, 1);
    return out;
};
/**
 * skid-signal up to 0.0.3 only took 128-byte items, so real value MACs (32 bytes) were rejected.
 * Checked once: newer releases hash natively, older ones keep working through the JS version.
 */
let nativeTakesValueMacs;
const canUseNative = () => {
    if (nativeTakesValueMacs === undefined) {
        try {
            appStateLthash(Buffer.alloc(LT_HASH_SIZE), [], [Buffer.alloc(32)]);
            nativeTakesValueMacs = true;
        }
        catch {
            nativeTakesValueMacs = false;
        }
    }
    return nativeTakesValueMacs;
};
/**
 * LT Hash is a summation based hash algorithm that maintains the integrity of a piece of data
 * over a series of mutations. You can add/remove mutations and it'll return a hash equal to
 * if the same series of mutations was made sequentially.
 *
 * Runs in skid-signal's native code. It used to run in the WebAssembly build of
 * whatsapp-rust-bridge, which was decoded and instantiated at import time and which Bun's AOT
 * compiler can't compile ahead of time.
 */
export const LT_HASH_ANTI_TAMPERING = {
    subtractThenAdd(base, subtract, add) {
        if (canUseNative()) {
            return appStateLthash(toBuffer(base), subtract.map(toBuffer), add.map(toBuffer));
        }
        return subtractThenAddJs(base, subtract, add);
    }
};
export const subtractThenAddLtHashJs = subtractThenAddJs;
//# sourceMappingURL=lt-hash.js.map