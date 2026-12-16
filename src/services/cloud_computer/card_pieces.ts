/** A card number typed in pieces ("4242", then "4242", ...) is still a card number. */
function luhn(digits: string): boolean {
    let sum = 0;
    for (let i = 0; i < digits.length; i++) {
        let d = Number(digits[digits.length - 1 - i]);
        if (i % 2) d = d * 2 > 9 ? d * 2 - 9 : d * 2;
        sum += d;
    }
    return sum % 10 === 0;
}

/** Remembers the last digits typed in a row. Text with letters in it starts over. Kept in memory only. */
export class CardPieces {
    private run = "";
    /** True when this text would complete a card number begun in earlier steps. */
    completes(text: string): boolean {
        const digits = text.replace(/[\s-]/g, "");
        if (!/^\d+$/.test(digits)) {
            if (digits) this.run = "";
            return false;
        }
        const run = (this.run + digits).slice(-19);
        this.run = run;
        for (let n = 13; n <= run.length; n++) {
            const tail = run.slice(-n);
            if (/^[3-6]/.test(tail) && luhn(tail)) return true;
        }
        return false;
    }
}
