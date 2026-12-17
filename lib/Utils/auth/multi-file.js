import { mkdir, readdir, readFile, stat, unlink, writeFile } from 'fs/promises';
import { join } from 'path';
import { proto } from '../../../WAProto/index.js';
import { initAuthCreds } from './utils.js';
import { packr } from '../auth-state-serialization.js';
import { makeKeyedMutex } from '../make-mutex.js';
// We need to lock files due to the fact that we are using async functions to read and write files
// https://github.com/WhiskeySockets/Baileys/issues/794
// https://github.com/nodejs/node/issues/26338
// Keyed mutex: serializes access per file path and ref-counts its entries, so an
// idle path is freed instead of leaking a Mutex per key file for the process' life.
const fileMutex = makeKeyedMutex();
// '\\' is a path separator on Windows, so it has to be escaped like '/'
const fixFileName = (file) => file?.replace(/\//g, '__')?.replace(/\\/g, '__')?.replace(/:/g, '-');
/**
 * stores the full authentication state in a single folder.
 * Far more efficient than singlefileauthstate
 *
 * Again, I wouldn't endorse this for any production level use other than perhaps a bot.
 * Would recommend writing an auth state for use with a proper SQL or No-SQL DB
 * */
export const useMultiFileAuthState = async (folder) => {
    const writeData = async (data, file) => {
        const filePath = join(folder, fixFileName(file));
        return fileMutex.mutex(filePath, async () => {
            try {
                await writeFile(filePath, packr.pack(data));
            }
            catch (error) {
                await removeData(file);
                throw error;
            }
        });
    };
    const readData = async (file) => {
        const filePath = join(folder, fixFileName(file));
        return await fileMutex.mutex(filePath, async () => {
            const data = await readFile(filePath).catch(() => null);
            if (!data)
                return null;
            try {
                return packr.unpack(data);
            }
            catch {
                await unlink(filePath).catch(() => { });
                return null;
            }
        });
    };
    const removeData = async (file) => {
        const filePath = join(folder, fixFileName(file));
        return fileMutex.mutex(filePath, async () => {
            try {
                await unlink(filePath);
            }
            catch { }
        });
    };
    const folderInfo = await stat(folder).catch(() => { });
    if (folderInfo) {
        if (!folderInfo.isDirectory()) {
            throw new Error(`found something that is not a directory at ${folder}, either delete it or specify a different location`);
        }
    }
    else {
        await mkdir(folder, { recursive: true });
    }
    function decodeIdForType(type, encodedId) {
        if (type === 'sender-key') {
            return encodedId.replace(/--/g, '::');
        }
        if (type === 'app-state-sync-key') {
            return encodedId.replace(/__/g, '/');
        }
        return encodedId;
    }
    /**
     * Iterate every file in the folder that belongs to `type`. Yields the
     * decoded id (the same logical id callers passed to `get`/`set` originally)
     * via {@link decodeIdForType}, plus the on-disk filename for read access.
     */
    async function* iterateType(type) {
        const entries = await readdir(folder);
        const prefix = `${fixFileName(type)}-`;
        for (const filename of entries) {
            if (!filename.startsWith(prefix) || !filename.endsWith('.bin'))
                continue;
            // Skip `.tmp` (in-flight writes) and `.bak` (rotated backups) artifacts.
            if (filename.endsWith('.tmp') || filename.endsWith('.bak'))
                continue;
            const encodedId = filename.slice(prefix.length, -'.bin'.length);
            yield { id: decodeIdForType(type, encodedId), filename };
        }
    }
    const creds = (await readData('creds.bin')) || initAuthCreds();
    return {
        state: {
            creds,
            keys: {
                get: async (type, ids) => {
                    const data = {};
                    await Promise.all(ids.map(async (id) => {
                        let value = await readData(`${type}-${id}.bin`);
                        if (type === 'app-state-sync-key' && value) {
                            value = proto.Message.AppStateSyncKeyData.fromObject(value);
                        }
                        data[id] = value;
                    }));
                    return data;
                },
                set: async (data) => {
                    const tasks = [];
                    for (const category in data) {
                        for (const id in data[category]) {
                            const value = data[category][id];
                            const file = `${category}-${id}.bin`;
                            tasks.push(value ? writeData(value, file) : removeData(file));
                        }
                    }
                    await Promise.all(tasks);
                },
                list: async function* (type) {
                    for await (const entry of iterateType(type)) {
                        let value = await readData(entry.filename);
                        if (type === 'app-state-sync-key' && value) {
                            value = proto.Message.AppStateSyncKeyData.fromObject(value);
                        }
                        if (value !== null && value !== undefined) {
                            yield [entry.id, value];
                        }
                    }
                },
                listIds: async function* (type) {
                    for await (const entry of iterateType(type)) {
                        yield entry.id;
                    }
                }
            }
        },
        saveCreds: async () => {
            return writeData(creds, 'creds.bin');
        }
    };
};
//# sourceMappingURL=multi-file.js.map