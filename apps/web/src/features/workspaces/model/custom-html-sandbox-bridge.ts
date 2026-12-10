import { validateWorkspaceCustomState, type WorkspaceCustomState } from "@cosmos/api-views";

export const CUSTOM_HTML_BRIDGE_VERSION = 1;
export const CUSTOM_HTML_BRIDGE_GET_STATE_TYPE = "cosmos:bridge:get-state";
export const CUSTOM_HTML_BRIDGE_SET_STATE_TYPE = "cosmos:bridge:set-state";
export const CUSTOM_HTML_BRIDGE_RESPONSE_TYPE = "cosmos:bridge:response";
export const CUSTOM_HTML_BRIDGE_SYNC_TYPE = "cosmos:bridge:state-sync";
export const CUSTOM_HTML_BRIDGE_MAX_WRITES = 10;
export const CUSTOM_HTML_BRIDGE_WINDOW_MS = 10_000;
export const CUSTOM_HTML_BRIDGE_REQUEST_TIMEOUT_MS = 10_000;
export const CUSTOM_HTML_BRIDGE_MAX_PENDING = 32;

const SANDBOX_TOKEN_PATTERN = /^[a-zA-Z0-9_-]{8,64}$/;
const REQUEST_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;

export function isValidCustomHtmlSandboxToken(token: string): boolean {
    return SANDBOX_TOKEN_PATTERN.test(token);
}

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        return false;
    }
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
}

export type CustomHtmlBridgeErrorCode =
    | "read_only"
    | "invalid_state"
    | "conflict"
    | "rate_limited"
    | "write_in_progress"
    | "save_failed";

export type CustomHtmlBridgeUiStatus =
    | "idle"
    | "saving"
    | "saved"
    | "reset"
    | "rate_limited"
    | "conflict"
    | "save_failed";

export type CustomHtmlBridgeSnapshot = {
    revision: number;
    readOnly: boolean;
    state: WorkspaceCustomState;
};

export type CustomHtmlBridgeError = {
    code: CustomHtmlBridgeErrorCode;
    message: string;
    currentRevision?: number;
    state?: WorkspaceCustomState;
};

export type CustomHtmlBridgeWriteResult =
    | ({ ok: true } & CustomHtmlBridgeSnapshot)
    | { ok: false; error: CustomHtmlBridgeError };

export type ParsedCustomHtmlBridgeRequest =
    | { kind: "get_state"; requestId: string }
    | {
        kind: "set_state";
        requestId: string;
        expectedRevision: number;
        state: WorkspaceCustomState;
    }
    | { kind: "invalid_set_state"; requestId: string; message: string };

export function parseCustomHtmlBridgeRequest(
    event: { origin: string; data: unknown; source: unknown },
    expectedSource: unknown,
    expectedToken: string,
): ParsedCustomHtmlBridgeRequest | null {
    if (event.origin !== "null") {
        return null;
    }
    if (!expectedSource || event.source !== expectedSource) {
        return null;
    }
    if (!isValidCustomHtmlSandboxToken(expectedToken)) {
        return null;
    }
    if (!isPlainRecord(event.data)) {
        return null;
    }
    if (event.data.token !== expectedToken) {
        return null;
    }
    const requestId = event.data.requestId;
    if (typeof requestId !== "string" || !REQUEST_ID_PATTERN.test(requestId)) {
        return null;
    }

    if (event.data.type === CUSTOM_HTML_BRIDGE_GET_STATE_TYPE) {
        return { kind: "get_state", requestId };
    }

    if (event.data.type !== CUSTOM_HTML_BRIDGE_SET_STATE_TYPE) {
        return null;
    }

    const expectedRevision = event.data.expectedRevision;
    if (
        typeof expectedRevision !== "number"
        || !Number.isInteger(expectedRevision)
        || !Number.isSafeInteger(expectedRevision)
        || expectedRevision < 0
    ) {
        return {
            kind: "invalid_set_state",
            requestId,
            message: "expectedRevision must be a non-negative safe integer.",
        };
    }

    const validated = validateWorkspaceCustomState(event.data.state);
    if (!validated.ok) {
        return {
            kind: "invalid_set_state",
            requestId,
            message: validated.message,
        };
    }

    return {
        kind: "set_state",
        requestId,
        expectedRevision,
        state: validated.value,
    };
}

export function buildBridgeSuccessResponse(
    token: string,
    requestId: string,
    snapshot: CustomHtmlBridgeSnapshot,
) {
    return {
        type: CUSTOM_HTML_BRIDGE_RESPONSE_TYPE,
        token,
        requestId,
        ok: true as const,
        revision: snapshot.revision,
        readOnly: snapshot.readOnly,
        state: snapshot.state,
    };
}

export function buildBridgeErrorResponse(
    token: string,
    requestId: string,
    error: CustomHtmlBridgeError,
) {
    return {
        type: CUSTOM_HTML_BRIDGE_RESPONSE_TYPE,
        token,
        requestId,
        ok: false as const,
        error,
    };
}

export function buildBridgeStateSyncMessage(
    token: string,
    snapshot: CustomHtmlBridgeSnapshot,
) {
    return {
        type: CUSTOM_HTML_BRIDGE_SYNC_TYPE,
        token,
        revision: snapshot.revision,
        readOnly: snapshot.readOnly,
        state: snapshot.state,
    };
}

export function createBridgeWriteRateLimiter(options?: {
    maxWrites?: number;
    windowMs?: number;
    now?: () => number;
}): { tryConsume: () => boolean } {
    const maxWrites = options?.maxWrites ?? CUSTOM_HTML_BRIDGE_MAX_WRITES;
    const windowMs = options?.windowMs ?? CUSTOM_HTML_BRIDGE_WINDOW_MS;
    const now = options?.now ?? (() => Date.now());
    const timestamps: number[] = [];

    return {
        tryConsume(): boolean {
            const current = now();
            const cutoff = current - windowMs;
            while (timestamps.length > 0 && timestamps[0]! <= cutoff) {
                timestamps.shift();
            }
            if (timestamps.length >= maxWrites) {
                return false;
            }
            timestamps.push(current);
            return true;
        },
    };
}

function serializeScriptLiteral(value: unknown): string {
    return JSON.stringify(value).replace(/</g, "\\u003c");
}

export function buildCustomHtmlBridgeScriptBody(token: string): string {
    const kToken = serializeScriptLiteral(token);
    const kGetType = serializeScriptLiteral(CUSTOM_HTML_BRIDGE_GET_STATE_TYPE);
    const kSetType = serializeScriptLiteral(CUSTOM_HTML_BRIDGE_SET_STATE_TYPE);
    const kRespType = serializeScriptLiteral(CUSTOM_HTML_BRIDGE_RESPONSE_TYPE);
    const kSyncType = serializeScriptLiteral(CUSTOM_HTML_BRIDGE_SYNC_TYPE);
    const kVer = serializeScriptLiteral(CUSTOM_HTML_BRIDGE_VERSION);
    const kTimeout = serializeScriptLiteral(CUSTOM_HTML_BRIDGE_REQUEST_TIMEOUT_MS);
    const kMaxPending = serializeScriptLiteral(CUSTOM_HTML_BRIDGE_MAX_PENDING);

    return [
        `var BT=${kToken},BGET=${kGetType},BSET=${kSetType},BRESP=${kRespType},BSYNC=${kSyncType},BVER=${kVer},BTIMEOUT=${kTimeout},BMAXP=${kMaxPending};`,
        "var bSeq=0,bPending=Object.create(null),bPendingCount=0,bListeners=[],bKnownRev=null,bKnownRo=false;",
        "window.addEventListener(\"message\",function(ev){",
        "if(ev.source!==window.parent)return;",
        "var d=ev.data;",
        "if(!d||typeof d!==\"object\"||d.token!==BT)return;",
        "if(d.type===BRESP){",
        "var rid=typeof d.requestId===\"string\"?d.requestId:\"\";",
        "var p=rid?bPending[rid]:null;",
        "if(!p)return;",
        "clearTimeout(p.timer);delete bPending[rid];bPendingCount-=1;",
        "if(d.ok===true){",
        "bKnownRev=d.revision;bKnownRo=Boolean(d.readOnly);",
        "if(p.kind===\"get\"){p.resolve({revision:d.revision,readOnly:bKnownRo,state:d.state});}",
        "else{p.resolve({ok:true,revision:d.revision,readOnly:bKnownRo,state:d.state});}",
        "}else{",
        "var err=d.error&&typeof d.error===\"object\"?d.error:{code:\"save_failed\",message:\"Bridge request failed.\"};",
        "if(typeof err.currentRevision===\"number\"&&Number.isFinite(err.currentRevision)&&Math.floor(err.currentRevision)===err.currentRevision){bKnownRev=err.currentRevision;}",
        "if(p.kind===\"get\"){p.reject(new Error(err.message||\"Failed to load state.\"));}",
        "else{p.resolve({ok:false,error:err});}",
        "}",
        "return;",
        "}",
        "if(d.type===BSYNC){",
        "bKnownRev=d.revision;bKnownRo=Boolean(d.readOnly);",
        "var snap={revision:d.revision,readOnly:bKnownRo,state:d.state};",
        "var copy=bListeners.slice();",
        "for(var i=0;i<copy.length;i+=1){try{copy[i](snap);}catch(_e){}}",
        "}",
        "});",
        "function bGetState(){",
        "return new Promise(function(resolve,reject){",
        "if(bPendingCount>=BMAXP){reject(new Error(\"Too many pending bridge requests.\"));return;}",
        "var rid=\"r\"+(++bSeq);bPendingCount+=1;",
        "var timer=setTimeout(function(){if(bPending[rid]){delete bPending[rid];bPendingCount-=1;reject(new Error(\"Bridge request timed out.\"));}},BTIMEOUT);",
        "bPending[rid]={kind:\"get\",resolve:resolve,reject:reject,timer:timer};",
        "try{window.parent.postMessage({type:BGET,token:BT,requestId:rid},\"*\");}catch(_e){clearTimeout(timer);delete bPending[rid];bPendingCount-=1;reject(new Error(\"Failed to post bridge request.\"));}",
        "});",
        "}",
        "function bSendSet(nextState,rev){",
        "return new Promise(function(resolve){",
        "if(bPendingCount>=BMAXP){resolve({ok:false,error:{code:\"rate_limited\",message:\"Too many pending bridge requests.\"}});return;}",
        "var rid=\"r\"+(++bSeq);bPendingCount+=1;",
        "var timer=setTimeout(function(){if(bPending[rid]){delete bPending[rid];bPendingCount-=1;resolve({ok:false,error:{code:\"save_failed\",message:\"Bridge request timed out.\"}});}},BTIMEOUT);",
        "bPending[rid]={kind:\"set\",resolve:resolve,reject:resolve,timer:timer};",
        "try{window.parent.postMessage({type:BSET,token:BT,requestId:rid,expectedRevision:rev,state:nextState},\"*\");}catch(_e){clearTimeout(timer);delete bPending[rid];bPendingCount-=1;resolve({ok:false,error:{code:\"invalid_state\",message:\"State could not be cloned for bridge transfer.\"}});}",
        "});",
        "}",
        "function bSetState(nextState,expectedRevision){",
        "if(expectedRevision===undefined){",
        "if(bKnownRev===null){",
        "return bGetState().then(function(snap){return bSendSet(nextState,snap.revision);},function(err){return {ok:false,error:{code:\"save_failed\",message:err&&err.message?err.message:\"Failed to load current revision.\"}};});",
        "}",
        "return bSendSet(nextState,bKnownRev);",
        "}",
        "return bSendSet(nextState,expectedRevision);",
        "}",
        "function bOnStateChange(listener){",
        "if(typeof listener!==\"function\"){throw new TypeError(\"listener must be a function\");}",
        "bListeners.push(listener);",
        "var active=true;",
        "return function(){if(!active)return;active=false;var idx=bListeners.indexOf(listener);if(idx!==-1){bListeners.splice(idx,1);}};",
        "}",
        "Object.defineProperty(window,\"cosmosBridge\",{value:Object.freeze({version:BVER,getState:bGetState,setState:bSetState,onStateChange:bOnStateChange}),writable:false,configurable:false,enumerable:true});",
    ].join("");
}
