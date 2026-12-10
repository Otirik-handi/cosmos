import {
    createAgentConversationCommandSchema,
    listAgentConversationsQuerySchema,
    listAgentMessagesQuerySchema,
    sendAgentMessageCommandSchema,
    updateAgentConversationCommandSchema,
} from "@cosmos/api-views";
import { SchemaPipe } from "../../../shared/http/index.js";

export const listAgentConversationsQueryPipe = new SchemaPipe(listAgentConversationsQuerySchema, {
    defaultValue: {},
});
export const createAgentConversationPipe = new SchemaPipe(createAgentConversationCommandSchema, {
    defaultValue: {},
});
export const updateAgentConversationPipe = new SchemaPipe(updateAgentConversationCommandSchema);
export const listAgentMessagesQueryPipe = new SchemaPipe(listAgentMessagesQuerySchema, {
    defaultValue: {},
});
export const sendAgentMessagePipe = new SchemaPipe(sendAgentMessageCommandSchema);
