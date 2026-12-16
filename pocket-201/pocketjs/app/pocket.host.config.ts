import { defineHostConfig } from "@pocketjs/framework/host-config";

export default defineHostConfig({
  host: "./pocket.host.json",
  app: {
    id: "dev.xiao.pocket",
    title: "XIAO Pocket",
    version: "0.1.0",
    entry: "main.tsx",
    output: "xiao-pocket",
    framework: "solid",
    tickHz: 30,
    viewport: { logical: [240, 296], presentation: "native" },
    features: ["input.touch", "text.glyphs.baked"],
  },
});
