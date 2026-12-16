import test from "node:test";
import assert from "node:assert/strict";
import { WAKE_QUESTION, hourly, isHerName, startWakeWord } from "./wake.js";

test("only her name being called opens a talk", () => {
    for (const yes of ["Hey Terry.", "Hey, Tary!", "hey tari open YouTube", "Hay Teri"]) assert.equal(isHerName(yes), true, yes);
    for (const no of ["Hey there", "Hey Harry.", "They carry", "Terry", "Hey, are you", "I said hey to Terry", "NONE", "", "Hey territory", "Hey Carrie."]) assert.equal(isHerName(no), false, no);
});

test("the check never says which name it is hoping for", () => {
    assert.doesNotMatch(WAKE_QUESTION, /tary|terry/i);
});

test("checks stop at the hourly limit and come back", () => {
    let t = 0;
    const may = hourly(2, () => t);
    assert.deepEqual([may(), may(), may()], [true, true, false]);
    t = 3_600_001;
    assert.equal(may(), true);
});

test("the wake word is off unless it is switched on", () => {
    const said: string[] = [];
    startWakeWord("key", (l) => said.push(l), {});
    assert.deepEqual(said, []);
});
