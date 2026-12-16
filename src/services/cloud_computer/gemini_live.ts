/**
 * The real link for Tary's streaming hands: one Gemini Live session (live_loop.ts explains why).
 */
import { GoogleGenAI, Modality } from "@google/genai";
import { imageMime } from "./gemini_eyes.js";
import type { ComputerCall } from "./desktop.js";
import type { LiveConnect } from "./live_loop.js";

const DEFAULT_LIVE_MODEL = "gemini-3.8-live";

export function createGeminiLive(apiKey: string, model = process.env.HOME_HANDS_LIVE_MODEL || DEFAULT_LIVE_MODEL): LiveConnect {
    const ai = new GoogleGenAI({ apiKey });
    return async ({ system, tools, onEvent, voice }) => {
        let closed = false;
        let said = "";
        const session = await ai.live.connect({
            model,
            config: {
                // These models only answer in audio. Her voice is not played: the job is the tool
                // calls. The transcript of anything she says goes to the log.
                responseModalities: [Modality.AUDIO],
                outputAudioTranscription: {},
                // Talk mode: know when he spoke (to hand the mouse back to her). His words are not kept.
                ...(voice ? { inputAudioTranscription: {} } : {}),
                systemInstruction: system,
                tools: [{ functionDeclarations: tools as any[] }],
                // Without this a session with video ends after about two minutes.
                contextWindowCompression: { slidingWindow: {} },
            },
            callbacks: {
                onmessage: (m: any) => {
                    const calls: ComputerCall[] = (m.toolCall?.functionCalls || [])
                        .filter((c: any) => c?.name)
                        .map((c: any) => ({ id: c.id, name: String(c.name), args: (c.args || {}) as Record<string, unknown> }));
                    if (calls.length) onEvent({ kind: "calls", calls });
                    // He interrupted: the service takes back the steps it asked for.
                    const gone = (m.toolCallCancellation?.ids || []).map(String);
                    if (gone.length) onEvent({ kind: "cancelled", ids: gone });
                    if (voice) {
                        for (const part of m.serverContent?.modelTurn?.parts || []) {
                            const data = part?.inlineData?.data;
                            if (data && String(part.inlineData.mimeType || "").startsWith("audio/")) onEvent({ kind: "audio", pcm: new Uint8Array(Buffer.from(data, "base64")) });
                        }
                        if (m.serverContent?.interrupted) onEvent({ kind: "interrupted" });
                        const his = String(m.serverContent?.inputTranscription?.text || "");
                        if (his.trim()) onEvent({ kind: "heard", text: his });
                    }
                    const heard = m.serverContent?.outputTranscription?.text;
                    if (heard) said += heard;
                    if (heard && voice) onEvent({ kind: "saying", text: heard });
                    if (m.serverContent?.turnComplete && said.trim()) {
                        onEvent({ kind: "text", text: said });
                        said = "";
                    }
                },
                onerror: (e: any) => {
                    if (!closed) onEvent({ kind: "closed", why: String(e?.message || e || "link error") });
                    closed = true;
                },
                onclose: (e: any) => {
                    if (!closed) onEvent({ kind: "closed", why: String(e?.reason || e?.code || "closed") });
                    closed = true;
                },
            },
        });
        return {
            sendFrame(bytes) {
                if (closed) return false;
                session.sendRealtimeInput({ video: { data: Buffer.from(bytes).toString("base64"), mimeType: imageMime(bytes) } });
                return true;
            },
            sendText(text) {
                if (closed) return;
                session.sendClientContent({ turns: [{ role: "user", parts: [{ text }] }], turnComplete: true });
            },
            sendAudio(pcm) {
                if (closed) return;
                session.sendRealtimeInput({ audio: { data: Buffer.from(pcm).toString("base64"), mimeType: "audio/pcm;rate=16000" } });
            },
            answer(replies) {
                if (closed || !replies.length) return;
                session.sendToolResponse({
                    functionResponses: replies.map((r) => ({ id: r.call.id, name: r.call.name, response: { output: r.note } })),
                });
            },
            close() {
                closed = true;
                try {
                    session.close();
                } catch {
                    /* already closed */
                }
            },
        };
    };
}
