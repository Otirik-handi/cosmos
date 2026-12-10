import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import {
    configuredModelSnapshotSchema,
    modelProviderSnapshotSchema,
    systemConfigDtoSchema,
} from "@cosmos/api-views";
import { expandEditSurface, ingestFeed, openStory, waitForStoryIds } from "../support/story-flow";

test("agent chat loop supports multi-step read-only tool retrieval, verified citations, reload persistence, rename, cancel, and deletion", async ({ page }) => {
    test.setTimeout(150_000);
    const unexpectedErrors: string[] = [];

    page.on("pageerror", (error) => unexpectedErrors.push(error.message));
    page.on("console", (message) => {
        if (message.type() === "error") {
            unexpectedErrors.push(message.text());
        }
    });
    page.on("requestfailed", (request) => {
        const url = request.url();
        const reason = request.failure()?.errorText ?? "";
        if (reason === "net::ERR_ABORTED" && url.includes("_rsc=")) return;
        unexpectedErrors.push(`${request.method()} ${url} (${reason})`);
    });

    const origin = `http://127.0.0.1:${process.env.COSMOS_E2E_WEB_PORT ?? "4173"}`;
    const headers = () => ({ origin, "idempotency-key": randomUUID() });
    const previous = systemConfigDtoSchema.parse(await (await page.request.get("/api/v1/system/config")).json());

    let providerId: string | null = null;
    let providerVersion: number | null = null;
    let chatModelId: string | null = null;
    let chatModelVersion: number | null = null;
    let holdModelId: string | null = null;
    let holdModelVersion: number | null = null;
    let conversationId: string | null = null;

    try {
        const suffix = randomUUID().slice(0, 8);
        const source = await ingestFeed(page, "Agent Chat Loop E2E");
        const [storyId] = await waitForStoryIds(page, source, 1);

        const storyTitle = `ChatLoopStory_${suffix}`;
        await openStory(page, storyId);
        const editStory = await expandEditSurface(page);
        await editStory.getByLabel("标题").fill(storyTitle);
        await editStory.getByRole("button", { name: "保存修改", exact: true }).click();
        await expect(page.locator("[data-story-id]")).toHaveText(storyTitle);

        const providerResponse = await page.request.post("/api/v1/model-providers", {
            headers: headers(),
            data: {
                name: `Synthetic Chat Provider ${suffix}`,
                api: "openai-completions",
                baseUrl: "https://story-agent.e2e.invalid/v1",
                apiKey: "e2e-synthetic-key",
            },
        });
        expect(providerResponse.status()).toBe(201);
        const provider = modelProviderSnapshotSchema.parse(await providerResponse.json());
        providerId = provider.id;
        providerVersion = provider.version;

        const createModel = async (upstreamModel: string, label: string) => {
            const response = await page.request.post(`/api/v1/model-providers/${provider.id}/models`, {
                headers: headers(),
                data: {
                    modelId: upstreamModel,
                    name: label,
                    contextWindow: 32768,
                    maxOutputTokens: 4096,
                    inputPricePerMillion: 1,
                    outputPricePerMillion: 2,
                    cacheWritePricePerMillion: 0,
                    cacheReadPricePerMillion: 0,
                    currency: "USD",
                },
            });
            expect(response.status()).toBe(201);
            return configuredModelSnapshotSchema.parse(await response.json());
        };

        const chatModel = await createModel("synthetic-chat", `Chat Working ${suffix}`);
        chatModelId = chatModel.id;
        chatModelVersion = chatModel.version;

        const holdModel = await createModel("synthetic-chat-hold", `Chat Hold ${suffix}`);
        holdModelId = holdModel.id;
        holdModelVersion = holdModel.version;

        expect(
            (await page.request.put("/api/v1/system/config", { data: { defaultModelId: chatModel.id } })).status(),
        ).toBe(200);

        // 1. Navigate to /chat via 1024x768 desktop viewport and verify sidebar link is visible without overflow.
        await page.setViewportSize({ width: 1024, height: 768 });
        await page.goto("/");
        const nav = page.getByRole("navigation", { name: "主导航" });
        await expect(nav).toBeVisible();
        await nav.getByRole("link", { name: "对话", exact: true }).click();
        await page.waitForURL((url) => url.pathname === "/chat");

        const overflowPx = await page.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(overflowPx).toBeLessThanOrEqual(0);

        // 2. Ask a question about the ingested story; auto-creates conversation, runs read-only tool loop, returns verified citation.
        const question = `请帮我检索本地信息库中的 ${storyTitle} 并总结。`;
        await page.getByTestId("chat-composer-input").fill(question);
        await page.getByTestId("chat-send-button").click();

        await page.waitForURL((url) => /^\/chat\/[^/]+$/u.test(url.pathname), { timeout: 15_000 });
        conversationId = decodeURIComponent(new URL(page.url()).pathname.split("/").pop() ?? "");
        expect(conversationId).toBeTruthy();

        const assistantMsg = page.getByTestId("chat-message-assistant").first();
        await expect(assistantMsg).toBeVisible({ timeout: 30_000 });
        await expect(assistantMsg).toContainText(`已找到相关条目「${storyTitle}」`);
        await expect(assistantMsg).not.toContainText("fake-hallucinated-id");

        // Tool trace collapsible shows search_stories step
        const toolTrace = assistantMsg.getByTestId("chat-tool-trace");
        await expect(toolTrace).toBeVisible();
        await toolTrace.locator("summary").click();
        await expect(toolTrace).toContainText("检索 Story");

        // Verified clickable citation navigates to the actual Story page
        const citations = assistantMsg.getByTestId("chat-citations");
        await expect(citations).toBeVisible();
        const storyLink = citations.getByRole("link", { name: new RegExp(storyTitle) });
        await expect(storyLink).toHaveAttribute("href", `/stories/${encodeURIComponent(storyId)}`);
        await storyLink.click();
        await page.waitForURL((url) => decodeURIComponent(url.pathname) === `/stories/${storyId}`);

        // 3. Return to /chat/:id and reload to verify full persistence.
        await page.goto(`/chat/${encodeURIComponent(conversationId!)}`);
        await expect(page.getByTestId("chat-message-user").first()).toContainText(storyTitle);
        await expect(page.getByTestId("chat-message-assistant").first()).toContainText(storyTitle);
        await expect(page.getByTestId("chat-citations").first()).toContainText(storyTitle);

        // 4. Rename conversation via sidebar dialog.
        const renamedTitle = `专题问答_${suffix}`;
        await page.getByTestId("chat-rename-button").first().click();
        const renameDialog = page.getByRole("dialog");
        await expect(renameDialog).toBeVisible();
        await renameDialog.getByLabel("对话标题", { exact: true }).fill(renamedTitle);
        await renameDialog.getByRole("button", { name: "保存", exact: true }).click();
        await expect(page.getByTestId("chat-sidebar-item").first()).toContainText(renamedTitle);

        // 5. Switch model to synthetic-chat-hold, send a question, and cancel active turn cleanly.
        await page.getByTestId("chat-model-select").selectOption(holdModel.id);
        await expect(page.getByTestId("chat-model-select")).toHaveValue(holdModel.id);

        const cancelQuestion = `请长时间检索 ${suffix}`;
        await page.getByTestId("chat-composer-input").fill(cancelQuestion);
        await page.getByTestId("chat-send-button").click();

        await expect(page.getByTestId("chat-active-turn")).toBeVisible({ timeout: 15_000 });
        await page.getByTestId("chat-cancel-button").click();
        await expect(page.getByTestId("chat-turn-cancelled")).toBeVisible({ timeout: 15_000 });
        await expect(page.getByTestId("chat-message-user").nth(1)).toContainText(cancelQuestion);

        // 6. Delete conversation via AlertDialog confirmation.
        await page.getByTestId("chat-delete-button").first().click();
        const deleteDialog = page.getByRole("alertdialog");
        await expect(deleteDialog).toBeVisible();
        await deleteDialog.getByRole("button", { name: "确认删除", exact: true }).click();
        await expect(page.getByTestId("chat-sidebar-item").filter({ hasText: renamedTitle })).toHaveCount(0);
        conversationId = null;

        expect(unexpectedErrors).toEqual([]);
    } finally {
        await page.request
            .put("/api/v1/system/config", { data: { defaultModelId: previous.defaultModelId } })
            .catch(() => {});
        if (conversationId) {
            await page.request
                .post(`/api/v1/agent-conversations/${encodeURIComponent(conversationId)}/removals`)
                .catch(() => {});
        }
        if (chatModelId && chatModelVersion !== null) {
            await page.request
                .delete(`/api/v1/configured-models/${encodeURIComponent(chatModelId)}?expectedVersion=${chatModelVersion}`, {
                    headers: headers(),
                })
                .catch(() => {});
        }
        if (holdModelId && holdModelVersion !== null) {
            await page.request
                .delete(`/api/v1/configured-models/${encodeURIComponent(holdModelId)}?expectedVersion=${holdModelVersion}`, {
                    headers: headers(),
                })
                .catch(() => {});
        }
        if (providerId && providerVersion !== null) {
            await page.request
                .delete(`/api/v1/model-providers/${encodeURIComponent(providerId)}?expectedVersion=${providerVersion}`, {
                    headers: headers(),
                })
                .catch(() => {});
        }
    }
});
