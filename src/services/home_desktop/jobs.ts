/** What one job on this PC came to. */
export type HomeDesktopResult = {
    status: "done" | "incomplete" | "needs_owner" | "error" | "stopped";
    text: string;
    steps: number;
    log?: string[];
};
