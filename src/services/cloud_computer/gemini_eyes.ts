import { GoogleGenAI, type ComputerUse, type Environment, createFunctionResponsePartFromBase64, createPartFromFunctionResponse } from "@google/genai";
import { USE_CONTROL_ACTIONS, useControlsEnabled, type ComputerCall, type ComputerEyes } from "./desktop.js";

/** Her extra tool on the home PC: use a listed control by number (Windows UI Automation). */
export const USE_CONTROL_DECLARATION = {
    name: "use_control",
    description:
        "Use one control from the numbered controls list sent with the screen: press a button, flip a toggle, open or close a menu, pick a list item, or put text in a field. " +
        "Faster and surer than clicking by position. Give its [number] and its exact name as listed. Use only numbers from the newest list.",
    parameters: {
        type: "OBJECT",
        properties: {
            index: { type: "INTEGER", description: "The control's [number] in the newest list." },
            name: { type: "STRING", description: "The control's name exactly as listed, in quotes there." },
            action: { type: "STRING", enum: [...USE_CONTROL_ACTIONS], description: "click (default), toggle, expand, collapse, select, or set_text." },
            text: { type: "STRING", description: "Only for set_text: the text to put in the field." },
        },
        required: ["index", "name"],
    },
};

const DEFAULT_MODEL = "gemini-3.8-flash";

/** Screens kept in her memory of the task. Older ones are dropped: each step stays fast and cheap. */
const KEEP_SCREENS = 3;

/** Added to every step's answer, so she checks her own work before the next move. */
export const SELF_CHECK =
    "Before your next action, look at this new screen and check it: did that step do what you meant for the task? " +
    "If you clicked or typed in the wrong place, opened the wrong thing, or nothing changed, say what went wrong in one short sentence, " +
    "undo it inside the app you are working in (Escape, Alt+Left to go back, Ctrl+Z, or close the window you opened by mistake; never in a window the task did not name), then do the right step. " +
    "Do not repeat the same failed action more than twice; try a different way.";

/** JPEG or PNG, from the first bytes. */
export function imageMime(bytes: Uint8Array): "image/jpeg" | "image/png" {
    return bytes.length > 2 && bytes[0] === 0xff && bytes[1] === 0xd8 ? "image/jpeg" : "image/png";
}

/** Drop screenshots from all but the newest `keep` user turns (the words stay). Returns images dropped. */
export function pruneOldScreens(contents: any[], keep = KEEP_SCREENS): number {
    let seen = 0;
    let dropped = 0;
    for (let i = contents.length - 1; i >= 0; i--) {
        const turn = contents[i];
        if (turn?.role !== "user" || !Array.isArray(turn.parts)) continue;
        const hasImage = turn.parts.some((p: any) => p?.inlineData || p?.functionResponse?.parts?.length);
        if (!hasImage) continue;
        seen += 1;
        if (seen <= keep) continue;
        turn.parts = turn.parts
            .filter((p: any) => !p?.inlineData)
            .map((p: any) => {
                if (!p?.functionResponse?.parts?.length) return p;
                dropped += p.functionResponse.parts.length;
                const { parts: _old, ...rest } = p.functionResponse;
                return { ...p, functionResponse: rest };
            });
    }
    return dropped;
}

/** Gemini Computer Use.*/
export function createGeminiEyes(
    apiKey: string,
    model = process.env.CLOUD_COMPUTER_MODEL || DEFAULT_MODEL,
    opts: { useControls?: boolean } = { useControls: useControlsEnabled() }
): ComputerEyes {
    const ai = new GoogleGenAI({ apiKey });
    const contents: any[] = [];
    // Gemini refuses a turn unless EVERY function call it made last time is answered. Calls the loop
    // did not run (it stopped for his OK, hit its step limit, or a new task started) get "not run".
    let unanswered: ComputerCall[] = [];
    const notRun = (call: ComputerCall) =>
        createPartFromFunctionResponse(String(call.id || call.name), call.name, {
            output: "not run: the task stopped or changed before this action",
        });
    return {
        async decide(input) {
            const replied = new Set((input.replies || []).map((r) => String(r.call.id || r.call.name)));
            const leftover = unanswered.filter((c) => !replied.has(String(c.id || c.name))).map(notRun);
            unanswered = [];
            if (input.replies?.length) {
                const parts = input.replies.map((reply) => {
                    const image = Buffer.from(reply.screenshot).toString("base64");
                    const response: Record<string, unknown> = { output: `${reply.note}. ${SELF_CHECK}` };
                    if (reply.acknowledged) response.safety_acknowledgement = true;
                    return createPartFromFunctionResponse(
                        String(reply.call.id || reply.call.name),
                        reply.call.name,
                        response,
                        [createFunctionResponsePartFromBase64(image, imageMime(reply.screenshot))]
                    );
                });
                contents.push({ role: "user", parts: [...parts, ...leftover] });
            } else if (input.check && contents.length) {
                // Same task, one more question (her final check): keep everything she has seen.
                contents.push({
                    role: "user",
                    parts: [
                        ...leftover,
                        { text: input.check },
                        { inlineData: { mimeType: imageMime(input.screenshot), data: Buffer.from(input.screenshot).toString("base64") } },
                    ],
                });
            } else {
                // A new task (the loop sends no replies only when a job starts): begin a clean
                // conversation, so calls left open by the last job can never be "unanswered".
                contents.length = 0;
                contents.push({
                    role: "user",
                    parts: [
                        { text: input.goal },
                        { inlineData: { mimeType: imageMime(input.screenshot), data: Buffer.from(input.screenshot).toString("base64") } },
                    ],
                });
            }
            pruneOldScreens(contents);
            const response = await ai.models.generateContent({
                model,
                contents,
                config: {
                    tools: [
                        {
                            computerUse: {
                                environment: "ENVIRONMENT_DESKTOP" as Environment,
                                enablePromptInjectionDetection: true,
                            } as ComputerUse,
                        },
                        ...(opts.useControls ? [{ functionDeclarations: [USE_CONTROL_DECLARATION as any] }] : []),
                    ],
                },
            });
            const content = response.candidates?.[0]?.content;
            if (content) contents.push(content);
            const calls: ComputerCall[] = [];
            let text = "";
            for (const part of content?.parts || []) {
                if (part.text) text += part.text;
                if (part.functionCall?.name) {
                    calls.push({
                        id: part.functionCall.id,
                        name: part.functionCall.name,
                        args: (part.functionCall.args || {}) as Record<string, unknown>,
                    });
                }
            }
            unanswered = calls;
            return { text: text.trim(), calls };
        },
    };
}
