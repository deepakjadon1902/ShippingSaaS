import { createHash } from "node:crypto";
import { LabelVault } from "../src/modules/labels/storage.js";

export const browserLabelCode = "phase10-browser-label";
export const browserLabelVault = () => new LabelVault({
  id: "loopback-label-fixture", key: createHash("sha256").update("Ephemeral browser label test vault").digest(),
});
