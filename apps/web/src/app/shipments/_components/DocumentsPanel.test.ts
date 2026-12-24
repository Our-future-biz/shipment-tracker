import { describe, expect, it } from "vitest";
import { addedMessage } from "./DocumentsPanel";

describe("what the side panel says of files added", () => {
  it("names the guessed type and where to change it", () => {
    expect(addedMessage(["Invoice"])).toBe("Added as Commercial Invoice, guessed from the file name. Not right? Change the type in the Documents tab");
    expect(addedMessage([""])).toBe("Document added with no type: choose it in the Documents tab");
    expect(addedMessage(["Invoice", ""])).toBe("2 documents added, their types guessed from the file names (1 with none). Check them in the Documents tab");
  });
});
