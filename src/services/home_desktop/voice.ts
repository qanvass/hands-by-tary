/**
 * Tary's own voice in talk mode: the words she says are spoken in her ElevenLabs voice, the same
 * voice she has everywhere else, instead of the live model's built-in voice.
 *
 * Her hands never wait for this: speech is made on the side, one short sentence at a time, and
 * streamed to the speakers as it arrives. If ElevenLabs cannot be reached, `working` turns false
 * and the caller falls back to the live model's voice, so she is never silent.
 */
export interface TaryVoice {
    /** False after a failure: the caller should play the live model's own voice instead. */
    readonly working: boolean;
    /** More of what she is saying, as it arrives. */
    say(text: string): void;
    /** She finished her turn: speak whatever is left. */
    end(): void;
    /** He talked over her, or the session ended: stop at once and forget what was queued. */
    stop(): void;
}

const SENTENCE = /^([\s\S]*?[.!?…]["')\]]?)(?:\s+|$)/;

export function createTaryVoice(o: {
    apiKey: string;
    voiceId: string;
    /** Raw PCM 16-bit mono 24 kHz, the format the ears helper plays. */
    play: (pcm: Uint8Array) => void;
    log?: (line: string) => void;
    model?: string;
    fetchImpl?: typeof fetch;
}): TaryVoice {
    const doFetch = o.fetchImpl || fetch;
    const model = o.model || "eleven_flash_v2_5";
    let working = true;
    let pending = "";
    let generation = 0;
    let chain: Promise<void> = Promise.resolve();
    let abort: AbortController | null = null;

    const speak = async (text: string, mine: number) => {
        if (mine !== generation || !working) return;
        abort = new AbortController();
        const timer = setTimeout(() => abort?.abort(), 15_000);
        try {
            const res = await doFetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(o.voiceId)}/stream?output_format=pcm_24000&optimize_streaming_latency=3`, {
                method: "POST",
                headers: { "content-type": "application/json", "xi-api-key": o.apiKey },
                body: JSON.stringify({ text, model_id: model, voice_settings: { stability: 0.5, similarity_boost: 0.75, style: 0.0, use_speaker_boost: true } }),
                signal: abort.signal,
            });
            if (!res.ok || !res.body) {
                working = false;
                o.log?.(`her ElevenLabs voice answered ${res.status}; using the built-in voice for the rest of this session`);
                return;
            }
            const reader = res.body.getReader();
            let odd: Uint8Array | null = null;
            for (;;) {
                const { done, value } = await reader.read();
                if (done || mine !== generation) break;
                if (!value?.length) continue;
                // Samples are two bytes: never hand the speakers half of one.
                let bytes: Uint8Array = odd ? Buffer.concat([odd, value]) : value;
                odd = null;
                if (bytes.length % 2) {
                    odd = bytes.slice(bytes.length - 1);
                    bytes = bytes.subarray(0, bytes.length - 1);
                }
                if (bytes.length) o.play(bytes);
            }
            if (mine !== generation) await reader.cancel().catch(() => undefined);
        } catch (err: any) {
            if (mine !== generation) return; // stopped on purpose
            working = false;
            o.log?.(`her ElevenLabs voice could not be reached (${String(err?.name || err?.message || err).slice(0, 60)}); using the built-in voice`);
        } finally {
            clearTimeout(timer);
        }
    };
    const queue = (text: string) => {
        const clean = text.replace(/\s+/g, " ").trim();
        if (!clean || !/[\p{L}\p{N}]/u.test(clean)) return;
        const mine = generation;
        chain = chain.then(() => speak(clean, mine));
    };

    return {
        get working() {
            return working;
        },
        say(text) {
            if (!working) return;
            pending += text;
            for (let m = SENTENCE.exec(pending); m && m[0].length < pending.length; m = SENTENCE.exec(pending)) {
                queue(m[1]);
                pending = pending.slice(m[0].length);
            }
        },
        end() {
            const rest = pending;
            pending = "";
            if (working) queue(rest);
        },
        stop() {
            generation += 1;
            pending = "";
            abort?.abort();
        },
    };
}
