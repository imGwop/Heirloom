// Runs after electron-builder has laid out the app, before it builds the installer: removes a part of Electron
// that Heirloom never uses. dxcompiler.dll (25 MB) compiles shaders for WebGPU, which no screen here uses.
const { rmSync } = require("node:fs");
const { join } = require("node:path");

exports.default = async function afterPack(context) {
  rmSync(join(context.appOutDir, "dxcompiler.dll"), { force: true });
};
