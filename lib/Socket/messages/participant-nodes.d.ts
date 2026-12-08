import { proto } from '../../../WAProto/index.js';
import type { AuthenticationState, SocketConfig } from '../../Types';
import type { SignalRepository } from '../../Types/Signal';
import type { ILogger } from '../../Utils/logger';
import { makeKeyedMutex } from '../../Utils/make-mutex';
import { type BinaryNode } from '../../WABinary';
type Dependencies = {
    patchMessageBeforeSending: SocketConfig['patchMessageBeforeSending'];
    authState: AuthenticationState;
    signalRepository: SignalRepository;
    encryptionMutex: ReturnType<typeof makeKeyedMutex>;
    logger?: ILogger;
};
export declare const participantContent: (participants: BinaryNode[], is1on1: boolean) => BinaryNode[];
export declare const makeParticipantNodeCreator: ({ patchMessageBeforeSending, authState, signalRepository, encryptionMutex, logger }: Dependencies) => (recipientJids: string[], message: proto.IMessage, extraAttrs?: BinaryNode["attrs"], dsmMessage?: proto.IMessage) => Promise<{
    nodes: BinaryNode[];
    shouldIncludeDeviceIdentity: boolean;
}>;
export {};
//# sourceMappingURL=participant-nodes.d.ts.map