/**
 * LT Hash is a summation based hash algorithm that maintains the integrity of a piece of data
 * over a series of mutations. You can add/remove mutations and it'll return a hash equal to
 * if the same series of mutations was made sequentially.
 *
 * Runs in skid-signal's native code. It used to run in the WebAssembly build of
 * whatsapp-rust-bridge, which was decoded and instantiated at import time and which Bun's AOT
 * compiler can't compile ahead of time.
 */
export declare const LT_HASH_ANTI_TAMPERING: {
    subtractThenAdd(base: Uint8Array, subtract: Uint8Array[], add: Uint8Array[]): Buffer;
};
export declare const subtractThenAddLtHashJs: (base: Uint8Array, subtract: Uint8Array[], add: Uint8Array[]) => Buffer;
//# sourceMappingURL=lt-hash.d.ts.map