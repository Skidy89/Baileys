import type { ILogger } from '../Utils/logger';
import type { BinaryNode } from '../WABinary';
import type { USyncQuery } from './USyncQuery';
type USyncQueryShape = Pick<USyncQuery, 'context' | 'protocols'>;
export declare class USyncBackoff {
    private logger?;
    private backoffs;
    constructor(logger?: ILogger | undefined);
    waitFor(query: USyncQueryShape): Promise<void>;
    record(query: USyncQueryShape, response: BinaryNode | undefined): void;
}
export {};
//# sourceMappingURL=USyncBackoff.d.ts.map